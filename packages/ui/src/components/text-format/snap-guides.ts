import {
  CSS_PIXELS_PER_POINT,
  pdfRectToScreen,
  pdfToScreen,
  type PageFrame,
  type PageTextObject,
} from "@pdf-editor/core";
import type { PdfRect } from "@pdf-editor/shared";

/** A text box in page-local screen pixels. */
export interface SnapBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  /** Where the first line's text sits, when it reads left to right on screen. */
  readonly baseline?: number;
  /** Where the pen starts the text. It differs from `left`, the ink's edge, by the first letter's side bearing. */
  readonly start?: number;
}

/** Furthest the pen may start from the ink's left edge, in em; sideways text starts further away. */
const MAX_BEARING_EM = 0.25;
/** Least height of the ink above its baseline, in em; sideways text has less. */
const MIN_RISE_EM = 0.1;

/**
 * @param object A page text line.
 * @param frame How the page is shown.
 * @returns The line's box in page-local pixels, with its pen start and baseline when it is upright on screen.
 */
export function screenBoxOf(object: PageTextObject, frame: PageFrame): SnapBox {
  const box = screenBounds(object.bounds, frame);
  const run = object.runs?.[0];
  if (!run?.baseline) return box;
  const origin = pdfToScreen(run.baseline, frame);
  const em = object.fontSize * frame.zoom * CSS_PIXELS_PER_POINT;
  const bearing = box.left - origin.x;
  if (bearing < -MAX_BEARING_EM * em || origin.y - box.top < MIN_RISE_EM * em) return box;
  const startsWithInk = bearing <= MAX_BEARING_EM * em && !/^\s/u.test(run.text);
  return { ...box, baseline: origin.y, ...(startsWithInk ? { start: origin.x } : {}) };
}

/** @param bounds A PDF rectangle. @param frame How the page is shown. @returns Its box in page-local pixels. */
function screenBounds(bounds: PdfRect, frame: PageFrame): SnapBox {
  const box = pdfRectToScreen(bounds, frame);
  return {
    left: box.left,
    top: box.top,
    right: box.left + box.width,
    bottom: box.top + box.height,
  };
}

/** The page text offered as snap targets for a dragged frame. */
export interface TextSnapTargets {
  readonly lines: readonly PageTextObject[];
  readonly frame: PageFrame;
  /** Every source line of the dragged text. */
  readonly skip?: readonly string[];
}

/**
 * @param targets The page's visual lines and the ids of the moving text.
 * @returns The stationary text boxes in page-local pixels.
 */
export function textSnapBoxes({ lines, frame, skip }: TextSnapTargets): SnapBox[] {
  const moving = new Set(skip);
  return lines.filter(({ id }) => !moving.has(id)).map((line) => screenBoxOf(line, frame));
}

/** Page size in screen pixels. */
export interface SnapPage {
  readonly width: number;
  readonly height: number;
}

/** The guide lines to show; each axis is absent when nothing snapped. */
export interface SnapGuideLines {
  readonly x?: number;
  readonly y?: number;
}

/** Result of snapping a move. */
export interface SnapResult {
  readonly offset: { readonly x: number; readonly y: number };
  readonly guides: SnapGuideLines;
}

/** Snap distance for a mouse, in screen pixels. */
export const SNAP_THRESHOLD_MOUSE = 4;
/** Snap distance for touch and pen, in screen pixels. */
export const SNAP_THRESHOLD_TOUCH = 6;
/** How much closer another kind of alignment must be to win over a preferred one, in screen pixels. */
const TIE_DISTANCE = 0.5;
/** Rounding tolerance when checking that a clamped edge still sits on its guide. */
const GUIDE_EPSILON = 0.01;

/** One possible alignment: a position on the dragged box and the position it can line up with. */
interface Pair {
  readonly edge: number;
  readonly target: number;
}

/** @param pointerType The pointer's type. @returns The snap distance for it in screen pixels. */
export function snapThreshold(pointerType: string): number {
  return pointerType === "mouse" ? SNAP_THRESHOLD_MOUSE : SNAP_THRESHOLD_TOUCH;
}

/**
 * @param box The dragged box at its start.
 * @param targets The stationary text.
 * @param page The page size.
 * @returns The horizontal alignments by kind, preferred kind first: left, right, centre.
 */
function horizontalPairs(box: SnapBox, targets: readonly SnapBox[], page: SnapPage): Pair[][] {
  const centre = (box.left + box.right) / 2;
  return [
    [
      { edge: box.left, target: 0 },
      ...targets.map((other) =>
        box.start !== undefined && other.start !== undefined
          ? { edge: box.start, target: other.start }
          : { edge: box.left, target: other.left },
      ),
    ],
    [{ edge: box.right, target: page.width }, ...targets.map(({ right }) => ({ edge: box.right, target: right }))],
    [
      { edge: centre, target: page.width / 2 },
      ...targets.map(({ left, right }) => ({ edge: centre, target: (left + right) / 2 })),
    ],
  ];
}

/**
 * Text lines up by its baseline; its edges only count against text whose baseline is unknown.
 * @param box The dragged box at its start.
 * @param targets The stationary text.
 * @param page The page size.
 * @returns The vertical alignments by kind, preferred kind first: baseline, top, bottom, middle.
 */
function verticalPairs(box: SnapBox, targets: readonly SnapBox[], page: SnapPage): Pair[][] {
  const middle = (box.top + box.bottom) / 2;
  const baselines: Pair[] = [];
  const tops: Pair[] = [{ edge: box.top, target: 0 }];
  const bottoms: Pair[] = [{ edge: box.bottom, target: page.height }];
  const middles: Pair[] = [{ edge: middle, target: page.height / 2 }];
  for (const other of targets) {
    if (box.baseline !== undefined && other.baseline !== undefined) {
      baselines.push({ edge: box.baseline, target: other.baseline });
      continue;
    }
    tops.push({ edge: box.top, target: other.top });
    bottoms.push({ edge: box.bottom, target: other.bottom });
    middles.push({ edge: middle, target: (other.top + other.bottom) / 2 });
  }
  return [baselines, tops, bottoms, middles];
}

/**
 * @param kinds The possible alignments on one axis, preferred kind first.
 * @param delta The raw move on that axis.
 * @param threshold The snap distance.
 * @returns The nearest alignment, or undefined when none is close enough.
 */
function nearestPair(kinds: readonly (readonly Pair[])[], delta: number, threshold: number): Pair | undefined {
  /** @param pair A possible alignment. @returns How far the moved edge is from it. */
  const distance = ({ edge, target }: Pair) => Math.abs(target - edge - delta);
  let best: Pair | undefined;
  for (const pairs of kinds) {
    let nearest: Pair | undefined;
    for (const pair of pairs)
      if (distance(pair) <= threshold && (!nearest || distance(pair) < distance(nearest))) nearest = pair;
    if (nearest && (!best || distance(nearest) < distance(best) - TIE_DISTANCE)) best = nearest;
  }
  return best;
}

/**
 * @param value The value to bound.
 * @param low The smallest allowed value.
 * @param high The largest allowed value.
 * @returns The value bounded to the range.
 */
function bound(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

/**
 * Snaps a move to the other text and the page, then keeps the block inside the page.
 * @param options The block at its start, the raw move, the other text, page, threshold and `disabled` (Alt).
 * @returns The move to apply and the guide lines to draw.
 */
export function snapMove(options: {
  readonly box: SnapBox;
  readonly delta: { readonly x: number; readonly y: number };
  readonly targets: readonly SnapBox[];
  readonly page: SnapPage;
  readonly threshold: number;
  readonly disabled?: boolean;
}): SnapResult {
  const { box, delta, targets, page, threshold, disabled } = options;
  const x = disabled ? undefined : nearestPair(horizontalPairs(box, targets, page), delta.x, threshold);
  const y = disabled ? undefined : nearestPair(verticalPairs(box, targets, page), delta.y, threshold);
  const offset = {
    x: bound(x ? x.target - x.edge : delta.x, -box.left, page.width - box.right),
    y: bound(y ? y.target - y.edge : delta.y, -box.top, page.height - box.bottom),
  };
  /** @param pair The snapped alignment. @param moved The bounded move. @returns Whether it still holds. */
  const holds = (pair: Pair, moved: number) => Math.abs(pair.edge + moved - pair.target) < GUIDE_EPSILON;
  return {
    offset,
    guides: {
      ...(x && holds(x, offset.x) ? { x: x.target } : {}),
      ...(y && holds(y, offset.y) ? { y: y.target } : {}),
    },
  };
}
