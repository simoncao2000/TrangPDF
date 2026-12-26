import { pdfRectToScreen, type PageFrame, type PageTextObject, type ScreenPoint } from "@pdf-editor/core";
import type { PdfRect } from "@pdf-editor/shared";

/** @param a The starting point. @param b The current point. @returns The rectangle between them. */
export function rectBetween(a: ScreenPoint, b: ScreenPoint): PdfRect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

/** @param a The selection box. @param b A line's bounds. @returns Whether the boxes touch. */
function intersects(a: PdfRect, b: PdfRect): boolean {
  return a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;
}

interface ScreenLine {
  readonly id: string;
  readonly bounds: PdfRect;
}

/** @param objects Page text. @param frame Page geometry. @returns Lines in on-screen reading order. */
export function readingOrder(
  objects: readonly Pick<PageTextObject, "id" | "bounds">[],
  frame: PageFrame,
): readonly ScreenLine[] {
  return objects
    .map(({ id, bounds }) => {
      const { left: x, top: y, width, height } = pdfRectToScreen(bounds, frame);
      return { id, bounds: { x, y, width, height } };
    })
    .sort((a, b) => a.bounds.y - b.bounds.y || a.bounds.x - b.bounds.x);
}

/** How much further off in height, in CSS pixels, a line may be and still count as the same row. */
const ROW_SLACK = 3;

/**
 * Finds the line that a press on white space belongs to, as in a word processor.
 * @param lines The lines to choose from, at least one.
 * @param at The press, in page-local pixels.
 * @param frame Page geometry.
 * @returns The line on the nearest row that ends closest before the press, or else the first one after it.
 */
export function lineBeside<T extends Pick<PageTextObject, "id" | "bounds">>(
  lines: readonly [T, ...T[]],
  at: ScreenPoint,
  frame: PageFrame,
): T {
  const near = lines.map((line) => {
    const { left, top, width, height } = pdfRectToScreen(line.bounds, frame);
    const past = Math.max(0, at.x - left - width);
    return { line, rise: Math.max(top - at.y, at.y - top - height, 0), past, before: Math.max(0, left - at.x) };
  });
  const row = Math.min(...near.map(({ rise }) => rise)) + ROW_SLACK;
  return near.filter(({ rise }) => rise <= row).sort((a, b) => a.before - b.before || a.past - b.past)[0]!.line;
}

/** @param lines Ordered screen lines. @param rect The marquee. @returns The ids of every touched line. */
export function marqueeIds(lines: readonly ScreenLine[], rect: PdfRect): readonly string[] {
  return lines.filter(({ bounds }) => intersects(rect, bounds)).map(({ id }) => id);
}

/**
 * @param objects Page text.
 * @param rects The selected portions of the text in PDF coordinates.
 * @param frame Page geometry.
 * @returns The best matching line IDs in on-screen reading order.
 */
export function selectionLineIds(
  objects: readonly PageTextObject[],
  rects: readonly PdfRect[],
  frame: PageFrame,
): readonly string[] {
  const touched = new Set<PageTextObject>();
  for (const rect of rects) {
    let bestOverlap = 0;
    let bestDistance = Infinity;
    let matches: PageTextObject[] = [];
    for (const line of objects) {
      const { bounds } = line;
      if (!intersects(rect, bounds)) continue;
      const width = Math.min(rect.x + rect.width, bounds.x + bounds.width) - Math.max(rect.x, bounds.x);
      const overlap = Math.min(rect.y + rect.height, bounds.y + bounds.height) - Math.max(rect.y, bounds.y);
      if (width <= 0 || width < Math.min(rect.width, bounds.width) / 2 || overlap <= 0) continue;
      const distance = Math.abs(rect.y + rect.height / 2 - bounds.y - bounds.height / 2);
      if (overlap > bestOverlap || (overlap === bestOverlap && distance < bestDistance)) {
        bestOverlap = overlap;
        bestDistance = distance;
        matches = [line];
      } else if (overlap === bestOverlap && distance === bestDistance) {
        matches.push(line);
      }
    }
    if (!matches.length) return [];
    for (const line of matches) touched.add(line);
  }
  return readingOrder([...touched], frame).map(({ id }) => id);
}

/** @param ids Current selection. @param id Pressed line. @returns Selection with the line toggled. */
export function toggleId(ids: readonly string[], id: string): readonly string[] {
  return ids.includes(id) ? ids.filter((selected) => selected !== id) : [...ids, id];
}

/** @param lines Ordered screen lines. @param anchor Starting line. @param end Ending line. @returns The span. */
export function spanIds(lines: readonly ScreenLine[], anchor: string, end: string): readonly string[] {
  const first = lines.findIndex(({ id }) => id === anchor);
  const last = lines.findIndex(({ id }) => id === end);
  return first < 0 || last < 0 ? [] : lines.slice(Math.min(first, last), Math.max(first, last) + 1).map(({ id }) => id);
}

/** @param lines A nonempty set of lines. @returns The union of their PDF bounds. */
export function unionBounds(
  lines: readonly [Pick<PageTextObject, "bounds">, ...Pick<PageTextObject, "bounds">[]],
): PdfRect {
  const left = Math.min(...lines.map(({ bounds }) => bounds.x));
  const bottom = Math.min(...lines.map(({ bounds }) => bounds.y));
  const right = Math.max(...lines.map(({ bounds }) => bounds.x + bounds.width));
  const top = Math.max(...lines.map(({ bounds }) => bounds.y + bounds.height));
  return { x: left, y: bottom, width: right - left, height: top - bottom };
}
