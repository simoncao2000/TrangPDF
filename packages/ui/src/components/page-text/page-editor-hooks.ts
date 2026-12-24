/** What the line editor and the paragraph editor share. */
import type { DocumentSession, Rgb, ScreenPoint, TextRun } from "@pdf-editor/core";
import {
  $getNearestNodeFromDOMNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_HIGH,
  KEY_DOWN_COMMAND,
  type LexicalEditor,
} from "lexical";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { cssColor } from "../annotations/annotation-display";
import {
  activateDocumentFont,
  documentChoiceId,
  pageFontChoice,
  releaseDocumentFonts,
} from "../text-format/font-model";
import { TEXT_OUTLINE_GAP } from "../text-format/frame-edge";
import { getNextTextStyle, refreshTextStyle } from "../text-format/use-text-style";
import { caretAtPoint, collapsedTextSelection } from "./caret-at-point";
import { editorBackground, pixelsIn, ringOf } from "./editor-background";
import { revealEditedLine } from "./reveal-line";

/** Wait for the on-screen keyboard to settle before scrolling the line into view. */
const REVEAL_SETTLE_MS = 300;
/** Distance beyond the editor padding used to sample the page background. */
const SAMPLE_GAP = 2;
/** The sampled paper colour, once it is known. */
const PAPER = "--pdf-paper";

/**
 * @param editor The text editor.
 * @returns Whether its selection is a caret (or there is none).
 */
function hasCaretOnly(editor: LexicalEditor): boolean {
  return editor.getEditorState().read(() => {
    const selection = $getSelection();
    return !$isRangeSelection(selection) || selection.isCollapsed();
  });
}

/**
 * Makes Home and End move the caret within its line. On a Mac the browser scrolls the whole page instead.
 * @param editor The text editor.
 * @returns Nothing.
 */
export function useLineEdgeKeys(editor: LexicalEditor): void {
  useEffect(
    () =>
      editor.registerCommand(
        KEY_DOWN_COMMAND,
        (event) => {
          if (event.key !== "Home" && event.key !== "End") return false;
          if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return false;
          const selection = $getSelection();
          if (!$isRangeSelection(selection)) return false;
          event.preventDefault();
          selection.modify(event.shiftKey ? "extend" : "move", event.key === "Home", "lineboundary");
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    [editor],
  );
}

/**
 * Loads only document faces that the existing line uses.
 * @param session The editing session.
 * @param pageId The edited page.
 * @param source The original runs.
 * @returns Whether the page faces have finished loading.
 */
export function useSourceFaces(session: DocumentSession, pageId: string, source: readonly TextRun[]): boolean {
  const [ready, setReady] = useState(
    () => !source.some(({ font }) => font?.kind === "embedded" && font.documentFontId),
  );
  useEffect(() => {
    const controller = new AbortController();
    const activation = { session, pageId, signal: controller.signal };
    const ids = new Set(source.flatMap(({ font }) => (font?.kind === "embedded" ? [font.documentFontId] : [])));
    if (ids.size) {
      void session
        .readPageFonts(pageId)
        .then(async (fonts) => {
          if (controller.signal.aborted) return;
          await Promise.allSettled(
            fonts
              .filter(({ id }) => ids.has(id))
              .map((font) => {
                const choice = pageFontChoice(documentChoiceId(session, pageId, font.id), font);
                return activateDocumentFont(choice, activation).catch(() =>
                  activateDocumentFont(
                    { ...choice, document: { ...font, bytes: undefined, preview: undefined } },
                    activation,
                  ),
                );
              }),
          );
        })
        .catch(() => undefined)
        .then(() => {
          if (controller.signal.aborted) return;
          refreshTextStyle();
          setReady(true);
        });
    }
    return () => {
      controller.abort();
      releaseDocumentFonts(pageId, session, getNextTextStyle().fontChoice);
    };
  }, [pageId, session, source]);
  return ready;
}

/**
 * Puts the caret where the text was clicked, once the editor is laid out.
 * @param editor The text editor.
 * @param clickPoint The click in client coordinates, if one opened the editor.
 * @param facesReady Whether the page fonts have loaded.
 * @returns Tells the hook that the user has touched the editor.
 */
export function usePlacedCaret(
  editor: LexicalEditor,
  clickPoint: ScreenPoint | undefined,
  facesReady: boolean,
): () => void {
  const placed = useRef(false);
  const interacted = useRef(false);
  const origin = useRef<{ left: number; top: number }>(null);
  useLayoutEffect(() => {
    if (!clickPoint) return;
    // The caret goes to the click once. When the page fonts finish loading it moves again only if the user has not
    // touched the editor yet and nothing is selected, so a word picked by double-click survives.
    if (placed.current && (interacted.current || !hasCaretOnly(editor))) return;
    placed.current = true;
    const root = editor.getRootElement();
    if (!root) return;
    // Scrolling to reveal the editor moves the click's place with it.
    const { left, top } = root.getBoundingClientRect();
    origin.current ??= { left, top };
    const at = { x: clickPoint.x + left - origin.current.left, y: clickPoint.y + top - origin.current.top };
    const caret = caretAtPoint(document, root, at);
    editor.update(() => {
      if (!caret || caret.kind === "start" || caret.kind === "end") {
        if (caret?.kind === "start") $getRoot().selectStart();
        else if (caret?.kind === "end") $getRoot().selectEnd();
        return;
      }
      const lexicalNode = $getNearestNodeFromDOMNode(caret.node);
      if (!$isTextNode(lexicalNode)) return;
      const domLength = caret.node.textContent?.length ?? 0;
      const { anchorOffset, focusOffset } = collapsedTextSelection(caret.offset, domLength);
      const selection = lexicalNode.select(anchorOffset, focusOffset);
      // Typed text takes the selection's style, not the node's.
      selection.setStyle(lexicalNode.getStyle());
      selection.setFormat(lexicalNode.getFormat());
    });
  }, [clickPoint, editor, facesReady]);
  return useCallback(() => {
    interacted.current = true;
  }, []);
}

/**
 * Keeps the edited text above the on-screen keyboard.
 * @param editor The text editor.
 * @param touch Whether the device is used by touch.
 * @returns Nothing.
 */
export function useRevealOnTouch(editor: LexicalEditor, touch: boolean): void {
  useEffect(() => {
    if (!touch) return;
    const viewport = window.visualViewport;
    /** @returns Nothing. */
    const reveal = () => {
      const root = editor.getRootElement();
      if (root) revealEditedLine(root);
    };
    const timer = window.setTimeout(reveal, REVEAL_SETTLE_MS);
    viewport?.addEventListener("resize", reveal);
    return () => {
      window.clearTimeout(timer);
      viewport?.removeEventListener("resize", reveal);
    };
  }, [editor, touch]);
}

/**
 * Finds the paper colour around the edited text.
 * @param overlay An element on the page, around everything that uses the colour.
 * @param box The text's box in page-local pixels.
 * @param ink The text's own colour, which the paper must differ from.
 * @returns The CSS colour.
 */
export function usePaperColour(
  overlay: RefObject<HTMLElement | null>,
  box: { readonly left: number; readonly top: number; readonly width: number; readonly height: number },
  ink: Rgb,
): string {
  useLayoutEffect(() => {
    const canvas = overlay.current
      ?.closest("[data-page]")
      ?.querySelector<HTMLCanvasElement>("canvas[data-page-canvas]");
    if (!canvas) return;
    const reach = TEXT_OUTLINE_GAP + SAMPLE_GAP;
    const pixels = pixelsIn(canvas, {
      left: box.left - reach,
      top: box.top - reach,
      width: box.width + 2 * reach,
      height: box.height + 2 * reach,
    });
    overlay.current?.style.setProperty(PAPER, cssColor(editorBackground(pixels ? ringOf(pixels) : [], ink)));
  }, [overlay, box.left, box.top, box.width, box.height, ink]);
  return `var(${PAPER}, ${cssColor(editorBackground([], ink))})`;
}
