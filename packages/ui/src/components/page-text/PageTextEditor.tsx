import { TEXT_OUTLINE_GAP, textFrameRect } from "../text-format/frame-edge";
import { screenBoxOf } from "../text-format/snap-guides";
import { pageSides, scaleSides, textBoxRect } from "../text-format/text-box-geometry";
import { TextBoxFrame } from "../text-format/TextBoxFrame";
import { penOffset, useTextBox, useTextGrowth } from "../text-format/use-text-box";
import {
  CSS_PIXELS_PER_POINT,
  pdfToScreen,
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
import { letterRuns, type LetterRuns } from "../text-format/letter-runs";
import { registerEditFonts } from "../text-format/register-edit-fonts";
import { fitEditorRuns, measurePdfRuns } from "../text-format/run-fit";
import { DraftBox } from "../text-format/DraftBox";
import {
  $loadPageTextRuns,
  editedPageTextRuns,
  FAMILIES,
  samePageTextRuns,
  type RunStyle,
} from "../text-format/text-runs";
import { useTextStyleDraft } from "../text-format/use-text-style";
import { useLineEdgeKeys, usePlacedCaret, useRevealOnTouch, useSourceFaces } from "./page-editor-hooks";
import { markDraftSelection, useTextPaint } from "../viewer/page-paint";
import { DraggedText } from "./DraggedText";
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
   * @returns The write result when a command is needed.
   */
  onDone(runs: readonly TextRun[] | null, offset?: ScreenPoint): Promise<boolean> | void;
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
  const [line] = useState(() => (object.runs?.length ? object.runs : [{ ...defaults, text: object.text }]));
  const [letters] = useState(() => letterRuns(line));

  return (
    <LexicalComposer
      initialConfig={{
        namespace: "ExistingPageText",
        theme: { text: { bold: "font-bold", italic: "italic", underline: "underline" } },
        editorState: () => $loadPageTextRuns(letters.runs, (id) => documentChoiceId(session, pageId, id)),
        onError: (error) => {
          throw error;
        },
      }}
    >
      <Draft {...props} line={line} letters={letters} defaults={defaults} />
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
  line,
  letters,
  defaults,
}: PageTextEditorProps & {
  /** The line as the page has it, and the part of it that is edited. */
  readonly line: readonly TextRun[];
  readonly letters: LetterRuns;
  readonly defaults: RunStyle;
}) {
  const source = letters.runs;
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
  });
  const [editor] = useLexicalComposerContext();
  const { session } = useEditorServices();
  const overlay = useRef<HTMLDivElement>(null);
  const finished = useRef(false);
  const commitPaint = useTextPaint(pageId);
  const scale = frame.zoom * CSS_PIXELS_PER_POINT;
  // The draft lies along the text, so where the page or the text is turned the outline's sides swap.
  const turn = (frame.rotation - (object.turn ?? 0) + 360) % 360;
  const [width, height] = turn % 180 ? [outline.height, outline.width] : [outline.width, outline.height];
  const touch = useMediaQuery(TOUCH_POINTER_QUERY);
  const inflate = focusZoomFactor(defaults.fontSize * scale, touch);
  useTextStyleDraft(editor, pageId, defaults, true);
  useLineEdgeKeys(editor);
  const facesReady = useSourceFaces(session, pageId, source);
  const marker = useRef<HTMLSpanElement>(null);
  // Until something changes the page's own ink stays in view, whatever face the browser has for it.
  const moved = offset.x !== 0 || offset.y !== 0;
  const ink = !edited || !facesReady;
  const opened = useRef<HTMLDivElement>(null);
  const view = useMemo(() => ({ scale: scale * inflate, inflate, rotation: turn }), [scale, inflate, turn]);
  /** @returns Whether the text no longer is what the page has. */
  const differs = useCallback(
    () => !samePageTextRuns(source, editedPageTextRuns(editor.getEditorState(), source, defaults)),
    [defaults, editor, source],
  );
  const growth = useTextGrowth(
    editor,
    {
      element: opened,
      width: (width - 2 * TEXT_OUTLINE_GAP) / scale,
      height: (height - 2 * TEXT_OUTLINE_GAP) / scale,
      edited: differs,
    },
    view,
    facesReady,
  );
  useEffect(
    () =>
      editor.registerUpdateListener(({ dirtyElements, dirtyLeaves }) => {
        if (dirtyElements.size || dirtyLeaves.size) setEdited(differs());
      }),
    [differs, editor],
  );

  useLayoutEffect(() => {
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return;
    const metrics = measurePdfRuns(ctx, source, scale * inflate, (id) => documentChoiceId(session, pageId, id));
    // How far the baseline lies below the top of the box, in the draft's own unturned layout.
    let below = height / 2;
    if (source[0]?.baseline) {
      const point = pdfToScreen(source[0].baseline, frame);
      const radians = (turn * Math.PI) / 180;
      const x = point.x - outline.x - outline.width / 2;
      const y = point.y - outline.y - outline.height / 2;
      below += y * Math.cos(radians) - x * Math.sin(radians);
    }
    const baseline = below * inflate;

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
  }, [
    outline.x,
    outline.y,
    outline.width,
    outline.height,
    editor,
    facesReady,
    frame,
    height,
    inflate,
    pageId,
    scale,
    session,
    source,
    turn,
    width,
  ]);

  const markInteracted = usePlacedCaret(editor, clickPoint, facesReady);
  useRevealOnTouch(editor, touch);

  /** @param keep Whether to commit the draft. @returns Nothing. */
  const finish = useCallback(
    (keep: boolean) => {
      if (finished.current) return;
      finished.current = true;
      const runs = keep ? editedPageTextRuns(editor.getEditorState(), source, defaults) : null;
      const offset = offsetRef.current;
      const whole = runs && !samePageTextRuns(source, runs) ? letters.restore(runs) : null;
      if (!keep || (!whole && !offset.x && !offset.y)) {
        onDone(null);
        return;
      }
      const changed = whole?.filter((run) => !line.some((old) => old.text === run.text && sameRunStyle(old, run)));
      const ready = changed?.length ? registerEditFonts(session, pageId, changed) : undefined;
      const commit = commitPaint(overlay.current, () => onDone(whole, offset), ready);
      if (onPendingCommit) onPendingCommit(commit);
      else
        void commit.catch(() => {
          onDone(null);
        });
    },
    [commitPaint, defaults, editor, letters, line, offsetRef, onDone, onPendingCommit, pageId, session, source],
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
    // The box keeps its start; only a blank typed before the first letter moves it.
    scaleSides({ ...growth, left: Math.max(0, growth.left) }, scale * inflate),
    {
      page: pageSides(object.bounds, { ...frame, turn: object.turn }, scale * inflate, TEXT_OUTLINE_GAP * inflate),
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
      {(moved || !ink) && (
        <DraggedText
          frame={frame}
          objects={[{ ...object, offset: ink ? offset : undefined }]}
          origin={{ x: outline.x + offset.x, y: outline.y + offset.y }}
        />
      )}
      <DraftBox
        width={width}
        height={height}
        inflate={inflate}
        rotation={turn}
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
          className="pointer-events-none absolute"
          style={{ inset: TEXT_OUTLINE_GAP * inflate }}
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
        <SelectionAlwaysOnDisplay onReposition={markDraftSelection} />
        <AutoFocusPlugin />
      </DraftBox>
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
