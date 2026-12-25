/**
 * Screen-space helpers for the drawing tools. Pure, so they are easy to test.
 */
import type { ScreenPoint, ScreenRect } from "@pdf-editor/core";
import type { DrawingTool } from "../../state/annotation-store";

/** Ink points closer than this to the previous one are dropped, in CSS pixels. */
export const MIN_STROKE_STEP = 1.5;
/** A drag shorter than this is treated as a click, in CSS pixels. */
export const CLICK_SLOP = 4;
/** Minimum total travel, in screen pixels, for a stroke or shape gesture to count. */
export const MIN_GESTURE_TRAVEL = 3;

/** Whether a gesture reaches the minimum screen-space travel.
 * @param points Pointer positions from the gesture.
 * @returns True when at least two points reach the threshold from the first point.
 */
export function hasGestureTravel(points: readonly ScreenPoint[]): boolean {
  if (points.length < 2) return false;
  const first = points[0]!;
  return points.some((point) => Math.hypot(point.x - first.x, point.y - first.y) >= MIN_GESTURE_TRAVEL);
}

/** Decides whether a stroke or drag is too short for the active tool.
 * @param tool The active drawing tool.
 * @param points Screen positions recorded during the gesture.
 * @returns True when a drag-drawn tool received less than its minimum travel.
 */
export function shouldDiscardGesture(tool: DrawingTool, points: readonly ScreenPoint[]): boolean {
  const requiresTravel =
    tool === "ink" || tool === "line" || tool === "arrow" || tool === "square" || tool === "circle";
  return requiresTravel && !hasGestureTravel(points);
}

/**
 * The rectangle between two corners, whichever way it was dragged.
 * @param a Where the drag started.
 * @param b Where it is now.
 * @returns The rectangle.
 */
export function rectBetween(a: ScreenPoint, b: ScreenPoint): ScreenRect {
  return { left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

/**
 * Adds a point to a stroke unless it is too close to the last one.
 * @param stroke The stroke so far.
 * @param point The new pointer position.
 * @returns The stroke, with the point if it was far enough.
 */
export function extendStroke(stroke: readonly ScreenPoint[], point: ScreenPoint): readonly ScreenPoint[] {
  const last = stroke.at(-1);
  if (last && Math.hypot(point.x - last.x, point.y - last.y) < MIN_STROKE_STEP) return stroke;
  return [...stroke, point];
}
