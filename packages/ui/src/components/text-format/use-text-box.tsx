import { displayedSize, screenDeltaToPdf, type ScreenPoint } from "@pdf-editor/core";
import type { LexicalEditor } from "lexical";
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { localRect } from "../page-text/block-geometry";
import { onFrameEdge, TEXT_OUTLINE_GAP } from "./frame-edge";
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
import { NO_GROWTH, sameEdges, textGrowth, type Edges, type Sides, type TextExtent } from "./text-box-geometry";
import type { TextBoxControl } from "./TextBoxFrame";

const ZERO = { x: 0, y: 0 };

/** How the side handles change a box. Edges are in page points. */
export interface BoxResize {
  /** @returns The edges the outline shows now. */
  shown(): Edges;
  /** @param from The edges before. @param side The one that moved. @param dx How far. @returns The new edges. */
  apply(from: Edges, side: keyof Edges, dx: number): Edges;
}

interface TextBoxOptions extends TextSnapTargets {
  /** Only boxes that can be written again at another width have it. */
  readonly resize?: BoxResize;
  /** From the text's top left to where the first line's pen starts, as far as each is known. */
  readonly origin?: PenOffset | RefObject<PenOffset | undefined>;
  /** Whether the text was typed here, so its own width counts instead of the frame's. */
  readonly typed?: boolean;
}

/** Distances from the text's top left corner, in screen pixels. */
export interface PenOffset {
  readonly start?: number | undefined;
  readonly baseline?: number | undefined;
}

/**
 * @param line The first line's box in page-local pixels.
 * @param corner The text's top left corner in page-local pixels.
 * @returns Where the line's pen starts within the frame, as far as it is known.
 */
export function penOffset(line: SnapBox, corner: ScreenPoint): PenOffset {
  return {
    start: line.start === undefined ? undefined : line.start - corner.x,
    baseline: line.baseline === undefined ? undefined : line.baseline - corner.y,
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
 * @param outline The box's outline.
 * @returns The box of the text it wraps, in client pixels.
 */
function textBoxOf(outline: Element) {
  return insetBox(outline.getBoundingClientRect(), TEXT_OUTLINE_GAP);
}

/**
 * @param outline The box's outline at pointer down.
 * @param page The page's top left corner in client pixels, inside its border.
 * @param options The pen offsets and whether the text was typed.
 * @returns The wrapped text's box in page-local pixels.
 */
function draggedBox(outline: Element, page: ScreenPoint, options: TextBoxOptions): SnapBox {
  const text = textBoxOf(outline);
  const { origin } = options;
  const { start, baseline } = (origin && "current" in origin ? origin.current : origin) ?? {};
  const right = options.typed ? (typedRight(outline.parentElement!) ?? text.left) : text.right;
  return {
    left: text.left - page.x,
    right: right - page.x,
    top: text.top - page.y,
    bottom: text.bottom - page.y,
    ...(start === undefined ? {} : { start: text.left - page.x + start }),
    ...(baseline === undefined ? {} : { baseline: text.top - page.y + baseline }),
  };
}

/**
 * Owns what the user does to an open text box: how far it is moved and, for one that can be resized, the column it was
 * given. It is moved by its border or grip and resized by its side handles, by pointer or keyboard.
 * @param options The page's text targets, pen offsets and how the box is resized.
 * @returns The outline's ref, the move and column, the keyboard step and the snap guides.
 */
export function useTextBox(options: TextBoxOptions) {
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });
  const lastGuides = useRef<SnapGuideLines>({});
  const outlineRef = useRef<HTMLDivElement>(null);
  const offsetRef = useRef(ZERO);
  const [offset, setOffset] = useState(ZERO);
  const columnRef = useRef<Edges | null>(null);
  const [column, setColumn] = useState<Edges | null>(null);
  /** The edges before the first resize: going back to them is no resize. */
  const home = useRef<Edges | null>(null);
  const [snap, setSnap] = useState<{ host: Element; guides: SnapGuideLines } | null>(null);

  /** @param next The translated screen position. @returns Nothing. */
  const moveTo = useCallback((next: typeof ZERO) => {
    offsetRef.current = next;
    setOffset(next);
  }, []);

  /** @param next The column the box has now, or null for its own. @returns Nothing. */
  const columnTo = useCallback((next: Edges | null) => {
    columnRef.current = next;
    setColumn(next);
  }, []);

  /**
   * @param from The edges before.
   * @param side The handle that moved.
   * @param by Its displacement on screen.
   * @returns Nothing.
   */
  const resizeBy = useCallback(
    (from: Edges, side: keyof Edges, by: ScreenPoint) => {
      const { resize, frame } = latest.current;
      // A turned page turns the text's own direction with it.
      const { x } = screenDeltaToPdf(by, frame);
      if (!resize || !x) return;
      home.current ??= from;
      const next = resize.apply(from, side, x);
      columnTo(sameEdges(next, home.current) ? null : next);
    },
    [columnTo],
  );

  /** @param control The focused grip or handle. @param by The arrow key's displacement on screen. @returns Nothing. */
  const step = useCallback(
    (control: TextBoxControl, by: ScreenPoint) => {
      if (control === "move") moveTo({ x: offsetRef.current.x + by.x, y: offsetRef.current.y + by.y });
      else if (latest.current.resize) resizeBy(columnRef.current ?? latest.current.resize.shown(), control, by);
    },
    [moveTo, resizeBy],
  );

  useLayoutEffect(() => {
    const outline = outlineRef.current;
    const frame = outline?.parentElement;
    const page = frame?.closest("[data-page]");
    if (!outline || !frame || !page) return;
    type Drag = { id: number; start: typeof ZERO } & (
      | { control: "move"; initial: typeof ZERO; box: SnapBox; page: SnapPage; targets: readonly SnapBox[] }
      | { control: keyof Edges; initial: Edges | null; from: Edges }
    );
    let drag: Drag | undefined;
    let hover: HTMLElement | SVGElement | undefined;
    let previousCursor = "";

    /** @returns Nothing. */
    function restoreCursor() {
      if (hover) hover.style.cursor = previousCursor;
      hover = undefined;
    }

    /** @param element What the pointer is on. @param cursor The cursor it gets meanwhile. @returns Nothing. */
    function showCursor(element: EventTarget | null, cursor: string) {
      restoreCursor();
      if (!(element instanceof HTMLElement || element instanceof SVGElement)) return;
      hover = element;
      previousCursor = hover.style.cursor;
      hover.style.cursor = cursor;
    }

    /** @param event A pointer event. @returns The grip or handle of this box it is on. */
    function controlOf(event: PointerEvent) {
      const button = event.target instanceof Element && event.target.closest("[data-text-box-control]");
      if (!button || !outline?.contains(button)) return undefined;
      return button.getAttribute("data-text-box-control") as TextBoxControl;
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
      return onFrameEdge(textBoxOf(outline!), { x: event.clientX, y: event.clientY }, event.pointerType);
    }

    /** @param event The primary pointer press. @returns Nothing. */
    function down(event: PointerEvent) {
      if (drag || event.button || !frame || !page) return;
      const control = controlOf(event) ?? (edge(event) ? "move" : undefined);
      if (!control) return;
      // The caret and the keyboard stay where they are.
      event.preventDefault();
      event.stopPropagation();
      const press = { id: event.pointerId, start: { x: event.clientX, y: event.clientY } };
      if (control === "move") {
        const pageBox = page.getBoundingClientRect();
        // The page's text is placed inside its border.
        const corner = { x: pageBox.left + page.clientLeft, y: pageBox.top + page.clientTop };
        drag = {
          ...press,
          control,
          initial: offsetRef.current,
          box: draggedBox(outline!, corner, latest.current),
          page: displayedSize(latest.current.frame),
          targets: textSnapBoxes(latest.current),
        };
      } else {
        const from = columnRef.current ?? latest.current.resize!.shown();
        drag = { ...press, control, initial: columnRef.current, from };
      }
      frame.setPointerCapture(event.pointerId);
      showCursor(frame, control === "move" ? "move" : "ew-resize");
    }

    /** @param guides The guides to show; state only changes when a guide actually moves. @returns Nothing. */
    function showGuides(guides: SnapGuideLines) {
      if (guides.x === lastGuides.current.x && guides.y === lastGuides.current.y) return;
      lastGuides.current = guides;
      setSnap(page && (guides.x !== undefined || guides.y !== undefined) ? { host: page, guides } : null);
    }

    /** @param event The hovering or captured pointer. @returns Nothing. */
    function move(event: PointerEvent) {
      if (!drag) {
        if (edge(event)) showCursor(event.target, "move");
        else restoreCursor();
        return;
      }
      if (drag.id !== event.pointerId) return;
      event.stopPropagation();
      const delta = pointerDelta(drag.start, { x: event.clientX, y: event.clientY });
      if (drag.control !== "move") {
        resizeBy(drag.from, drag.control, delta);
        return;
      }
      const { initial, box, page: size, targets } = drag;
      const result = snapMove({
        box,
        delta,
        targets,
        page: size,
        threshold: snapThreshold(event.pointerType),
        disabled: event.altKey,
      });
      moveTo({ x: initial.x + result.offset.x, y: initial.y + result.offset.y });
      showGuides(result.guides);
    }

    /** @returns Nothing. */
    function drop() {
      showGuides({});
      drag = undefined;
      restoreCursor();
    }

    /** @returns Nothing. */
    function cancel() {
      if (drag?.control === "move") moveTo(drag.initial);
      else if (drag) columnTo(drag.initial);
      drop();
    }

    /** @param event The completed or cancelled pointer. @returns Nothing. */
    function end(event: PointerEvent) {
      if (!drag || drag.id !== event.pointerId) return;
      if (event.type === "pointercancel") cancel();
      else drop();
    }

    /** @param event The keyboard event during capture. @returns Nothing. */
    function escape(event: KeyboardEvent) {
      if (!drag || event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (frame?.hasPointerCapture(drag.id)) frame.releasePointerCapture(drag.id);
      cancel();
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
  }, [columnTo, moveTo, resizeBy]);
  const guides = snap && createPortal(<SnapGuides guides={snap.guides} />, snap.host);
  return { outlineRef, offset, offsetRef, column, step, guides };
}

/**
 * @param text A text node.
 * @param start The offset of the first character to measure.
 * @param end The offset after the last.
 * @returns A box-measuring view of what the node draws between them.
 */
function lettersOf(text: ChildNode, start: number, end: number): Pick<Element, "getBoundingClientRect"> {
  const range = document.createRange();
  range.setStart(text, start);
  range.setEnd(text, end);
  return range;
}

/**
 * Follows what the drawn text takes up, so the outline can follow it: after typing, a font change, a late font or a
 * zoom.
 * @param editor The editor.
 * @param origin An element lying on the box as it opened, to measure from.
 * @param view The editor's layout pixels per point and turn; a new object measures again.
 * @param ready Whether the page's fonts have loaded; the box opened with the text as it is then.
 * @returns How the text changed since, in points.
 */
export function useTextGrowth(
  editor: LexicalEditor,
  origin: RefObject<HTMLElement | null>,
  view: { readonly scale: number; readonly inflate: number; readonly rotation: number },
  ready: boolean,
): Sides {
  const first = useRef<TextExtent>(null);
  const [growth, setGrowth] = useState(NO_GROWTH);
  useLayoutEffect(() => {
    if (!ready) return;
    let live = true;
    /** @returns Nothing. */
    const measure = () => {
      const root = editor.getRootElement();
      const from = origin.current;
      if (!live || !root || !from) return;
      const drawn = Array.from(root.querySelectorAll<HTMLElement>("[data-lexical-text], br"));
      if (!drawn.length) return;
      // Blanks before the first letter are outside the box, as are those that part two words or end a line; only a
      // blank at the very end, where the next letter goes, is inside it.
      const boxes = drawn.flatMap((element, at) => {
        const text = element.textContent ?? "";
        const start = at ? 0 : text.length - text.trimStart().length;
        const end = at === drawn.length - 1 ? text.length : text.trimEnd().length;
        if (text && end <= start) return [];
        const whole = !start && end === text.length;
        return [localRect(whole ? element : lettersOf(element.firstChild!, start, end), from, view)];
      });
      if (!boxes.length) return;
      const now: TextExtent = {
        left: Math.min(...boxes.map(({ x }) => x)) / view.scale,
        top: Math.min(...boxes.map(({ y }) => y)) / view.scale,
        right: Math.max(...boxes.map(({ x, width }) => x + width)) / view.scale,
        bottom: Math.max(...boxes.map(({ y, height }) => y + height)) / view.scale,
      };
      first.current ??= now;
      const next = textGrowth(first.current, now);
      setGrowth((before) => (JSON.stringify(before) === JSON.stringify(next) ? before : next));
    };
    // Once everything that lays the text out has run.
    const later = () => queueMicrotask(measure);
    later();
    const stop = editor.registerUpdateListener(later);
    document.fonts.addEventListener("loadingdone", later);
    return () => {
      live = false;
      stop();
      document.fonts.removeEventListener("loadingdone", later);
    };
  }, [editor, origin, view, ready]);
  return growth;
}
