import { isSignature, pdfRectToScreen, type Annotation, type PageFrame } from "@pdf-editor/core";
import { useAnnotationUi } from "../../state/annotation-store";
import { annotationName } from "../annotations/annotation-display";
import { CommentThread, DeleteMarkButton } from "./CommentThread";
import { useThreadActions } from "./use-thread-actions";

/** The card's width in CSS pixels (18rem), and its gap from the mark and the page's edge. */
const CARD_WIDTH = 288;
const DELETE_BUTTON_WIDTH = 44;
const GAP = 8;

interface CommentCardProps {
  readonly pageId: string;
  readonly annotation: Annotation;
  readonly frame: PageFrame;
  /** The page's on-screen width, so the card stays over the page. */
  readonly pageWidth: number;
}

/**
 * The selected mark's comment thread or delete control, anchored just below the mark.
 * @param props The page, the mark, how the page is shown, and its width.
 * @returns The floating controls.
 */
export function CommentCard({ pageId, annotation, frame, pageWidth }: CommentCardProps) {
  const writing = useAnnotationUi(
    /** @param state Annotation UI state. @returns Whether this mark is being commented on. */
    (state) => state.writing && state.selected?.pageId === pageId && state.selected.id === annotation.id,
  );
  const { deleteMark } = useThreadActions(pageId, annotation);
  const deleteOnly = isSignature(annotation) && !annotation.comment && !annotation.replies?.length && !writing;
  const box = pdfRectToScreen(annotation.rect, frame);
  const controlWidth = deleteOnly ? DELETE_BUTTON_WIDTH : CARD_WIDTH;
  const left = Math.max(GAP, Math.min(box.left, pageWidth - controlWidth - GAP));
  return (
    <div
      // Presses inside the card are not presses on the page (they must not deselect the mark).
      data-annotation=""
      className="absolute z-20 rounded-xs shadow-2"
      style={{ left, top: box.top + box.height + GAP, width: deleteOnly ? undefined : CARD_WIDTH }}
    >
      {deleteOnly ? (
        <div className="rounded-xs bg-raised ring-1 ring-line/60">
          <DeleteMarkButton name={annotationName(annotation)} onDelete={deleteMark} />
        </div>
      ) : (
        <CommentThread pageId={pageId} annotation={annotation} open />
      )}
    </div>
  );
}
