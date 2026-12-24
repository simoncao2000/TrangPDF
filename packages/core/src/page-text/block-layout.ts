/** An editable block of text, and where its lines go once it is written back. */
import type { PdfPoint } from "@pdf-editor/shared";
import { sameRunStyle, type TextRun } from "./page-text";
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
}

/** A paragraph of the block: text that wraps as one flow. */
export interface BlockItem {
  /** The editable text; the list marker is not part of it. */
  readonly runs: readonly TextRun[];
  /** Where the first line's text starts, and every later line's (further right for a hanging indent). */
  readonly firstLeft: number;
  readonly restLeft: number;
  readonly align: ItemAlign;
  /** Fit edits inside a column bounded by neighbouring ink. */
  readonly fitWidth?: true;
  readonly flow?: string;
  /** The distance between this item's own baselines. */
  readonly pitch: number;
  /** The distance from the previous item's last baseline to this item's first (unused for the first item). */
  readonly spacing: number;
  /** The list marker. Without an `id` it shares a fragment with the text, so rewriting that line rewrites it too. */
  readonly marker?: { readonly run: TextRun; readonly x: number; readonly id?: string };
  /** The lines this item was read from; an item the user added has none. */
  readonly source: readonly SourceLine[];
}

/** A block of items sharing one right edge. */
export interface EditableBlock {
  readonly items: readonly BlockItem[];
  /** The right edge of the text column. */
  readonly right: number;
  /** The first item's first baseline. */
  readonly baseline: number;
  /** Set once the block was dragged: every line is then written anew. */
  readonly moved?: boolean;
}

/** One object to write: a run and where its baseline starts. */
export interface PlacedPiece {
  readonly run: TextRun;
  readonly x: number;
  /** The next piece is a word away. */
  readonly spaceAfter: boolean;
}

/** One line to write. */
export interface PlacedLine {
  readonly pieces: readonly PlacedPiece[];
  readonly baseline: number;
  readonly flow?: string | number;
  readonly continuesWord?: true;
}

/** What writing a block changes on the page. */
export interface BlockRewrite {
  readonly write: readonly PlacedLine[];
  /** The original fragments to switch off. */
  readonly hide: readonly string[];
  readonly lastBaseline?: number;
}

/** Extra width, in ems, a line may use before it wraps: the page's box is ink, wrapping uses advances. */
const WRAP_SLACK_EM = 0.15;
/** The gap between words, in ems, when nothing tells it. */
const DEFAULT_SPACE_EM = 0.28;
/** An advance differs from its ink by less than this many ems. */
const ALIGN_SLACK_EM = 0.3;
/** Baselines this close (in points) are the same. */
const SAME_BASELINE = 0.05;

/**
 * @param item An item.
 * @returns Whether it has any text besides blanks.
 */
export function hasText(item: BlockItem): boolean {
  return item.runs.some(({ text }) => text.trim());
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
 * Measures the word gap of the original lines, for faces that draw no space of their own.
 * @param item The item.
 * @param metrics The faces' widths.
 * @returns The usual gap in ems.
 */
function sourceSpace(item: BlockItem, metrics: TextMetrics): number {
  const gaps = item.source.flatMap(({ runs, left, right }) => {
    const words = wordsOf(runs, metrics, 0);
    const blanks = words?.slice(0, -1).reduce((sum, word) => sum + textOf(word.blanks).length, 0) ?? 0;
    if (!words || !blanks) return [];
    const ink = words.reduce((sum, { width }) => sum + width, 0);
    return [(right - left - ink) / blanks / runs[0]!.fontSize];
  });
  const usual = gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
  return usual !== undefined && usual > 0.1 && usual < 1 ? usual : DEFAULT_SPACE_EM;
}

/**
 * Places one line's words. Blanks are written as characters where the face has them and the line is not stretched;
 * otherwise each word is placed by itself, as the original did.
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
    /** @param run Blanks. @returns Whether the word's own object can draw them. */
    const drawable = (run: TextRun) => metrics.space(run) > 0 && sameRunStyle(metrics.face(run), tail);
    const drawn = !stretch && word.blanks.every(drawable);
    for (const [part, { run, width }] of word.parts.entries()) {
      const apart = !last && part === word.parts.length - 1 && !drawn && word.blanks.length > 0;
      pieces.push({ run: metrics.face(run), x, spaceAfter: apart });
      x += width;
    }
    if (last || !word.blanks.length) continue;
    if (drawn) {
      const blank = textOf(word.blanks).replace(/\s/g, " ");
      const end = pieces.at(-1)!;
      pieces[pieces.length - 1] = { ...end, run: { ...end.run, text: end.run.text + blank } };
    }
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
}

/**
 * Wraps an item from the first changed line down; the lines above it keep their original breaks.
 * @param item The item.
 * @param right The right edge of the column.
 * @param metrics The faces' widths.
 * @returns The lines, or null when a face cannot write the text.
 */
function wrapItem(item: BlockItem, right: number, metrics: TextMetrics): WrappedLine[] | null {
  const original = joinLines(
    item.source.map(({ runs }) => runs),
    item.source.map(({ continuesWord }) => continuesWord),
  );
  const shared = sharedStart(original.runs, item.runs);
  const same = shared === textOf(original.runs).length && shared === textOf(item.runs).length;
  if (same && item.source.length)
    return item.source.map((line) => ({ runs: line.runs, same: line, continuesWord: line.continuesWord }));
  // The line the change starts in, and none after it, is wrapped again.
  const kept = Math.max(0, original.starts.filter((start) => start <= shared).length - 1);
  const [, rest] = cutRuns(item.runs, original.starts[kept] ?? 0);
  const words = wordsOf(rest, metrics, sourceSpace(item, metrics));
  if (!words) return null;
  // A line that was set a little tighter than its face must still fit once it is measured by it.
  const tighter = item.source.map((line) => advanceOf(line, metrics) - (line.right - line.left));
  const slack = item.fitWidth ? 0 : WRAP_SLACK_EM * (item.runs[0]?.fontSize ?? 0);
  const edge = right + Math.max(slack, ...tighter);
  const width = edge - item.restLeft;
  const fitted = item.fitWidth ? fitLongWords(words, Math.min(width, edge - item.firstLeft), metrics) : words;
  if (!fitted) return null;
  const wrapped = wrapWords(fitted, kept ? width : edge - item.firstLeft, width).map((line, index) => {
    const source = item.source[kept + index];
    const runs = line.flatMap((word) => [...word.parts.map(({ run }) => run), ...word.blanks]);
    const continuesWord = line.at(-1)?.continuesWord;
    const repeats =
      source && source.continuesWord === continuesWord && lineSignature(source.runs) === lineSignature(runs);
    return { runs, words: line, continuesWord, ...(repeats && { same: source }) };
  });
  return [
    ...item.source.slice(0, kept).map((line) => ({ runs: line.runs, same: line, continuesWord: line.continuesWord })),
    ...wrapped,
  ];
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
 * @returns Its advance, or its ink width when it was set tighter or wider than its face.
 */
function advanceOf(line: SourceLine, metrics: TextMetrics): number {
  const ink = line.right - line.left;
  const words = wordsOf(line.runs, metrics, DEFAULT_SPACE_EM);
  const advance = words?.reduce((sum, { width, gap }, index) => sum + width + (words[index + 1] ? gap : 0), 0) ?? ink;
  return Math.abs(advance - ink) < ALIGN_SLACK_EM * line.runs[0]!.fontSize ? advance : ink;
}

/**
 * Finds where a line starts and how far its gaps stretch.
 * @param item The item.
 * @param line The line's words, and whether it is the item's first and last line.
 * @param right The right edge of the column.
 * @param metrics The faces' widths.
 * @returns The start and the extra width of each gap.
 */
function alignLine(
  item: BlockItem,
  line: { readonly words: readonly Word[]; readonly first: boolean; readonly last: boolean },
  right: number,
  metrics: TextMetrics,
): { start: number; stretch: number } {
  const { words } = line;
  const left = line.first ? item.firstLeft : item.restLeft;
  const width = words.reduce((sum, word, index) => sum + word.width + (index < words.length - 1 ? word.gap : 0), 0);
  const room = right - left - width;
  if (item.align === "center") {
    const [source] = item.source;
    const middle = source && !item.fitWidth ? source.left + advanceOf(source, metrics) / 2 : (left + right) / 2;
    return { start: middle - width / 2, stretch: 0 };
  }
  if (item.align === "right") {
    const [source] = item.source;
    return { start: (source && !item.fitWidth ? source.left + advanceOf(source, metrics) : right) - width, stretch: 0 };
  }
  const gaps = words.slice(0, -1).filter(({ blanks }) => blanks.length).length;
  const stretch = item.align === "justify" && !line.last && gaps ? room / gaps : 0;
  return { start: left, stretch };
}

/**
 * Works out what to write and what to switch off so the page shows the edited block. Lines that come out as they
 * were keep their original objects.
 * @param block The edited block.
 * @param metrics The faces' widths.
 * @returns The changes, or null when a face cannot write the text.
 */
export function layoutBlock(block: EditableBlock, metrics: TextMetrics): BlockRewrite | null {
  const write: PlacedLine[] = [];
  const hide: string[] = [];
  let last: number | undefined;
  for (const [index, item] of block.items.entries()) {
    const first: number = last === undefined ? block.baseline : last - item.spacing;
    const lines = hasText(item) ? wrapItem(item, block.right, metrics) : [];
    if (!lines) return null;
    const baselines = baselinesOf(item, first, lines.length);
    const still = !block.moved && Math.abs((item.source[0]?.baseline ?? first) - first) <= SAME_BASELINE;
    const newFlow = item.fitWidth && !item.flow && lines.length > 1;
    const kept = new Set(still && !newFlow ? lines.flatMap(({ same }) => same ?? []) : []);
    const marked = item.marker && (!still || !item.source.length || !lines.length);
    const rewritten = marked || (item.marker && item.marker.id === undefined && !kept.has(item.source[0]!));
    const flow = item.flow ?? (newFlow ? index : undefined);
    for (const [row, line] of lines.entries()) {
      if (line.same && kept.has(line.same)) continue;
      const words = line.words ?? wordsOf(line.runs, metrics, sourceSpace(item, metrics));
      if (!words) return null;
      const place = { first: row === 0, last: row === lines.length - 1 };
      const { start, stretch } = alignLine(item, { words, ...place }, block.right, metrics);
      const marker =
        rewritten && row === 0
          ? [{ run: metrics.face(withoutOrigin(item.marker!.run)), x: item.marker!.x, spaceAfter: true }]
          : [];
      write.push({
        pieces: [...marker, ...placeWords(words, start, stretch, metrics)],
        baseline: baselines[row]!,
        flow,
        continuesWord: line.continuesWord,
      });
    }
    hide.push(...item.source.filter((line) => !kept.has(line)).flatMap(({ ids }) => ids));
    if (marked && item.marker!.id !== undefined && item.source.length) hide.push(item.marker!.id);
    if (lines.length) last = baselines.at(-1)!;
  }
  return { write, hide, lastBaseline: last };
}

/**
 * Finds an item's baselines: the original ones while it stays in place, evenly spaced ones below and after a move.
 * @param item The item.
 * @param first Its first baseline now.
 * @param count How many lines it has now.
 * @returns One baseline per line.
 */
function baselinesOf(item: BlockItem, first: number, count: number): number[] {
  const shift = first - (item.source[0]?.baseline ?? first);
  const known = item.source.map(({ baseline }) => baseline + shift);
  const base = known.at(-1) ?? first + item.pitch;
  return Array.from({ length: count }, (_, row) => known[row] ?? base - (row - known.length + 1) * item.pitch);
}

/**
 * @param block A block.
 * @param delta How far to move it.
 * @returns The block at its new place.
 */
export function moveBlock(block: EditableBlock, delta: PdfPoint): EditableBlock {
  return {
    ...block,
    right: block.right + delta.x,
    baseline: block.baseline + delta.y,
    moved: true,
    items: block.items.map((item) => ({
      ...item,
      firstLeft: item.firstLeft + delta.x,
      restLeft: item.restLeft + delta.x,
      ...(item.marker && { marker: { ...item.marker, x: item.marker.x + delta.x } }),
      source: item.source.map((line) => ({
        ...line,
        left: line.left + delta.x,
        right: line.right + delta.x,
        baseline: line.baseline + delta.y,
      })),
    })),
  };
}
