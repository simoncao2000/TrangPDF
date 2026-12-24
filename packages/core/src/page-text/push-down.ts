import type { PdfRect } from "@pdf-editor/shared";

export interface PushItem {
  readonly key: string;
  readonly kind: "object" | "annotation" | "fixed";
  readonly bounds: PdfRect;
}

export interface PagePush {
  readonly keys: readonly string[];
  readonly distance: number;
}

const TOUCH = 1;
const FOOTER_GAP = 24;
const BOTTOM_MARGIN = 12;

/** @param box A PDF rectangle. @returns Its upper edge. */
const top = (box: PdfRect) => box.y + box.height;
/** @param box A PDF rectangle. @returns Its right edge. */
const right = (box: PdfRect) => box.x + box.width;

/**
 * @param a One rectangle.
 * @param b Another rectangle.
 * @returns Whether their horizontal spans meet.
 */
function across(a: PdfRect, b: PdfRect): boolean {
  return a.x < right(b) && b.x < right(a);
}

/**
 * @param box The item's bounds.
 * @param block The original block bounds.
 * @returns Whether the item encloses the block.
 */
function surrounds(box: PdfRect, block: PdfRect): boolean {
  return box.x <= block.x && right(box) >= right(block) && box.y <= block.y && top(box) >= top(block);
}

/**
 * @param items Other content on the visible page.
 * @param page The visible page box.
 * @returns The top of an isolated footer, if present.
 */
function footerTop(items: readonly PushItem[], page: PdfRect): number | undefined {
  const ascending = [...items].sort((a, b) => a.bounds.y - b.bounds.y);
  const lowest = ascending[0]?.bounds;
  const band = page.y + page.height * 0.1;
  if (!lowest || top(lowest) > band) return;
  let topOfRow = top(lowest);
  for (const { bounds } of ascending.slice(1)) {
    if (bounds.y > topOfRow + TOUCH) {
      if (bounds.y - topOfRow > FOOTER_GAP) return topOfRow;
      return;
    }
    topOfRow = Math.max(topOfRow, top(bounds));
    if (topOfRow > band) return;
  }
}

/**
 * Finds the content to translate along the page's text flow (negative PDF y).
 * @param block The old bounds and the new ink bounds, the baseline growth, and whether it was dragged.
 * @param items Other page objects and annotations.
 * @param page The visible PDF page box.
 * @returns The keys and common distance, and whether the new block still covers content.
 */
export function planPushDown(
  block: { readonly old: PdfRect; readonly next: PdfRect; readonly growth: number; readonly moved?: boolean },
  items: readonly PushItem[],
  page: PdfRect,
): PagePush & { readonly covered: boolean } {
  const { growth } = block;
  if (growth <= 0 && !block.moved) return { keys: [], distance: 0, covered: false };

  const visible = items.filter(
    ({ bounds }) =>
      !surrounds(bounds, block.old) && across(bounds, page) && top(bounds) >= page.y && bounds.y <= top(page),
  );
  const beside = visible.some(
    ({ bounds }) => !across(bounds, block.old) && bounds.y < top(block.old) && top(bounds) > block.old.y + TOUCH,
  );
  const footer = footerTop([...visible, { key: "", kind: "fixed", bounds: block.old }], page);
  const floor = Math.max(page.y + BOTTOM_MARGIN, footer ?? -Infinity);
  const candidates = visible
    .filter(
      ({ bounds, kind }) =>
        kind !== "fixed" &&
        top(bounds) <= block.old.y + TOUCH &&
        (footer === undefined || (bounds.y >= footer && top(bounds) > footer)),
    )
    .sort((a, b) => top(b.bounds) - top(a.bounds));

  const moving = new Set<string>();
  const left = Math.min(block.old.x, block.next.x);
  let span = { ...block.old, x: left, width: Math.max(right(block.old), right(block.next)) - left };
  let lowest = Infinity;
  if (!block.moved) {
    for (const { bounds, key } of candidates) {
      if (beside && !across(bounds, span)) continue;
      moving.add(key);
      lowest = Math.min(lowest, bounds.y);
      const x = Math.min(span.x, bounds.x);
      span = { ...span, x, width: Math.max(right(span), right(bounds)) - x };
    }
  }

  const distance = moving.size ? Math.max(0, Math.min(growth, lowest - floor)) : 0;
  const ceiling = block.moved ? top(block.next) : block.old.y;
  const covered =
    block.next.y < page.y ||
    visible.some(({ bounds, key }) => {
      const dy = moving.has(key) ? distance : 0;
      return across(block.next, bounds) && top(bounds) - dy > block.next.y && bounds.y - dy < ceiling;
    });
  return { keys: distance ? [...moving] : [], distance, covered };
}
