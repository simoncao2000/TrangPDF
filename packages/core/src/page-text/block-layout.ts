/** An editable block of text, and where its lines go once it is written back. */
import type { PdfPoint, PdfRect } from "@pdf-editor/shared";
import type { Rotation } from "../engine/protocol";
import {
  sameRunStyle,
  styleKey,
  TEXT_RUN_LINE_HEIGHT,
  type LineWrap,
  type PageTextObject,
  type TextRun,
} from "./page-text";
import { SAME_SPACE_EM } from "./letter-spacing";
import { median } from "./median";
import { baselineOf } from "./text-lines-merge";
import {
  cutRuns,
  fitLongWords,
  joinLines,
  mergeRuns,
  runsSignature,
  sharedStart,
  textOf,
  withoutOrigin,
  wordsOf,
  wrapWords,
  type TextMetrics,
  type Word,
} from "./wrap-text";

/** How the lines of an item line up. */
export type ItemAlign = "left" | "center" | "right" | "justify";

/** One line as it was read from the page. */
export interface SourceLine {
  /** The fragments to switch off when this line is rewritten; a marker drawn on its own is not among them. */
  readonly ids: readonly string[];
  readonly runs: readonly TextRun[];
  readonly left: number;
  readonly right: number;
  readonly baseline: number;
  readonly continuesWord?: true;
  /** How wide a blank between its words is, in ems, when that is not how wide its font draws one. */
  readonly space?: number;
}

/** A paragraph of the block: text that wraps as one flow. */
export interface BlockItem {
  /** The editable text; the list marker is not part of it. */
  readonly runs: readonly TextRun[];
  /** Where the first line's text starts, and every later line's (further right for a hanging indent). */
  readonly firstLeft: number;
  readonly restLeft: number;
  readonly align: ItemAlign;
  /** Its column ends at a neighbour or a sized edge: text stays inside it, breaking a word that is wider. */
  readonly fitWidth?: true;
  /** Ties its lines together on the page. */
  readonly flow?: string;
  /** The distance between this item's own baselines while its largest letters have `fontSize`; see `pitchOf`. */
  readonly pitch: number;
  /** The size of its largest letters as it was read. */
  readonly fontSize: number;
  /**
   * The distance from the lowest baseline of the item above to this item's first (unused for the first item). For
   * items of one row, that is the row above.
   */
  readonly spacing: number;
  /** Items with the same number stand side by side, such as a job title and its date. */
  readonly row?: number;
  /** Where its own column ends, when that is not where the block's does. A box the user sizes has one column. */
  readonly right?: number;
  /** The list marker. Without an `id` it shares a fragment with the text, so rewriting that line rewrites it too. */
  readonly marker?: {
    readonly run: TextRun;
    readonly x: number;
    /** The original ink, including when this marker shares a fragment with the text. */
    readonly bounds?: PdfRect;
    readonly id?: string;
    /** The fragment whose font object draws this bullet; without it the marker is written like any text. */
    readonly copyOf?: string;
  };
  /** The lines this item was read from; an item the user added has none. */
  readonly source: readonly SourceLine[];
}

/** A block of items sharing one right edge. */
export interface EditableBlock {
  /**
   * For new text on a turned page: how far, counterclockwise, page points are turned from the block's own, in which
   * the text runs along x. See `uprightFrame`.
   */
  readonly angle?: Rotation;
  readonly items: readonly BlockItem[];
  /** The right edge of the text column. */
  readonly right: number;
  /** The first item's first baseline. */
  readonly baseline: number;
  /** The user sized the box: it wraps at exactly this width, and the page remembers it. */
  readonly fixedWidth?: true;
  /** The box before this editing session resized it; while set, all of its text is wrapped again. */
  readonly resizedFrom?: { readonly left: number; readonly right: number; readonly fixedWidth?: true };
  /** The fragments of paragraphs that were deleted; see `idsOfItems`. */
  readonly removed?: readonly string[];
}

/**
 * @param items Items of a block.
 * @returns The ids of the fragments they were read from, list markers included.
 */
export function idsOfItems(items: readonly BlockItem[]): string[] {
  return items.flatMap(({ marker, source }) => [
    ...(marker?.id === undefined || !source.length ? [] : [marker.id]),
    ...source.flatMap(({ ids }) => ids),
  ]);
}

/** One object to write: a run and where its baseline starts. */
export interface PlacedPiece {
  readonly run: TextRun;
  readonly x: number;
  /** The next piece is a word away. */
  readonly spaceAfter: boolean;
  /** Draw the run with this fragment's own font object. */
  readonly copyOf?: string;
}

/** One line to write. */
export interface PlacedLine {
  readonly pieces: readonly PlacedPiece[];
  readonly baseline: number;
  /** A number stands for a flow that does not have an id yet; equal numbers are one flow. */
  readonly flow?: string | number;
  readonly continuesWord?: true;
  /** It starts its paragraph, and no list marker stays on the page beside it. */
  readonly markerless?: true;
  readonly wrap?: LineWrap;
}

/** What writing a block changes on the page. */
export interface BlockRewrite {
  readonly write: readonly PlacedLine[];
  /** The original fragments to switch off. */
  readonly hide: readonly string[];
}

/** Extra width, in ems, a line may use before it wraps: the page's box is ink, wrapping uses advances. */
const WRAP_SLACK_EM = 0.15;
/** The gap between words, in ems, when nothing tells it. */
const DEFAULT_SPACE_EM = 0.28;
/** An advance differs from its ink by less than this many ems. */
const ALIGN_SLACK_EM = 0.3;
/** Baselines this close, in ems, are one row. */
const SAME_BASELINE_EM = 0.1;
/** Positions this close (in points) are the same. */
const SAME_PLACE = 0.05;
/** Font sizes this close (in points) are the same. */
const SAME_SIZE = 0.01;
/** How far below the top of its line the baseline of new text is, in line heights. */
const FIRST_BASELINE = 0.9215 / TEXT_RUN_LINE_HEIGHT;
/** A sized box wraps at its width; this much covers the arithmetic. */
const ROUNDING = 0.01;

/**
 * @param item An item.
 * @returns Whether it has any text besides blanks.
 */
export function hasText(item: BlockItem): boolean {
  return item.runs.some(({ text }) => text.trim());
}

/**
 * @param runs Styled text.
 * @returns The size of its largest letters, or 0 when it has none.
 */
export function largestSize(runs: readonly TextRun[]): number {
  return Math.max(0, ...runs.map(({ fontSize }) => fontSize));
}

/**
 * @param item An item.
 * @returns The distance between its baselines for the text it has now: lines spread and close up with its largest
 * letters, but never closer than usual, as they would after a large initial is deleted.
 */
export function pitchOf({ runs, pitch, fontSize }: BlockItem): number {
  const size = largestSize(runs);
  if (!size || Math.abs(size - fontSize) < SAME_SIZE) return pitch;
  return Math.max((pitch * size) / fontSize, Math.min(pitch, size * TEXT_RUN_LINE_HEIGHT));
}

/**
 * @param item An item.
 * @param above The item above it.
 * @returns The distance from that item's last baseline to this one's first, for the text both have now.
 */
function spacingOf(item: BlockItem, above: BlockItem): number {
  return item.spacing + (pitchOf(above) - above.pitch + pitchOf(item) - item.pitch) / 2;
}

/** The first item of a row that is still there, and its first baseline. */
export interface RowHead {
  readonly item: BlockItem;
  readonly first: number;
}

/**
 * @param item An item beside another.
 * @param head The first item of its row, as it is now.
 * @returns How far its first baseline is below that one's, for the text both have now.
 */
export function besideHead(item: BlockItem, head: BlockItem): number {
  return item.spacing - head.spacing + (pitchOf(item) - item.pitch - pitchOf(head) + head.pitch) / 2;
}

/**
 * @param item An item.
 * @param column The block's column.
 * @returns The column the item wraps in.
 */
function columnFor(item: BlockItem, column: Column): Column {
  return column.fixed ? column : { ...column, right: item.right ?? column.right };
}

/**
 * @param block A block.
 * @returns Its first baseline for the text it has now: a line that is not on the page yet keeps its top instead.
 */
export function firstBaselineOf({ items, baseline }: EditableBlock): number {
  const [first] = items;
  return first && !first.source.length ? baseline - (pitchOf(first) - first.pitch) * FIRST_BASELINE : baseline;
}

/**
 * Makes an empty block for text that is not on the page yet.
 * @param corner The top left corner of its first line, in the block's own points.
 * @param right The right edge its text wraps at.
 * @param fontSize The size it starts with.
 * @param angle How far the page's points are turned from the block's.
 * @returns The block, with one paragraph.
 */
export function newTextBlock(corner: PdfPoint, right: number, fontSize: number, angle: Rotation): EditableBlock {
  const pitch = fontSize * TEXT_RUN_LINE_HEIGHT;
  const { x: left, y: top } = corner;
  const item: BlockItem = {
    runs: [],
    firstLeft: left,
    restLeft: left,
    align: "left",
    fitWidth: true,
    pitch,
    fontSize,
    spacing: pitch,
    source: [],
  };
  return { items: [item], right, baseline: top - pitch * FIRST_BASELINE, ...(angle && { angle }) };
}

/**
 * @param block A block.
 * @param change Rewrites one run.
 * @returns The block with every run it may write rewritten; its source lines stay as they were read.
 */
export function mapBlockRuns(block: EditableBlock, change: (run: TextRun) => TextRun): EditableBlock {
  const items = block.items.map((item) => ({
    ...item,
    runs: item.runs.map(change),
    ...(item.marker && { marker: { ...item.marker, run: change(item.marker.run) } }),
  }));
  return { ...block, items };
}

/**
 * @param item An item.
 * @returns How wide the blanks of its lines were set, in ems, and whether the face's own width goes first: the blanks
 * of a justified line are stretched, and a line may not tell.
 */
function setSpaceOf(item: BlockItem): { usual: number; plain: boolean } {
  const spaced = item.source.filter(({ runs }) => /\S\s+\S/.test(textOf(runs)));
  const spaces = spaced.flatMap(({ space }) => space ?? []);
  return {
    usual: median(spaces) ?? DEFAULT_SPACE_EM,
    plain: item.align === "justify" || spaces.length * 2 <= spaced.length,
  };
}

/**
 * Finds how wide an item's blanks are: as its lines were set, or as the face draws them when that is the same.
 * @param item The item.
 * @param metrics The faces' widths.
 * @returns Tells how wide one blank of a run is.
 */
function blanksOf(item: BlockItem, metrics: TextMetrics): (blanks: TextRun) => number {
  const { usual, plain } = setSpaceOf(item);
  return (blanks) => {
    const own = metrics.space(blanks);
    const set = usual * blanks.fontSize;
    return own && (plain || Math.abs(set - own) < SAME_SPACE_EM * blanks.fontSize) ? own : set;
  };
}

/**
 * Places one line's words. Blanks are written as characters where they are as wide as the face draws them; otherwise
 * each word is placed by itself, as the original did.
 * @param words The line's words.
 * @param start Where the line starts.
 * @param stretch Extra width for each gap.
 * @param metrics The faces' widths.
 * @returns The pieces, left to right.
 */
function placeWords(words: readonly Word[], start: number, stretch: number, metrics: TextMetrics): PlacedPiece[] {
  const pieces: PlacedPiece[] = [];
  let x = start;
  for (const [index, word] of words.entries()) {
    const last = index === words.length - 1;
    const tail = metrics.face(word.parts.at(-1)!.run);
    const own = word.blanks.reduce((sum, run) => sum + run.text.length * metrics.space(run), 0);
    // Only the word's own object can draw them.
    const drawn =
      !stretch &&
      own > 0 &&
      Math.abs(word.gap - own) < ROUNDING &&
      word.blanks.every((run) => sameRunStyle(metrics.face(run), tail));
    for (const { run, width } of word.parts) {
      pieces.push({ run: metrics.face(run), x, spaceAfter: false });
      x += width;
    }
    if (last || !word.blanks.length) continue;
    const end = pieces.pop()!;
    const text = end.run.text + textOf(word.blanks).replace(/\s/g, " ");
    pieces.push(drawn ? { ...end, run: { ...end.run, text } } : { ...end, spaceAfter: true });
    x += word.gap + stretch;
  }
  return joinPieces(pieces);
}

/**
 * Merges neighbouring pieces that one object can draw.
 * @param pieces The pieces, left to right.
 * @returns Fewer, longer pieces.
 */
function joinPieces(pieces: readonly PlacedPiece[]): PlacedPiece[] {
  const joined: PlacedPiece[] = [];
  for (const piece of pieces) {
    const last = joined.at(-1);
    const merged = last && !last.spaceAfter ? mergeRuns([last.run, piece.run]) : [];
    if (last && merged.length === 1) joined[joined.length - 1] = { ...piece, run: merged[0]!, x: last.x };
    else joined.push(piece);
  }
  return joined;
}

/** An item's lines after wrapping. */
interface WrappedLine {
  readonly runs: readonly TextRun[];
  /** The original line this one repeats, if any. */
  readonly same?: SourceLine;
  /** Missing for a line kept from the original. */
  readonly words?: readonly Word[];
  readonly continuesWord?: true;
  /** How far blanks typed before the first letter push the line in. */
  readonly lead?: number;
}

/** The column an item is wrapped into. */
interface Column {
  readonly right: number;
  /** The user sized the box. */
  readonly fixed: boolean;
  /** Old line breaks no longer count. */
  readonly whole: boolean;
}

/**
 * Wraps an item from the first changed line down; the lines above it keep their original breaks.
 * @param item The item.
 * @param column The column.
 * @param metrics The faces' widths.
 * @param like The item whose original lines tell its word gaps and room.
 * @returns The lines, or null when a face cannot write the text.
 */
function wrapItem(item: BlockItem, column: Column, metrics: TextMetrics, like: BlockItem): WrappedLine[] | null {
  const continued = item.source.map(({ continuesWord }) => continuesWord);
  const original = joinLines(
    item.source.map(({ runs }) => runs),
    continued,
  );
  /** @param line A source line. @returns It, to be left as it is. */
  const keep = (line: SourceLine) => ({ runs: line.runs, same: line, continuesWord: line.continuesWord });
  const shared = column.whole ? 0 : sharedStart(original.runs, item.runs);
  const same = shared === textOf(original.runs).length && shared === textOf(item.runs).length;
  if (same && !column.whole && item.source.length) return item.source.map(keep);
  // The line the change starts in, and none after it, is wrapped again.
  const kept = Math.max(0, original.starts.filter((start) => start <= shared).length - 1);
  const [, rest] = cutRuns(item.runs, original.starts[kept] ?? 0);
  const blankWidth = blanksOf(like, metrics);
  const words = wordsOf(rest, metrics, blankWidth);
  if (!words) return null;
  const lead = kept ? 0 : typedLead(item, blankWidth);
  const { slack, squeeze } = roomOf(like, column, metrics);
  const edge = column.right + slack;
  const width = edge - item.restLeft;
  const first = edge - item.firstLeft - lead;
  const fits = item.fitWidth || column.fixed;
  const fitted = fits ? fitLongWords(words, Math.min(width, first), metrics) : words;
  if (!fitted) return null;
  const wrapped = wrapWords(fitted, kept ? width : first, width, squeeze).map((line, index) => {
    const source = item.source[kept + index];
    const runs = line.flatMap((word) => [...word.parts.map(({ run }) => run), ...word.blanks]);
    const continuesWord = line.at(-1)?.continuesWord;
    const pushed = index === 0 && lead > 0;
    const repeats =
      !pushed && source && source.continuesWord === continuesWord && lineSignature(source.runs) === lineSignature(runs);
    return { runs, words: line, continuesWord, ...(repeats && { same: source }), ...(pushed && { lead }) };
  });
  return [...item.source.slice(0, kept).map(keep), ...wrapped];
}

/**
 * @param item The item.
 * @param blankWidth Tells how wide one blank of a run is.
 * @returns The width of the blanks typed before the item's first letter, which text read from a page never has.
 */
function typedLead(item: BlockItem, blankWidth: (blanks: TextRun) => number): number {
  const text = textOf(item.runs);
  const blanks = text.length - text.trimStart().length;
  const [head] = item.runs;
  if (!blanks || !head || item.align === "center" || item.align === "right") return 0;
  return blanks * blankWidth({ ...head, text: " " });
}

/**
 * @param item The item.
 * @param column Its column.
 * @param metrics The faces' widths.
 * @returns How far past the column's edge a line may reach before it wraps.
 */
function slackOf(item: BlockItem, column: Column, metrics: TextMetrics): number {
  if (column.fixed) return ROUNDING;
  // A line that was set a little tighter than its face must still fit once it is measured by it.
  const blankWidth = blanksOf(item, metrics);
  const tighter = item.source.map((line) => advanceOf(line, metrics, blankWidth) - (line.right - line.left));
  return Math.max(item.fitWidth ? 0 : WRAP_SLACK_EM * item.fontSize, ...tighter);
}

/** How much wider than its column an item's lines may be before they wrap, in points. */
interface WrapRoom {
  /** How far past the column's edge they may reach. */
  readonly slack: number;
  /** How much narrower each of their blanks may get. */
  readonly squeeze: number;
}

/**
 * @param item The item.
 * @param column Its column.
 * @param metrics The faces' widths.
 * @returns The room its lines have. Justified lines end at the edge, so theirs comes out of their blanks.
 */
function roomOf(item: BlockItem, column: Column, metrics: TextMetrics): WrapRoom {
  const slack = slackOf(item, column, metrics);
  if (item.align !== "justify" || column.fixed) return { slack, squeeze: 0 };
  const full = item.source.slice(0, -1).map(({ runs }) => textOf(runs).trim().match(/\s/g)?.length ?? 0);
  const blanks = full.reduce((sum, count) => sum + count, 0);
  return blanks ? { slack: ROUNDING, squeeze: (slack * full.length) / blanks } : { slack, squeeze: 0 };
}

/** How the page writer sets one style. */
export interface StyleFit {
  /** The advance of all letters the original lines have in it, in ems. */
  readonly letters: number;
  /** The advance of a blank, in ems. */
  readonly space: number;
}

/** The page writer's own numbers for an item, by which a draft of it can look and wrap as the page will. */
export interface ItemFit extends WrapRoom {
  /** By `fitKey`. */
  readonly styles: Readonly<Record<string, StyleFit>>;
  /** The advance of a blank in any other style, in ems, where the lines were not set with the face's own. */
  readonly space?: number;
}

/**
 * @param run A run.
 * @returns A key equal for runs the page writer sets alike, whatever their size.
 */
export function fitKey(run: TextRun): string {
  return `${styleKey(run)} ${run.letterSpacing ?? 0}`;
}

/**
 * @param block A block as it was read.
 * @param metrics The faces' widths.
 * @returns The numbers of each item.
 */
export function blockFit(block: EditableBlock, metrics: TextMetrics): ItemFit[] {
  const column: Column = { right: block.right, fixed: !!block.fixedWidth, whole: false };
  return block.items.map((item) => {
    const own = columnFor(item, column);
    const blankWidth = blanksOf(item, metrics);
    const words = item.source.flatMap(({ runs }) => wordsOf(runs, metrics, blankWidth) ?? []);
    const styles: Record<string, StyleFit> = {};
    for (const { run, width } of words.flatMap(({ parts }) => parts)) {
      const { letters } = styles[fitKey(run)] ?? { letters: 0 };
      const space = blankWidth({ ...run, text: " " }) / run.fontSize;
      styles[fitKey(run)] = { letters: letters + width / run.fontSize, space };
    }
    const { usual, plain } = setSpaceOf(item);
    return { styles, ...(!plain && { space: usual }), ...roomOf(item, own, metrics) };
  });
}

/**
 * @param runs A line's runs.
 * @returns A string equal for lines that look alike, whatever blanks end them.
 */
function lineSignature(runs: readonly TextRun[]): string {
  const [text] = cutRuns(runs, textOf(runs).trimEnd().length);
  return runsSignature(text);
}

/**
 * Measures an original line the way new ones are measured, so that both line up: the page only tells where ink ends.
 * @param line The original line.
 * @param metrics The faces' widths.
 * @param blankWidth Tells how wide one blank of a run is.
 * @returns Its advance, or its ink width when it was set tighter or wider than its face.
 */
function advanceOf(line: SourceLine, metrics: TextMetrics, blankWidth: (blanks: TextRun) => number): number {
  const ink = line.right - line.left;
  const words = wordsOf(line.runs, metrics, blankWidth);
  const advance = words?.reduce((sum, { width, gap }, index) => sum + width + (words[index + 1] ? gap : 0), 0) ?? ink;
  return Math.abs(advance - ink) < ALIGN_SLACK_EM * line.runs[0]!.fontSize ? advance : ink;
}

/**
 * Finds where a line starts and how far its gaps stretch.
 * @param item The item.
 * @param line The line's words, and whether it is the item's first and last line.
 * @param column The column.
 * @param metrics The faces' widths.
 * @returns The start and the extra width of each gap.
 */
function alignLine(
  item: BlockItem,
  line: { readonly words: readonly Word[]; readonly first: boolean; readonly last: boolean },
  { right, fixed }: Column,
  metrics: TextMetrics,
): { start: number; stretch: number } {
  const { words } = line;
  /** @param source An original line. @returns How far its text reaches. */
  const reach = (source: SourceLine) => advanceOf(source, metrics, blanksOf(item, metrics));
  const left = line.first ? item.firstLeft : item.restLeft;
  const width = words.reduce((sum, word, index) => sum + word.width + (index < words.length - 1 ? word.gap : 0), 0);
  const room = right - left - width;
  const [source] = fixed || item.fitWidth ? [] : item.source;
  if (item.align === "center") {
    const middle = source ? source.left + reach(source) / 2 : (left + right) / 2;
    return { start: middle - width / 2, stretch: 0 };
  }
  if (item.align === "right") {
    return { start: (source ? source.left + reach(source) : right) - width, stretch: 0 };
  }
  const gaps = words.slice(0, -1).filter(({ blanks }) => blanks.length).length;
  const stretch = item.align === "justify" && !line.last && gaps ? room / gaps : 0;
  return { start: left, stretch };
}

/**
 * Whether the block grew down to where other text is, so that its lines can no longer be told apart by their place.
 * @param block The edited block.
 * @param changes What it would write.
 * @param objects The page's text.
 * @returns True when text that is not the block's sits below its old lines and above its new last one.
 */
function grewOntoText(block: EditableBlock, changes: BlockRewrite, objects: () => readonly PageTextObject[]): boolean {
  const source = block.items.flatMap((item) => item.source);
  const bottom = Math.min(block.baseline, ...source.map(({ baseline }) => baseline));
  const lowest = Math.min(...changes.write.map(({ baseline }) => baseline));
  if (lowest >= bottom - SAME_PLACE) return false;
  const own = new Set([...idsOfItems(block.items), ...(block.removed ?? [])]);
  const { left } = blockEdges(block);
  return objects().some((object) => {
    const { x, width } = object.bounds;
    if (own.has(object.id) || !object.text.trim() || x >= block.right || x + width <= left) return false;
    const baseline = baselineOf(object);
    return baseline < bottom - SAME_PLACE && baseline >= lowest - SAME_BASELINE_EM * object.fontSize;
  });
}

/**
 * Works out what to write and what to switch off so the page shows the edited block. Lines that come out as they
 * were keep their original objects, unless the box was resized or grew onto other text.
 * @param block The edited block.
 * @param metrics The faces' widths.
 * @param objects Reads the page's text; without it the block is laid out as if it stood alone.
 * @returns The changes, or null when a face cannot write the text.
 */
export function layoutBlock(
  block: EditableBlock,
  metrics: TextMetrics,
  objects?: () => readonly PageTextObject[],
): BlockRewrite | null {
  const changes = placeBlock(block, metrics, false);
  if (block.angle) return changes;
  return changes && objects && grewOntoText(block, changes, objects) ? placeBlock(block, metrics, true) : changes;
}

/**
 * @param block The edited block.
 * @param metrics The faces' widths.
 * @param crowded Whether every edited paragraph that wraps must be tied, because other text is in reach.
 * @returns What to write and switch off, or null when a face cannot write the text.
 */
function placeBlock(block: EditableBlock, metrics: TextMetrics, crowded: boolean): BlockRewrite | null {
  const write: PlacedLine[] = [];
  const hide: string[] = [...(block.removed ?? [])];
  const whole = !!block.resizedFrom;
  const column: Column = { right: block.right, fixed: !!block.fixedWidth, whole };
  const { left } = blockEdges(block);
  const known = block.items.some(({ source }) => source.length);
  let above: { readonly item: BlockItem; readonly baseline: number } | undefined;
  const heads = new Map<number, RowHead>();
  // An item split off by Enter is set like the one above it.
  let like = block.items[0]!;
  for (const [index, item] of block.items.entries()) {
    if (item.source.length) like = item;
    const head = item.row === undefined ? undefined : heads.get(item.row);
    const below: number = above ? above.baseline - spacingOf(item, above.item) : firstBaselineOf(block);
    const first = head ? head.first - besideHead(item, head.item) : below;
    if (item.row !== undefined && !head) heads.set(item.row, { item, first });
    const own = columnFor(item, column);
    const lines = hasText(item) ? wrapItem(item, own, metrics, like) : [];
    if (!lines) return null;
    // A paragraph without text is an empty line.
    const baselines = baselinesOf(item, first, Math.max(1, lines.length));
    const last = baselines.at(-1)!;
    // What follows a row stands below the lowest of its items.
    if (!head || !above || last < above.baseline) above = { item, baseline: last };
    const still = Math.abs((item.source[0]?.baseline ?? first) - first) <= SAME_PLACE;
    // Lines the detector could not put back together by itself are tied, and then all of them carry the tie.
    // One line that became several has no spacing or edge of its own for the detector to go by.
    // A paragraph with no line to keep, such as a moved one, is written whole anyway and may now line up with text.
    const anew = !still || !lines.some(({ same }) => same);
    const untouched = lines.length === item.source.length && lines.every(({ same }) => same);
    const wrapped = lines.length > 1 && ((crowded && !untouched) || anew || item.source.length < 2);
    // Only upright lines are read back as paragraphs, and new ones that do not wrap are grouped like any others.
    const tied = !item.flow && !block.angle && (column.fixed || (known && !!item.fitWidth) || wrapped);
    const spread = pitchOf(item) !== item.pitch;
    const kept = new Set(still && !whole && !tied && !spread ? lines.flatMap(({ same }) => same ?? []) : []);
    // A bullet that stays where it is keeps its own object; its place in the box never changes by itself.
    const sideways = !!block.resizedFrom && Math.abs(left - block.resizedFrom.left) > SAME_PLACE;
    const marked = item.marker && (sideways || !still || !item.source.length || !lines.length);
    const rewritten = marked || (item.marker && item.marker.id === undefined && !kept.has(item.source[0]!));
    for (const [row, line] of lines.entries()) {
      if (line.same && kept.has(line.same)) continue;
      const words = line.words ?? wordsOf(line.runs, metrics, blanksOf(like, metrics));
      if (!words) return null;
      const place = { first: row === 0, last: row === lines.length - 1 };
      const placed = line.lead ? { ...item, firstLeft: item.firstLeft + line.lead } : item;
      const { start, stretch } = alignLine(placed, { words, ...place }, own, metrics);
      const marker = rewritten && row === 0 ? markerPieces(item.marker!, metrics) : [];
      const pieces = [...marker, ...placeWords(words, start, stretch, metrics)];
      // The first line is measured from its marker, whether that is written again or stays.
      const inset = ((row === 0 ? item.marker?.x : undefined) ?? pieces[0]?.x ?? start) - left;
      const align = item.align === "left" ? undefined : item.align;
      const flow = item.flow ?? (tied ? index : undefined);
      write.push({
        pieces,
        baseline: baselines[row]!,
        flow,
        continuesWord: line.continuesWord,
        ...(flow !== undefined && row === 0 && (!item.marker || rewritten) && { markerless: true }),
        ...(column.fixed && !block.angle && { wrap: { width: block.right - left, inset, ...(align && { align }) } }),
      });
    }
    hide.push(...item.source.filter((line) => !kept.has(line)).flatMap(({ ids }) => ids));
    if (marked && item.marker!.id !== undefined && item.source.length) hide.push(item.marker!.id);
  }
  return { write, hide };
}

/**
 * @param marker An item's list marker.
 * @param metrics The faces' widths.
 * @returns The pieces that draw it again.
 */
function markerPieces({ run, x, copyOf }: NonNullable<BlockItem["marker"]>, metrics: TextMetrics): PlacedPiece[] {
  const plain = withoutOrigin(run);
  /** @param blanks Blanks. @returns How wide one of them is. */
  const blankWidth = (blanks: TextRun) => metrics.space(blanks) || DEFAULT_SPACE_EM * blanks.fontSize;
  const words = copyOf ? null : wordsOf([plain], metrics, blankWidth);
  if (!words) return [{ run: metrics.face(plain), x, spaceAfter: true, ...(copyOf && { copyOf }) }];
  const pieces = placeWords(words, x, 0, metrics);
  return [...pieces.slice(0, -1), { ...pieces.at(-1)!, spaceAfter: true }];
}

/**
 * @param block A block.
 * @returns Its box: from the furthest left any item's marker or text starts to the column's right edge.
 */
export function blockEdges(block: EditableBlock): { readonly left: number; readonly right: number } {
  const lefts = block.items.map(({ marker, firstLeft, restLeft }) => marker?.x ?? Math.min(firstLeft, restLeft));
  return { left: Math.min(...lefts), right: block.right };
}

/**
 * Finds an item's baselines: the original ones while its letters keep their size, and evenly spaced ones below.
 * @param item The item.
 * @param first Its first baseline now.
 * @param count How many lines it has now.
 * @returns One baseline per line.
 */
function baselinesOf(item: BlockItem, first: number, count: number): number[] {
  const shift = first - (item.source[0]?.baseline ?? first);
  const pitch = pitchOf(item);
  const known = pitch === item.pitch ? item.source.map(({ baseline }) => baseline + shift) : [];
  const base = known.at(-1) ?? first + pitch;
  return Array.from({ length: count }, (_, row) => known[row] ?? base - (row - known.length + 1) * pitch);
}

/**
 * @param block A block.
 * @param delta How far to move it.
 * @returns The block at its new place.
 */
export function moveBlock(block: EditableBlock, delta: PdfPoint): EditableBlock {
  const from = block.resizedFrom;
  return {
    ...block,
    right: block.right + delta.x,
    baseline: block.baseline + delta.y,
    ...(from && { resizedFrom: { ...from, left: from.left + delta.x, right: from.right + delta.x } }),
    items: block.items.map((item) => ({
      ...shifted(item, delta.x),
      source: item.source.map((line) => ({
        ...line,
        left: line.left + delta.x,
        right: line.right + delta.x,
        baseline: line.baseline + delta.y,
      })),
    })),
  };
}

/**
 * @param item An item.
 * @param dx How far to shift its column.
 * @returns The item with its indents and marker shifted.
 */
function shifted(item: BlockItem, dx: number): BlockItem {
  return {
    ...item,
    firstLeft: item.firstLeft + dx,
    restLeft: item.restLeft + dx,
    ...(item.right !== undefined && { right: item.right + dx }),
    ...(item.marker && { marker: { ...item.marker, x: item.marker.x + dx } }),
  };
}

/**
 * Gives a block's box new edges. Indents, markers and alignment stay as they are relative to the left edge. The box
 * never gets narrower than one em beside its deepest indent; the edge that was moved gives way.
 * @param block A block.
 * @param edges The new left and right edge.
 * @returns The block at that width, marked as sized by the user; the block's own edges give the block back unsized.
 */
export function resizeBlock(
  block: EditableBlock,
  edges: { readonly left: number; readonly right: number },
): EditableBlock {
  const { left } = blockEdges(block);
  const narrowest = Math.max(
    ...block.items.map(({ firstLeft, restLeft, fontSize }) => Math.max(firstLeft, restLeft) - left + fontSize),
  );
  const { resizedFrom, fixedWidth, ...rest } = block;
  const from = resizedFrom ?? { left, right: block.right, ...(fixedWidth && { fixedWidth }) };
  // A box that was read narrower than that, such as a page number, may keep its width.
  const least = Math.min(narrowest, from.right - from.left);
  const onlyLeft = Math.abs(edges.right - block.right) <= SAME_PLACE;
  const nextLeft = onlyLeft ? Math.min(edges.left, edges.right - least) : edges.left;
  const nextRight = onlyLeft ? edges.right : Math.max(edges.right, edges.left + least);
  const items = block.items.map((item) => shifted(item, nextLeft - left));
  const back = Math.abs(nextLeft - from.left) <= SAME_PLACE && Math.abs(nextRight - from.right) <= SAME_PLACE;
  if (back) return { ...rest, items, right: from.right, ...(from.fixedWidth && { fixedWidth: true }) };
  return { ...rest, items, right: nextRight, fixedWidth: true, resizedFrom: from };
}
