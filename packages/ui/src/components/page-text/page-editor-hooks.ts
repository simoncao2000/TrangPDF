/** What the line editor and the paragraph editor share. */
import type { BlockItem, DocumentSession, EditableBlock, ItemFit, ScreenPoint, TextRun } from "@pdf-editor/core";
import {
  $addUpdateTag,
  $getNearestNodeFromDOMNode,
  $isElementNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  CLICK_COMMAND,
  COMMAND_PRIORITY_HIGH,
  KEY_DOWN_COMMAND,
  SKIP_SCROLL_INTO_VIEW_TAG,
  type LexicalEditor,
} from "lexical";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { activatePageFont, releaseDocumentFonts } from "../text-format/font-model";
import { getNextTextStyle, refreshTextStyle } from "../text-format/use-text-style";
import type { DraftFit } from "./block-geometry";
import { caretAtPoint, collapsedTextSelection } from "./caret-at-point";
import { revealEditedLine } from "./reveal-line";

/** Wait for the on-screen keyboard to settle before scrolling the line into view. */
const REVEAL_SETTLE_MS = 300;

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
            fonts.filter(({ id }) => ids.has(id)).map((font) => activatePageFont(font, activation)),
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
 * Asks how the page writer sets a block, so that the draft can look and wrap the same.
 * @param session The document session.
 * @param pageId The block's page.
 * @param block The block as it was read.
 * @returns The numbers of each item, or undefined until they are known. New text has none to match.
 */
export function useItemFits(
  session: DocumentSession,
  pageId: string,
  block: EditableBlock,
): Map<BlockItem, DraftFit> | undefined {
  const known = block.items.some(({ source }) => source.length);
  const [fits, setFits] = useState<Map<BlockItem, DraftFit> | undefined>(() => (known ? undefined : new Map()));
  useEffect(() => {
    if (!known) return;
    let live = true;
    /** @param found The numbers, or none when the page could not be measured. @returns Nothing. */
    const settle = (found: readonly ItemFit[]) => {
      if (live) setFits(new Map(found.map((fit, index) => [block.items[index]!, fit])));
    };
    session.measurePageBlock(pageId, block).then(settle, () => settle([]));
    return () => {
      live = false;
    };
  }, [session, pageId, block, known]);
  return fits;
}

/**
 * Leaves out the paragraph break that a browser takes along when a double or triple click reaches a paragraph's end,
 * so that typing over the picked words never joins two paragraphs.
 * @returns Nothing.
 */
function $leaveParagraphBreak(): void {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || selection.isCollapsed()) return;
  const end = selection.isBackward() ? selection.anchor : selection.focus;
  const next = end.getNode().getTopLevelElement();
  const previous = next?.getPreviousSibling();
  const atStart = end.offset === 0 && (end.type === "element" || end.getNode().is(next?.getFirstDescendant()));
  if (!atStart || !$isElementNode(previous)) return;
  const last = previous.getLastChild();
  if ($isTextNode(last)) end.set(last.getKey(), last.getTextContentSize(), "text");
  else end.set(previous.getKey(), previous.getChildrenSize(), "element");
}

/**
 * Keeps a double or triple click inside its paragraph.
 * @param editor The text editor.
 * @returns Nothing.
 */
export function useWordClicks(editor: LexicalEditor): void {
  useEffect(
    () =>
      editor.registerCommand(
        CLICK_COMMAND,
        ({ detail }) => {
          if (detail > 1) $leaveParagraphBreak();
          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    [editor],
  );
}

/** Where the caret goes: to a click in client coordinates, or to the end of the paragraph that holds a line. */
export type CaretPlace = ScreenPoint | { readonly endOf: string };

/**
 * Focuses the text as it opens. What was pressed is on screen already, so then the page stays where it is.
 * @param editor The text editor.
 * @param place The click or paragraph that opened the editor, if there was one.
 * @returns Nothing.
 */
export function useOpenFocus(editor: LexicalEditor, place: CaretPlace | undefined): void {
  const pressed = useRef(place !== undefined && !("endOf" in place));
  useEffect(() => {
    editor.update(
      () => {
        if (pressed.current) $addUpdateTag(SKIP_SCROLL_INTO_VIEW_TAG);
        editor.focus(() => editor.getRootElement()?.focus({ preventScroll: true }));
      },
      { discrete: true },
    );
  }, [editor]);
}

/**
 * Puts the caret where the text was clicked, once the editor is laid out.
 * @param editor The text editor.
 * @param place The click or paragraph that opened the editor, if there was one.
 * @param facesReady Whether the page fonts have loaded.
 * @param itemAt Finds the item whose marker was clicked, or that holds the line.
 * @returns Tells the hook that the user has touched the editor.
 */
export function usePlacedCaret(
  editor: LexicalEditor,
  place: CaretPlace | undefined,
  facesReady: boolean,
  itemAt?: (place: CaretPlace) => number | undefined,
): () => void {
  const placed = useRef(false);
  const interacted = useRef(false);
  const origin = useRef<{ left: number; top: number }>(null);
  useLayoutEffect(() => {
    if (!place) return;
    // The caret goes to the click once. When the page fonts finish loading it moves again only if the user has not
    // touched the editor yet and nothing is selected, so a word picked by double-click survives.
    if (placed.current && (interacted.current || !hasCaretOnly(editor))) return;
    placed.current = true;
    const root = editor.getRootElement();
    if (!root) return;
    // Scrolling to reveal the editor moves the click's place with it.
    const { left, top } = root.getBoundingClientRect();
    origin.current ??= { left, top };
    const at =
      "endOf" in place ? place : { x: place.x + left - origin.current.left, y: place.y + top - origin.current.top };
    const atEnd = "endOf" in at;
    const item = itemAt?.(at);
    const caret = "endOf" in at ? ({ kind: "end" } as const) : caretAtPoint(document, root, at);
    editor.update(() => {
      if (!atEnd) $addUpdateTag(SKIP_SCROLL_INTO_VIEW_TAG);
      if (item !== undefined) {
        const paragraph = $getRoot().getChildAtIndex(item);
        const edge = $isElementNode(paragraph) ? paragraph[atEnd ? "getLastChild" : "getFirstChild"]() : null;
        if ($isTextNode(edge)) {
          const selection = atEnd ? edge.select() : edge.select(0, 0);
          selection.setStyle(edge.getStyle());
          selection.setFormat(edge.getFormat());
          return;
        }
      }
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
  }, [place, editor, facesReady, itemAt]);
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
    /** Lets a reader who scrolls away go. @returns Nothing. */
    const cancel = () => window.clearTimeout(timer);
    viewport?.addEventListener("resize", reveal);
    window.addEventListener("wheel", cancel, { passive: true });
    window.addEventListener("touchmove", cancel, { passive: true });
    return () => {
      cancel();
      viewport?.removeEventListener("resize", reveal);
      window.removeEventListener("wheel", cancel);
      window.removeEventListener("touchmove", cancel);
    };
  }, [editor, touch]);
}
