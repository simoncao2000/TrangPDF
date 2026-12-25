/** Commands for editing, adding and moving the page's own text. */
import { hasText, type EditableBlock } from "./block-layout";
import type { Command } from "../document/commands";
import type { DocumentContent } from "../document/document-state";
import { pageEditCommand, type PageEngineWork } from "../document/page-edit-command";
import type { PageTextObject, TextRun } from "./page-text";

/**
 * The engine work of an edit whose two versions stay in the engine. Undo and redo send their request at once, so that
 * whatever reads the page next finds it changed.
 * @param editId The edit's key in the engine.
 * @param write Makes the edit; called once.
 * @returns The work.
 */
function heldEdit(editId: string, write: PageEngineWork["apply"]): PageEngineWork {
  let first: PageEngineWork["apply"] | undefined = write;
  let written: Promise<unknown> | undefined;
  /** @param applied Whether to show the edited version. @returns Work that shows it, or nothing if it never was. */
  const toggle =
    (applied: boolean): PageEngineWork["apply"] =>
    (engine, at) =>
      engine("togglePageTextEdit", { ...at, editId, applied }).catch(async (error: unknown) => {
        try {
          await written;
        } catch {
          return;
        }
        throw error;
      });
  return {
    apply: (engine, at) => {
      if (!first) return toggle(true)(engine, at);
      written = first(engine, at);
      // The text it holds is not needed again.
      first = undefined;
      return written;
    },
    undo: toggle(false),
  };
}

/**
 * Replaces a line in a single history step.
 * @param content The current content.
 * @param pageId The page.
 * @param line The line reported by the engine.
 * @param runs The new runs, or plain text from the legacy editor.
 * @returns The command.
 */
export function editPageText(
  content: DocumentContent,
  pageId: string,
  line: PageTextObject,
  runs: readonly TextRun[] | string,
): Command {
  const style =
    line.runs?.[0] ??
    ({
      fontFamily: line.style.family === "serif" ? "Times" : line.style.family === "mono" ? "Courier" : "Helvetica",
      fontSize: line.fontSize,
      color: line.color,
      bold: line.style.bold,
      italic: line.style.italic,
      underline: false,
    } satisfies Omit<TextRun, "text">);
  const proposed = typeof runs === "string" ? [{ ...style, text: runs }] : runs.filter((run) => run.text);
  const input = {
    id: line.id,
    runs: proposed.some(({ text }) => text.trim()) ? proposed : [],
  };
  const editId = crypto.randomUUID();
  const command = pageEditCommand(content, pageId, input.runs.length ? "Edit text" : "Delete text", {
    ...heldEdit(editId, (engine, at) => engine("editPageText", { ...at, ...input, editId })),
    drop: (engine, at) => engine("dropPageTextEdit", { ...at, editId }),
  });
  return { ...command, discardOnApplyFailure: true };
}

/** A distance on the page, in points (positive dy is up). */
export interface PageOffset {
  readonly dx: number;
  readonly dy: number;
}

/**
 * Moves a text object on a page. Undo moves it back.
 * @param content The current content.
 * @param pageId The page.
 * @param object The text object.
 * @param by How far to move it.
 * @returns The command.
 */
export function movePageText(
  content: DocumentContent,
  pageId: string,
  object: PageTextObject,
  by: PageOffset,
): Command {
  const { dx, dy } = by;
  return pageEditCommand(content, pageId, "Move text", {
    apply: (engine, at) => engine("movePageText", { ...at, id: object.id, dx, dy }),
    undo: (engine, at) => engine("movePageText", { ...at, id: object.id, dx: -dx, dy: -dy }),
  });
}

/**
 * Replaces a block's changed lines, or writes a new block, in a single history step. Undo switches the original
 * fragments back on.
 * @param content The current content.
 * @param pageId The page.
 * @param block The edited block; without any text it deletes the block.
 * @param onAdded Receives the new lines' ids once they are on the page, before it is read again.
 * @returns The command.
 */
export function editPageBlock(
  content: DocumentContent,
  pageId: string,
  block: EditableBlock,
  onAdded?: (ids: readonly string[]) => void,
): Command {
  const known = block.items.some(({ source }) => source.length);
  const label = !block.items.some(hasText) ? "Delete text" : known ? "Edit text" : "Add text";
  const idBase = crypto.randomUUID();
  const work = heldEdit(idBase, async (engine, at) => {
    const { added } = await engine("rewritePageBlock", { ...at, block, idBase });
    onAdded?.(added);
  });
  const command = pageEditCommand(content, pageId, label, work);
  return { ...command, discardOnApplyFailure: true };
}
