/** Where a block's paragraphs and original lines sit inside its editor. */
import type { BlockItem, EditableBlock } from "@pdf-editor/core";
import { KEPT_LINE, LINE_END } from "./block-lexical";

/** Extra room, in ems, before text wraps, as in the written page: its box is ink, while wrapping uses advances. */
const WRAP_SLACK_EM = 0.15;
/** A word gap may shrink by this many ems; beyond it the letters take up the difference. */
const MAX_SQUEEZE_EM = 0.12;

/** How far letters reach below their baseline, in ems. */
const DESCENT_EM = 0.25;

/** The scale of the editor's own layout, which may be painted smaller and turned with the page. */
export interface EditorView {
  /** Layout pixels per point. */
  readonly scale: number;
  /** How much larger the layout is than its painted size. */
  readonly inflate: number;
  readonly rotation: number;
  /** Whether the page fonts have loaded: text is measured again when they do. */
  readonly facesReady: boolean;
  /** For each item, how much wider than on the page the browser's face sets a letter, in points (negated). */
  readonly tracking: Map<BlockItem, number>;
  /** Whether the block was dragged or resized, so the editor draws all of it. */
  readonly redrawn: boolean;
  /** The right edge of the column, in points, against the block's own left edge. */
  readonly right: number;
  /** The user sized the box: it wraps at exactly this width. */
  readonly fixed: boolean;
  /** The user is sizing it now, so no line keeps its place. */
  readonly rewrap: boolean;
  /** A lone line keeps its letters where the page has them by fitting its runs, not its words. */
  readonly lineFit?: {
    readonly inkLeft: number;
    /** @param paragraph The lone line's DOM. @returns Nothing. */
    fit(paragraph: HTMLElement): void;
  };
}

interface LocalRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Measures an element in the unturned layout of another.
 * @param element The element.
 * @param root The element to measure from.
 * @param view The editor's scale and turn.
 * @returns Its box in layout pixels.
 */
export function localRect(
  element: Pick<Element, "getBoundingClientRect">,
  root: Element,
  { inflate, rotation }: Pick<EditorView, "inflate" | "rotation">,
): LocalRect {
  const inner = element.getBoundingClientRect();
  const outer = root.getBoundingClientRect();
  const [left, top] = [inner.left - outer.left, inner.top - outer.top];
  const [right, bottom] = [outer.right - inner.right, outer.bottom - inner.bottom];
  const turn = ((rotation % 360) + 360) % 360;
  const [x, y] =
    turn === 90 ? [top, right] : turn === 180 ? [right, bottom] : turn === 270 ? [bottom, left] : [left, top];
  const [width, height] = turn % 180 ? [inner.height, inner.width] : [inner.width, inner.height];
  return { x: x * inflate, y: y * inflate, width: width * inflate, height: height * inflate };
}

/**
 * @param block The block.
 * @returns The left edge of its text in PDF space, markers aside.
 */
export function blockLeft(block: EditableBlock): number {
  return Math.min(...block.items.flatMap(({ firstLeft, restLeft }) => [firstLeft, restLeft]));
}

/**
 * @param item An item.
 * @param previous The item above it, if any.
 * @returns The space between their line boxes, in points.
 */
function gapAbove(item: BlockItem, previous: BlockItem | undefined): number {
  return previous ? item.spacing - (previous.pitch + item.pitch) / 2 : 0;
}

/**
 * @param items The block's items as they were read.
 * @returns The height of their line boxes, in points.
 */
export function originalHeight(items: readonly BlockItem[]): number {
  return items.reduce(
    (sum, item, index) => sum + gapAbove(item, items[index - 1]) + Math.max(1, item.source.length) * item.pitch,
    0,
  );
}

/** The column an item wraps in. */
interface ItemColumn {
  readonly left: number;
  readonly width: number;
}

/**
 * @param item The item.
 * @param right The right edge of the text column.
 * @param fixed Whether the user sized the box.
 * @returns Where the item's lines start and how wide they may be, in points.
 */
function columnOf(item: BlockItem, right: number, fixed: boolean): ItemColumn {
  const tight = fixed || item.fitWidth || item.align === "justify";
  const slack = tight ? 0 : WRAP_SLACK_EM * (item.runs[0]?.fontSize ?? 0);
  const width = right - item.restLeft + slack;
  if (item.align === "right") return { left: right - width, width };
  const [line] = item.source;
  if (item.align === "center" && line && !item.fitWidth && !fixed)
    return { left: (line.left + line.right - width) / 2, width };
  return { left: item.restLeft, width };
}

/**
 * @param item The item.
 * @param previous The item above it, if any.
 * @param at The block's left and right edges in PDF space, the scale and whether the user sized the box.
 * @returns The CSS of its paragraph.
 */
export function itemStyle(
  item: BlockItem,
  previous: BlockItem | undefined,
  at: { readonly left: number; readonly right: number; readonly scale: number; readonly fixed: boolean },
): string {
  const column = columnOf(item, at.right, at.fixed);
  const indent = item.align === "left" || item.align === "justify" ? item.firstLeft - item.restLeft : 0;
  return [
    `margin: ${gapAbove(item, previous) * at.scale}px 0 0 ${(column.left - at.left) * at.scale}px;`,
    `width: ${column.width * at.scale}px;`,
    `text-indent: ${indent * at.scale}px;`,
    `line-height: ${item.pitch * at.scale}px;`,
    `text-align: ${item.align};`,
    // As the page writer does: in a bounded column a word wider than the column is broken.
    `overflow-wrap: ${at.fixed || item.fitWidth ? "anywhere" : "normal"};`,
  ].join(" ");
}

/**
 * @param element A text element.
 * @returns How many characters it shows.
 */
function lengthOf(element: HTMLElement): number {
  return [...(element.textContent ?? "")].length;
}

/**
 * Spreads or squeezes a line's text to its original width, by its word gaps where they allow it.
 * @param words The line's elements.
 * @param missing The width to add, in layout pixels.
 * @param em The font size in layout pixels.
 * @returns Nothing.
 */
function stretchLine(words: readonly HTMLElement[], missing: number, em: number): void {
  const spaces = words.reduce((sum, { textContent }) => sum + (textContent?.match(/[ \u00a0]/gu)?.length ?? 0), 0);
  const byWords = spaces > 0 && missing / spaces > -MAX_SQUEEZE_EM * em;
  const each =
    missing /
    (byWords
      ? spaces
      : Math.max(
          1,
          words.reduce((sum, element) => sum + lengthOf(element), 0),
        ));
  for (const element of words) element.style[byWords ? "wordSpacing" : "letterSpacing"] = `${each}px`;
}

/**
 * Takes back everything fitting a line set on its elements.
 * @param elements The elements.
 * @returns Nothing.
 */
function release(elements: readonly HTMLElement[]): void {
  for (const { style } of elements) {
    style.wordSpacing = style.letterSpacing = style.left = style.top = style.marginRight = "";
    style.display = style.transform = style.transformOrigin = style.lineHeight = style.marginLeft = "";
  }
}

/**
 * Puts the original lines of a paragraph exactly where the page has them. Only the DOM changes: the editor's own
 * state keeps no measurements, so zooming or a late font can fit the lines again.
 * @param paragraph The paragraph's element.
 * @param item Its item.
 * @param view The editor's scale, turn and column, and what it learned about each item's face.
 * @returns The elements of each line that is still in place, top to bottom.
 */
export function fitOriginalLines(
  paragraph: HTMLElement,
  item: BlockItem,
  view: EditorView,
): (readonly HTMLElement[])[] {
  const { scale } = view;
  const column = columnOf(item, view.right, view.fixed);
  const elements = [...paragraph.querySelectorAll<HTMLElement>("[data-lexical-text]")];
  // Released lines too: the editor only takes back the styles it set itself.
  release(elements);
  // An original line never breaks, until the box is given another width.
  paragraph.toggleAttribute("data-rewrap", view.rewrap);
  showInk(elements, false);
  if (view.rewrap) return [];
  const lines = item.source.flatMap((line, index) => {
    const own = elements.filter(({ style }) => style.getPropertyValue(KEPT_LINE).trim() === String(index));
    const words = own.filter(({ style }) => !style.getPropertyValue(LINE_END));
    return words.length ? [{ line, index, words, end: own.find((element) => !words.includes(element)) }] : [];
  });
  if (view.lineFit) {
    view.lineFit.fit(paragraph);
    // The fit trims the first letter's bearing, so the line is set where the letters start, typed in or not.
    for (const { style } of elements) {
      style.position = "relative";
      style.left = `${(view.lineFit.inkLeft - column.left) * scale}px`;
    }
    if (lines.length) paragraph.style.textAlign = "left";
    else {
      // A fitted run cannot break, so a typed line that outgrew its column flows as ordinary text.
      const width = elements.reduce((sum, element) => sum + localRect(element, paragraph, view).width, 0);
      if (width > column.width * scale) release(elements);
    }
    return lines.map(({ words }) => words);
  }
  const widths = lines.map(({ words }) =>
    words.reduce((sum, element) => sum + localRect(element, paragraph, view).width, 0),
  );
  if (lines.length === item.source.length && item.align !== "justify") {
    const missing = lines.reduce((sum, { line }, at) => sum + (line.right - line.left) * scale - widths[at]!, 0);
    const letters = lines.reduce((sum, { words }) => sum + words.reduce((all, word) => all + lengthOf(word), 0), 0);
    view.tracking.set(item, missing / scale / Math.max(1, letters));
  }
  // A stand-in for a face the browser cannot load runs wider or narrower; new text then wraps as the page will.
  const kept = new Set(lines.flatMap(({ words, end }) => (end ? [...words, end] : words)));
  for (const element of elements) {
    if (!kept.has(element)) element.style.letterSpacing = `${(view.tracking.get(item) ?? 0) * scale}px`;
  }
  for (const [at, { line, index, words, end }] of lines.entries()) {
    const target = (line.right - line.left) * scale;
    stretchLine(words, target - widths[at]!, item.runs[0]!.fontSize * scale);
    if (index === item.source.length - 1) continue;
    // Fill the rest of the line, so the next one starts below it.
    const indent = index === 0 ? item.firstLeft - item.restLeft : 0;
    const rest = Math.max(0, (column.width - indent) * scale - target) + 1;
    if (end) end.style.wordSpacing = `${rest}px`;
    else words.at(-1)!.style.marginRight = `${rest}px`;
  }
  const starts = lines.map(({ words }) => localRect(words[0]!, paragraph, view).x);
  for (const [at, { line, index, words }] of lines.entries()) {
    const drift = item.source[0]!.baseline - index * item.pitch - line.baseline;
    for (const { style } of words) {
      style.position = "relative";
      style.left = `${(line.left - column.left) * scale - starts[at]!}px`;
      style.top = `${drift * scale}px`;
    }
  }
  return lines.map(({ words }) => words);
}

/** A line of a block: its item and its place in it. */
export interface BlockPlace {
  readonly item: number;
  readonly line: number;
}

/**
 * Finds the first line that no longer shows what the page shows.
 * @param block The block as it was read.
 * @param items The items the editor holds now.
 * @param kept How many lines of each are still in place.
 * @returns The line, or null while nothing changed.
 */
export function firstChange(
  block: EditableBlock,
  items: readonly BlockItem[],
  kept: readonly number[],
): BlockPlace | null {
  for (const [item, original] of block.items.entries()) {
    if (items[item] !== original) return { item, line: 0 };
    if (kept[item]! < original.source.length) return { item, line: kept[item]! };
  }
  return items.length > block.items.length ? { item: block.items.length, line: 0 } : null;
}

/**
 * Finds the edge between lines that still show the page's own ink and those drawn by the editor.
 * @param block The block as it was read.
 * @param change The first changed line.
 * @returns The height of the edge in PDF space, or undefined when the block changed from its first line.
 */
export function inkEdge(block: EditableBlock, { item, line }: BlockPlace): number | undefined {
  const above = line ? block.items[item]!.source[line - 1] : block.items[item - 1]?.source.at(-1);
  return above && above.baseline - DESCENT_EM * above.runs[0]!.fontSize;
}

/**
 * Hides the editor's own drawing of a line whose ink is still visible on the page, or shows it again.
 * @param elements The line's elements.
 * @param hidden Whether to hide it.
 * @returns Nothing.
 */
export function showInk(elements: readonly HTMLElement[], hidden: boolean): void {
  for (const { style } of elements) {
    style.setProperty("-webkit-text-fill-color", hidden ? "transparent" : "");
    style.textDecorationColor = hidden ? "transparent" : "";
  }
}
