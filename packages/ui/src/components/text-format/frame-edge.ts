import { pdfRectToScreen, type PageFrame, type ScreenPoint } from "@pdf-editor/core";
import type { PdfRect } from "@pdf-editor/shared";

/** Padding around page text, in CSS pixels: room to grab the box without touching a letter. None is drawn below. */
export const TEXT_OUTLINE_GAP = 4;
/** How far into the text a press still grabs the box. */
const FRAME_EDGE_INNER_TOLERANCE = 1;
/** How far from the text a mouse or pen grabs the box: the padding and a little past it, also below the text. */
const FRAME_EDGE_OUTER_BAND = TEXT_OUTLINE_GAP + 4;
/** The same for a finger. */
const TOUCH_FRAME_EDGE_OUTER_BAND = TEXT_OUTLINE_GAP + 8;

/**
 * Tests the band around the text of an open box, on both sides of its dashed outline.
 * @param box The text's viewport bounds.
 * @param at The pointer in viewport coordinates.
 * @param pointerType The active pointer device.
 * @returns Whether dragging here should move the box.
 */
export function onFrameEdge(
  box: Pick<DOMRect, "left" | "right" | "top" | "bottom">,
  at: ScreenPoint,
  pointerType: string,
): boolean {
  const { left, right, top, bottom } = box;
  const outside = Math.max(left - at.x, at.x - right, top - at.y, at.y - bottom);
  const band = pointerType === "touch" ? TOUCH_FRAME_EDGE_OUTER_BAND : FRAME_EDGE_OUTER_BAND;
  return outside >= -FRAME_EDGE_INNER_TOLERANCE && outside <= band;
}

export const TEXT_FRAME_CLASS = "fill-none stroke-paper-focus";
export const TEXT_FRAME_DASH = "4 3";

export const TEXT_FRAME_STROKE = 1;
export const TEXT_FRAME_RADIUS = 2;

/** @param bounds The text or range in PDF points. @param frame The page geometry. @returns It with its padding. */
export function textFrameRect(bounds: PdfRect, frame: PageFrame): PdfRect {
  const { left, top, width, height } = pdfRectToScreen(bounds, frame);
  return {
    x: left - TEXT_OUTLINE_GAP,
    y: top - TEXT_OUTLINE_GAP,
    width: width + 2 * TEXT_OUTLINE_GAP,
    height: height + 2 * TEXT_OUTLINE_GAP,
  };
}

/** @param bounds The text or range in PDF points. @param frame The page geometry. @returns Its dashed outline. */
export function textOutlineRect(bounds: PdfRect, frame: PageFrame): PdfRect {
  const rect = textFrameRect(bounds, frame);
  return { ...rect, height: rect.height - TEXT_OUTLINE_GAP };
}
