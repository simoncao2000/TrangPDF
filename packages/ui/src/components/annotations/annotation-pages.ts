/** Dropping a dragged annotation: which page is under the pointer, and where on it the annotation lands. */
import {
  moveAnnotation,
  pdfRectToScreen,
  screenToPdf,
  type EditableAnnotation,
  type PageFrame,
  type ScreenPoint,
} from "@pdf-editor/core";
import type { PdfRect } from "@pdf-editor/shared";

/** A page on screen: how it is shown, and its top-left corner in client coordinates. */
export interface PageOnScreen {
  readonly pageId: string;
  readonly frame: PageFrame;
  readonly origin: ScreenPoint;
}

/** The mounted annotation layers and the pages they cover. */
export const annotationPages = new WeakMap<Element, Omit<PageOnScreen, "origin">>();

/**
 * Finds the page under a point. It compares boxes, because a dragged annotation is itself under the pointer.
 * @param point Client coordinates.
 * @returns The page, or `null` between and beside pages.
 */
export function pageAt(point: ScreenPoint): PageOnScreen | null {
  for (const layer of document.querySelectorAll("[data-annotation-page]")) {
    const page = annotationPages.get(layer);
    const box = layer.getBoundingClientRect();
    const inside = point.x >= box.left && point.x < box.right && point.y >= box.top && point.y < box.bottom;
    if (page && inside) return { ...page, origin: { x: box.left, y: box.top } };
  }
  return null;
}

/**
 * Carries an annotation over to another page, its middle at the same place on screen.
 * @param annotation The annotation, in its own page's coordinates (it may lie outside that page).
 * @param from Its own page.
 * @param to The page it is dropped on.
 * @returns The annotation in the other page's coordinates, all of it on the page.
 */
export function landOn(annotation: EditableAnnotation, from: PageOnScreen, to: PageOnScreen): EditableAnnotation {
  const box = pdfRectToScreen(annotation.rect, from.frame);
  const middle = screenToPdf(
    {
      x: from.origin.x + box.left + box.width / 2 - to.origin.x,
      y: from.origin.y + box.top + box.height / 2 - to.origin.y,
    },
    to.frame,
  );
  const { x, y, width, height } = annotation.rect;
  return keepInside(moveAnnotation(annotation, middle.x - x - width / 2, middle.y - y - height / 2), to.frame.cropBox);
}

/**
 * Moves an annotation the least it takes to be inside a page.
 * @param annotation The annotation.
 * @param page The page's visible area, in PDF space.
 * @returns The annotation, moved if any of it was outside.
 */
export function keepInside(annotation: EditableAnnotation, page: PdfRect): EditableAnnotation {
  const { x, y, width, height } = annotation.rect;
  const dx = Math.max(page.x - x, Math.min(0, page.x + page.width - x - width));
  const dy = Math.max(page.y - y, Math.min(0, page.y + page.height - y - height));
  return moveAnnotation(annotation, dx, dy);
}
