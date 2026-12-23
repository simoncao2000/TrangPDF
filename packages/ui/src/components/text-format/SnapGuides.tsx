import type { SnapGuideLines } from "./snap-guides";

/** 1px long-dashed line (8px dash, 5px gap) in the paper focus colour at 70%. */
const DASH_V =
  "w-px bg-[repeating-linear-gradient(to_bottom,color-mix(in_srgb,var(--paper-focus)_70%,transparent)_0_8px,transparent_8px_13px)]";
const DASH_H =
  "h-px bg-[repeating-linear-gradient(to_right,color-mix(in_srgb,var(--paper-focus)_70%,transparent)_0_8px,transparent_8px_13px)]";

/**
 * @param position The aligned coordinate.
 * @returns Where the 1px line starts: on a whole pixel, inside the page, its centre within half a pixel.
 */
function lineStart(position: number): number {
  return Math.max(0, Math.ceil(position - 1));
}

interface SnapGuidesProps {
  readonly guides: SnapGuideLines;
}

/**
 * Subtle alignment guides across a page while a text block is dragged.
 * @param props The page-local guide positions in screen pixels.
 * @returns A non-interactive overlay with at most one vertical and one horizontal line.
 */
export function SnapGuides({ guides }: SnapGuidesProps) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      {guides.x !== undefined && (
        <span data-snap-guide="x" className={`absolute inset-y-0 ${DASH_V}`} style={{ left: lineStart(guides.x) }} />
      )}
      {guides.y !== undefined && (
        <span data-snap-guide="y" className={`absolute inset-x-0 ${DASH_H}`} style={{ top: lineStart(guides.y) }} />
      )}
    </div>
  );
}
