/** Test helper: a block of new text, as the editor hands it to the page writer. */
import type { PdfPoint } from "@pdf-editor/shared";
import type { Rotation } from "../engine/protocol";
import { newTextBlock, type EditableBlock } from "../page-text/block-layout";
import type { TextRun } from "../page-text/page-text";

/** How a test's new text differs from black 14 point Helvetica on an upright page. */
interface AddedTextOptions extends Partial<Omit<TextRun, "text">> {
  readonly angle?: Rotation;
  /** The edge it wraps at; by default far off the page. */
  readonly right?: number;
}

/**
 * @param lines The paragraphs, each as plain text or as runs.
 * @param start Where the first baseline starts, in the block's own points.
 * @param options The style of plain text, the turn and the edge.
 * @returns The block.
 */
export function addedText(
  lines: readonly (string | readonly TextRun[])[],
  start: PdfPoint,
  { angle = 0, right = 10_000, ...style }: AddedTextOptions = {},
): EditableBlock {
  const plain = { fontFamily: "Helvetica", fontSize: 14, bold: false, italic: false, underline: false } as const;
  const look = { ...plain, color: { r: 0, g: 0, b: 0 }, ...style };
  const block = newTextBlock(start, right, look.fontSize, angle);
  const items = lines.map((line) => ({
    ...block.items[0]!,
    runs: typeof line === "string" ? (line ? [{ ...look, text: line }] : []) : line,
  }));
  return { ...block, items, baseline: start.y };
}
