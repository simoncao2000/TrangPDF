import {
  composeCommands,
  editableBlock,
  editPageBlock,
  editPageText,
  idsOfItems,
  moveBlock,
  movePageText,
  movePageTextLines,
  type Command,
  type DocumentContent,
  type DocumentSession,
  type EditableBlock,
  type PageTextObject,
  type TextRun,
} from "@pdf-editor/core";
import type { PdfPoint } from "@pdf-editor/shared";
import { groupText, regroupText } from "../../state/text-group-store";
import { unitBlock, type TextUnit } from "./text-units";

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
 * @param draft The edited block, its displacement in PDF units and, for several texts edited as one, the fragments
 * of those that changed.
 * @returns Whether the command applied, if there was anything to write.
 */
export function commitBlockDraft(
  session: DocumentSession,
  pageId: string,
  ids: readonly string[],
  { block, delta, changed }: { block: EditableBlock; delta: PdfPoint; changed?: readonly string[] | undefined },
) {
  const moving = delta.x !== 0 || delta.y !== 0;
  const placed = moving ? moveBlock(block, delta) : block;
  // Texts that were joined for this edit stand apart again when it is undone.
  const own = changed ? idsOfItems(placed.items) : ids;
  return session.dispatch((content) => {
    const edit = editPageBlock(content, pageId, placed, (added) => {
      // Lines on a turned page are read one by one.
      if (placed.items.length === 1 && !placed.angle) groupText(pageId, [...own, ...added], true);
      else regroupText(pageId, changed ?? ids);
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

/**
 * Deletes paragraphs and lines in a single history step.
 * @param content The current content.
 * @param pageId The page.
 * @param units What to delete.
 * @param objects The page's text.
 * @returns The command.
 */
export function deleteUnits(
  content: DocumentContent,
  pageId: string,
  units: readonly TextUnit[],
  objects: readonly PageTextObject[],
): Command {
  const commands = units.flatMap((unit) => {
    const block = unitBlock(unit);
    if (!block) return unit.members.map((line) => editPageText(content, pageId, line, []));
    const editable = editableBlock(block, objects);
    const items = editable.items.map((item) => ({ ...item, runs: [] }));
    return [editPageBlock(content, pageId, { ...editable, items })];
  });
  return composeCommands("Delete text", commands);
}
