import { TEXT_OUTLINE_GAP, textFrameRect } from "../text-format/frame-edge";
import { screenBoxOf } from "../text-format/snap-guides";
import { pageSides, scaleGrowth, textBoxRect } from "../text-format/text-box-geometry";
import { LeftBehind, TextBoxFrame } from "../text-format/TextBoxFrame";
import { penOffset, useTextBox, useTextGrowth } from "../text-format/use-text-box";
import {
  CSS_PIXELS_PER_POINT,
  pdfToScreen,
  pdfRectToScreen,
  sameRunStyle,
  type PageFrame,
  type PageTextObject,
  type TextRun,
  type ScreenPoint,
} from "@pdf-editor/core";
import { AutoFocusPlugin } from "@lexical/react/LexicalAutoFocusPlugin";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { RichTextPlugin } from "@lexical/react/LexicalRichTextPlugin";
import { SelectionAlwaysOnDisplay } from "@lexical/react/LexicalSelectionAlwaysOnDisplay";
import {
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_HIGH,
  INSERT_LINE_BREAK_COMMAND,
  INSERT_PARAGRAPH_COMMAND,
  PASTE_COMMAND,
} from "lexical";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useEditorServices } from "../../editor/hooks";
import { useMediaQuery } from "../../hooks/use-media-query";
import { documentChoiceId } from "../text-format/font-model";
import { registerEditFonts } from "../text-format/register-edit-fonts";
import { fitEditorRuns, measurePdfRuns } from "../text-format/run-fit";
import { PageTextCover } from "../text-format/PageTextCover";
import {
  $loadPageTextRuns,
  editedPageTextRuns,
  FAMILIES,
  samePageTextRuns,
  type RunStyle,
} from "../text-format/text-runs";
import { useTextStyleDraft } from "../text-format/use-text-style";
import { useLineEdgeKeys, usePaperColour, usePlacedCaret, useRevealOnTouch, useSourceFaces } from "./page-editor-hooks";
import { PageTextControls } from "./PageTextControls";
import { focusZoomFactor, TOUCH_POINTER_QUERY } from "./focus-zoom";

import { usePageTextObjects } from "../annotations/use-page-annotations";

interface PageTextEditorProps {
  readonly object: PageTextObject;
  readonly frame: PageFrame;
  readonly pageId: string;
  readonly revision: number;
  readonly clickPoint?: ScreenPoint;
  /** @param commit Completion of font registration and draft dispatch. @returns Nothing. */
  onPendingCommit?(commit: Promise<void>): void;
  /**
   * @param runs The edited line, or null on cancel.
   * @param offset How far it was dragged, in screen pixels.
   * @returns Nothing.
   */
  onDone(runs: readonly TextRun[] | null, offset?: { x: number; y: number }): void;
}

/**
 * Opens the PDF line in Lexical, keeping its source run boundaries for the edit command.
 * @param props The original line, page geometry and completion callback.
 * @returns The in-place editor and its formatting controls.
 */
export function PageTextEditor(props: PageTextEditorProps) {
  const { object, pageId } = props;
  const { session } = useEditorServices();
  const [defaults] = useState<RunStyle>(() => ({
    fontFamily: object.style.family === "serif" ? "Times" : object.style.family === "mono" ? "Courier" : "Helvetica",
    fontSize: object.fontSize,
    color: object.color,
    bold: object.style.bold,
    italic: object.style.italic,
    underline: false,
  }));
  const [source] = useState(() => (object.runs?.length ? object.runs : [{ ...defaults, text: object.text }]));

  return (
    <LexicalComposer
      initialConfig={{
        namespace: "ExistingPageText",
        theme: { text: { bold: "font-bold", italic: "italic", underline: "underline" } },
        editorState: () => $loadPageTextRuns(source, (id) => documentChoiceId(session, pageId, id)),
        onError: (error) => {
          throw error;
        },
      }}
    >
      <Draft {...props} source={source} defaults={defaults} />
    </LexicalComposer>
  );
}

/**
 * Draws the draft over the page and commits or discards the line as a unit.
 * @param props The page, source runs, defaults and completion callback.
 * @returns The editable line and its live style controls.
 */
function Draft({
  object,
  frame,
  pageId,
  revision,
  clickPoint,
  onPendingCommit,
  onDone,
  source,
  defaults,
}: PageTextEditorProps & {
  readonly source: readonly TextRun[];
  readonly defaults: RunStyle;
}) {
  const outline = textFrameRect(object.bounds, frame);
  const lines = usePageTextObjects(pageId, revision, true);
  const [edited, setEdited] = useState(false);
  const { outlineRef, offset, offsetRef, step, guides } = useTextBox({
    lines,
    frame,
    skip: [object.id],
    origin: penOffset(screenBoxOf(object, frame), {
      x: outline.x + TEXT_OUTLINE_GAP,
      y: outline.y + TEXT_OUTLINE_GAP,
    }),
    typed: edited,
  });
  const [editor] = useLexicalComposerContext();
  const { session } = useEditorServices();
  const overlay = useRef<HTMLDivElement>(null);
  const finished = useRef(false);
  const scale = frame.zoom * CSS_PIXELS_PER_POINT;
  const box = pdfRectToScreen(object.bounds, frame);
  // The draft lies along the text, so on a turned page the outline's sides swap.
  const [width, height] = frame.rotation % 180 ? [outline.height, outline.width] : [outline.width, outline.height];
  const touch = useMediaQuery(TOUCH_POINTER_QUERY);
  const inflate = focusZoomFactor(defaults.fontSize * scale, touch);
  useTextStyleDraft(editor, pageId, defaults, true);
  useLineEdgeKeys(editor);
  const facesReady = useSourceFaces(session, pageId, source);
  const marker = useRef<HTMLSpanElement>(null);
  // Until something changes the page's own ink stays in view, whatever face the browser has for it.
  const moved = offset.x !== 0 || offset.y !== 0;
  const ink = !edited && !moved;
  const opened = useRef<HTMLDivElement>(null);
  const view = useMemo(
    () => ({ scale: scale * inflate, inflate, rotation: frame.rotation }),
    [scale, inflate, frame.rotation],
  );
  const growth = useTextGrowth(editor, opened, view, facesReady);
  useEffect(
    () =>
      editor.registerUpdateListener(({ editorState, dirtyElements, dirtyLeaves }) => {
        if (!dirtyElements.size && !dirtyLeaves.size) return;
        setEdited(!samePageTextRuns(source, editedPageTextRuns(editorState, source, defaults)));
      }),
    [defaults, editor, source],
  );

  useLayoutEffect(() => {
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return;
    const metrics = measurePdfRuns(ctx, source, scale * inflate, (id) => documentChoiceId(session, pageId, id));
    const baselinePoint = source[0]?.baseline;
    const baseline = (baselinePoint ? pdfToScreen(baselinePoint, frame).y - outline.y : height / 2) * inflate;

    /** @returns Nothing. */
    const fit = () => {
      const root = editor.getRootElement();
      if (!root || !marker.current) return;
      fitEditorRuns(root, ctx, metrics, (width - 2 * TEXT_OUTLINE_GAP) * inflate);
      root.style.top = `${baseline - marker.current.offsetTop}px`;
    };
    fit();
    return editor.registerUpdateListener(({ dirtyElements, dirtyLeaves }) => {
      if (dirtyElements.size || dirtyLeaves.size) fit();
    });
  }, [outline.y, editor, facesReady, frame, height, inflate, pageId, scale, session, source, width]);

  const markInteracted = usePlacedCaret(editor, clickPoint, facesReady);
  useRevealOnTouch(editor, touch);
  const background = usePaperColour(overlay, box, object.color);

  /** @param keep Whether to commit the draft. @returns Nothing. */
  const finish = useCallback(
    (keep: boolean) => {
      if (finished.current) return;
      finished.current = true;
      const runs = keep ? editedPageTextRuns(editor.getEditorState(), source, defaults) : null;
      if (!runs || samePageTextRuns(source, runs)) {
        onDone(null, keep ? offsetRef.current : undefined);
        return;
      }
      const changed = runs.filter((run) => !source.some((old) => old.text === run.text && sameRunStyle(old, run)));
      if (changed.length) {
        const commit = registerEditFonts(session, pageId, changed).then(() => onDone(runs, offsetRef.current));
        onPendingCommit?.(commit);
      } else onDone(runs, offsetRef.current);
    },
    [defaults, editor, offsetRef, onDone, onPendingCommit, pageId, session, source],
  );

  useEffect(() => {
    const paste = editor.registerCommand(
      PASTE_COMMAND,
      (event) => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection) || !("clipboardData" in event) || !event.clipboardData) return false;
        event.preventDefault();
        selection.insertText(
          event.clipboardData
            .getData("text/plain")
            .replace(/\r\n?|\n/g, " ")
            .replaceAll("\0", ""),
        );
        return true;
      },
      COMMAND_PRIORITY_HIGH,
    );
    /** @returns Whether the browser's Enter action was handled. */
    const enter = () => {
      queueMicrotask(() => finish(true));
      return true;
    };
    const lineBreak = editor.registerCommand(INSERT_LINE_BREAK_COMMAND, enter, COMMAND_PRIORITY_HIGH);
    const paragraph = editor.registerCommand(INSERT_PARAGRAPH_COMMAND, enter, COMMAND_PRIORITY_HIGH);
    return () => {
      paste();
      lineBreak();
      paragraph();
    };
  }, [editor, finish]);

  const rect = textBoxRect(
    { width: width * inflate, height: height * inflate },
    scaleGrowth({ ...growth, left: 0 }, scale * inflate),
    {
      page: pageSides(object.bounds, frame, scale * inflate, TEXT_OUTLINE_GAP * inflate),
    },
  );
  return (
    <div
      ref={overlay}
      data-page-text-editor=""
      data-annotation=""
      className="absolute z-4"
      style={{ left: outline.x + offset.x, top: outline.y + offset.y }}
    >
      {moved && <LeftBehind offset={offset} width={outline.width} height={outline.height} colour={background} />}
      <PageTextCover
        background={ink ? "transparent" : background}
        width={width}
        height={height}
        inflate={inflate}
        rotation={frame.rotation}
        style={
          {
            "--pdf-text-scale": `${scale * inflate}px`,
            left: (outline.width - width) / 2,
            top: (outline.height - height) / 2,
            paddingInline: TEXT_OUTLINE_GAP * inflate,
            fontSize: defaults.fontSize * scale * inflate,
            // Keep the PDF ink visible while a focused draft waits for its source faces and is refitted.
            opacity: facesReady ? undefined : 0,
            lineHeight: 1,
            fontFamily: FAMILIES[defaults.fontFamily].css,
          } as CSSProperties
        }
        onPointerDownCapture={markInteracted}
      >
        <div
          ref={opened}
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-0"
          style={{ width: width * inflate, height: height * inflate }}
        />
        <div
          className="relative flex items-baseline self-start [&>div:first-child]:self-start"
          onKeyDownCapture={(event) => {
            markInteracted();
            if (event.nativeEvent.isComposing || (event.key !== "Escape" && event.key !== "Enter")) return;
            event.preventDefault();
            event.stopPropagation();
            finish(event.key === "Enter");
          }}
        >
          <span ref={marker} aria-hidden="true" className="w-0 shrink-0" />
          <RichTextPlugin
            contentEditable={
              <ContentEditable
                aria-label="Page text"
                aria-multiline={false}
                enterKeyHint="done"
                spellCheck
                className={
                  "relative min-w-full whitespace-pre antialiased caret-paper-focus outline-none " +
                  (ink ? "[-webkit-text-fill-color:transparent] [&_*]:decoration-transparent!" : "")
                }
              />
            }
            ErrorBoundary={LexicalErrorBoundary}
          />
        </div>
        <TextBoxFrame ref={outlineRef} box={rect} inflate={inflate} onStep={step} onReturn={() => editor.focus()} />
        <SelectionAlwaysOnDisplay />
        <AutoFocusPlugin />
      </PageTextCover>
      {guides}
      <PageTextControls
        editor={editor}
        pageId={pageId}
        revision={revision}
        box={JSON.stringify([offset, rect])}
        finish={finish}
      />
    </div>
  );
}
