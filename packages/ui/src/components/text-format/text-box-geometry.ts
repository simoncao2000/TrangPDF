/** The open text box's geometry, in the editor's own unturned layout. */
import type { PageFrame } from "@pdf-editor/core";
import type { PdfRect } from "@pdf-editor/shared";

/** The box's two sides, along the text's own direction. */
export interface Edges {
  readonly left: number;
  readonly right: number;
}

/** A rectangle by its sides. */
export interface Sides extends Edges {
  readonly top: number;
  readonly bottom: number;
}

/** A rectangle by its corner and size. */
export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** What the drawn text takes up, and the largest letters in it. */
export interface TextExtent extends Sides {
  readonly size: number;
}

/** How the text changed since the editor opened: each side's displacement, and how much smaller the letters got. */
export interface Growth extends Sides {
  /** 1 while no letters are smaller than the largest were at the start. */
  readonly shrink: number;
}

export const NO_GROWTH: Growth = { left: 0, top: 0, right: 0, bottom: 0, shrink: 1 };

/**
 * @param bounds The text as it opened, in page points.
 * @param page The page geometry.
 * @param scale Layout pixels per point.
 * @param gap How far the outline lies outside the text, in layout pixels.
 * @returns The visible page, measured from the opened outline's corner.
 */
export function pageSides(bounds: PdfRect, page: Pick<PageFrame, "cropBox">, scale: number, gap: number): Sides {
  const { cropBox } = page;
  const top = bounds.y + bounds.height;
  return {
    left: (cropBox.x - bounds.x) * scale + gap,
    top: (top - cropBox.y - cropBox.height) * scale + gap,
    right: (cropBox.x + cropBox.width - bounds.x) * scale + gap,
    bottom: (top - cropBox.y) * scale + gap,
  };
}

/** Positions this close (in points) are the same. */
const SAME_EDGE = 0.05;

/**
 * @param first The text when the editor opened.
 * @param now The text now.
 * @returns What changed.
 */
export function textGrowth(first: TextExtent, now: TextExtent): Growth {
  return {
    left: now.left - first.left,
    top: now.top - first.top,
    right: now.right - first.right,
    bottom: now.bottom - first.bottom,
    shrink: first.size ? Math.min(1, now.size / first.size) : 1,
  };
}

/**
 * @param sides The rectangle.
 * @param by Layout pixels per unit of it.
 * @returns The growth in another unit.
 */
export function scaleGrowth(sides: Growth, by: number): Growth {
  const { left, top, right, bottom, shrink } = sides;
  return { left: left * by, top: top * by, right: right * by, bottom: bottom * by, shrink };
}

/**
 * Places the outline around the text. A box nobody sized follows the text but never gets narrower than it opened,
 * unless the letters got smaller; a sized box keeps the width it was given. The height always follows the text, and
 * the box never leaves the page.
 * @param opened The box when the editor opened, its corner at the origin.
 * @param growth How the text changed since.
 * @param within The page, and the column of a box the user sized.
 * @returns The outline.
 */
export function textBoxRect(
  opened: { readonly width: number; readonly height: number },
  growth: Growth,
  within: { readonly page: Sides; readonly column?: Edges | undefined },
): Rect {
  const { page, column } = within;
  const left = column?.left ?? Math.max(page.left, Math.min(0, growth.left));
  const hugged = Math.max(opened.width * growth.shrink, opened.width + growth.right);
  // A box that opened past the page's edge keeps its own size there.
  const right = column?.right ?? Math.min(Math.max(page.right, opened.width), hugged);
  const top = Math.max(Math.min(page.top, 0), growth.top);
  const bottom = Math.min(Math.max(page.bottom, opened.height), opened.height + growth.bottom);
  return { left, top, width: right - left, height: Math.max(1, bottom - top) };
}

/**
 * @param a One box.
 * @param b Another.
 * @returns Whether their sides are at the same places.
 */
export function sameEdges(a: Edges, b: Edges): boolean {
  return Math.abs(a.left - b.left) <= SAME_EDGE && Math.abs(a.right - b.right) <= SAME_EDGE;
}
