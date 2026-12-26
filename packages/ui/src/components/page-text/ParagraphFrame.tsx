import type { PdfRect } from "@pdf-editor/shared";
import type { PageFrame } from "@pdf-editor/core";
import { memo, useEffect, useRef, type ComponentProps } from "react";
import {
  TEXT_FRAME_DASH,
  TEXT_FRAME_RADIUS,
  TEXT_FRAME_STROKE,
  textFrameRect,
  textOutlineRect,
} from "../text-format/frame-edge";

import { activateLine } from "./page-hit";

/** Longest text in a frame's accessible name. */
const LABEL_LENGTH = 60;

interface ParagraphFrameProps extends Omit<
  ComponentProps<"rect">,
  "x" | "y" | "width" | "height" | "aria-label" | "role" | "tabIndex"
> {
  readonly bounds: PdfRect;
  readonly rangeId?: string;
  readonly withinRange?: boolean;
  /** The frame's text, with selected lines joined by a space. */
  readonly text: string;
  readonly frame: PageFrame;
  /** Hides the frame while one of its lines is edited or dragged, and until that change is read back. */
  readonly hidden?: boolean;
  readonly selected?: boolean;
  readonly onActivate?: () => void;
}

/**
 * The dashed outline around a line or range in Edit text mode.
 * @param props The bounds, text, the page frame and the pointer and key handlers.
 * @returns A focusable SVG rectangle.
 */
export const ParagraphFrame = memo(function ParagraphFrame({
  bounds,
  rangeId,
  withinRange,
  text,
  frame,
  hidden,
  selected,
  className,
  onActivate,
  ...handlers
}: ParagraphFrameProps) {
  const range = rangeId !== undefined;
  const edge = useRef<SVGRectElement>(null);
  useEffect(() => {
    const target = edge.current;
    if (!target) return;
    /** @param event The touch drag on the range border. @returns Nothing. */
    function preventScroll(event: TouchEvent) {
      if (event.touches.length === 1 && event.cancelable) event.preventDefault();
    }
    target.addEventListener("touchmove", preventScroll, { passive: false });
    return () => target.removeEventListener("touchmove", preventScroll);
  }, [range]);
  return (
    <>
      <rect
        data-annotation=""
        data-text-range={rangeId}
        data-selected={selected ? "" : undefined}
        role="button"
        aria-pressed={selected ?? false}
        tabIndex={hidden || withinRange ? -1 : 0}
        aria-label={range ? "Selected text range" : `Edit text: ${text.slice(0, LABEL_LENGTH)}`}
        aria-description={
          range ? "Press Enter to edit the text, or use the arrow keys to move it" : "Click to edit or drag to move"
        }
        {...textOutlineRect(bounds, frame)}
        rx={TEXT_FRAME_RADIUS}
        pointerEvents={range ? "none" : "visible"}
        className={[
          "transition-[fill,stroke] duration-(--duration-press) outline-none",
          !range && "cursor-[var(--page-cursor,text)] hover:fill-paper-focus/8 active:cursor-grabbing",
          selected && !range ? "fill-paper-focus/8" : "fill-none",
          !withinRange && (selected ? "stroke-paper-focus" : "stroke-paper-focus/35"),
          !withinRange && "hover:stroke-paper-focus focus-visible:stroke-paper-focus",
          hidden && "invisible",
          className,
        ]
          .filter(Boolean)
          .join(" ")}
        strokeWidth={TEXT_FRAME_STROKE}
        strokeDasharray={withinRange ? undefined : TEXT_FRAME_DASH}
        {...handlers}
        onClick={
          /** @param event The click on the SVG button. @returns Nothing. */
          (event) => activateLine(event, onActivate)
        }
      />
      {range && (
        <rect
          ref={edge}
          {...textFrameRect(bounds, frame)}
          {...handlers}
          data-annotation=""
          aria-hidden="true"
          pointerEvents={hidden ? "none" : "stroke"}
          rx={TEXT_FRAME_RADIUS}
          className="cursor-grab touch-none fill-none stroke-transparent active:cursor-grabbing"
          strokeWidth={10}
        />
      )}
    </>
  );
});
