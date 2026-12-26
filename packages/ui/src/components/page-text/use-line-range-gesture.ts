import type { ScreenPoint } from "@pdf-editor/core";
import { useCallback, useEffect, useEffectEvent, useRef, useState, type PointerEvent, type RefObject } from "react";
import { marqueeIds, rectBetween, spanIds, type readingOrder } from "./line-range";
import type { PaperDrag } from "./use-select-text";

type Press = {
  readonly pointer: number;
  readonly start: ScreenPoint;
  readonly svg: SVGSVGElement;
  readonly target: SVGRectElement;
} & (
  | { readonly kind: "marquee" }
  | { readonly kind: "touch"; readonly anchor: string; readonly timer: ReturnType<typeof setTimeout> }
  | { readonly kind: "range"; readonly anchor: string; readonly ids: readonly string[] }
);

type Lines = ReturnType<typeof readingOrder>;
/** Movement threshold in CSS pixels. */
export const POINTER_GESTURE_SLOP = 6;
/** Touch hold duration in milliseconds. */
const HOLD_MS = 450;

/** @param svg The page overlay. @param event The gesture. @returns Its position relative to the page. */
function pointOf(svg: SVGSVGElement, event: PointerEvent<SVGRectElement>): ScreenPoint {
  const rect = svg.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

/**
 * Tracks an empty-paper marquee or a held touch range.
 * @param svg The page overlay.
 * @param lines Text bounds in reading order.
 * @param select Commits the selected ids.
 * @param active Whether selection gestures are enabled.
 * @returns Gesture handlers, live highlight and the marquee.
 */
export function useLineRangeGesture(
  svg: RefObject<SVGSVGElement | null>,
  lines: Lines,
  select: (ids: readonly string[], minimum?: 1 | 2) => void,
  active: boolean,
) {
  const press = useRef<Press | null>(null);
  const [preview, setPreview] = useState<readonly string[] | null>(null);
  const [marquee, setMarquee] = useState<ReturnType<typeof rectBetween> | null>(null);

  const previewIds = useRef<readonly string[] | null>(null);
  const animation = useRef<number | null>(null);
  const latestPoint = useRef<ScreenPoint | null>(null);
  const marqueeStarted = useRef(false);
  /** A marquee let go before the page's text was read; it selects once the lines are known. */
  const waiting = useRef<ReturnType<typeof rectBetween> | null>(null);

  /** @param ids The highlighted lines. @returns Nothing. */
  const showPreview = useCallback((ids: readonly string[] | null) => {
    const current = previewIds.current;
    if (ids === current || (ids && current?.length === ids.length && ids.every((id, i) => id === current[i]))) return;
    previewIds.current = ids;
    setPreview(ids);
  }, []);

  /** @returns Nothing. */
  const clear = useCallback(() => {
    const current = press.current;
    press.current = null;
    if (current?.kind === "touch") clearTimeout(current.timer);
    if (current?.target.hasPointerCapture(current.pointer)) current.target.releasePointerCapture(current.pointer);
    if (animation.current !== null) cancelAnimationFrame(animation.current);
    animation.current = null;
    latestPoint.current = null;
    marqueeStarted.current = false;
    waiting.current = null;
    showPreview(null);
    setMarquee(null);
  }, [showPreview]);

  useEffect(() => {
    const element = svg.current;
    if (!active || !element) return;
    /** @param event The native touch event. @returns Nothing. */
    const stopRangeScroll = (event: TouchEvent) => {
      if (press.current?.kind === "range" && event.cancelable) event.preventDefault();
    };
    element.addEventListener("touchmove", stopRangeScroll, { passive: false });
    return () => {
      clear();
      element.removeEventListener("touchmove", stopRangeScroll);
    };
  }, [active, clear, svg]);

  /** @param event The empty-page press. @returns Nothing. */
  function startMarquee(event: PointerEvent<SVGRectElement>) {
    const overlay = svg.current;
    if (!overlay || !event.isPrimary || event.button !== 0 || press.current) return;
    waiting.current = null;
    select([]);
    if (event.pointerType === "touch") return;
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    press.current = {
      kind: "marquee",
      pointer: event.pointerId,
      start: pointOf(overlay, event),
      svg: overlay,
      target,
    };
  }

  /** @param drag A drag from empty paper that is already under way. @returns Nothing. */
  function continueMarquee({ pointer, start, last, target, released }: PaperDrag) {
    const overlay = svg.current;
    if (!overlay) return;
    clear();
    if (released) {
      const rect = rectBetween(start, last);
      if (Math.hypot(rect.width, rect.height) >= POINTER_GESTURE_SLOP) waiting.current = rect;
      return;
    }
    press.current = { kind: "marquee", pointer, start, svg: overlay, target };
    latestPoint.current = last;
    updatePreview();
  }

  /** @param event The line press. @param anchor The pressed line id. @returns Nothing. */
  function startTouch(event: PointerEvent<SVGRectElement>, anchor: string) {
    const overlay = svg.current;
    if (!overlay || !event.isPrimary || press.current) return;
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const origin = { pointer: event.pointerId, start: pointOf(overlay, event), svg: overlay, target, anchor };
    /** @returns Nothing. */
    const hold = () => {
      const ids = [anchor];
      press.current = { ...origin, kind: "range", ids };
      showPreview(ids);
    };
    press.current = { ...origin, kind: "touch", timer: setTimeout(hold, HOLD_MS) };
  }

  /** @returns Nothing. */
  function updatePreview() {
    animation.current = null;
    const current = press.current;
    const point = latestPoint.current;
    if (!point || !current || current.kind === "touch") return;
    const rect = rectBetween(current.start, point);
    if (current.kind === "marquee") {
      if (!marqueeStarted.current && Math.hypot(rect.width, rect.height) < POINTER_GESTURE_SLOP) return;
      marqueeStarted.current = true;
      setMarquee(rect);
      showPreview(marqueeIds(lines, rect));
      return;
    }
    const [end] = marqueeIds(lines, rectBetween(point, point));
    if (!end) return;
    const ids = spanIds(lines, current.anchor, end);
    press.current = { ...current, ids };
    showPreview(ids);
  }

  /** Brings a marquee up to date with lines that were read after it began. @returns Nothing. */
  const onLinesRead = useEffectEvent(() => {
    if (!lines.length) return;
    // A frame asked for earlier still knows the old lines.
    if (animation.current !== null) cancelAnimationFrame(animation.current);
    animation.current = null;
    const rect = waiting.current;
    waiting.current = null;
    if (rect) select(marqueeIds(lines, rect));
    else if (press.current?.kind === "marquee") updatePreview();
  });
  useEffect(() => onLinesRead(), [lines]);

  /** @param event The current pointer position. @returns Nothing. */
  function update(event: PointerEvent<SVGRectElement>) {
    const current = press.current;
    if (current?.pointer !== event.pointerId) return;
    const point = pointOf(current.svg, event);
    if (current.kind === "touch") {
      if (Math.hypot(point.x - current.start.x, point.y - current.start.y) >= POINTER_GESTURE_SLOP) clear();
      return;
    }
    latestPoint.current = point;
    if (animation.current === null) animation.current = requestAnimationFrame(updatePreview);
  }

  /** @param event The pointer that was cancelled. @returns Nothing. */
  function cancel(event: PointerEvent<SVGRectElement>) {
    if (press.current?.pointer === event.pointerId) clear();
  }

  /** @param event The released pointer. @returns Whether it was a short touch tap. */
  function release(event: PointerEvent<SVGRectElement>): boolean {
    const current = press.current;
    if (current?.pointer !== event.pointerId) return false;
    const point = pointOf(current.svg, event);
    const rect = rectBetween(current.start, point);
    if (
      current.kind === "marquee" &&
      (marqueeStarted.current || Math.hypot(rect.width, rect.height) >= POINTER_GESTURE_SLOP)
    ) {
      if (!lines.length) {
        clear();
        waiting.current = rect;
        return false;
      }
      select(marqueeIds(lines, rect));
    }
    if (current.kind === "range") {
      const [end] = marqueeIds(lines, rectBetween(point, point));
      const [last] = latestPoint.current
        ? marqueeIds(lines, rectBetween(latestPoint.current, latestPoint.current))
        : [];
      const target = end ?? last;
      const ids = target ? spanIds(lines, current.anchor, target) : current.ids;
      select(ids, ids.length === 1 ? 1 : 2);
    }
    clear();
    return current.kind === "touch" && Math.hypot(rect.width, rect.height) < POINTER_GESTURE_SLOP;
  }

  return { preview, marquee, startTouch, startMarquee, continueMarquee, update, release, cancel, clear };
}
