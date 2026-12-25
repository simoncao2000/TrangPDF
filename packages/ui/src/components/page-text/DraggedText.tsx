import {
  pdfRectToScreen,
  type PageFrame,
  type PageTextObject,
  type Rgb,
  type ScreenPoint,
  type ScreenRect,
} from "@pdf-editor/core";
import { useLayoutEffect, useRef } from "react";
import { cssColor } from "../annotations/annotation-display";
import { liftInk, paperAround } from "./editor-background";

/** A piece of the page's text whose ink is erased, moved or copied. */
export interface DraggedInk extends Pick<PageTextObject, "id" | "bounds" | "color"> {
  /** Where it goes, in CSS pixels. Without one the ink is only erased. */
  readonly offset?: ScreenPoint;
  /** The original stays in place too. */
  readonly keepOriginal?: boolean;
}

interface DraggedTextProps {
  readonly objects: readonly DraggedInk[];
  /** Where pieces without their own offset go. */
  readonly offset?: ScreenPoint;
  readonly frame: PageFrame;
  /** Where the containing element lies on the page. */
  readonly origin?: ScreenPoint;
}

const ZERO: ScreenPoint = { x: 0, y: 0 };
/** Room around the text's box for its anti-aliased edges, in CSS pixels. */
const BLEED = 1;

/**
 * Text on the move, drawn with the page's own pixels, so it looks the same whatever its font: its old place is covered
 * with the paper's colour and its ink is shown at the new one. Every cover lies below every copy, because a line may
 * be dragged over the place where the next one was.
 * @param props The pieces, how far they moved, and the page and element they are drawn in.
 * @returns The covers and the copies.
 */
export function DraggedText({ objects, offset, frame, origin = ZERO }: DraggedTextProps) {
  return (
    <div className="isolate">
      {objects.map((object) => {
        const box = pdfRectToScreen(object.bounds, frame);
        return (
          <Ink
            key={object.id}
            crop={{
              left: box.left - BLEED,
              top: box.top - BLEED,
              width: box.width + 2 * BLEED,
              height: box.height + 2 * BLEED,
            }}
            color={object.color}
            origin={origin}
            offset={object.offset ?? offset}
            erased={!object.keepOriginal}
          />
        );
      })}
    </div>
  );
}

interface InkProps {
  /** The ink's place on the page, in CSS pixels. */
  readonly crop: ScreenRect;
  readonly color: Rgb;
  readonly origin: ScreenPoint;
  readonly offset?: ScreenPoint;
  readonly erased: boolean;
}

/**
 * One piece: read from the painted page before the browser shows the next frame, and again when the page is redrawn.
 * @param props Its place, colour and movement.
 * @returns Its cover and its copy.
 */
function Ink({ crop, color, origin, offset, erased }: InkProps) {
  const cover = useRef<HTMLDivElement>(null);
  const copy = useRef<HTMLCanvasElement>(null);
  const { left, top, width, height } = crop;
  const { r, g, b } = color;
  const copied = offset !== undefined;
  useLayoutEffect(() => {
    const source = (cover.current ?? copy.current)
      ?.closest("[data-page]")
      ?.querySelector<HTMLCanvasElement>("[data-page-canvas]");
    if (!source) return;
    /** @returns Nothing. */
    const draw = () => {
      const place = { left, top, width, height };
      const paper = paperAround(source, place, { r, g, b });
      if (cover.current) cover.current.style.backgroundColor = cssColor(paper);
      if (copied && copy.current) copyInk(source, copy.current, place, paper);
    };
    draw();
    source.addEventListener("page-bitmap-drawn", draw);
    return () => source.removeEventListener("page-bitmap-drawn", draw);
  }, [left, top, width, height, r, g, b, copied, erased]);
  return (
    <>
      {erased && (
        <div
          ref={cover}
          data-text-ink-mask=""
          aria-hidden="true"
          className="pointer-events-none absolute"
          style={{ left: left - origin.x, top: top - origin.y, width, height }}
        />
      )}
      {offset && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-1"
          style={{ left: left + offset.x - origin.x, top: top + offset.y - origin.y }}
        >
          <canvas ref={copy} data-page-picture="" className="absolute" />
        </div>
      )}
    </>
  );
}

/**
 * Copies a part of the page without its paper, pixel for pixel.
 * @param source The page's canvas.
 * @param target The canvas to draw on; it is sized and placed on the page's pixel grid.
 * @param place The part, in the page's CSS pixels.
 * @param paper The colour to leave out.
 * @returns Nothing.
 */
function copyInk(source: HTMLCanvasElement, target: HTMLCanvasElement, place: ScreenRect, paper: Rgb): void {
  const context = source.getContext("2d");
  const size = getComputedStyle(source);
  const sx = source.width / parseFloat(size.width);
  const sy = source.height / parseFloat(size.height);
  // Before its first bitmap the canvas has no size of its own.
  if (!context || !source.hasAttribute("width") || !Number.isFinite(sx) || !Number.isFinite(sy)) return;
  const x = Math.round(place.left * sx);
  const y = Math.round(place.top * sy);
  const width = Math.max(1, Math.round((place.left + place.width) * sx) - x);
  const height = Math.max(1, Math.round((place.top + place.height) * sy) - y);
  const pixels = context.getImageData(x, y, width, height);
  liftInk(pixels.data, paper);
  target.width = width;
  target.height = height;
  Object.assign(target.style, {
    left: `${x / sx - place.left}px`,
    top: `${y / sy - place.top}px`,
    width: `${width / sx}px`,
    height: `${height / sy}px`,
  });
  target.getContext("2d")?.putImageData(pixels, 0, 0);
}
