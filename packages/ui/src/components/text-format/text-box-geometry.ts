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

/** What the drawn text takes up, or how each of its sides moved since the editor opened. */
export type TextExtent = Sides;

export const NO_GROWTH: TextExtent = { left: 0, top: 0, right: 0, bottom: 0 };

/**
 * @param bounds The text as it opened, in page points.
 * @param page The page geometry and how far the text reads turned from upright, counterclockwise.
 * @param scale Layout pixels per point.
 * @param gap How far the outline lies outside the text, in layout pixels.
 * @returns The visible page, measured along the text from the opened outline's corner.
 */
export function pageSides(
  bounds: PdfRect,
  page: Pick<PageFrame, "cropBox"> & { readonly turn?: number },
  scale: number,
  gap: number,
): Sides {
  const { cropBox } = page;
  const quarters = (page.turn ?? 0) / 90;
  // How far the page reaches past the text's right, top, left and bottom, turned to the text's own sides.
  const room = [
    cropBox.x + cropBox.width - bounds.x - bounds.width,
    cropBox.y + cropBox.height - bounds.y - bounds.height,
    bounds.x - cropBox.x,
    bounds.y - cropBox.y,
  ];
  const [right = 0, top = 0, left = 0, bottom = 0] = room.map((_, side) => room[(side + quarters) % 4]! * scale);
  const [width, height] = quarters % 2 ? [bounds.height, bounds.width] : [bounds.width, bounds.height];
  return {
    left: gap - left,
    top: gap - top,
    right: width * scale + right + gap,
    bottom: height * scale + bottom + gap,
  };
}

/** Positions this close (in points) are the same. */
const SAME_EDGE = 0.05;

/**
 * @param first The text when the editor opened.
 * @param now The text now.
 * @returns How far each side moved.
 */
export function textGrowth(first: TextExtent, now: TextExtent): TextExtent {
  return {
    left: now.left - first.left,
    top: now.top - first.top,
    right: now.right - first.right,
    bottom: now.bottom - first.bottom,
  };
}

/**
 * @param sides The rectangle.
 * @param by Layout pixels per unit of it.
 * @returns It in another unit.
 */
export function scaleSides(sides: Sides, by: number): Sides {
  const { left, top, right, bottom } = sides;
  return { left: left * by, top: top * by, right: right * by, bottom: bottom * by };
}

/**
 * Places the outline around the text. A box nobody sized follows the text both ways; a sized box keeps the width it
 * was given. The height always follows the text, and the box never leaves the page.
 * @param opened The box when the editor opened, its corner at the origin.
 * @param growth How the text changed since.
 * @param within The page, and the column of a box the user sized.
 * @returns The outline, never too narrow to hold a caret.
 */
export function textBoxRect(
  opened: { readonly width: number; readonly height: number },
  growth: Sides,
  within: { readonly page: Sides; readonly column?: Edges | undefined },
): Rect {
  const { page, column } = within;
  const left = column?.left ?? Math.max(page.left, growth.left);
  // A box that opened past the page's edge keeps its own size there.
  const right = column?.right ?? Math.min(Math.max(page.right, opened.width), opened.width + growth.right);
  const top = Math.max(Math.min(page.top, 0), growth.top);
  const bottom = Math.min(Math.max(page.bottom, opened.height), opened.height + growth.bottom);
  return { left, top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
}

/**
 * @param box The text with its padding.
 * @param turn How far it is turned on screen, clockwise in degrees.
 * @param gap The padding.
 * @returns It without the padding on the side that is at the bottom on screen.
 */
export function flushBelow({ left, top, width, height }: Rect, turn: number, gap: number): Rect {
  const side = ["bottom", "right", "top", "left"][turn / 90];
  return {
    left: side === "left" ? left + gap : left,
    top: side === "top" ? top + gap : top,
    width: turn % 180 ? width - gap : width,
    height: turn % 180 ? height : height - gap,
  };
}

/**
 * @param a One box.
 * @param b Another.
 * @returns Whether their sides are at the same places.
 */
export function sameEdges(a: Edges, b: Edges): boolean {
  return Math.abs(a.left - b.left) <= SAME_EDGE && Math.abs(a.right - b.right) <= SAME_EDGE;
}
