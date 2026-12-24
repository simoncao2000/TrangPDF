import type { PdfRect } from "@pdf-editor/shared";
import type { ItemAlign } from "./block-layout";
import type { PageTextObject } from "./page-text";
import type { TextBlock } from "./text-blocks";

const PAGE_INSET = 12;
const GAP = 2;
const ALIGNED = 2;

/** @param bounds A rectangle in PDF space. @returns Its right edge. */
const endOf = (bounds: PdfRect) => bounds.x + bounds.width;

/**
 * Finds a single line's column without changing the detector's grouping or column widths.
 * @param block The one-line block, including its marker if it has one.
 * @param objects The page's text.
 * @param page The visible PDF page box.
 * @returns The available column and the line's alignment within it.
 */
export function lineClearance(
  block: TextBlock,
  objects: readonly PageTextObject[],
  page: PdfRect,
): { left: number; right: number; align: ItemAlign } {
  const { bounds, lineIds } = block;
  const { x: start, y, height } = bounds;
  const end = endOf(bounds);
  const middle = (start + end) / 2;
  const ids = new Set(lineIds);
  const own = objects.filter(({ id }) => ids.has(id));
  const others = objects.filter(({ id }) => !ids.has(id));
  const pageEnd = endOf(page);
  const leftMargin = Math.max(page.x + PAGE_INSET, Math.min(start, ...others.map(({ bounds }) => bounds.x)));
  const rightMargin = Math.min(
    pageEnd - PAGE_INSET,
    Math.max(end, pageEnd - (leftMargin - page.x), ...others.map(({ bounds }) => endOf(bounds))),
  );
  let left = -Infinity;
  let right = Infinity;
  for (const { bounds: other } of others) {
    if (other.y >= y + height || other.y + other.height <= y) continue;
    if (other.x > start && endOf(other) > end) right = Math.min(right, other.x - GAP);
    if (other.x < start && endOf(other) < end) left = Math.max(left, endOf(other) + GAP);
  }
  for (const { walls } of own) {
    if (walls?.rowRight !== undefined) right = Math.min(right, walls.rowRight - GAP);
    if (walls?.rowLeft !== undefined) left = Math.max(left, walls.rowLeft + GAP);
  }
  const centeredAlone = !others.length && Math.abs(middle - (page.x + pageEnd) / 2) <= ALIGNED;
  const marginLeft = centeredAlone ? page.x + PAGE_INSET : leftMargin;
  const marginRight = centeredAlone ? pageEnd - PAGE_INSET : rightMargin;
  left = Math.min(start, left === -Infinity ? marginLeft : Math.max(page.x, left));
  right = Math.max(end, right === Infinity ? marginRight : Math.min(pageEnd, right));
  if (block.lines[0]?.marker || others.some(({ bounds }) => Math.abs(bounds.x - start) <= ALIGNED)) {
    return { left: start, right, align: "left" };
  }
  // Alone on its right edge, the widest line of a page may just as well be indented.
  const shared = others.some(
    ({ bounds }) => Math.abs(endOf(bounds) - end) <= ALIGNED && Math.abs(bounds.x - start) > ALIGNED,
  );
  if (shared && Math.abs(end - rightMargin) <= ALIGNED) {
    return { left, right: end, align: "right" };
  }
  const center = others.length ? (leftMargin + rightMargin) / 2 : (page.x + pageEnd) / 2;
  if (Math.abs(middle - center) <= ALIGNED) {
    const half = Math.min(middle - left, right - middle);
    return { left: middle - half, right: middle + half, align: "center" };
  }
  return { left: start, right, align: "left" };
}
