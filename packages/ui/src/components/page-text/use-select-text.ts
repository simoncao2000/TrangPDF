import { screenToPdf, type PageFrame, type ScreenPoint } from "@pdf-editor/core";
import type { PdfPoint } from "@pdf-editor/shared";
import { useCallback, useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { useEditorServices } from "../../editor/hooks";
import { useTextSelection } from "../../state/text-selection-store";

import { HOLD_TIME, pageHit, SELECT_DISTANCE } from "./page-hit";
import { readingOrder } from "./line-range";
import { selectWord } from "./select-word";

/** A drag that started on empty paper, in page-local pixels. */
export interface PaperDrag {
  readonly pointer: number;
  readonly start: ScreenPoint;
  readonly last: ScreenPoint;
  readonly target: SVGRectElement;
  /** Whether the pointer was let go before the start was known to be empty. */
  readonly released: boolean;
}

interface TextPress {
  readonly pointerId: number;
  readonly from: PdfPoint;
  readonly start: ScreenPoint;
  readonly target: SVGRectElement;
  last: ScreenPoint;
  moved: boolean;
  /** Whether the page is still being asked what is under the start. */
  checking: boolean;
  released: boolean;
}

/**
 * Selecting page text by dragging across it with the Select tool. A press that does not move
 * (a click) selects nothing and clears any selection. A mouse or pen drag from empty paper is handed on instead.
 * @param pageId The page.
 * @param frame How the page is shown.
 * @param active Whether Select is active.
 * @param onPaperDrag Takes over a drag that started on empty paper.
 * @returns Pointer handlers for the page-sized surface under the annotations.
 */
export function useSelectText(
  pageId: string,
  frame: PageFrame,
  active: boolean,
  onPaperDrag: (drag: PaperDrag) => void,
) {
  const { session } = useEditorServices();
  const select = useTextSelection((state) => state.select);
  const drag = useRef<TextPress | null>(null);
  /** Bumped on every read, so an older answer never replaces a newer one. */
  const reads = useRef(0);

  const held = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const keyboardRange = useRef<{ anchor: number; end: number } | null>(null);
  const touchScroll = useRef<AbortController | null>(null);
  /** Invalidates pending reads and ends the gesture. @returns Nothing. */
  const cancel = useCallback(() => {
    clearTimeout(timer.current);
    touchScroll.current?.abort();
    reads.current++;
    drag.current = null;
    keyboardRange.current = null;
  }, []);
  useEffect(() => cancel, [active, pageId, frame, cancel]);

  /** @param event The touch motion. @returns Nothing. */
  const stopHeldScroll = (event: TouchEvent) => {
    if (held.current && drag.current && event.touches.length === 1 && event.cancelable) event.preventDefault();
  };

  /** @param event The pointer event. @returns Its page position. */
  const pointOf = (event: PointerEvent<Element>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };

  /** @param from The start. @param to The end point. @param settled Whether the gesture ended. @returns Nothing. */
  const read = (from: PdfPoint, to: PdfPoint, settled: boolean) => {
    const read = ++reads.current;
    void session.textSelection(pageId, from, to).then(
      ({ rects, text }) => {
        if (read !== reads.current) return;
        select(rects.length > 0 ? { pageId, rects, text, settled } : null);
      },
      () => {
        if (read === reads.current) select(null);
      },
    );
  };

  /** @param state The drag that just began. @returns Completion of the choice between a box and a text selection. */
  const checkStart = async (state: TextPress) => {
    state.checking = true;
    const ticket = reads.current;
    const hit = await pageHit(session, pageId, state.from).catch(() => "occupied" as const);
    if (ticket !== reads.current) return;
    state.checking = false;
    if (hit) {
      read(state.from, screenToPdf(state.last, frame), state.released);
      return;
    }
    drag.current = null;
    const { pointerId: pointer, start, last, target, released } = state;
    onPaperDrag({ pointer, start, last, target, released });
  };

  /** @param event The key pressed on the Select surface. @returns Nothing. */
  const onKeyDown = (event: KeyboardEvent<SVGRectElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (!event.shiftKey && useTextSelection.getState().selection?.pageId !== pageId) return;
    event.preventDefault();
    const direction = event.key === "ArrowDown" ? 1 : -1;
    const extend = event.shiftKey;
    const ticket = ++reads.current;
    void session.readTextObjects(pageId).then(
      (objects) => {
        if (ticket !== reads.current || !objects.length) return;
        const byId = new Map(objects.map((line) => [line.id, line]));
        const ordered = readingOrder(objects, frame).flatMap(({ id }) => byId.get(id) ?? []);
        const current = useTextSelection.getState().selection?.pageId === pageId ? keyboardRange.current : null;
        const start = current?.end ?? (direction > 0 ? 0 : ordered.length - 1);
        const end = current || extend ? Math.max(0, Math.min(ordered.length - 1, start + direction)) : start;
        const anchor = extend ? (current?.anchor ?? start) : end;
        const lines = ordered.slice(Math.min(anchor, end), Math.max(anchor, end) + 1);
        keyboardRange.current = { anchor, end };
        select({
          pageId,
          rects: lines.map(({ bounds }) => bounds),
          text: lines.map(({ text }) => text).join("\n"),
          settled: true,
        });
      },
      () => undefined,
    );
  };

  return {
    onKeyDown,
    /** @param event The initial press. @returns Nothing. */
    onPointerDown: (event: PointerEvent<SVGRectElement>) => {
      cancel();
      if (event.button !== 0 || !event.isPrimary) return;
      held.current = false;
      select(null);
      const start = pointOf(event);
      drag.current = {
        pointerId: event.pointerId,
        from: screenToPdf(start, frame),
        start,
        target: event.currentTarget,
        last: start,
        moved: false,
        checking: false,
        released: false,
      };
      if (event.pointerType === "touch") {
        const scrolling = new AbortController();
        touchScroll.current = scrolling;
        event.currentTarget.addEventListener("touchmove", stopHeldScroll, {
          passive: false,
          signal: scrolling.signal,
        });
        const { from } = drag.current;
        const ticket = reads.current;
        /** @returns Completion of the held word selection. */
        const hold = async () => {
          held.current = true;
          const hit = await pageHit(session, pageId, from);
          if (!hit || ticket !== reads.current) return;
          const word =
            hit === "occupied"
              ? await session.textSelection(pageId, from, from)
              : await selectWord(session, pageId, from, hit);
          if (ticket === reads.current && word.rects.length) {
            select({ ...word, pageId, settled: drag.current === null });
          }
        };
        timer.current = setTimeout(() => void hold().catch(() => undefined), HOLD_TIME);
      }
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    /** @param event The pointer motion. @returns Nothing. */
    onPointerMove: (event: PointerEvent<Element>) => {
      const state = drag.current;
      if (state?.pointerId !== event.pointerId) return;
      const point = pointOf(event);
      if (!state.moved && Math.hypot(point.x - state.start.x, point.y - state.start.y) < SELECT_DISTANCE) return;
      clearTimeout(timer.current);
      if (event.pointerType === "touch" && !held.current) {
        cancel();
        return;
      }
      state.last = point;
      const began = !state.moved;
      state.moved = true;
      if (began && event.pointerType !== "touch") void checkStart(state);
      else if (!state.checking) read(state.from, screenToPdf(point, frame), false);
    },
    /** @param event The released pointer. @returns Whether the gesture selected text. */
    onPointerUp: (event: PointerEvent<Element>) => {
      const state = drag.current;
      if (state?.pointerId !== event.pointerId) return;
      clearTimeout(timer.current);
      touchScroll.current?.abort();
      if (state.checking) {
        state.last = pointOf(event);
        state.released = true;
      } else if (state.moved) read(state.from, screenToPdf(pointOf(event), frame), true);
      else if (held.current) {
        const { selection } = useTextSelection.getState();
        if (selection?.pageId === pageId) select({ ...selection, settled: true });
      }
      drag.current = null;
      return state.moved || held.current;
    },
    /** @returns Nothing. */
    onPointerCancel: () => {
      cancel();
      const { selection } = useTextSelection.getState();
      if (selection?.pageId === pageId && !selection.settled) select(null);
    },
  };
}
