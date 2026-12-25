import {
  addPageText,
  composeCommands,
  editPageBlock,
  editPageText,
  moveBlock,
  movePageText,
  movePageTextLines,
  type DocumentSession,
  type EditableBlock,
  type PageTextObject,
  type TextRun,
  type TextRunLines,
  type TextRunPlacement,
} from "@pdf-editor/core";
import type { PdfPoint } from "@pdf-editor/shared";
import { groupText, regroupText } from "../../state/text-group-store";

/**
 * Records added text only when the draft contains a run with content.
 * @param session The active session.
 * @param pageId The destination page.
 * @param lines The styled paragraphs.
 * @param placement The final baseline and rotation.
 * @returns Whether the command applied, if there was anything to write.
 */
export function commitAddedText(
  session: DocumentSession,
  pageId: string,
  lines: TextRunLines,
  placement: TextRunPlacement,
) {
  if (lines.some((line) => line.some((run) => run.text.length))) {
    return session.dispatch((content) => addPageText(content, pageId, lines, placement));
  }
}

/**
 * Records motion before replacement so undo first restores the original text at its new location.
 * @param session The active session.
 * @param pageId The edited page.
 * @param object The original line.
 * @param draft The changed runs and displacement in PDF units.
 * @returns Whether the command applied, if there was anything to write.
 */
export function commitPageDraft(
  session: DocumentSession,
  pageId: string,
  object: PageTextObject,
  draft: { runs: readonly TextRun[] | null; delta: PdfPoint },
) {
  const { runs, delta } = draft;
  const moved =
    delta.x || delta.y
      ? session.dispatch((content) => movePageText(content, pageId, object, { dx: delta.x, dy: delta.y }))
      : undefined;
  const edited = runs ? session.dispatch((content) => editPageText(content, pageId, object, runs)) : undefined;
  if (moved || edited)
    return Promise.all([moved, edited]).then((results) => results.every((result) => result !== false));
}

/**
 * Records an edited block, at its new place when it was dragged too, as one undo step. A block that is still one
 * paragraph stays one box, however the detector would read its new lines.
 * @param session The active session.
 * @param pageId The edited page.
 * @param ids The block's fragments before the edit.
 * @param draft The edited block and its displacement in PDF units.
 * @returns Whether the command applied, if there was anything to write.
 */
export function commitBlockDraft(
  session: DocumentSession,
  pageId: string,
  ids: readonly string[],
  { block, delta }: { block: EditableBlock; delta: PdfPoint },
) {
  const moving = delta.x !== 0 || delta.y !== 0;
  const placed = moving ? moveBlock(block, delta) : block;
  return session.dispatch((content) => {
    const edit = editPageBlock(content, pageId, placed, (added) => {
      if (placed.items.length === 1) groupText(pageId, [...ids, ...added], true);
      else regroupText(pageId, ids);
    });
    if (!moving) return edit;
    const shift = movePageTextLines(
      content,
      pageId,
      ids.map((id) => ({ id, dx: delta.x, dy: delta.y })),
    );
    return composeCommands(edit.label, [shift, edit]);
  });
}
