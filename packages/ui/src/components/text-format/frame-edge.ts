import { pdfRectToScreen, type PageFrame, type ScreenPoint } from "@pdf-editor/core";
import type { PdfRect } from "@pdf-editor/shared";

/** Padding around page text, in CSS pixels: room to grab the box without touching a letter. */
export const TEXT_OUTLINE_GAP = 4;
/** How far into the text a press still grabs the box. */
const FRAME_EDGE_INNER_TOLERANCE = 1;
/** How far from the text a mouse or pen grabs the box: the padding and a little past the dashed line. */
const FRAME_EDGE_OUTER_BAND = TEXT_OUTLINE_GAP + 4;
/** The same for a finger. */
const TOUCH_FRAME_EDGE_OUTER_BAND = TEXT_OUTLINE_GAP + 8;

/**
 * Tests the band around the text of an open box, on both sides of its dashed outline.
 * @param box The text's viewport bounds.
 * @param point The pointer in viewport coordinates.
 * @param pointerType The active pointer device.
 * @returns Whether dragging here should move the box.
 */
export function onFrameEdge(
  box: Pick<DOMRect, "left" | "right" | "top" | "bottom">,
  point: ScreenPoint,
  pointerType: string,
) {
  const outerBand = pointerType === "touch" ? TOUCH_FRAME_EDGE_OUTER_BAND : FRAME_EDGE_OUTER_BAND;
  const edges = [
    { inside: point.x - box.left, outside: box.left - point.x },
    { inside: box.right - point.x, outside: point.x - box.right },
    { inside: point.y - box.top, outside: box.top - point.y },
    { inside: box.bottom - point.y, outside: point.y - box.bottom },
  ];
  return edges.some(({ inside, outside }) =>
    inside >= 0 ? inside <= FRAME_EDGE_INNER_TOLERANCE : outside >= 0 && outside <= outerBand,
  );
}

export const TEXT_FRAME_CLASS = "fill-none stroke-paper-focus";
export const TEXT_FRAME_DASH = "4 3";

export const TEXT_FRAME_STROKE = 1;
export const TEXT_FRAME_RADIUS = 2;

/** @param bounds The text or range in PDF points. @param frame The page geometry. @returns Its dashed outline. */
export function textFrameRect(bounds: PdfRect, frame: PageFrame): PdfRect {
  const { left, top, width, height } = pdfRectToScreen(bounds, frame);
  return {
    x: left - TEXT_OUTLINE_GAP,
    y: top - TEXT_OUTLINE_GAP,
    width: width + 2 * TEXT_OUTLINE_GAP,
    height: height + 2 * TEXT_OUTLINE_GAP,
  };
}
