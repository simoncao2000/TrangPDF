import { caretRect } from "../text-format/draft-geometry";

/** Breathing room a line that was covered gets between it and the format strip or screen edge. */
export const REVEAL_MARGIN_PX = 12;

/**
 * Finds how far to scroll the page so a line sits fully inside the visible band. A line that already does stays put,
 * however close to the edge it is.
 * @param line The line's top and bottom in viewport pixels.
 * @param band The visible band's top and bottom in viewport pixels.
 * @returns Pixels to scroll down (positive) or up (negative); zero when already visible.
 */
export function revealDelta(
  line: { readonly top: number; readonly bottom: number },
  band: { readonly top: number; readonly bottom: number },
): number {
  const above = line.top - band.top;
  const below = line.bottom - band.bottom;
  if (below > 0) return Math.min(below + REVEAL_MARGIN_PX, Math.max(above - REVEAL_MARGIN_PX, 0));
  return above < 0 ? above - REVEAL_MARGIN_PX : 0;
}

/** A rectangle in viewport pixels. */
export interface RectLike {
  readonly top: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Finds what covers the bottom of the screen. A format bar that floats beside the text moves along with it, so only
 * one that is docked counts.
 * @param rects Bounding rectangles of every candidate strip.
 * @param bottom The bottom of what the keyboard leaves visible, in viewport pixels.
 * @returns The top of the highest docked one, or undefined when there is none.
 */
export function pickStripTop(rects: readonly RectLike[], bottom: number): number | undefined {
  const tops = rects
    .filter((rect) => rect.width > 0 && rect.height > 0 && rect.top > 0 && rect.bottom >= bottom - 1)
    .map((rect) => rect.top);
  return tops.length ? Math.min(...tops) : undefined;
}

/**
 * Collects rectangles of strips that are rendered and not inside an inert or hidden subtree.
 * @returns Bounding rectangles of the live candidates.
 */
function liveStripRects(): RectLike[] {
  return [...document.querySelectorAll<HTMLElement>("[data-text-style-controls]")]
    .filter((el) => !el.closest("[inert], [hidden], [aria-hidden='true']"))
    .map((el) => el.getBoundingClientRect());
}

/**
 * Finds the nearest ancestor that scrolls vertically.
 * @param element The starting element.
 * @returns The scroll container, or null when the document scrolls.
 */
export function scrollParentOf(element: Element): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

/**
 * Scrolls the page so the line with the caret stays above the format strip and keyboard.
 * @param root The editable text, which may be longer than the screen.
 * @returns Nothing.
 */
export function revealEditedLine(root: HTMLElement): void {
  const viewport = window.visualViewport;
  const line = caretRect(root) ?? root.getBoundingClientRect();
  const bottom = viewport ? viewport.offsetTop + viewport.height : innerHeight;
  const stripTop = pickStripTop(liveStripRects(), bottom) ?? bottom;
  const delta = revealDelta(line, { top: viewport?.offsetTop ?? 0, bottom: Math.min(stripTop, bottom) });
  if (delta) scrollParentOf(root)?.scrollBy({ top: delta });
}
