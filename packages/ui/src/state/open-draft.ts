/** The text box being edited, for whatever must not run without what was typed in it. */
import { useEffect } from "react";

const drafts = new Set<() => void>();

/** @returns Nothing. Closes the open text box and keeps its text, as a press outside it does. */
export function finishOpenDrafts(): void {
  for (const finish of [...drafts]) finish();
}

/**
 * Lets saving and leaving the document close an editor first, and closes it when its page is scrolled out of reach.
 * @param editor Tells where the editor is.
 * @param finish Closes the editor; keeps its text when told to.
 * @returns Nothing.
 */
export function useOpenDraft(editor: { getRootElement(): HTMLElement | null }, finish: (keep: boolean) => void): void {
  useEffect(() => {
    const page = editor.getRootElement()?.closest("[data-page]");
    /** @returns Nothing. */
    const keep = () => finish(true);
    drafts.add(keep);
    return () => {
      drafts.delete(keep);
      // Pages far from the visible ones are taken down, with everything on them.
      if (page && !page.isConnected) keep();
    };
  }, [editor, finish]);
}
