import { displayedSize, type ScreenPoint } from "@pdf-editor/core";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { onFrameEdge } from "./frame-edge";
import { insetBox, pointerDelta } from "./frame-move";
import { SnapGuides } from "./SnapGuides";
import {
  snapMove,
  snapThreshold,
  textSnapBoxes,
  type SnapBox,
  type SnapGuideLines,
  type SnapPage,
  type TextSnapTargets,
} from "./snap-guides";

const ZERO = { x: 0, y: 0 };

/** Inset the move outline enough to keep its hit band outside the edited text. */
const FRAME_OUTLINE_INSET = 2;

interface FrameMoveOptions extends TextSnapTargets {
  /** How far the frame extends beyond the text on each side (default: the outline inset). */
  readonly inset?: number;
  /** From the frame's top left to where the first line's pen starts, as far as each is known. */
  readonly origin?: PenOffset | RefObject<PenOffset | undefined>;
  /** Whether the text was typed here, so its own width counts instead of the frame's. */
  readonly typed?: boolean;
}

/** Distances from a frame's top left corner, in screen pixels. */
export interface PenOffset {
  readonly start?: number | undefined;
  readonly baseline?: number | undefined;
}

/**
 * @param line The first line's box in page-local pixels.
 * @param outline The frame's top left corner in page-local pixels.
 * @returns Where the line's pen starts within the frame, as far as it is known.
 */
export function penOffset(line: SnapBox, outline: ScreenPoint): PenOffset {
  return {
    start: line.start === undefined ? undefined : line.start - outline.x,
    baseline: line.baseline === undefined ? undefined : line.baseline - outline.y,
  };
}

/**
 * @param frame The frame around the text.
 * @returns The right edge of its widest typed line in client pixels, or undefined when it is empty.
 */
function typedRight(frame: Element): number | undefined {
  const rights = Array.from(
    frame.querySelectorAll("[data-lexical-text]"),
    /** @param text One styled span. @returns Its right edge. */
    (text) => text.getBoundingClientRect().right,
  );
  return rights.length ? Math.max(...rights) : undefined;
}

/**
 * @param frame The frame at pointer down.
 * @param page The page's top left corner in client pixels, inside its border.
 * @param options The frame's inset, pen offsets and whether its text was typed.
 * @returns The wrapped text's box in page-local pixels.
 */
function draggedBox(frame: Element, page: ScreenPoint, options: FrameMoveOptions): SnapBox {
  const outer = frame.getBoundingClientRect();
  const text = insetBox(outer, options.inset ?? FRAME_OUTLINE_INSET);
  const { origin } = options;
  const { start, baseline } = (origin && "current" in origin ? origin.current : origin) ?? {};
  const right = options.typed ? (typedRight(frame) ?? text.left) : text.right;
  return {
    left: text.left - page.x,
    right: right - page.x,
    top: text.top - page.y,
    bottom: text.bottom - page.y,
    ...(start === undefined ? {} : { start: outer.left - page.x + start }),
    ...(baseline === undefined ? {} : { baseline: outer.top - page.y + baseline }),
  };
}

/**
 * @param options The page's text targets, text inset and pen offsets.
 * @returns A marker for the outline, its live translation, and its translation at commit time.
 */
export function useFrameMove(options: FrameMoveOptions) {
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });
  const lastGuides = useRef<SnapGuideLines>({});
  const marker = useRef<HTMLSpanElement>(null);
  const offsetRef = useRef(ZERO);
  const [offset, setOffset] = useState(ZERO);
  const [snap, setSnap] = useState<{ host: Element; guides: SnapGuideLines } | null>(null);

  useLayoutEffect(() => {
    const frame = marker.current?.parentElement;
    const page = frame?.closest("[data-page]");
    if (!frame || !page) return;
    let drag:
      | {
          id: number;
          start: typeof ZERO;
          initial: typeof ZERO;
          box: SnapBox;
          page: SnapPage;
          targets: readonly SnapBox[];
        }
      | undefined;
    let hover: HTMLElement | SVGElement | undefined;
    let previousCursor = "";

    /** @returns Nothing. */
    function restoreCursor() {
      if (hover) hover.style.cursor = previousCursor;
      hover = undefined;
    }

    /** @param next The translated screen position. @returns Nothing. */
    function update(next: typeof ZERO) {
      offsetRef.current = next;
      setOffset(next);
    }

    /** @param event The pointer over or near the frame. @returns Whether the outline accepts the press. */
    function edge(event: PointerEvent) {
      const target = event.target;
      if (
        !(target instanceof Element) ||
        !page?.contains(target) ||
        target.closest("button, input, [data-text-style-controls]")
      )
        return false;
      const box = marker.current?.getBoundingClientRect();
      return !!box && onFrameEdge(box, { x: event.clientX, y: event.clientY }, event.pointerType);
    }

    /** @param event The primary pointer press. @returns Nothing. */
    function down(event: PointerEvent) {
      if (drag || event.button || !frame || !page || !edge(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const pageBox = page.getBoundingClientRect();
      // The page's text is placed inside its border.
      const corner = { x: pageBox.left + page.clientLeft, y: pageBox.top + page.clientTop };
      drag = {
        id: event.pointerId,
        start: { x: event.clientX, y: event.clientY },
        initial: offsetRef.current,
        box: draggedBox(frame, corner, latest.current),
        page: displayedSize(latest.current.frame),
        targets: textSnapBoxes(latest.current),
      };
      frame.setPointerCapture(event.pointerId);
    }

    /** @param guides The guides to show; state only changes when a guide actually moves. @returns Nothing. */
    function showGuides(guides: SnapGuideLines) {
      if (guides.x === lastGuides.current.x && guides.y === lastGuides.current.y) return;
      lastGuides.current = guides;
      setSnap(page && (guides.x !== undefined || guides.y !== undefined) ? { host: page, guides } : null);
    }

    /** @param event The hovering or captured pointer. @returns Nothing. */
    function move(event: PointerEvent) {
      if (drag) {
        if (drag.id !== event.pointerId) return;
        const { start, initial, box, page: size, targets } = drag;
        const result = snapMove({
          box,
          delta: pointerDelta(start, { x: event.clientX, y: event.clientY }),
          targets,
          page: size,
          threshold: snapThreshold(event.pointerType),
          disabled: event.altKey,
        });
        update({ x: initial.x + result.offset.x, y: initial.y + result.offset.y });
        showGuides(result.guides);
        event.stopPropagation();
        return;
      }
      restoreCursor();
      if (!edge(event) || !(event.target instanceof HTMLElement || event.target instanceof SVGElement)) return;
      hover = event.target;
      previousCursor = hover.style.cursor;
      hover.style.cursor = "move";
    }

    /** @param event The completed or cancelled pointer. @returns Nothing. */
    function end(event: PointerEvent) {
      if (!drag || drag.id !== event.pointerId) return;
      if (event.type === "pointercancel") update(drag.initial);
      showGuides({});
      drag = undefined;
      restoreCursor();
    }

    /** @param event The keyboard event during capture. @returns Nothing. */
    function escape(event: KeyboardEvent) {
      if (!drag || event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      update(drag.initial);
      showGuides({});
      if (frame?.hasPointerCapture(drag.id)) frame.releasePointerCapture(drag.id);
      drag = undefined;
      restoreCursor();
    }

    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", end, true);
    window.addEventListener("pointercancel", end, true);
    window.addEventListener("lostpointercapture", end, true);
    window.addEventListener("keydown", escape, true);
    return () => {
      restoreCursor();
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", end, true);
      window.removeEventListener("pointercancel", end, true);
      window.removeEventListener("lostpointercapture", end, true);
      window.removeEventListener("keydown", escape, true);
    };
  }, []);
  const edges = (
    <>
      <span
        ref={marker}
        aria-hidden="true"
        className="pointer-events-none absolute"
        style={{ inset: FRAME_OUTLINE_INSET }}
      />
      {snap && createPortal(<SnapGuides guides={snap.guides} />, snap.host)}
    </>
  );
  return { offset, offsetRef, edges };
}
