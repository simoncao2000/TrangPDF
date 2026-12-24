import {
  CSS_PIXELS_PER_POINT,
  editableBlock,
  runsSignature,
  type EditableBlock,
  type PageFrame,
  type PageTextObject,
  type ScreenPoint,
  type TextBlock,
  type TextRun,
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
  mergeRegister,
  PASTE_COMMAND,
  type LexicalEditor,
} from "lexical";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useEditorServices } from "../../editor/hooks";
import { useMediaQuery } from "../../hooks/use-media-query";
import { documentChoiceId } from "../text-format/font-model";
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
import { PageTextCover } from "../text-format/PageTextCover";
import { registerEditFonts } from "../text-format/register-edit-fonts";
import { fitEditorRuns, measurePdfRuns } from "../text-format/run-fit";
import { editedPageTextRuns, runFamily, type RunStyle } from "../text-format/text-runs";
import { useTextStyleDraft } from "../text-format/use-text-style";
import { blockLeft, inkEdge, localRect, type EditorView } from "./block-geometry";
import { $loadBlock, blockPieces, editedItems, keepOriginalLines } from "./block-lexical";
import { BlockMarkers } from "./BlockMarkers";
import { focusZoomFactor, TOUCH_POINTER_QUERY } from "./focus-zoom";
import { usePaperColour, usePlacedCaret, useRevealOnTouch, useSourceFaces } from "./page-editor-hooks";
import { PageTextControls } from "./PageTextControls";
import { useBlockItems } from "./use-block-items";

/** What closing the editor asks for. */
export interface BlockDraft {
  /** The edited block, or null when its text and look are unchanged. */
  readonly block: EditableBlock | null;
  /** How far the block was dragged, in screen pixels. */
  readonly offset: ScreenPoint;
}

interface BlockEditorProps {
  readonly block: TextBlock;
  /** The page's text, which holds the block's fragments. */
  readonly objects: readonly PageTextObject[];
  readonly frame: PageFrame;
  readonly pageId: string;
  readonly revision: number;
  readonly clickPoint?: ScreenPoint;
  /** @param commit Completion of font registration and draft dispatch. @returns Nothing. */
  onPendingCommit?(commit: Promise<void>): void;
  /** @param draft The changes, or null on cancel. @returns Nothing. */
  onDone(draft: BlockDraft | null): void;
}

/**
 * Opens a block of page text in place. Until something is typed every line stays exactly where the page has it; an
 * edit rewraps its paragraph from that line down.
 * @param props The block, the page geometry and the completion callback.
 * @returns The editor and its formatting controls.
 */
export function BlockEditor(props: BlockEditorProps) {
  const { block, objects, pageId } = props;
  const { session } = useEditorServices();
  const [editable] = useState(() => editableBlock(block, objects, props.frame.cropBox));
  const [pieces] = useState(() => blockPieces(editable));
  const [source] = useState(() => pieces.map(({ run }) => run));
  const [defaults] = useState<RunStyle>(() => {
    const { fontFamily = "Helvetica", fontSize, color, bold, italic } = editable.items[0]!.runs[0]!;
    return { fontFamily, fontSize, color, bold, italic, underline: false };
  });
  const faceId = useCallback((id: string) => documentChoiceId(session, pageId, id), [session, pageId]);
  return (
    <LexicalComposer
      initialConfig={{
        namespace: "ExistingPageBlock",
        theme: { text: { bold: "font-bold", italic: "italic", underline: "underline" } },
        editorState: () => {
          $loadBlock(pieces, faceId);
        },
        onError: (error) => {
          throw error;
        },
      }}
    >
      <Draft {...props} editable={editable} source={source} defaults={defaults} faceId={faceId} />
    </LexicalComposer>
  );
}

/**
 * Makes Enter and pasted line breaks start a new paragraph, and pastes plain text only.
 * @param editor The editor.
 * @param commitLine Commits an independently opened line on Enter.
 * @returns Nothing.
 */
function usePlainParagraphs(editor: LexicalEditor, commitLine?: () => void): void {
  useEffect(
    () =>
      mergeRegister(
        editor.registerCommand(
          INSERT_LINE_BREAK_COMMAND,
          () => editor.dispatchCommand(INSERT_PARAGRAPH_COMMAND, undefined),
          COMMAND_PRIORITY_HIGH,
        ),
        editor.registerCommand(
          INSERT_PARAGRAPH_COMMAND,
          () => {
            if (!commitLine) return false;
            queueMicrotask(commitLine);
            return true;
          },
          COMMAND_PRIORITY_HIGH,
        ),
        editor.registerCommand(
          PASTE_COMMAND,
          (event) => {
            if (!$isRangeSelection($getSelection()) || !("clipboardData" in event) || !event.clipboardData)
              return false;
            event.preventDefault();
            const value = event.clipboardData.getData("text/plain").replaceAll("\0", "");
            if (commitLine) {
              $getSelection()!.insertText(value.replace(/\r\n?|\n/g, " "));
              return true;
            }
            const lines = value.trimEnd().split(/\r\n?|\n/);
            for (const [index, line] of lines.entries()) {
              // Inserting a paragraph replaces the selection.
              const selection = $getSelection();
              if (!$isRangeSelection(selection)) break;
              if (index) selection.insertParagraph();
              const target = index ? $getSelection() : selection;
              if ($isRangeSelection(target)) target.insertText(line);
            }
            return true;
          },
          COMMAND_PRIORITY_HIGH,
        ),
      ),
    [editor, commitLine],
  );
}

/**
 * Draws the draft over the page and commits or discards the block as a unit.
 * @param props The editor's props, the block as items, and its base style.
 * @returns The editable block and its live style controls.
 */
function Draft({
  block,
  objects,
  editable,
  source,
  defaults,
  faceId,
  frame,
  pageId,
  revision,
  clickPoint,
  onPendingCommit,
  onDone,
}: BlockEditorProps & {
  readonly editable: EditableBlock;
  readonly source: readonly TextRun[];
  readonly defaults: RunStyle;
  /** @param id A PDF font id. @returns Its browser preview family id. */
  faceId(id: string): string;
}) {
  const [editor] = useLexicalComposerContext();
  const { session } = useEditorServices();
  const overlay = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const finished = useRef(false);
  const outline = textFrameRect(block.bounds, frame);
  const loneLine = block.lines.length === 1;
  const first = editable.items[0]?.source[0];
  const firstLine = objects.find(({ id }) => id === first?.ids[0]);
  const movement = useFrameMove({
    inset: TEXT_OUTLINE_GAP,
    lines: objects,
    frame,
    skip: block.lineIds,
    ...(firstLine ? { origin: penOffset(screenBoxOf(firstLine, frame), outline) } : {}),
  });
  const pixels = frame.zoom * CSS_PIXELS_PER_POINT;
  const touch = useMediaQuery(TOUCH_POINTER_QUERY);
  const inflate = focusZoomFactor(defaults.fontSize * pixels, touch);
  const scale = pixels * inflate;
  const width = block.bounds.width * pixels + 2 * TEXT_OUTLINE_GAP;
  const height = block.bounds.height * pixels + 2 * TEXT_OUTLINE_GAP;
  useTextStyleDraft(editor, pageId, defaults, true);
  const [faceRuns] = useState(() => [
    ...source,
    ...editable.items.flatMap(({ marker }) => (marker ? [marker.run] : [])),
  ]);
  const facesReady = useSourceFaces(session, pageId, faceRuns);
  const moved = movement.offset.x !== 0 || movement.offset.y !== 0;
  const view = useMemo<EditorView>(() => {
    const geometry = { scale, inflate, rotation: frame.rotation, facesReady, moved, tracking: new Map() };
    const runs = firstLine?.runs;
    if (
      !facesReady ||
      !loneLine ||
      !firstLine ||
      !runs?.length ||
      runs.length !== source.length ||
      runs.some(({ text }, index) => text !== source[index]!.text)
    )
      return geometry;
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return geometry;
    const metrics = measurePdfRuns(ctx, runs, scale, faceId);
    return {
      ...geometry,
      lineFit: {
        inkLeft: firstLine.bounds.x,
        /** @param paragraph The draft line. @returns Nothing. */
        fit: (paragraph) => fitEditorRuns(paragraph, ctx, metrics, firstLine.bounds.width * scale),
      },
    };
  }, [scale, inflate, frame.rotation, facesReady, moved, loneLine, firstLine, source, faceId]);
  useEffect(() => keepOriginalLines(editor), [editor]);
  const { items, latest, tops, growth, change } = useBlockItems(editor, editable, view);
  const background = usePaperColour(
    overlay,
    {
      left: outline.x + TEXT_OUTLINE_GAP,
      top: outline.y + TEXT_OUTLINE_GAP,
      width: outline.width - 2 * TEXT_OUTLINE_GAP,
      height: outline.height - 2 * TEXT_OUTLINE_GAP,
    },
    defaults.color,
  );
  const left = blockLeft(editable);
  const gap = TEXT_OUTLINE_GAP * inflate;
  const { bounds } = block;
  const baseline = (bounds.y + bounds.height - editable.baseline) * scale + gap;

  useLayoutEffect(() => {
    if (!text.current || !probe.current) return;
    const paragraph = loneLine && editor.getRootElement()?.firstElementChild;
    const inlineProbe = paragraph ? document.createElement("span") : undefined;
    if (inlineProbe && paragraph) {
      inlineProbe.style.display = "inline-block";
      paragraph.prepend(inlineProbe);
    }
    const mark = localRect(inlineProbe ?? probe.current, text.current, view);
    inlineProbe?.remove();
    text.current.style.top = `${baseline - mark.y - mark.height}px`;
  }, [baseline, editor, loneLine, view]);
  const markInteracted = usePlacedCaret(editor, clickPoint, facesReady);
  useRevealOnTouch(editor, touch);

  /** @param keep Whether to commit the draft. @returns Nothing. */
  const finish = useCallback(
    (keep: boolean) => {
      if (finished.current) return;
      finished.current = true;
      if (!keep) {
        onDone(null);
        return;
      }
      const state = editor.getEditorState();
      const edited = loneLine
        ? [{ ...editable.items[0]!, runs: editedPageTextRuns(state, source, defaults) }]
        : editedItems(state, latest.current, { source, defaults });
      const same =
        edited.length === editable.items.length &&
        edited.every(({ runs }, index) => runsSignature(runs) === runsSignature(editable.items[index]!.runs));
      const draft = { offset: movement.offsetRef.current };
      if (same) {
        onDone({ ...draft, block: null });
        return;
      }
      // Words are placed one by one, so no face has to write a blank, and unchanged items need no font at all.
      const before = new Set(editable.items.map((item) => runsSignature(item.runs)));
      const runs = edited
        .filter((item) => !before.has(runsSignature(item.runs)))
        .flatMap((item) => item.runs.map((run) => ({ ...run, text: run.text.replace(/\s+/gu, "") })))
        .filter(({ text }) => text);
      const commit = registerEditFonts(session, pageId, runs).then(() =>
        onDone({ ...draft, block: { ...editable, items: edited } }),
      );
      onPendingCommit?.(commit);
    },
    [
      defaults,
      editable,
      editor,
      latest,
      loneLine,
      movement.offsetRef,
      onDone,
      onPendingCommit,
      pageId,
      session,
      source,
    ],
  );

  /** @returns Nothing. */
  const commitLine = useCallback(() => finish(true), [finish]);
  usePlainParagraphs(editor, loneLine ? commitLine : undefined);
  const { offset } = movement;
  const edge = change && inkEdge(editable, change);
  const coverTop = edge === undefined || edge === null ? 0 : (bounds.y + bounds.height - edge) * scale + gap;
  return (
    <div
      ref={overlay}
      data-page-text-editor=""
      data-annotation=""
      className="absolute z-4"
      style={{ left: outline.x + offset.x, top: outline.y + offset.y }}
    >
      {moved && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute"
          style={{
            left: -offset.x,
            top: -offset.y,
            width: outline.width,
            height: outline.height,
            backgroundColor: background,
          }}
        />
      )}
      <PageTextCover
        background="transparent"
        width={width}
        height={height}
        inflate={inflate}
        rotation={frame.rotation}
        style={
          {
            "--pdf-text-scale": `${scale}px`,
            // Keep the PDF ink visible while the draft waits for its source faces.
            opacity: facesReady ? undefined : 0,
            left: (outline.width - width) / 2,
            top: (outline.height - height) / 2,
            width: width * inflate,
            height: height * inflate,
            fontFamily: runFamily(editable.items[0]!.runs[0]!, faceId),
            fontSize: defaults.fontSize * scale,
          } as CSSProperties
        }
        onPointerDownCapture={markInteracted}
        onKeyDownCapture={(event) => {
          markInteracted();
          const commit = event.key === "Enter" && (loneLine || event.metaKey || event.ctrlKey);
          if (event.nativeEvent.isComposing || (event.key !== "Escape" && !commit)) return;
          event.preventDefault();
          event.stopPropagation();
          finish(commit);
        }}
      >
        {change && !moved && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0"
            style={{ top: coverTop, backgroundColor: background }}
          />
        )}
        <div className="absolute inset-x-0 top-0" style={{ height: height * inflate + growth }}>
          {movement.edges}
          <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full overflow-visible">
            <rect
              data-text-editor-outline=""
              width="100%"
              height="100%"
              className={TEXT_FRAME_CLASS}
              rx={TEXT_FRAME_RADIUS}
              strokeWidth={TEXT_FRAME_STROKE * inflate}
              strokeDasharray={TEXT_FRAME_DASH}
            />
          </svg>
        </div>
        <div
          ref={text}
          className="absolute"
          style={{
            left: (left - bounds.x) * scale + gap,
            width: (editable.right - left) * scale,
          }}
        >
          <div
            aria-hidden="true"
            className="invisible absolute"
            style={{ lineHeight: `${editable.items[0]!.pitch * scale}px` }}
          >
            <span ref={probe} className="inline-block size-0" />
          </div>
          <RichTextPlugin
            contentEditable={
              <ContentEditable
                aria-label={loneLine ? "Page text" : "Paragraph text"}
                aria-multiline={!loneLine}
                enterKeyHint={loneLine ? "done" : undefined}
                spellCheck
                className={
                  "relative min-w-full whitespace-pre-wrap antialiased caret-paper-focus outline-none " +
                  "[&_[data-lexical-text]]:leading-[0] " +
                  (editable.items[0]!.fitWidth ? "[overflow-wrap:anywhere]" : "[overflow-wrap:normal]")
                }
              />
            }
            ErrorBoundary={LexicalErrorBoundary}
          />
          <BlockMarkers items={items} tops={tops} change={change} scale={scale} left={left} faceId={faceId} />
        </div>
        <SelectionAlwaysOnDisplay />
        <AutoFocusPlugin />
      </PageTextCover>
      <PageTextControls editor={editor} pageId={pageId} revision={revision} offset={offset} finish={finish} />
    </div>
  );
}
