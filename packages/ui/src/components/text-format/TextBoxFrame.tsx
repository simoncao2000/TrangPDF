import type { ScreenPoint } from "@pdf-editor/core";
import type { CSSProperties, KeyboardEvent, Ref } from "react";
import {
  TEXT_FRAME_CLASS,
  TEXT_FRAME_DASH,
  TEXT_FRAME_RADIUS,
  TEXT_FRAME_STROKE,
  TEXT_OUTLINE_GAP,
} from "./frame-edge";

/** What can be grabbed on a text box: the grip moves it, a side handle resizes it. */
export type TextBoxControl = "move" | "left" | "right";

/** Side length of a square resize handle, in CSS pixels. */
const HANDLE_SIZE = 9;
const MARK_OUT = HANDLE_SIZE / 2 - TEXT_OUTLINE_GAP;

/** Arrow keys move or resize this far, in screen pixels (Shift: ten times). */
const STEP = 1;
const FAR_STEP = 10;

const ARROWS: Record<string, ScreenPoint> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

/**
 * The side handles. Their marks sit out from the line by what the outline's gap does not give, and their targets start
 * beyond the border, so that dragging the border itself still moves the box.
 */
const SIDES = [
  { side: "left", anchor: "left-0", button: "right-0.5", mark: -MARK_OUT },
  { side: "right", anchor: "left-full", button: "left-0.5", mark: MARK_OUT },
] as const;

const BUTTON = "pointer-events-auto absolute touch-none rounded-xs outline-none focus-visible:ring-2 ring-focus";

/**
 * The square that marks a resize handle, shared by every frame that has one.
 * @param props Its centre, and its cursor and pointer handling.
 * @returns An SVG square.
 */
export function HandleMark({ x, y, ...rest }: { x: number; y: number } & React.SVGProps<SVGRectElement>) {
  return (
    <rect
      {...rest}
      x={x - HANDLE_SIZE / 2}
      y={y - HANDLE_SIZE / 2}
      width={HANDLE_SIZE}
      height={HANDLE_SIZE}
      rx={2}
      className={`fill-paper stroke-paper-focus ${rest.className ?? ""}`}
      strokeWidth={1.5}
    />
  );
}

/**
 * The paper over the place a box was dragged or resized away from, so its old ink does not show through.
 * @param props How far the box is from there, the size of the place and the paper's colour.
 * @returns The patch.
 */
export function LeftBehind({
  offset,
  width,
  height,
  colour,
}: {
  readonly offset: ScreenPoint;
  readonly width: number;
  readonly height: number;
  readonly colour: string;
}) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute"
      style={{ left: -offset.x, top: -offset.y, width, height, backgroundColor: colour }}
    />
  );
}

interface TextBoxFrameProps {
  /** Where the outline lies in its parent. */
  readonly box: CSSProperties;
  /** How much larger the parent is laid out than it is painted. */
  readonly inflate?: number;
  /** Whether it has side handles. */
  readonly resizable?: boolean;
  readonly ref?: Ref<HTMLDivElement>;
  /** @param control The focused grip or handle. @param by The arrow key's displacement. @returns Nothing. */
  onStep(control: TextBoxControl, by: ScreenPoint): void;
  /** @returns Nothing: Escape on the grip or a handle goes back to the text. */
  onReturn(): void;
}

/**
 * The dashed outline of an open text box, with its move grip and, when it can be resized, a handle on each side. They
 * reach outwards, so they never cover the text.
 * @param props Where the outline lies and what the keyboard does.
 * @returns The frame.
 */
export function TextBoxFrame({ box, inflate = 1, resizable = false, ref, onStep, onReturn }: TextBoxFrameProps) {
  /** @param control The focused one. @returns Its key handler. */
  const keys = (control: TextBoxControl) => (event: KeyboardEvent) => {
    const arrow = ARROWS[event.key];
    if (!arrow && event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (!arrow) return onReturn();
    const far = event.shiftKey ? FAR_STEP : STEP;
    onStep(control, { x: arrow.x * far, y: arrow.y * far });
  };
  const scale = { transform: `scale(${inflate})`, transformOrigin: "0 0" };
  return (
    <div ref={ref} className="pointer-events-none absolute" style={box}>
      <svg aria-hidden="true" className="absolute inset-0 size-full overflow-visible">
        <rect
          data-text-editor-outline=""
          width={box.width ?? "100%"}
          height={box.height ?? "100%"}
          className={TEXT_FRAME_CLASS}
          rx={TEXT_FRAME_RADIUS}
          strokeWidth={TEXT_FRAME_STROKE * inflate}
          strokeDasharray={TEXT_FRAME_DASH}
        />
      </svg>
      <span className="absolute top-0 left-1/2 size-0" style={scale}>
        <button
          type="button"
          aria-label="Move text box"
          data-text-box-control="move"
          className={`${BUTTON} bottom-0 left-0 h-6 w-8 -translate-x-1/2 cursor-move pointer-coarse:h-8`}
          onKeyDown={keys("move")}
        >
          <span className="absolute bottom-0 left-1/2 h-1 w-6 -translate-x-1/2 translate-y-1/2 rounded-pill bg-paper-focus" />
        </button>
      </span>
      {resizable &&
        SIDES.map(({ side, anchor, button, mark }) => (
          <span key={side} className={`absolute top-1/2 size-0 ${anchor}`} style={scale}>
            <svg aria-hidden="true" className="absolute size-px overflow-visible">
              <HandleMark x={mark} y={0} />
            </svg>
            <button
              type="button"
              aria-label={`Resize text box from the ${side}`}
              data-text-box-control={side}
              className={`${BUTTON} top-0 size-6 -translate-y-1/2 cursor-ew-resize pointer-coarse:size-8 ${button}`}
              onKeyDown={keys(side)}
            />
          </span>
        ))}
    </div>
  );
}
