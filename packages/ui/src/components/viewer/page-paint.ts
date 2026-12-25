import { annotationRevisionOf } from "@pdf-editor/core";
import { createContext, useCallback, useContext } from "react";
import { useEditorServices } from "../../editor/hooks";
import { retainDocumentFaces } from "../text-format/font-model";

/** A picture survives independently of the editor until the canvas catches up. */
interface PendingPicture {
  revision: number | undefined;
  remove(): void;
}

type Write = () => Promise<boolean> | void;

/** @returns The page's paint notification and live pictures. */
export function createPagePaint() {
  const pending = new Set<PendingPicture>();
  let painted = -1;
  return {
    /** @param revision The revision just drawn on the canvas. @returns Nothing. */
    painted(revision: number) {
      painted = revision;
      for (const picture of pending) {
        if (picture.revision !== undefined && picture.revision <= painted) picture.remove();
      }
    },
    /** @param remove Drops the picture and its resources. @returns The new entry. */
    hold(remove: () => void): PendingPicture {
      const picture: PendingPicture = {
        revision: undefined,
        /** @returns Nothing. */
        remove() {
          if (pending.delete(picture)) remove();
        },
      };
      pending.add(picture);
      return picture;
    },
    /** @returns The revision most recently drawn. */
    revision: () => painted,
    /** @returns Nothing. */
    clear() {
      for (const picture of pending) picture.remove();
    },
  };
}

export const PagePaintContext = createContext<ReturnType<typeof createPagePaint> | null>(null);

/**
 * Styles Lexical's persistent selection and marks it as editor chrome.
 * @param marks The rectangles spanning the selection.
 * @returns Nothing.
 */
export function markDraftSelection(marks: readonly HTMLElement[]): void {
  for (const mark of marks) {
    mark.dataset.textPaintChrome = "";
    mark.classList.add("bg-[Highlight]", "text-[HighlightText]", "-mt-[1.5px]", "pt-1");
  }
}

/**
 * Clones the painted parts of an editor or drag without keeping its event handlers or controls.
 * @param element The live picture, positioned relative to the page.
 * @returns A picture ready to show while the worker draws the page.
 */
function copyPicture(element: HTMLElement): HTMLElement {
  const copy = element.cloneNode(true) as HTMLElement;
  const originals = element.querySelectorAll("canvas");
  for (const [index, canvas] of Array.from(copy.querySelectorAll("canvas")).entries()) {
    canvas.getContext("2d")?.drawImage(originals[index]!, 0, 0);
  }
  copy.querySelectorAll("[data-text-paint-chrome], [data-snap-guide]").forEach((node) => node.remove());
  for (const name of ["data-page-text-editor", "data-added-text-editor", "data-annotation"]) copy.removeAttribute(name);
  copy.classList.replace("z-4", "z-3");
  copy.setAttribute("data-text-paint-preview", "");
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  return copy;
}

/**
 * Keeps a live draft's last picture above the old canvas until its edit has been drawn.
 * @param pageId The page being edited.
 * @returns The shared commit function for editors and drag previews.
 */
export function useTextPaint(pageId: string) {
  const paint = useContext(PagePaintContext);
  const { session } = useEditorServices();
  /**
   * @param element The last visible draft or drag picture.
   * @param write Dispatches the page command.
   * @param ready Font registration, if needed before dispatch.
   * @returns Completion of the command, including any preparation.
   */
  return useCallback(
    async (element: HTMLElement | null, write: Write, ready?: Promise<void>): Promise<void> => {
      const page = element?.closest("[data-page]");
      const copy = paint && element && page ? copyPicture(element) : null;
      const release = copy ? retainDocumentFaces(pageId, session) : undefined;
      const picture =
        copy &&
        paint?.hold(() => {
          copy.remove();
          release?.();
        });
      if (copy) page?.append(copy);
      try {
        if (ready) await ready;
        const before = annotationRevisionOf(session.store.getState(), pageId);
        const applied = write();
        const revision = annotationRevisionOf(session.store.getState(), pageId);
        if (!picture || !paint) {
          await applied;
          return;
        }
        if (!applied || revision === before || revision <= paint.revision()) picture.remove();
        else {
          picture.revision = revision;
          if (!(await applied)) picture.remove();
        }
      } catch (error) {
        picture?.remove();
        throw error;
      }
    },
    [pageId, paint, session],
  );
}
