/** Where a block's paragraphs and original lines sit inside its editor. */
import { fitKey, type BlockItem, type EditableBlock, type ItemFit, type TextRun } from "@pdf-editor/core";
import { blankWidth, fontOf } from "../text-format/text-ink";
import { LETTER_SPACING, SOURCE_RUN, type RunStyle } from "../text-format/text-runs";
import { KEPT_LINE, LINE_END } from "./block-lexical";

/** Covers the rounding between the browser's widths and the page writer's when text wraps, in points. */
const ROUNDING = 0.05;
/** A word gap may shrink by this many ems; beyond it the letters take up the difference. */
const MAX_SQUEEZE_EM = 0.12;

/** How the page writer sets an item's text, and what the browser must add to do the same. */
export interface DraftFit extends ItemFit {
  /** For each style, how much wider the page writer sets a letter than the browser does, in ems; once measured. */
  readonly tracking?: Readonly<Record<string, number>>;
}

/** The scale of the editor's own layout, which may be painted smaller and turned with the page. */
export interface EditorView {
  /** Layout pixels per point. */
  readonly scale: number;
  /** How much larger the layout is than its painted size. */
  readonly inflate: number;
  readonly rotation: number;
  /** Whether the page fonts and the page writer's numbers are there: text is measured again when they are. */
  readonly ready: boolean;
  readonly fits: Map<BlockItem, DraftFit>;
  /** The runs the editor was seeded with. */
  readonly source: readonly TextRun[];
  /** The style of text that names none. */
  readonly defaults: RunStyle;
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

export interface LocalRect {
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

/** Where the line boxes of an item are, top and bottom, in any one unit. */
interface PlacedItem {
  readonly item: BlockItem;
  readonly top: number;
  readonly bottom: number;
}

/** Follows a block's items from the first to the last, to tell where the next one's line boxes start. */
export class ItemStack {
  /** The first item of each row that is still there. */
  private readonly heads = new Map<number, PlacedItem>();
  private lowest: PlacedItem | undefined;

  private readonly scale: number;

  /** @param scale The unit the items are placed in, per point. */
  constructor(scale: number) {
    this.scale = scale;
  }

  /** @returns Where the lowest line box so far ends. */
  get bottom(): number {
    return this.lowest?.bottom ?? 0;
  }

  /** @param item An item. @returns Whether it stands beside the first item of its row. */
  isBeside({ row }: BlockItem): boolean {
    return row !== undefined && this.heads.has(row);
  }

  /** @param item The next item. @returns Where its line boxes start. */
  topOf(item: BlockItem): number {
    const head = item.row === undefined ? undefined : this.heads.get(item.row);
    if (head) {
      const below = item.spacing - head.item.spacing + (head.item.pitch - item.pitch) / 2;
      return head.top + below * this.scale;
    }
    const above = this.lowest;
    return above ? above.bottom + (item.spacing - (above.item.pitch + item.pitch) / 2) * this.scale : 0;
  }

  /** @param placed The next item, once it is laid out. @returns Nothing. */
  add(placed: PlacedItem): void {
    const { row } = placed.item;
    const beside = this.isBeside(placed.item);
    if (row !== undefined && !beside) this.heads.set(row, placed);
    // What follows a row stands below the lowest of its items.
    if (!beside || placed.bottom > this.bottom) this.lowest = placed;
  }
}

/**
 * @param items The block's items as they were read.
 * @returns The height of their line boxes, in points.
 */
export function originalHeight(items: readonly BlockItem[]): number {
  const stack = new ItemStack(1);
  for (const item of items) {
    const top = stack.topOf(item);
    stack.add({ item, top, bottom: top + Math.max(1, item.source.length) * item.pitch });
  }
  return stack.bottom;
}

/** The column an item wraps in. */
interface ItemColumn {
  readonly left: number;
  readonly width: number;
}

/**
 * @param item The item.
 * @param view The column's right edge, whether the user sized the box and how the page writer sets the text.
 * @returns Where the item's lines start and how wide they may be, in points.
 */
function columnOf(item: BlockItem, { right, fixed, fits }: Pick<EditorView, "right" | "fixed" | "fits">): ItemColumn {
  const slack = fixed ? 0 : (fits.get(item)?.slack ?? 0);
  const edge = fixed ? right : (item.right ?? right);
  const width = edge - item.restLeft + slack + (item.align === "justify" ? 0 : ROUNDING);
  if (item.align === "right") return { left: edge - width, width };
  const [line] = item.source;
  if (item.align === "center" && line && !item.fitWidth && !fixed)
    return { left: (line.left + line.right - width) / 2, width };
  return { left: item.restLeft, width };
}

/**
 * @param item The item.
 * @param place Where it starts, in layout pixels: below the paragraph above it, or beside another.
 * @param at The block's left edge in PDF space and the editor's view.
 * @param pitch The distance between its lines now, in points.
 * @returns The CSS of its paragraph.
 */
export function itemStyle(
  item: BlockItem,
  place: { readonly gap: number } | { readonly top: number },
  at: Pick<EditorView, "right" | "scale" | "fixed" | "fits"> & { readonly left: number },
  pitch: number,
): string {
  const column = columnOf(item, at);
  const indent = item.align === "left" || item.align === "justify" ? item.firstLeft - item.restLeft : 0;
  return [
    ...("top" in place ? [`position: absolute; top: ${place.top}px; left: 0;`] : []),
    `margin: ${"gap" in place ? place.gap : 0}px 0 0 ${(column.left - at.left) * at.scale}px;`,
    `width: ${column.width * at.scale}px;`,
    `text-indent: ${indent * at.scale}px;`,
    `line-height: ${pitch * at.scale}px;`,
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
  const spaces = words.reduce((sum, element) => sum + blanksIn(element), 0);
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
 * @param element A text element.
 * @returns How many blanks it has.
 */
function blanksIn({ textContent }: HTMLElement): number {
  return textContent?.match(/[ \u00a0]/gu)?.length ?? 0;
}

/**
 * @param element A text element.
 * @param source The runs the editor was seeded with.
 * @returns The key of its style when the page has text in it, and its font size in layout pixels.
 */
function styleOf(element: HTMLElement, source: readonly TextRun[]): { key: string | undefined; em: number } {
  const { fontSize, fontStyle, fontWeight } = getComputedStyle(element);
  const run = source[Number.parseInt(element.style.getPropertyValue(SOURCE_RUN), 10)];
  const same = run && run.bold === Number(fontWeight) > 500 && run.italic === (fontStyle !== "normal");
  return { key: same ? fitKey(run) : undefined, em: Number.parseFloat(fontSize) };
}

/**
 * Compares the original lines with the page writer's own widths.
 * @param lines The elements of every original line, unfitted.
 * @param fit How the page writer sets their item.
 * @param view The editor's view.
 * @returns For each style, how much wider the page writer sets a letter than the browser does, in ems.
 */
function trackingOf(lines: readonly HTMLElement[], fit: ItemFit, view: EditorView): Record<string, number> {
  const drawn: Record<string, { width: number; letters: number }> = {};
  for (const element of lines) {
    const { key, em } = styleOf(element, view.source);
    if (key === undefined) continue;
    const blanks = blanksIn(element);
    const width = localRect(element, element, view).width - blanks * (blankWidth(fontOf(element)) ?? 0);
    const sum = (drawn[key] ??= { width: 0, letters: 0 });
    sum.width += width / em;
    sum.letters += lengthOf(element) - blanks;
  }
  return Object.fromEntries(
    Object.entries(drawn).flatMap(([key, { width, letters }]) => {
      const written = fit.styles[key]?.letters;
      return written && letters ? [[key, (written - width) / letters]] : [];
    }),
  );
}

/**
 * Sets flowing text the way the page writer will write it, so that it looks and wraps the same.
 * @param elements The elements that are on no original line.
 * @param fit How the page writer sets their item, when the page has text to tell it from.
 * @param view The editor's view.
 * @returns Nothing.
 */
function setAsWritten(elements: readonly HTMLElement[], fit: DraftFit | undefined, view: EditorView): void {
  const squeeze = view.fixed ? 0 : (fit?.squeeze ?? 0) * view.scale;
  for (const element of elements) {
    const { key, em } = styleOf(element, view.source);
    const space = (key === undefined ? undefined : fit?.styles[key])?.space ?? fit?.space;
    const spacing = Number(element.style.getPropertyValue(LETTER_SPACING));
    const tracking = ((key === undefined ? undefined : fit?.tracking?.[key]) ?? spacing) * em;
    const blank = blankWidth(fontOf(element));
    const gap = space !== undefined && blank !== undefined ? space * em - blank - tracking : 0;
    element.style.letterSpacing = `${tracking}px`;
    element.style.wordSpacing = `${gap - squeeze}px`;
  }
}

/**
 * Puts the original lines of a paragraph exactly where the page has them. Only the DOM changes: the editor's own
 * state keeps no measurements, so zooming or a late font can fit the lines again.
 * @param paragraph The paragraph's element.
 * @param item Its item.
 * @param view The editor's scale, turn and column, and what it learned about each item's face.
 * @param pitch The distance between its lines now, in points; another one than the page's moves them all.
 * @returns The elements of each line that is still in place, top to bottom.
 */
export function fitOriginalLines(
  paragraph: HTMLElement,
  item: BlockItem,
  view: EditorView,
  pitch: number,
): (readonly HTMLElement[])[] {
  const { scale, fits } = view;
  const column = columnOf(item, view);
  const elements = [...paragraph.querySelectorAll<HTMLElement>("[data-lexical-text]")];
  // Released lines too: the editor only takes back the styles it set itself.
  release(elements);
  // An original line never breaks, until the box is given another width.
  paragraph.toggleAttribute("data-rewrap", view.rewrap);
  showInk(elements, false);
  const lines = item.source.flatMap((line, index) => {
    const own = elements.filter(({ style }) => style.getPropertyValue(KEPT_LINE).trim() === String(index));
    const words = own.filter(({ style }) => !style.getPropertyValue(LINE_END));
    return words.length ? [{ line, index, words, end: own.find((element) => !words.includes(element)) }] : [];
  });
  // The browser must not spread the blanks of a justified line while it is measured.
  const { textAlign } = paragraph.style;
  paragraph.style.textAlign = "left";
  const widths = lines.map(({ words }) =>
    words.reduce((sum, element) => sum + localRect(element, paragraph, view).width, 0),
  );
  const fit = fits.get(item);
  if (fit && view.ready && lines.length && lines.length === item.source.length) {
    const words = lines.flatMap((line) => line.words);
    fits.set(item, { ...fit, tracking: trackingOf(words, fit, view) });
  }
  paragraph.style.textAlign = textAlign;
  if (view.rewrap) {
    setAsWritten(elements, fits.get(item), view);
    return [];
  }
  if (view.lineFit && lines.length) {
    view.lineFit.fit(paragraph);
    // The fit trims the first letter's bearing, so the line is set where the letters start.
    for (const { style } of elements) {
      style.position = "relative";
      style.left = `${(view.lineFit.inkLeft - column.left) * scale}px`;
    }
    paragraph.style.textAlign = "left";
    return lines.map(({ words }) => words);
  }
  const kept = new Set(lines.flatMap(({ words, end }) => (end ? [...words, end] : words)));
  setAsWritten(
    elements.filter((element) => !kept.has(element)),
    fits.get(item),
    view,
  );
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
  const moved = pitch !== item.pitch;
  for (const [at, { line, index, words }] of lines.entries()) {
    const drift = moved ? 0 : item.source[0]!.baseline - index * item.pitch - line.baseline;
    for (const { style } of words) {
      style.position = "relative";
      style.left = `${(line.left - column.left) * scale - starts[at]!}px`;
      style.top = `${drift * scale}px`;
    }
  }
  return moved ? [] : lines.map(({ words }) => words);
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
