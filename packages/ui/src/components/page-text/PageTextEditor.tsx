import {
  TEXT_FRAME_CLASS,
  TEXT_FRAME_DASH,
  TEXT_FRAME_RADIUS,
  TEXT_FRAME_STROKE,
  TEXT_OUTLINE_GAP,
  textFrameRect,
} from "../text-format/frame-edge";
import { screenBoxOf } from "../text-format/snap-guides";
import { penOffset, useFrameMove } from "../text-format/FrameEdges";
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
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useEditorServices } from "../../editor/hooks";
import { useMediaQuery } from "../../hooks/use-media-query";
import { documentChoiceId } from "../text-format/font-model";
import { needsWords, registerEditFonts } from "../text-format/register-edit-fonts";
import { fitEditorRuns, measureSource } from "../text-format/run-fit";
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
   * @param byWords Whether its face draws no space, so its words must be placed one by one.
   * @returns Nothing.
   */
  onDone(runs: readonly TextRun[] | null, offset?: { x: number; y: number }, byWords?: boolean): void;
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
  const movement = useFrameMove({
    lines,
    frame,
    inset: TEXT_OUTLINE_GAP,
    skip: [object.id],
    origin: penOffset(screenBoxOf(object, frame), outline),
    typed: edited,
  });
  const [editor] = useLexicalComposerContext();
  const { session } = useEditorServices();
  const overlay = useRef<HTMLDivElement>(null);
  const finished = useRef(false);
  const scale = frame.zoom * CSS_PIXELS_PER_POINT;
  const box = pdfRectToScreen(object.bounds, frame);
  const width = object.bounds.width * scale + 2 * TEXT_OUTLINE_GAP;
  const height = object.bounds.height * scale + 2 * TEXT_OUTLINE_GAP;
  const touch = useMediaQuery(TOUCH_POINTER_QUERY);
  const inflate = focusZoomFactor(defaults.fontSize * scale, touch);
  useTextStyleDraft(editor, pageId, defaults, true);
  useLineEdgeKeys(editor);
  const facesReady = useSourceFaces(session, pageId, source);
  const marker = useRef<HTMLSpanElement>(null);
  // Until something changes the page's own ink stays in view, whatever face the browser has for it.
  const ink = !edited && movement.offset.x === 0 && movement.offset.y === 0;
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
    const loadedFamilies = new Set<string>();
    document.fonts.forEach((face) => {
      if (face.status === "loaded") loadedFamilies.add(face.family);
    });
    const metrics = measureSource(
      ctx,
      source.map((run, index) => {
        const next = source[index + 1]?.baseline;
        const id = run.font?.kind === "embedded" && run.font.documentFontId;
        const face = id ? `pdf-face-${documentChoiceId(session, pageId, id)}` : "";
        const family = FAMILIES[run.fontFamily ?? defaults.fontFamily].css;
        const style = run.italic ? "italic" : "normal";
        const font = `${style} ${run.bold ? 700 : 400} ${run.fontSize * scale * inflate}px ${face ? `${face}, ` : ""}${family}`;
        return {
          text: run.text,
          font,
          originalWidth: run.originalWidth,
          advance: next && run.baseline && Math.hypot(next.x - run.baseline.x, next.y - run.baseline.y),
          lead:
            run.textStart &&
            run.baseline &&
            Math.hypot(run.textStart.x - run.baseline.x, run.textStart.y - run.baseline.y),
          loadedFace: loadedFamilies.has(face) ? face : undefined,
        };
      }),
      scale * inflate,
    );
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
  }, [
    outline.y,
    defaults.fontFamily,
    editor,
    facesReady,
    frame,
    height,
    inflate,
    pageId,
    scale,
    session,
    source,
    width,
  ]);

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
        onDone(null, keep ? movement.offsetRef.current : undefined);
        return;
      }
      const changed = runs.filter((run) => !source.some((old) => old.text === run.text && sameRunStyle(old, run)));
      if (changed.length) {
        const commit = Promise.all([
          needsWords(session, pageId, changed),
          registerEditFonts(session, pageId, changed),
        ]).then(([byWords]) => onDone(runs, movement.offsetRef.current, byWords));
        onPendingCommit?.(commit);
      } else onDone(runs, movement.offsetRef.current);
    },
    [defaults, editor, movement.offsetRef, onDone, onPendingCommit, pageId, session, source],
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

  return (
    <div
      ref={overlay}
      data-page-text-editor=""
      data-annotation=""
      className="absolute z-4"
      style={{ left: outline.x + movement.offset.x, top: outline.y + movement.offset.y }}
    >
      {(movement.offset.x !== 0 || movement.offset.y !== 0) && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute"
          style={{
            left: -movement.offset.x,
            top: -movement.offset.y,
            width: outline.width,
            height: outline.height,
            backgroundColor: background,
          }}
        />
      )}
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
        onKeyDownCapture={(event) => {
          markInteracted();
          if (event.nativeEvent.isComposing || (event.key !== "Escape" && event.key !== "Enter")) return;
          event.preventDefault();
          event.stopPropagation();
          finish(event.key === "Enter");
        }}
      >
        {movement.edges}
        <div className="relative flex items-baseline self-start [&>div:first-child]:self-start">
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
        <SelectionAlwaysOnDisplay />
        <AutoFocusPlugin />
      </PageTextCover>
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-visible"
        width={outline.width}
        height={outline.height}
      >
        <rect
          data-text-editor-outline=""
          width={outline.width}
          height={outline.height}
          className={TEXT_FRAME_CLASS}
          rx={TEXT_FRAME_RADIUS}
          strokeWidth={TEXT_FRAME_STROKE}
          strokeDasharray={TEXT_FRAME_DASH}
        />
      </svg>
      <PageTextControls editor={editor} pageId={pageId} revision={revision} offset={movement.offset} finish={finish} />
    </div>
  );
}
