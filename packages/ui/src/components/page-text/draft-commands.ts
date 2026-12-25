import {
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
} from "@pdf-editor/core";
import type { PdfPoint } from "@pdf-editor/shared";
import { groupText, regroupText } from "../../state/text-group-store";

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
 * Records an edited or new block, at its new place when it was dragged too, as one undo step. A block that is one
 * paragraph is one box, however the detector would read its new lines.
 * @param session The active session.
 * @param pageId The edited page.
 * @param ids The block's fragments before the edit; new text has none.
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
      // Lines on a turned page are read one by one.
      if (placed.items.length === 1 && !placed.angle) groupText(pageId, [...ids, ...added], true);
      else regroupText(pageId, ids);
    });
    if (!moving || !ids.length) return edit;
    const shift = movePageTextLines(
      content,
      pageId,
      ids.map((id) => ({ id, dx: delta.x, dy: delta.y })),
    );
    return composeCommands(edit.label, [shift, edit]);
  });
}
