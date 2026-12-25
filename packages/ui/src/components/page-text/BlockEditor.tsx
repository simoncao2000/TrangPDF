import {
  blockEdges,
  CSS_PIXELS_PER_POINT,
  editableBlock,
  resizeBlock,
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
import { TEXT_OUTLINE_GAP, textFrameRect } from "../text-format/frame-edge";
import { screenBoxOf } from "../text-format/snap-guides";
import { pageSides, scaleSides, textBoxRect, type Edges } from "../text-format/text-box-geometry";
import { LeftBehind, TextBoxFrame } from "../text-format/TextBoxFrame";
import { penOffset, useTextBox, useTextGrowth } from "../text-format/use-text-box";
import { PageTextCover } from "../text-format/PageTextCover";
import { registerEditFonts } from "../text-format/register-edit-fonts";
import { letterRuns } from "../text-format/letter-runs";
import { fitEditorRuns, measurePdfRuns } from "../text-format/run-fit";
import { editedPageTextRuns, runFamily, type RunStyle } from "../text-format/text-runs";
import { useTextStyleDraft } from "../text-format/use-text-style";
import { blockLeft, inkEdge, localRect, type EditorView } from "./block-geometry";
import { $loadBlock, blockPieces, editedItems, keepOriginalLines } from "./block-lexical";
import { BlockMarkers } from "./BlockMarkers";
import { focusZoomFactor, TOUCH_POINTER_QUERY } from "./focus-zoom";
import { useLineEdgeKeys, usePaperColour, usePlacedCaret, useRevealOnTouch, useSourceFaces } from "./page-editor-hooks";
import { PageTextControls } from "./PageTextControls";
import { useBlockItems } from "./use-block-items";

/** What closing the editor asks for. */
export interface BlockDraft {
  /** The edited block, or null when its text and look are unchanged. */
  readonly block: EditableBlock | null;
  /** How far the block was dragged, in screen pixels. */
  readonly offset: ScreenPoint;
  /** How much taller the text became, in points. */
  readonly growth: number;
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
 * Finds where a lone line's baseline falls: its fitted runs are boxes of their own, so it is read from the line
 * itself. The editor watches its own content, so a copy beside it is measured.
 * @param paragraph The line.
 * @param host An element outside the editor's content.
 * @param view The editor's scale and turn.
 * @returns A box standing on the baseline, from the line's top left.
 */
function baselineOfCopy(paragraph: HTMLElement, host: HTMLElement, view: EditorView) {
  const copy = paragraph.cloneNode(true) as HTMLElement;
  copy.style.position = "absolute";
  copy.style.visibility = "hidden";
  for (const { style } of copy.querySelectorAll<HTMLElement>("[data-lexical-text]")) style.lineHeight ||= "0";
  const mark = document.createElement("span");
  mark.style.display = "inline-block";
  copy.prepend(mark);
  host.append(copy);
  const found = localRect(mark, copy, view);
  copy.remove();
  return found;
}

/**
 * Makes Enter and pasted line breaks start a new paragraph, and pastes plain text only.
 * @param editor The editor.
 * @param commitLine Given for a lone line: Enter commits it and pasted line breaks become spaces.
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
  const { bounds } = block;
  const opened = useRef<HTMLDivElement>(null);
  /** The outline as drawn, in layout pixels, and its column in points when the box is sized. */
  const drawn = useRef({ left: 0, width: 0, scale: 1, gap: 0 });
  const { outlineRef, offset, offsetRef, column, step, guides } = useTextBox({
    lines: objects,
    frame,
    skip: block.lineIds,
    ...(firstLine && {
      origin: penOffset(screenBoxOf(firstLine, frame), {
        x: outline.x + TEXT_OUTLINE_GAP,
        y: outline.y + TEXT_OUTLINE_GAP,
      }),
    }),
    resize: {
      /** @returns The edges the outline shows. */
      shown: () => {
        const { left, width, scale, gap } = drawn.current;
        return { left: bounds.x + left / scale, right: bounds.x + (left + width - 2 * gap) / scale };
      },
      /** @param from The edges before. @param side The one that moved. @param dx How far. @returns The new edges. */
      apply: (from: Edges, side: keyof Edges, dx: number) => {
        const { x, width } = frame.cropBox;
        const to = Math.min(x + width, Math.max(x, from[side] + dx));
        // The box itself knows how narrow it may get.
        return blockEdges(resizeBlock(resizeBlock(editable, from), { ...from, [side]: to }));
      },
    },
  });
  const shaped = useMemo(() => (column ? resizeBlock(editable, column) : editable), [editable, column]);
  const pixels = frame.zoom * CSS_PIXELS_PER_POINT;
  const touch = useMediaQuery(TOUCH_POINTER_QUERY);
  const inflate = focusZoomFactor(defaults.fontSize * pixels, touch);
  const scale = pixels * inflate;
  const width = block.bounds.width * pixels + 2 * TEXT_OUTLINE_GAP;
  const height = block.bounds.height * pixels + 2 * TEXT_OUTLINE_GAP;
  useTextStyleDraft(editor, pageId, defaults, true);
  useLineEdgeKeys(editor);
  const [faceRuns] = useState(() => [
    ...source,
    ...editable.items.flatMap(({ marker }) => (marker ? [marker.run] : [])),
  ]);
  const facesReady = useSourceFaces(session, pageId, faceRuns);
  const moved = offset.x !== 0 || offset.y !== 0;
  const redrawn = moved || column !== null;
  const left = blockLeft(editable);
  const textLeft = blockLeft(shaped);
  const right = left + shaped.right - textLeft;
  const fixed = !!shaped.fixedWidth;
  const rewrap = column !== null;
  const view = useMemo<EditorView>(() => {
    const geometry = {
      scale,
      inflate,
      rotation: frame.rotation,
      // Fonts that finish loading change every width, so they lay the text out again.
      facesReady,
      redrawn,
      right,
      fixed,
      rewrap,
      tracking: new Map(),
    };
    const { runs } = letterRuns(firstLine?.runs ?? []);
    const unchanged = runs.length === source.length && runs.every(({ text }, index) => text === source[index]!.text);
    const ctx = facesReady && loneLine && unchanged ? document.createElement("canvas").getContext("2d") : null;
    if (!ctx || !firstLine) return geometry;
    const metrics = measurePdfRuns(ctx, runs, scale, faceId);
    return {
      ...geometry,
      lineFit: {
        inkLeft: firstLine.bounds.x,
        /** @param paragraph The draft line. @returns Nothing. */
        fit: (paragraph: HTMLElement) => fitEditorRuns(paragraph, ctx, metrics, firstLine.bounds.width * scale),
      },
    };
  }, [scale, inflate, frame.rotation, facesReady, redrawn, right, fixed, rewrap, loneLine, firstLine, source, faceId]);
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
  const gap = TEXT_OUTLINE_GAP * inflate;
  const baseline = (bounds.y + bounds.height - editable.baseline) * scale + gap;

  useLayoutEffect(() => {
    if (!text.current || !probe.current) return;
    const paragraph = loneLine && editor.getRootElement()?.firstElementChild;
    const mark = paragraph
      ? baselineOfCopy(paragraph as HTMLElement, text.current, view)
      : localRect(probe.current, text.current, view);
    text.current.style.top = `${baseline - mark.y - mark.height}px`;
  }, [baseline, editor, loneLine, view]);
  const markInteracted = usePlacedCaret(editor, clickPoint, facesReady);
  useRevealOnTouch(editor, touch);
  const textGrowth = useTextGrowth(editor, opened, view, facesReady);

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
      const draft = { offset: offsetRef.current, growth: growth / scale };
      if (same && !column) {
        onDone({ ...draft, block: null });
        return;
      }
      // Words are placed one by one, so no face has to write a blank, and unchanged items need no font at all.
      // A resized box is written again as a whole.
      const before = new Set(column ? [] : editable.items.map((item) => runsSignature(item.runs)));
      const runs = edited
        .filter((item) => !before.has(runsSignature(item.runs)))
        .flatMap((item) => item.runs.map((run) => ({ ...run, text: run.text.replace(/\s+/gu, "") })))
        .filter(({ text }) => text);
      const written = { ...editable, items: edited };
      const commit = registerEditFonts(session, pageId, runs).then(() =>
        onDone({ ...draft, block: column ? resizeBlock(written, column) : written }),
      );
      onPendingCommit?.(commit);
    },
    [
      column,
      defaults,
      editable,
      editor,
      growth,
      latest,
      loneLine,
      offsetRef,
      onDone,
      onPendingCommit,
      pageId,
      scale,
      session,
      source,
    ],
  );

  /** @returns Nothing. */
  const commitLine = useCallback(() => finish(true), [finish]);
  usePlainParagraphs(editor, loneLine ? commitLine : undefined);
  const edge = change && inkEdge(editable, change);
  const coverTop = edge === undefined || edge === null ? 0 : (bounds.y + bounds.height - edge) * scale + gap;
  const sized = shaped.fixedWidth ? blockEdges(shaped) : undefined;
  // Text that starts at the column's left never reaches further left; only centred and right aligned text does.
  const anchored = editable.items.every(({ align }) => align === "left" || align === "justify");
  const grown = scaleSides(anchored ? { ...textGrowth, left: Math.max(0, textGrowth.left) } : textGrowth, scale);
  const rect = textBoxRect({ width: width * inflate, height: height * inflate }, grown, {
    page: pageSides(bounds, frame, scale, gap),
    column: sized && {
      left: (sized.left - bounds.x) * scale,
      right: (sized.right - bounds.x) * scale + 2 * gap,
    },
  });
  useLayoutEffect(() => {
    drawn.current = { left: rect.left, width: rect.width, scale, gap };
  });
  return (
    <div
      ref={overlay}
      data-page-text-editor=""
      data-annotation=""
      className="absolute z-4"
      style={{ left: outline.x + offset.x, top: outline.y + offset.y }}
    >
      {redrawn && <LeftBehind offset={offset} width={outline.width} height={outline.height} colour={background} />}
      <PageTextCover
        background="transparent"
        width={width}
        height={height}
        inflate={inflate}
        rotation={frame.rotation}
        style={
          {
            "--pdf-text-scale": `${scale}px`,
            left: (outline.width - width) / 2,
            top: (outline.height - height) / 2,
            width: width * inflate,
            height: height * inflate,
            fontFamily: runFamily(editable.items[0]!.runs[0]!, faceId),
            fontSize: defaults.fontSize * scale,
            // Keep the PDF ink visible while the draft waits for its source faces.
            opacity: facesReady ? undefined : 0,
          } as CSSProperties
        }
        onPointerDownCapture={markInteracted}
      >
        {change && !redrawn && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0"
            style={{ top: coverTop, backgroundColor: background }}
          />
        )}
        <div
          ref={opened}
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-0"
          style={{ width: width * inflate, height: height * inflate }}
        />
        <div
          ref={text}
          className="absolute"
          style={{
            left: (textLeft - bounds.x) * scale + gap,
            width: (right - left) * scale,
          }}
          onKeyDownCapture={(event) => {
            markInteracted();
            const commit = event.key === "Enter" && (loneLine || event.metaKey || event.ctrlKey);
            if (event.nativeEvent.isComposing || (event.key !== "Escape" && !commit)) return;
            event.preventDefault();
            event.stopPropagation();
            finish(commit);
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
                  "[&_[data-lexical-text]]:leading-[0] [&_[data-rewrap]_[data-lexical-text]]:whitespace-pre-wrap!"
                }
              />
            }
            ErrorBoundary={LexicalErrorBoundary}
          />
          <BlockMarkers items={items} tops={tops} change={change} scale={scale} left={left} faceId={faceId} />
        </div>
        <TextBoxFrame
          ref={outlineRef}
          box={rect}
          inflate={inflate}
          resizable
          onStep={step}
          onReturn={() => editor.focus()}
        />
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
