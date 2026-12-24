/** Reads a detected block back into items: each paragraph or list item with its own indent, spacing and marker. */
import type { PdfRect } from "@pdf-editor/shared";
import { lineClearance } from "./line-clearance";
import { TEXT_RUN_LINE_HEIGHT, type PageTextObject, type TextRun } from "./page-text";
import type { BlockItem, EditableBlock, ItemAlign, SourceLine } from "./block-layout";
import type { TextBlock, TextBlockLine } from "./text-blocks";
import { baselineOf, BULLET, markerGlyphOf } from "./text-lines-merge";
import { cutRuns, joinLines, mergeRuns, textOf, withoutOrigin } from "./wrap-text";

/** Zero-width characters: they draw nothing, and few faces can write them again. */
const INVISIBLE = /[\u200b\u2060\ufeff]/gu;
/** Fragments of one line further apart than this many ems are separated by a space. */
const FRAGMENT_SPACE_EM = 0.2;
/** Edges this close (in ems) line up. */
const ALIGNED_EM = 0.1;

/** One line of an item, with a marker that is a run of its own taken off. */
interface Row extends SourceLine {
  readonly marker?: BlockItem["marker"];
  readonly em: number;
  /** The x of the line's first object: its marker's, or its text's. */
  readonly start: number;
}

/**
 * @param object A fragment.
 * @returns Its runs without invisible characters, or one run made from its text and style.
 */
function runsOf(object: PageTextObject): readonly TextRun[] {
  if (object.runs?.length) {
    return object.runs.map((run) => ({ ...run, text: run.text.replace(INVISIBLE, "") })).filter(({ text }) => text);
  }
  const fontFamily =
    object.style.family === "serif" ? "Times" : object.style.family === "mono" ? "Courier" : "Helvetica";
  const { text, fontSize, color, style } = object;
  return [{ text, fontFamily, fontSize, color, bold: style.bold, italic: style.italic, underline: false }];
}

/**
 * Takes a list marker off the front of a line when it is a run of its own. A marker written together with the text
 * stays part of it.
 * @param fragments The line's fragments, left to right.
 * @returns The marker and the fragments left; the first may have lost its marker run.
 */
function splitMarker(fragments: readonly PageTextObject[]): {
  readonly marker?: BlockItem["marker"];
  readonly body: readonly PageTextObject[];
} {
  const [head, ...body] = fragments;
  const [first, ...after] = head ? runsOf(head) : [];
  const text = after.findIndex((run) => run.text.trim());
  const others = text < 0 ? [] : after.slice(text);
  const glyph = first && markerGlyphOf(fragments);
  const start = others[0]?.baseline?.x;
  const apart = others.length ? start !== undefined : body.length > 0;
  if (!head || !glyph || !apart || first.text.replace(/[\s\u200b]+/gu, "") !== glyph) return { body: fragments };
  const marker = {
    run: { ...withoutOrigin(first), text: glyph },
    x: first.baseline?.x ?? head.bounds.x,
    // A bullet is only ever drawn again with the font object the file drew it with.
    ...(BULLET.test(glyph) && { copyOf: head.id }),
  };
  if (start === undefined) return { marker: { ...marker, id: head.id }, body };
  const { x, width } = head.bounds;
  const bounds = { ...head.bounds, x: start, width: x + width - start };
  return { marker, body: [{ ...head, runs: others, bounds }, ...body] };
}

/**
 * Reads one line: its fragments joined left to right, with a space where they were set apart.
 * @param line The detected line.
 * @param byId The page's fragments.
 * @returns The line.
 */
function readRow(line: TextBlockLine, byId: ReadonlyMap<string, PageTextObject>): Row {
  const fragments = line.lineIds.flatMap((id) => byId.get(id) ?? []);
  const { marker = undefined, body } = line.marker ? splitMarker(fragments) : { body: fragments };
  const runs: TextRun[] = [];
  let right: number | undefined;
  for (const fragment of body) {
    const { bounds, fontSize } = fragment;
    const all = runsOf(fragment);
    // Blanks at the start only push the text right, which its own position already tells.
    const pieces = runs.length ? all : all.slice(all.findIndex(({ text }) => text.trim()));
    if (!pieces.length) continue;
    const last = runs.at(-1);
    const apart = right !== undefined && bounds.x - right > FRAGMENT_SPACE_EM * fontSize;
    if (last && apart && !/\s$/.test(last.text) && !/^\s/.test(pieces[0]!.text)) {
      runs[runs.length - 1] = { ...last, text: `${last.text} ` };
    }
    runs.push(...pieces);
    right = bounds.x + bounds.width;
  }
  const em = Math.max(...fragments.map(({ fontSize }) => fontSize));
  const [first, ...rest] = runs;
  const indented = !first || /^\s/.test(first.text);
  const text = first ? [{ ...first, text: first.text.trimStart() }, ...rest] : [];
  return {
    ids: body.map(({ id }) => id),
    runs: mergeRuns(text.map(withoutOrigin)),
    left: (first?.textStart ?? (indented ? undefined : first.baseline))?.x ?? body[0]!.bounds.x,
    right: line.bounds.x + line.bounds.width,
    baseline: baselineOf(body[0]!),
    em,
    start: marker?.x ?? (first?.baseline ?? body[0]!.bounds).x,
    continuesWord: body.at(-1)?.continuesWord,
    ...(marker && { marker }),
  };
}

/**
 * @param rows A paragraph's lines.
 * @returns Them, without the blanks after its last letter.
 */
function trimEnd(rows: readonly Row[]): Row[] {
  const last = rows.at(-1)!;
  const [runs] = cutRuns(last.runs, textOf(last.runs).trimEnd().length);
  return [...rows.slice(0, -1), { ...last, runs }];
}

/**
 * Works out how an item's lines line up.
 * @param rows The item's lines.
 * @returns The alignment; left when there is too little to tell.
 */
function alignOf(rows: readonly Row[]): ItemAlign {
  const near = ALIGNED_EM * rows[0]!.em;
  /** @param values Positions. @returns Whether they are all the same. */
  const even = (values: readonly number[]) => Math.max(...values) - Math.min(...values) <= near;
  const lefts = rows.slice(rows.length > 2 ? 1 : 0).map(({ left }) => left);
  if (rows.length < 2) return "left";
  if (even(lefts)) return rows.length > 2 && even(rows.slice(0, -1).map(({ right }) => right)) ? "justify" : "left";
  if (even(rows.map(({ left, right }) => left + right))) return "center";
  return even(rows.map(({ right }) => right)) ? "right" : "left";
}

/**
 * @param values Numbers.
 * @returns The middle one, or undefined for none.
 */
function median(values: readonly number[]): number | undefined {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
}

/**
 * Reads a block of text as editable items.
 * @param block The detected block.
 * @param objects The page's text fragments.
 * @param page The visible page box, to let a lone line use the free space beside it.
 * @returns The items, the column's right edge and the first baseline.
 */
export function editableBlock(block: TextBlock, objects: readonly PageTextObject[], page?: PdfRect): EditableBlock {
  const byId = new Map(objects.map((object) => [object.id, object]));
  const groups: Row[][] = [[]];
  for (const line of block.lines) {
    groups.at(-1)!.push(readRow(line, byId));
    if (line.hardBreakAfter) groups.push([]);
  }
  const paragraphs = groups.filter((rows) => rows.length).map(trimEnd);
  const pitches = paragraphs.map((rows) =>
    median(rows.slice(1).map((row, index) => rows[index]!.baseline - row.baseline)),
  );
  const usual = median(pitches.flatMap((pitch) => pitch ?? []));
  const column = sizedColumn(block, byId, paragraphs);
  const items = paragraphs.map((rows, index): BlockItem => {
    const [head, second] = rows;
    const align = column?.align ?? alignOf(rows);
    const middle = align === "center" || align === "right";
    const edge = middle ? (column?.left ?? Math.min(...rows.map(({ left }) => left))) : undefined;
    const firstLeft = edge ?? head!.left;
    const flow = byId.get(head!.ids[0]!)?.flow;
    return {
      runs: joinLines(
        rows.map(({ runs }) => runs),
        rows.map(({ continuesWord }) => continuesWord),
      ).runs,
      firstLeft,
      // Without a marker to hang from, the later lines of a sized box start at its left edge.
      restLeft: edge ?? second?.left ?? (column && !head!.marker ? column.left : firstLeft),
      ...(flow && { flow, fitWidth: true }),
      align,
      pitch: pitches[index] ?? usual ?? head!.em * TEXT_RUN_LINE_HEIGHT,
      spacing: index ? paragraphs[index - 1]!.at(-1)!.baseline - head!.baseline : 0,
      ...(head!.marker && { marker: head!.marker }),
      source: rows.map(({ ids, runs, left, right, baseline, continuesWord }) => ({
        ids,
        runs,
        left,
        right,
        baseline,
        continuesWord,
      })),
    };
  });
  const baseline = paragraphs[0]![0]!.baseline;
  if (column) return { items, right: column.right, baseline, fixedWidth: true };
  if (!page || block.lines.length !== 1) return { items, right: block.right, baseline };
  const item = items[0]!;
  const { left, right, align } = lineClearance(block, objects, page);
  const placed = align === "left" ? item : { ...item, firstLeft: left, restLeft: left };
  return { items: [{ ...placed, align, fitWidth: true }], right, baseline };
}

/**
 * Finds the box the user sized, placed relative to where its text is now.
 * @param block The detected block.
 * @param byId The page's fragments.
 * @param paragraphs The block's lines.
 * @returns The box's edges and alignment, or undefined for a box nobody sized.
 */
function sizedColumn(
  block: TextBlock,
  byId: ReadonlyMap<string, PageTextObject>,
  paragraphs: readonly (readonly Row[])[],
): { readonly left: number; readonly right: number; readonly align: ItemAlign } | undefined {
  const rows = paragraphs.flat();
  for (const [index, line] of block.lines.entries()) {
    // A bullet that stayed its own object carries none of the box's marks; the text beside it does.
    const wrap = line.lineIds.map((id) => byId.get(id)?.wrap).find(Boolean);
    if (!wrap) continue;
    const left = rows[index]!.start - wrap.inset;
    return { left, right: left + wrap.width, align: wrap.align ?? "left" };
  }
  return undefined;
}

/** Wider than any page: a line edited by itself never wraps. */
const NO_WRAP = 100_000;

/**
 * Makes a line that is edited by itself a block, so its words can be placed one by one.
 * @param object The line.
 * @param runs Its new text.
 * @returns The block.
 */
export function lineAsBlock(object: PageTextObject, runs: readonly TextRun[]): EditableBlock {
  const { id, bounds } = object;
  const line = { lineIds: [id], bounds, hardBreakAfter: true };
  const block = editableBlock({ id, lineIds: [id], bounds, lines: [line], right: bounds.x + NO_WRAP }, [object]);
  return { ...block, items: [{ ...block.items[0]!, runs }] };
}

/**
 * Cuts an item's text where its original lines ended.
 * @param item The item.
 * @returns The text of each original line with the blank that ends it; all text as one line for an added item.
 */
export function itemLines(item: BlockItem): TextRun[][] {
  const lines: TextRun[][] = [];
  let rest: TextRun[] = [...item.runs];
  let from = 0;
  for (const start of joinLines(
    item.source.map(({ runs }) => runs),
    item.source.map(({ continuesWord }) => continuesWord),
  ).starts.slice(1)) {
    const [line, after] = cutRuns(rest, start - from);
    lines.push(line);
    [rest, from] = [after, start];
  }
  return [...lines, rest];
}

/**
 * @param marker A list marker.
 * @returns The marker of the next item: the next number, or the same bullet.
 */
function nextMarker({ run, x, copyOf }: NonNullable<BlockItem["marker"]>): NonNullable<BlockItem["marker"]> {
  // shortcut: items below an inserted one keep their numbers; renumber them once markers are editable.
  const text = run.text.replace(/\d+(?=\D*$)/, (number) => String(Number(number) + 1));
  return { run: { ...run, text }, x, ...(copyOf !== undefined && { copyOf }) };
}

/**
 * Matches the editor's paragraphs to items. A paragraph the editor has had before keeps its item; one that was split
 * off takes the previous paragraph's geometry and marker; paragraphs that are gone drop out.
 * @param known The items by paragraph key from before.
 * @param keys The paragraph keys now, top to bottom.
 * @returns The items by paragraph key now, in order.
 */
export function itemsForKeys(
  known: ReadonlyMap<string, BlockItem>,
  keys: readonly string[],
): ReadonlyMap<string, BlockItem> {
  const spacing = [...known.values()].map((item) => item.spacing).find((value) => value > 0);
  const result = new Map<string, BlockItem>();
  let previous = [...known.values()][0];
  for (const key of keys) {
    const marker = previous?.marker && nextMarker(previous.marker);
    const item =
      known.get(key) ??
      (previous && {
        ...previous,
        runs: [],
        source: [],
        flow: undefined,
        spacing: spacing ?? previous.pitch,
        ...(marker && { marker }),
      });
    if (!item) continue;
    result.set(key, item);
    previous = item;
  }
  return result;
}
