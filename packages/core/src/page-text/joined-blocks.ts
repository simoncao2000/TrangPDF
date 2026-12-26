/** Reads several blocks of a page as one text, to be edited together. */
import type { PdfRect } from "@pdf-editor/shared";
import { editableBlock } from "./block-items";
import type { BlockItem, EditableBlock } from "./block-layout";
import type { PageTextObject } from "./page-text";
import type { TextBlock } from "./text-blocks";

/** Blocks that share more than this much of the lower one's height stand side by side. */
const SAME_ROW = 0.5;

/** @param a A block. @param b Another. @returns Whether they stand side by side rather than one above the other. */
function sideBySide({ bounds: a }: TextBlock, { bounds: b }: TextBlock): boolean {
  const shared = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return shared > SAME_ROW * Math.min(a.height, b.height);
}

/**
 * @param blocks Blocks of one page.
 * @returns Them from top to bottom, those side by side in one row from left to right.
 */
function rowsOf(blocks: readonly TextBlock[]): TextBlock[][] {
  const rows: TextBlock[][] = [];
  /** @param block A block. @returns Its top edge. */
  const top = ({ bounds }: TextBlock) => bounds.y + bounds.height;
  for (const block of [...blocks].sort((a, b) => top(b) - top(a))) {
    const row = rows.at(-1);
    if (row?.some((other) => sideBySide(block, other))) row.push(block);
    else rows.push([block]);
  }
  return rows.map((row) => row.sort((a, b) => a.bounds.x - b.bounds.x));
}

/**
 * Reads a block for a joined text: a lone line may use the free space beside it, but it is not a box of its own.
 * @param block The block.
 * @param objects The page's text.
 * @param page The visible page box.
 * @returns Its items, each with its own column edge, and its first and last baselines.
 */
function readPart(block: TextBlock, objects: readonly PageTextObject[], page: PdfRect) {
  const { items, right, baseline } = editableBlock(block, objects, page);
  const part = items.map(({ fitWidth, ...item }): BlockItem => ({
    ...item,
    ...(fitWidth && item.flow && { fitWidth }),
    right,
  }));
  return { items: part, first: baseline, last: part.at(-1)!.source.at(-1)!.baseline };
}

/**
 * Joins blocks into one text. Every paragraph keeps its place, look and column until it is edited.
 * @param blocks The blocks, in any order.
 * @param objects The page's text.
 * @param page The visible page box.
 * @returns The text, or undefined for blocks that have no single order from top to bottom, such as columns of
 * several paragraphs.
 */
export function joinBlocks(
  blocks: readonly TextBlock[],
  objects: readonly PageTextObject[],
  page: PdfRect,
): EditableBlock | undefined {
  const items: BlockItem[] = [];
  let baseline: number | undefined;
  let above: number | undefined;
  for (const [index, row] of rowsOf(blocks).entries()) {
    const parts = row.map((block) => readPart(block, objects, page));
    const apart = row.every(({ bounds }, at) => !at || bounds.x >= row[at - 1]!.bounds.x + row[at - 1]!.bounds.width);
    if (!apart || (parts.length > 1 && parts.some((part) => part.items.length > 1))) return undefined;
    const start = above ?? parts[0]!.first;
    baseline ??= start;
    for (const part of parts) {
      const [first, ...rest] = part.items;
      items.push({ ...first!, spacing: start - part.first, ...(parts.length > 1 && { row: index }) }, ...rest);
    }
    above = Math.min(...parts.map(({ last }) => last));
  }
  if (baseline === undefined) return undefined;
  return { items, right: Math.max(...items.map(({ right }) => right!)), baseline };
}
