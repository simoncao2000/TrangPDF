import type { TextRun } from "@pdf-editor/core";
import { colorHex, runFamily } from "../text-format/text-runs";
import type { BlockPlace } from "./block-geometry";
import type { KeyedItems } from "./use-block-items";

interface BlockMarkersProps {
  /** The item each editor paragraph carries, by paragraph key. */
  readonly items: KeyedItems;
  /** Where each paragraph starts, in layout pixels. */
  readonly tops: ReadonlyMap<string, number>;
  /** The first line the editor draws itself; markers above it are still the page's own ink. */
  readonly change: BlockPlace | null;
  /** Layout pixels per point. */
  readonly scale: number;
  /** The block's left edge in PDF space. */
  readonly left: number;
  /** @param id A PDF font id. @returns Its browser preview family id. */
  faceId(id: string): string;
}

/**
 * @param run A marker run.
 * @param scale Layout pixels per point.
 * @param faceId Resolves a PDF font id to its browser preview family id.
 * @returns The CSS that shows it as on the page.
 */
function markerStyle(run: TextRun, scale: number, faceId: (id: string) => string) {
  return {
    fontFamily: runFamily(run, faceId),
    fontSize: run.fontSize * scale,
    fontWeight: run.bold ? 700 : 400,
    fontStyle: run.italic ? "italic" : "normal",
    color: colorHex(run.color),
  };
}

/**
 * Draws each item's list marker on the item's first line. Markers are not text: they cannot be selected or edited,
 * and they follow their paragraph as it moves.
 * @param props The items, their places and the font lookup.
 * @returns The markers, placed over the editor.
 */
export function BlockMarkers({ items, tops, change, scale, left, faceId }: BlockMarkersProps) {
  return [...items].map(([key, { marker, pitch }], index) => {
    const top = tops.get(key);
    if (!marker || top === undefined || !change) return null;
    if (index < change.item || (index === change.item && change.line)) return null;
    return (
      <span
        key={key}
        aria-hidden="true"
        data-block-marker=""
        className="pointer-events-none absolute whitespace-pre select-none"
        style={{ left: (marker.x - left) * scale, top, lineHeight: `${pitch * scale}px` }}
      >
        <span className="leading-[0]" style={markerStyle(marker.run, scale, faceId)}>
          {marker.run.text}
        </span>
      </span>
    );
  });
}
