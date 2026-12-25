import {
  pdfToScreen,
  type EditableBlock,
  type PageFrame,
  type PageTextObject,
  type ScreenPoint,
} from "@pdf-editor/core";
import type { DraggedInk } from "./DraggedText";
import type { BlockItemsView } from "./use-block-items";

interface BlockInkOptions {
  readonly block: EditableBlock;
  readonly objects: readonly PageTextObject[];
  readonly layout: BlockItemsView;
  readonly frame: PageFrame;
  readonly offset: ScreenPoint;
  readonly scale: number;
  readonly resizeShift: number;
}

/**
 * Places unchanged body text and all existing list markers using the page's own pixels.
 * @param options The old block, draft layout and movement in the page.
 * @returns The pieces to mask, move or copy.
 */
export function blockInk({ block, objects, layout, frame, offset, scale, resizeShift }: BlockInkOptions): DraggedInk[] {
  const { items, tops, kept, originalTops } = layout;
  if (!tops.size) return [];
  const source = new Map(objects.map((object) => [object.id, object]));
  const keys = new Map([...items].map(([key, item]) => [item, key]));
  const origin = pdfToScreen({ x: 0, y: 0 }, frame);
  const pieces: DraggedInk[] = [];

  for (const [index, item] of block.items.entries()) {
    const key = keys.get(item);
    const top = key === undefined ? undefined : tops.get(key);
    const before = (originalTops.get(item) ?? 0) * scale;
    const dy = (top ?? before) - before;
    const point = pdfToScreen({ x: resizeShift, y: Math.abs(dy) <= 1 ? 0 : -dy / scale }, frame);
    const shift = { x: offset.x + point.x - origin.x, y: offset.y + point.y - origin.y };
    const moving = shift.x !== 0 || shift.y !== 0;

    for (const [line, row] of item.source.entries()) {
      const unchanged = key !== undefined && line < (kept.get(item) ?? 0);
      if (unchanged && !moving) continue;
      for (const id of row.ids) {
        const object = source.get(id);
        if (!object) continue;
        const { bounds, color } = object;
        const start =
          line === 0 && item.marker?.bounds && item.marker.id === undefined
            ? item.marker.bounds.x + item.marker.bounds.width
            : bounds.x;
        const x = Math.max(bounds.x, start);
        pieces.push({
          id,
          color,
          bounds: { ...bounds, x, width: bounds.x + bounds.width - x },
          offset: unchanged ? shift : undefined,
        });
      }
    }
    const { bounds, run } = item.marker ?? {};
    if (bounds && run && (moving || key === undefined)) {
      const { color } = run;
      pieces.push({ id: `marker-${index}`, color, bounds, offset: key === undefined ? undefined : shift });
    }
  }

  for (const [key, item] of items) {
    if (item.marker?.copyOf === undefined || item.marker.bounds) continue;
    const original = block.items.find((entry) => entry.marker?.copyOf === item.marker?.copyOf);
    const bounds = original?.marker?.bounds;
    const top = tops.get(key);
    if (!original || !bounds || top === undefined) continue;
    const dy = top - (originalTops.get(original) ?? 0) * scale;
    const point = pdfToScreen({ x: resizeShift, y: -dy / scale }, frame);
    pieces.push({
      id: `copied-marker-${key}`,
      color: item.marker.run.color,
      bounds,
      keepOriginal: true,
      offset: { x: offset.x + point.x - origin.x, y: offset.y + point.y - origin.y },
    });
  }
  return pieces;
}
