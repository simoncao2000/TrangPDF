import {
  blockEdges,
  CSS_PIXELS_PER_POINT,
  pdfRectToScreen,
  resizeBlock,
  runsSignature,
  screenDeltaToPdf,
  uprightFrame,
  type EditableBlock,
  type PageFrame,
  type PageTextObject,
  type ScreenPoint,
  type TextRun,
} from "@pdf-editor/core";
import type { PdfRect } from "@pdf-editor/shared";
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
import { pageSides, scaleSides, textBoxRect, type Edges } from "../text-format/text-box-geometry";
import { TextBoxFrame } from "../text-format/TextBoxFrame";
import { useTextBox, useTextGrowth, type PenOffset } from "../text-format/use-text-box";
import { DraftBox } from "../text-format/DraftBox";
import { registerEditFonts } from "../text-format/register-edit-fonts";
import { letterRuns } from "../text-format/letter-runs";
import { fitEditorRuns, measurePdfRuns } from "../text-format/run-fit";
import { displayFont, editedPageTextRuns, runFamily, type RunStyle } from "../text-format/text-runs";
import { useTextStyleDraft } from "../text-format/use-text-style";
import { blockLeft, localRect, type EditorView } from "./block-geometry";
import { $loadBlock, blockPieces, editedItems, keepOriginalLines } from "./block-lexical";
import { markDraftSelection, useTextPaint } from "../viewer/page-paint";
import { DraggedText } from "./DraggedText";
import { blockInk } from "./block-ink";
import { BlockMarkers } from "./BlockMarkers";
import { focusZoomFactor, TOUCH_POINTER_QUERY } from "./focus-zoom";
import { useItemFits, useLineEdgeKeys, usePlacedCaret, useRevealOnTouch, useSourceFaces } from "./page-editor-hooks";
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

interface TextDraftProps {
  /** The text as paragraphs. Text that is not on the page yet has no source lines. */
  readonly block: EditableBlock;
  /** Where the text is, or the point new text starts at, in the block's own points. */
  readonly bounds: PdfRect;
  /** The page's text, for the box to snap to. */
  readonly objects: readonly PageTextObject[];
  /** Which of it is this text. */
  readonly lineIds: readonly string[];
  /** The page's own line when that is all there is: Enter commits it. */
  readonly line?: PageTextObject | undefined;
  /** The style of text that names none. */
  readonly defaults: RunStyle;
  readonly frame: PageFrame;
  readonly pageId: string;
  readonly revision: number;
  readonly clickPoint?: ScreenPoint | undefined;
  /** @param commit Completion of font registration and draft dispatch. @returns Nothing. */
  onPendingCommit?: ((commit: Promise<void>) => void) | undefined;
  /** @param draft The changes, or null on cancel. @returns The write result when a command is needed. */
  onDone(draft: BlockDraft | null): Promise<boolean> | void;
}

/**
 * An open text box, for text of the page and for new text alike. Until something is typed every line of the page stays
 * exactly where it is; an edit rewraps its paragraph from that line down.
 * @param props The text, the page geometry and the completion callback.
 * @returns The editor and its formatting controls.
 */
export function TextDraft(props: TextDraftProps) {
  const { block, defaults, pageId } = props;
  const { session } = useEditorServices();
  const [pieces] = useState(() => blockPieces(block));
  const [source] = useState(() => pieces.map(({ run }) => run));
  const faceId = useCallback((id: string) => documentChoiceId(session, pageId, id), [session, pageId]);
  return (
    <LexicalComposer
      initialConfig={{
        namespace: "PageText",
        theme: { text: { bold: "font-bold", italic: "italic", underline: "underline" } },
        editorState: () => {
          $loadBlock(pieces, faceId, defaults);
        },
        onError: (error) => {
          throw error;
        },
      }}
    >
      <Draft {...props} source={source} faceId={faceId} />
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
 * @param props The draft's props and the runs it was seeded with.
 * @returns The editable block and its live style controls.
 */
function Draft({
  block,
  bounds,
  objects,
  lineIds,
  line,
  source,
  defaults,
  faceId,
  frame: page,
  pageId,
  revision,
  clickPoint,
  onPendingCommit,
  onDone,
}: TextDraftProps & {
  readonly source: readonly TextRun[];
  /** @param id A PDF font id. @returns Its browser preview family id. */
  faceId(id: string): string;
}) {
  const [editor] = useLexicalComposerContext();
  const { session } = useEditorServices();
  const overlay = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const finished = useRef(false);
  const commitPaint = useTextPaint(pageId);
  const loneLine = line !== undefined;
  /** Whether the text is not on the page yet. */
  const fresh = !source.length;
  /** The page in the block's own points. */
  const frame = useMemo(() => (block.angle ? uprightFrame(page) : page), [block, page]);
  const outline = textFrameRect(bounds, frame);
  const opened = useRef<HTMLDivElement>(null);
  /** The outline as drawn, in layout pixels. */
  const drawn = useRef({ left: 0, width: 0, scale: 1, gap: 0 });
  const pen = useRef<PenOffset>(undefined);
  const { outlineRef, offset, offsetRef, column, step, guides } = useTextBox({
    lines: objects,
    frame: page,
    skip: lineIds,
    origin: pen,
    resize: {
      /** @returns The edges the outline shows. */
      shown: () => {
        const { left, width, scale, gap } = drawn.current;
        return { left: bounds.x + left / scale, right: bounds.x + (left + width - 2 * gap) / scale };
      },
      /** @param from The edges before. @param side The one that moved. @param by How far. @returns The new edges. */
      apply: (from: Edges, side: keyof Edges, by: ScreenPoint) => {
        const { x, width } = frame.cropBox;
        // A turned page turns the text's own direction with it.
        const to = Math.min(x + width, Math.max(x, from[side] + screenDeltaToPdf(by, frame).x));
        // The box itself knows how narrow it may get.
        return blockEdges(resizeBlock(resizeBlock(block, from), { ...from, [side]: to }));
      },
    },
  });
  const shaped = useMemo(() => (column ? resizeBlock(block, column) : block), [block, column]);
  const pixels = frame.zoom * CSS_PIXELS_PER_POINT;
  const touch = useMediaQuery(TOUCH_POINTER_QUERY);
  const inflate = focusZoomFactor(defaults.fontSize * pixels, touch);
  const scale = pixels * inflate;
  const width = bounds.width * pixels + 2 * TEXT_OUTLINE_GAP;
  const height = bounds.height * pixels + 2 * TEXT_OUTLINE_GAP;
  useTextStyleDraft(editor, pageId, defaults, !fresh);
  useLineEdgeKeys(editor);
  const facesReady = useSourceFaces(session, pageId, source);
  const fits = useItemFits(session, pageId, block);
  const ready = facesReady && fits !== undefined;
  const left = blockLeft(block);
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
      ready,
      right,
      fixed,
      rewrap,
      fits: fits ?? new Map(),
      source,
      defaults,
    };
    if (!ready || !line) return geometry;
    const { runs } = letterRuns(line.runs ?? []);
    const unchanged = runs.length === source.length && runs.every(({ text }, index) => text === source[index]!.text);
    const ctx = unchanged ? document.createElement("canvas").getContext("2d") : null;
    if (!ctx) return geometry;
    const metrics = measurePdfRuns(ctx, runs, scale, faceId);
    return {
      ...geometry,
      lineFit: {
        inkLeft: line.bounds.x,
        /** @param paragraph The draft line. @returns Nothing. */
        fit: (paragraph: HTMLElement) => fitEditorRuns(paragraph, ctx, metrics, line.bounds.width * scale),
      },
    };
  }, [scale, inflate, frame.rotation, ready, right, fixed, rewrap, fits, line, source, defaults, faceId]);
  useEffect(() => keepOriginalLines(editor), [editor]);
  const layout = useBlockItems(editor, block, view);
  const { items, latest, tops, pitch, emptySize, growth, kept } = layout;
  /** The lone line is still fitted to the page's own; once edited it flows like any paragraph. */
  const fitted = loneLine && !!kept.get(block.items[0]!);
  const ink = blockInk({ block, objects, frame, offset, layout, scale, resizeShift: textLeft - left });
  const gap = TEXT_OUTLINE_GAP * inflate;
  const baseline = (bounds.y + bounds.height - layout.baseline) * scale + gap;

  useLayoutEffect(() => {
    if (!text.current || !probe.current) return;
    const paragraph = fitted && editor.getRootElement()?.firstElementChild;
    const mark = paragraph
      ? baselineOfCopy(paragraph as HTMLElement, text.current, view)
      : localRect(probe.current, text.current, view);
    text.current.style.top = `${baseline - mark.y - mark.height}px`;
  }, [baseline, editor, emptySize, fitted, pitch, view]);
  /** @param point The opening click in client pixels. @returns The index of the list item hit, if any. */
  const itemAt = useCallback(
    (point: ScreenPoint) => {
      const page = overlay.current?.closest("[data-page]")?.querySelector("[data-page-canvas]");
      const box = page?.getBoundingClientRect();
      if (!box) return undefined;
      const x = point.x - box.left;
      const y = point.y - box.top;
      const index = block.items.findIndex(({ marker }) => {
        if (!marker?.bounds) return false;
        const { left, top, width, height } = pdfRectToScreen(marker.bounds, frame);
        return (
          x >= left - TEXT_OUTLINE_GAP &&
          x <= left + width &&
          y >= top - TEXT_OUTLINE_GAP &&
          y <= top + height + TEXT_OUTLINE_GAP
        );
      });
      return index < 0 ? undefined : index;
    },
    [block, frame],
  );
  const markInteracted = usePlacedCaret(editor, clickPoint, ready, itemAt);
  useRevealOnTouch(editor, touch);
  /** @returns The items as they are now, or null while they are what the box opened with. */
  const changedItems = useCallback(() => {
    const state = editor.getEditorState();
    const edited = loneLine
      ? [{ ...block.items[0]!, runs: editedPageTextRuns(state, source, defaults) }]
      : editedItems(state, latest.current, { source, defaults });
    const same =
      edited.length === block.items.length &&
      edited.every(({ runs }, index) => runsSignature(runs) === runsSignature(block.items[index]!.runs));
    return same ? null : edited;
  }, [block, defaults, editor, latest, loneLine, source]);
  const edited = useCallback(() => fresh || !!changedItems(), [changedItems, fresh]);
  const textGrowth = useTextGrowth(
    editor,
    // New text grows from the point it starts at.
    { element: opened, width: fresh ? 0 : bounds.width, height: fresh ? 0 : bounds.height, edited },
    view,
    ready,
  );

  /** @param keep Whether to commit the draft. @returns Nothing. */
  const finish = useCallback(
    (keep: boolean) => {
      if (finished.current) return;
      finished.current = true;
      // New text has nothing to go back to, so it stays.
      if (!keep && !fresh) {
        onDone(null);
        return;
      }
      const changed = changedItems();
      const draft = { offset: offsetRef.current, growth: growth / scale };
      const written = !changed && (fresh || !column) ? null : { ...block, items: changed ?? block.items };
      if (!written && !draft.offset.x && !draft.offset.y) {
        onDone(null);
        return;
      }
      // Words are placed one by one. A resized box is written again as a whole.
      const before = new Set(column ? [] : block.items.map((item) => runsSignature(item.runs)));
      const runs = written?.items
        .filter((item) => !before.has(runsSignature(item.runs)))
        .flatMap((item) => item.runs.map((run) => ({ ...run, text: run.text.replace(/\s+/gu, "") })))
        .filter(({ text }) => text);
      const result = column && written ? resizeBlock(written, column) : written;
      const ready = runs?.length ? registerEditFonts(session, pageId, runs) : undefined;
      const commit = commitPaint(overlay.current, () => onDone({ ...draft, block: result }), ready);
      if (onPendingCommit) onPendingCommit(commit);
      else
        void commit.catch(() => {
          onDone(null);
        });
    },
    [
      block,
      changedItems,
      column,
      commitPaint,
      fresh,
      growth,
      offsetRef,
      onDone,
      onPendingCommit,
      pageId,
      scale,
      session,
    ],
  );

  /** @returns Nothing. */
  const commitLine = useCallback(() => finish(true), [finish]);
  usePlainParagraphs(editor, loneLine ? commitLine : undefined);

  const sized = shaped.fixedWidth ? blockEdges(shaped) : undefined;
  // Text that starts at the column's left never reaches further left; only centred and right aligned text does.
  const anchored = block.items.every(({ align }) => align === "left" || align === "justify");
  const inward = Math.max(anchored ? 0 : -Infinity, textGrowth.left);
  // A list marker to the left of the text stays where it is.
  const marked = block.items.some(({ marker }) => marker && marker.x < left);
  const grown = scaleSides({ ...textGrowth, left: marked ? Math.min(0, inward) : inward }, scale);
  const rect = textBoxRect({ width: width * inflate, height: height * inflate }, grown, {
    page: pageSides(bounds, frame, scale, gap),
    column: sized && {
      left: (sized.left - bounds.x) * scale,
      right: (sized.right - bounds.x) * scale + 2 * gap,
    },
  });
  const { marker, firstLeft } = block.items[0]!;
  useLayoutEffect(() => {
    drawn.current = { left: rect.left, width: rect.width, scale, gap };
    // Only text that reads along the screen lines up with other text there.
    if (frame.rotation) return;
    const penLeft = ((marker?.x ?? firstLeft) - bounds.x) * scale - rect.left;
    pen.current = {
      start: anchored ? penLeft / inflate : undefined,
      baseline: (baseline - gap - rect.top) / inflate,
    };
  });
  return (
    <div
      ref={overlay}
      data-page-text-editor=""
      data-annotation=""
      className="absolute z-4"
      style={{ left: outline.x + offset.x, top: outline.y + offset.y }}
    >
      <DraggedText frame={frame} objects={ink} origin={{ x: outline.x + offset.x, y: outline.y + offset.y }} />
      <DraftBox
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
            fontFamily: source[0] ? runFamily(source[0], faceId) : displayFont(defaults)?.css,
            fontSize: defaults.fontSize * scale,
            // The page's ink stays visible until the draft can look the same.
            opacity: ready ? undefined : 0,
          } as CSSProperties
        }
        onPointerDownCapture={markInteracted}
      >
        <div ref={opened} aria-hidden="true" className="pointer-events-none absolute" style={{ inset: gap }} />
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
            style={{ lineHeight: `${pitch * scale}px`, fontSize: emptySize && emptySize * scale }}
          >
            <span ref={probe} className="inline-block size-0" />
          </div>
          <RichTextPlugin
            contentEditable={
              <ContentEditable
                aria-label={fresh ? "New text" : loneLine ? "Page text" : "Paragraph text"}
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
          <BlockMarkers items={items} tops={tops} pitch={pitch} scale={scale} left={left} faceId={faceId} />
        </div>
        <TextBoxFrame
          ref={outlineRef}
          box={rect}
          inflate={inflate}
          resizable
          onStep={step}
          onReturn={() => editor.focus()}
        />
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
