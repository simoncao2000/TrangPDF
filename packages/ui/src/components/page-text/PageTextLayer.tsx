import { SnapGuides } from "../text-format/SnapGuides";
import { isEditClick, openTextHit, pageHit } from "./page-hit";
import { commitBlockDraft, commitPageDraft, deleteUnits } from "./draft-commands";
import { shouldZoomTap } from "../viewer/use-pinch-zoom";
import {
  annotationRevisionOf,
  composeCommands,
  movePageText,
  pageFrame,
  pdfRectToScreen,
  pdfToScreen,
  screenDeltaToPdf,
  screenToPdf,
  type DocumentState,
  type PageTextObject,
  type ScreenPoint,
  type TextRun,
} from "@pdf-editor/core";
import type { Rgb } from "@pdf-editor/shared";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { useEditorServices } from "../../editor/hooks";
import { useMediaQuery } from "../../hooks/use-media-query";
import { useTextSelection, type PageTextSelection } from "../../state/text-selection-store";
import { useAnnotationUi } from "../../state/annotation-store";
import { SELECT_CURSOR } from "../annotations/tool-cursor";
import { usePageTextObjects } from "../annotations/use-page-annotations";
import type { PageDrawInfo } from "../viewer/use-page-geometry";
import { keepGroups, useTextGroups } from "../../state/text-group-store";
import { useToast } from "../../state/toast-store";
import { BlockControls } from "./BlockControls";
import { BlockEditor } from "./BlockEditor";
import type { BlockDraft } from "./TextDraft";
import { TOUCH_POINTER_QUERY } from "./focus-zoom";
import { DraggedText } from "./DraggedText";
import { PageTextEditor } from "./PageTextEditor";
import { PhoneBlockControls } from "./PhoneBlockControls";
import { paragraphsHtml, writeClipboard, type ClipboardText } from "../text-format/copied-text";
import { textFrameRect } from "../text-format/frame-edge";
import { showPhoneParagraphStrip } from "../text-format/phone-format-dock";
import { pageTextColor } from "../text-format/use-text-page-colors";
import { ParagraphFrame } from "./ParagraphFrame";
import { SelectedText } from "./SelectedText";
import {
  changedIds,
  growsOver,
  idsOf,
  joinUnits,
  textUnits,
  unitBlock,
  unitsForClipboard,
  wholeUnits,
  type TextUnit,
} from "./text-units";
import { useBlockSelection } from "./use-block-selection";
import { lineBeside, readingOrder, selectionLineIds, spanIds, unionBounds } from "./line-range";
import type { CaretPlace } from "./page-editor-hooks";
import { useLineRangeGesture } from "./use-line-range-gesture";
import { usePickedKeys } from "./use-picked-keys";
import { useSelectText } from "./use-select-text";
import { selectedRuns } from "./selected-runs";
import { useTextPaint } from "../viewer/page-paint";
import { useTextDrag } from "./use-text-drag";

const NewTextEditor = lazy(async () => ({ default: (await import("../annotations/NewTextEditor")).NewTextEditor }));

interface PageTextLayerProps {
  readonly onEmptyDoubleTap?: (point: ScreenPoint) => void;
  readonly page: PageDrawInfo;
  readonly zoom: number;
  /** The page's on-screen size in CSS pixels. */
  readonly width: number;
  readonly height: number;
}

/** Arrow keys move text this far, in screen pixels (Shift: ten times). */
const NUDGE = 1;
const NUDGE_FAR = 10;
const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Moves the focus from a frame that goes away to the surface it stood on. @returns Nothing. */
function leaveFrame(): void {
  const surface = document.activeElement?.closest("svg")?.querySelector('[aria-label="Page text layer"]');
  if (surface instanceof SVGElement) surface.focus({ preventScroll: true });
}

/**
 * The page's own text, made editable. With Select, click a line to edit it, or drag a box from empty
 * paper to pick the text it touches, which then is edited, moved, copied and deleted as one. With Edit text,
 * each paragraph or separate line is outlined. Select them to format or drag them to move.
 * Sits under the annotation layer, which only catches presses on annotations.
 * @param props The page, the zoom and the page's on-screen size.
 * @returns An SVG the size of the page, plus the editor or drag preview when active.
 */
export function PageTextLayer({ page, zoom, width, height, onEmptyDoubleTap }: PageTextLayerProps) {
  const { session } = useEditorServices();
  const tool = useAnnotationUi((state) => state.tool);
  const coarse = useMediaQuery(TOUCH_POINTER_QUERY);
  const frame = useMemo(
    () => pageFrame(page.sourceGeometry, page.rotation, zoom),
    [page.sourceGeometry, page.rotation, zoom],
  );
  /** Whether a box drawn with Select holds text, so its frames work as they do in Edit text. */
  const [boxing, setBoxing] = useState(false);
  const active = tool === "editText" || (tool === "select" && boxing);
  const selection = useTextSelection((state) => {
    const current = state.selection;
    return tool === "select" && current?.pageId === page.id && current.settled ? current : null;
  });
  if (boxing && (selection || tool !== "select")) setBoxing(false);
  const [formatSelection, setFormatSelection] = useState<{
    selection: PageTextSelection;
    ids: readonly string[];
    session: typeof session;
  } | null>(null);
  const formatting =
    !!formatSelection && formatSelection.selection === selection && formatSelection.session === session;
  const objects = usePageTextObjects(page.id, page.revision, active || selection !== null);
  const choices = useTextGroups(page.id);
  const units = useMemo(() => (objects.length ? textUnits(objects, choices) : []), [objects, choices]);
  useEffect(() => {
    const [grouped, alone] = [units.filter(({ block }) => block), units.filter(({ block }) => !block)];
    keepGroups(page.id, grouped.map(idsOf), alone.flatMap(idsOf));
  }, [page.id, units]);
  const ordered = useMemo(() => (active ? readingOrder(units, frame) : []), [active, units, frame]);
  const lineIds = useMemo(
    () => (selection && !formatting ? selectionLineIds(objects, selection.rects, frame) : []),
    [selection, formatting, objects, frame],
  );
  const setSelectionHtml = useTextSelection((state) => state.setHtml);
  useEffect(() => {
    if (!selection || !objects.length) return;
    setSelectionHtml(() => {
      const paragraphs = selectedRuns(selection, objects, units);
      return paragraphs && paragraphsHtml(paragraphs);
    });
    return () => setSelectionHtml(null);
  }, [objects, selection, setSelectionHtml, units]);
  const selectionBounds = useMemo(() => {
    if (!selection || formatting) return undefined;
    const lines = lineIds.length
      ? objects.filter(({ id }) => lineIds.includes(id))
      : selection.rects.map((bounds) => ({ bounds }));
    const [first, ...rest] = lines;
    return first ? unionBounds([first, ...rest]) : undefined;
  }, [formatting, lineIds, objects, selection]);
  const [editing, setEditing] = useState<{
    unit: TextUnit;
    objects: readonly PageTextObject[];
    paste?: ClipboardText | undefined;
  } | null>(null);
  const [caretAt, setCaretAt] = useState<CaretPlace | undefined>();

  const blocks = useBlockSelection({
    pageId: page.id,
    objects,
    units,
    editing: editing !== null,
    active: active || formatting,
  });
  if (formatSelection && !formatting) {
    setFormatSelection(null);
    blocks.select([]);
  }
  const svg = useRef<SVGSVGElement>(null);
  /** @param ids Any fragments. @param minimum The minimum size for formatting. @returns Nothing. */
  const selectUnits = (ids: readonly string[], minimum?: number) => blocks.select(wholeUnits(units, ids), minimum);
  /** @param unit The unit to add to the selection or take out of it. @returns Nothing. */
  const toggleUnit = (unit: TextUnit) => {
    const own = unit.members.map(({ id }) => id);
    const others = blocks.ids.filter((id) => !own.includes(id));
    blocks.select(others.length < blocks.ids.length ? others : [...others, ...own], 1);
  };
  const gesture = useLineRangeGesture(
    svg,
    ordered,
    (ids, minimum) => selectUnits(ids, tool === "select" ? 1 : minimum),
    active,
  );
  const range = gesture.preview === null ? blocks.range : null;
  const selectedBlock = range?.id ?? null;
  const selected = new Set(gesture.preview ? wholeUnits(units, gesture.preview) : blocks.ids);
  const keyboardSpan = useRef<{ anchor: string; end: string } | null>(null);
  const focusRange = useRef(false);
  const showPhoneBlock = showPhoneParagraphStrip(coarse, selectedBlock);
  const editingRef = useRef(editing);
  useEffect(() => {
    editingRef.current = editing;
  }, [editing]);

  /**
   * Opens a unit's editor; asking again for the one already open changes nothing, so it never remounts.
   * @param unit The paragraph or line.
   * @param point Where the caret goes, in client coordinates.
   * @param text The page's text the unit was found in.
   * @param paste Text to put in place of all of it.
   * @returns Nothing.
   */
  const openUnit = (unit: TextUnit, point?: CaretPlace, text = objects, paste?: ClipboardText) => {
    if (editingRef.current?.unit.id === unit.id) return;
    blocks.select([]);
    setCaretAt(point);
    setEditing({ unit: { ...unit, block: unitBlock(unit) }, objects: text, paste });
  };
  /** The text a box drawn with Select holds, which moves as one wherever it is pressed. */
  const boxed = tool === "select" ? range?.members : undefined;
  /** @param at A place in page-local pixels. @returns Whether it is in the frame of a box drawn with Select. */
  const inBox = (at: ScreenPoint) => {
    if (!boxing || !range) return false;
    const { x, y, width, height } = textFrameRect(range.bounds, frame);
    return at.x >= x && at.x <= x + width && at.y >= y && at.y <= y + height;
  };
  const picked = range
    ? ordered.flatMap(({ id }) => (selected.has(id) ? (units.find((unit) => unit.id === id) ?? []) : []))
    : [];
  /**
   * Opens everything that is picked in one editor.
   * @param point Where the caret goes.
   * @param paste Text to put in place of all of it.
   * @param pressed The paragraph the caret goes to, to open alone when they cannot be one text.
   * @returns Nothing.
   */
  const openPicked = (point?: CaretPlace, paste?: ClipboardText, pressed?: TextUnit) => {
    const [first, ...rest] = picked;
    if (!first) return;
    const unit = rest.length ? (joinUnits([first, ...rest], objects, frame.cropBox) ?? pressed) : first;
    if (unit) openUnit(unit, point, objects, paste);
    else useToast.getState().show("These paragraphs stand side by side, so edit them one at a time");
  };

  /** @param at A press on white space. @returns Nothing; the caret goes after the paragraph on that row. */
  const openBeside = (at: ScreenPoint) => {
    if (!boxed) return;
    const { id } = lineBeside(boxed, at, frame);
    openPicked(
      { endOf: id },
      undefined,
      picked.find((unit) => idsOf(unit).includes(id)),
    );
  };

  const [at, setAt] = useState<{ point: ScreenPoint; paste?: ClipboardText | undefined; pageColor: Rgb } | null>(null);
  /**
   * Starts new text in the colour of the page's own.
   * @param point Where, in page-local pixels.
   * @param paste Text to start with.
   * @returns Once the page's text is read.
   */
  const startText = async (point: ScreenPoint, paste?: ClipboardText) => {
    const text = objects.length ? objects : await session.readTextObjects(page.id).catch(() => []);
    setAt({ point, paste, pageColor: pageTextColor(text) });
  };
  const spot = useTextSelection((state) => (state.spot?.pageId === page.id ? state.spot.at : null));
  const pendingCommit = useRef<Promise<void> | undefined>(undefined);
  const request = useRef(0);
  /**
   * @param lines The lines to move together.
   * @param dx The horizontal PDF displacement.
   * @param dy The vertical PDF displacement.
   * @returns Whether the move applied.
   */
  const move = (lines: readonly PageTextObject[], dx: number, dy: number) =>
    session.dispatch((content) =>
      composeCommands(
        "Move text",
        lines.map((line) => movePageText(content, page.id, line, { dx, dy })),
      ),
    );
  const [settling, setSettling] = useState<{ ids: readonly string[]; objects: typeof objects } | null>(null);
  // Undo brings back the very list the change was made on, so the first other list ends the wait for good.
  if (settling && settling.objects !== objects) setSettling(null);
  /**
   * Keeps the frames of changed lines away until the page's text is read again: until then they show the old place.
   * @param lines The changed lines.
   * @param commit Their write, including any preparation.
   * @returns Its completion, whether or not it applied.
   */
  const settle = async (lines: readonly PageTextObject[], commit: Promise<void>) => {
    const change = { ids: lines.map(({ id }) => id), objects };
    setSettling(change);
    await commit.catch(() => undefined);
    // Nothing was written, so nothing will be read again.
    if (annotationRevisionOf(session.store.getState(), page.id) === page.revision) {
      setSettling((current) => (current === change ? null : current));
    }
  };
  const dragPicture = useRef<HTMLDivElement>(null);
  const commitPaint = useTextPaint(page.id);
  const drag = useTextDrag(
    frame,
    (lines, dx, dy) => {
      void settle(
        lines,
        commitPaint(dragPicture.current, () => move(lines, dx, dy)),
      );
    },
    objects,
  );
  const selectText = useSelectText(page.id, frame, tool === "select", (paperDrag) => {
    setBoxing(true);
    gesture.continueMarquee(paperDrag);
  });

  /** @returns Nothing. */
  const removePicked = () => {
    const lines = picked.flatMap(({ members }) => [...members]);
    leaveFrame();
    blocks.select([]);
    const removal = session.dispatch((content) => deleteUnits(content, page.id, picked, objects));
    void settle(
      lines,
      Promise.resolve(removal).then(() => undefined),
    );
  };
  /** @returns Nothing. */
  const cutPicked = () => {
    if (!range) return;
    const { left, top } = pdfRectToScreen(range.bounds, frame);
    useTextSelection.getState().setSpot({ pageId: page.id, at: screenToPdf({ x: left, y: top }, frame) });
    removePicked();
  };
  // While a change is on its way to the page, the text is not where it was read.
  const ready = picked.length > 0 && !settling && !drag.moving;
  const placing = tool === "select" && spot !== null && !range && !selection && !editing && !at;
  usePickedKeys(ready ? "text" : placing ? "place" : null, {
    copied: () => unitsForClipboard(picked, objects),
    cut: cutPicked,
    remove: removePicked,
    edit: () => openPicked(),
    paste: (paste) => {
      if (ready) openPicked(undefined, paste);
      else if (spot) void startText(pdfToScreen(spot, frame), paste);
    },
  });
  /** @returns Nothing. */
  const copyPicked = () => {
    const { show } = useToast.getState();
    void writeClipboard(unitsForClipboard(picked, objects)).then(
      () => show("Copied"),
      () => show("Couldn’t copy the text.", { tone: "error" }),
    );
  };

  /** @returns Nothing. */
  const clearSelection = () => useTextSelection.getState().select(null);

  /** @returns Nothing. */
  const openFormat = () => {
    if (!selection || !lineIds.length) return;
    setFormatSelection({ selection, ids: lineIds, session });
    blocks.select(lineIds, 1);
  };

  useLayoutEffect(() => {
    const id = page.id;
    /** @returns Nothing. */
    return () => {
      const state = useTextSelection.getState();
      if (state.selection?.pageId === id) state.select(null);
    };
  }, [page.id, session]);

  useLayoutEffect(() => {
    if (!selection) return;
    /**
     * @param state The new document snapshot.
     * @param previous The document before the change.
     * @returns Nothing.
     */
    function onDocumentChange(state: DocumentState, previous: DocumentState) {
      if (useTextSelection.getState().selection !== selection) return;
      const after = state.pages.find(({ id }) => id === page.id);
      const revisionChanged = annotationRevisionOf(previous, page.id) !== annotationRevisionOf(state, page.id);
      const undo =
        state.redoLabel !== null &&
        (state.pages !== previous.pages || state.annotationRevisions !== previous.annotationRevisions);
      if (!after || undo) {
        clearSelection();
        return;
      }
      // Paragraph commands keep the selected IDs live while the text objects reload.
      if (!revisionChanged) return;
      if (!formatting || (state.undoLabel !== "Arrange paragraph" && state.undoLabel !== "Format paragraph")) {
        clearSelection();
      }
    }
    return session.store.subscribe(onDocumentChange);
  }, [formatting, page.id, selection, session]);

  useLayoutEffect(() => {
    if (formatting && formatSelection.ids.length !== range?.members.length) clearSelection();
  }, [formatting, formatSelection, range]);

  useEffect(() => {
    if (!selection) return;
    /** @param event The press target. @returns Nothing. */
    const dismissAway = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Element && event.target.closest("[data-selection-menu], [data-text-style-controls]"))
        return;
      useTextSelection.getState().select(null);
    };
    /** @param event The key pressed. @returns Nothing. */
    const dismissEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const popup = 'button[aria-expanded="true"]:is([aria-label^="Font:"], [aria-label^="Text colour"])';
      const phonePopup = '[role="dialog"]:is([aria-label="Font"], [aria-label="Text colour"])';
      if (formatting && document.querySelector(`[data-text-style-controls] :is(${popup}, ${phonePopup}:not([inert]))`))
        return;
      if (formatting || document.activeElement?.closest("[data-selection-menu], [data-text-style-controls]")) {
        svg.current?.querySelector<SVGRectElement>('[aria-label="Page text layer"]')?.focus({ preventScroll: true });
      }
      useTextSelection.getState().select(null);
    };
    document.addEventListener("pointerdown", dismissAway, true);
    document.addEventListener("keydown", dismissEscape, true);
    return () => {
      document.removeEventListener("pointerdown", dismissAway, true);
      document.removeEventListener("keydown", dismissEscape, true);
    };
  }, [formatting, selection]);
  useEffect(() => {
    if (!selectedBlock || !formatting) return;
    const before = document.activeElement;
    const pending = requestAnimationFrame(() => {
      // Leave the focus alone if it went elsewhere meanwhile, such as to the command palette.
      if (document.activeElement !== before && document.activeElement !== document.body) return;
      const toolbar = document.querySelector('[data-text-style-controls] [role="toolbar"]');
      const button =
        toolbar?.querySelector<HTMLElement>('button[tabindex="0"]') ?? toolbar?.querySelector<HTMLElement>("button");
      button?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(pending);
  }, [selectedBlock, formatting]);

  const touchPointer = useRef(false);
  const press = useRef<{ at: ScreenPoint; time: number; id: number } | null>(null);
  const lastTap = useRef<{ at: ScreenPoint; time: number } | null>(null);
  useEffect(() => {
    /** @returns Nothing. */
    const invalidate = () => {
      request.current++;
    };
    document.addEventListener("pointerdown", invalidate, true);
    return () => {
      invalidate();
      document.removeEventListener("pointerdown", invalidate, true);
    };
  }, [page.id, tool, frame]);

  /**
   * @param at The on-page screen position.
   * Touch edits a text line and zooms empty paper. Desktop double-click inserts on empty paper.
   * @param gesture The action requested by the pointer gesture.
   * @param clickPoint Client coordinates for the caret or zoom anchor.
   * @param outline The outlined paragraph or line that received the click.
   * @returns Completion of the hit test.
   */
  const editAt = async (
    at: ScreenPoint,
    gesture: "click" | "double" | "zoom",
    clickPoint?: ScreenPoint,
    outline?: TextUnit,
  ) => {
    const point = screenToPdf(at, frame);
    const ticket = ++request.current;
    const found = await pageHit(session, page.id, point, {
      tool,
      outline: outline?.members[0],
      pendingCommit: pendingCommit.current,
    }).catch(() => undefined);
    const text =
      objects.length || !found || found === "occupied"
        ? objects
        : await session.readTextObjects(page.id).catch(() => []);
    const activeTool = useAnnotationUi.getState().tool;
    if (ticket !== request.current || activeTool !== tool) return;
    if (shouldZoomTap(gesture === "zoom", found) && clickPoint) {
      onEmptyDoubleTap?.(clickPoint);
      return;
    }
    const other = found && found !== "occupied" && !boxed?.some(({ id }) => id === found.id);
    if (!outline && !other && inBox(at)) {
      openBeside(at);
      return;
    }
    if (tool === "select") useTextSelection.getState().setSpot(found === null ? { pageId: page.id, at: point } : null);
    openTextHit(
      found,
      tool === "editText" ? "either" : gesture === "click" ? "line" : "paper",
      (object) => {
        if (tool === "select" && outline && picked.length > 1) {
          openPicked(clickPoint, undefined, outline);
          return;
        }
        const unit =
          outline ?? textUnits(text, choices).find(({ members }) => members.some(({ id }) => id === object.id));
        const line = { id: object.id, members: [object], bounds: object.bounds, text: object.text.trim() } as const;
        openUnit(unit ?? line, clickPoint, text);
      },
      () => void startText(at),
    );
  };

  /** @returns Nothing. */
  const closeEditor = () => setEditing((current) => (current === editing ? null : current));

  /** @param commit The preparation and write of a closed draft. @returns Nothing. */
  const prepareNextEdit = (commit: Promise<void>) => {
    closeEditor();
    const pending = settle(editing?.unit.members ?? [], commit);
    pendingCommit.current = pending;
    void pending.then(() => {
      if (pendingCommit.current === pending) pendingCommit.current = undefined;
    });
  };

  /**
   * @param runs The changed runs.
   * @param offset The committed translation in screen pixels.
   * @returns The write result if the line changed.
   */
  const finish = (runs: readonly TextRun[] | null, offset?: { x: number; y: number }) => {
    const open = editing;
    closeEditor();
    const delta = screenDeltaToPdf(offset ?? { x: 0, y: 0 }, frame);
    if (open) {
      const [line] = open.unit.members;
      return commitPageDraft(session, page.id, line, { runs, delta });
    }
  };

  /** @param draft The changed paragraph and its translation, or null on cancel. @returns Its write result. */
  const finishBlock = (draft: BlockDraft | null) => {
    const open = editing;
    closeEditor();
    if (!draft || !open?.unit.block) return;
    const { members, block, joined } = open.unit;
    const delta = screenDeltaToPdf(draft.offset, frame);
    if (draft.block) {
      const ids = members.map(({ id }) => id);
      const changed = joined && changedIds(joined, draft.block);
      const applied = commitBlockDraft(session, page.id, ids, { block: draft.block, delta, changed });
      // A box made wider also reaches further across.
      const reached = { ...block, right: Math.max(block.right, draft.block.right) };
      if (!delta.x && !delta.y && growsOver(reached, draft.growth, open.objects)) {
        useToast.getState().show("The longer text now covers what is below it");
      }
      return applied;
    }
    if (delta.x || delta.y) return move(members, delta.x, delta.y);
  };

  /** @param event The released Select pointer. @returns Nothing. */
  function release(event: PointerEvent<SVGRectElement>) {
    const selected = selectText.onPointerUp(event);
    const start = press.current;
    press.current = null;
    if (!start || start.id !== event.pointerId || selected === undefined) return;
    const point = { x: event.clientX, y: event.clientY };
    const distance = Math.hypot(point.x - start.at.x, point.y - start.at.y);
    if (!isEditClick(event.pointerType, distance, event.timeStamp - start.time, selected)) {
      lastTap.current = null;
      return;
    }
    const box = event.currentTarget.getBoundingClientRect();
    const at = { x: point.x - box.left, y: point.y - box.top };
    const previous = lastTap.current;
    const touch = event.pointerType === "touch";
    const twice =
      touch &&
      previous &&
      event.timeStamp - previous.time <= 300 &&
      Math.hypot(point.x - previous.at.x, point.y - previous.at.y) <= 16;
    lastTap.current = touch && !twice ? { at: point, time: event.timeStamp } : null;
    void editAt(at, twice ? "zoom" : "click", point);
  }

  const { clear: clearGesture } = gesture;
  const { select: selectBlock } = blocks;
  useEffect(() => {
    if (!active) return;
    /** @param event The key pressed. @returns Nothing. */
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      keyboardSpan.current = null;
      clearGesture();
      selectBlock([]);
      // The frames go away with a box, so the focus moves to the surface they stood on.
      if (boxing) leaveFrame();
      setBoxing(false);
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [active, boxing, clearGesture, selectBlock]);

  useEffect(() => {
    if (!boxing) return;
    /** @param event A press; one elsewhere on the pages lets go of the box. @returns Nothing. */
    const dismissBox = ({ target }: globalThis.PointerEvent) => {
      if (!(target instanceof Element) || svg.current?.contains(target)) return;
      if (!target.closest("[data-page]")) return;
      if (target.closest("[data-text-style-controls], [data-page-text-editor]")) return;
      setBoxing(false);
    };
    document.addEventListener("pointerdown", dismissBox, true);
    return () => document.removeEventListener("pointerdown", dismissBox, true);
  }, [boxing]);

  useLayoutEffect(() => {
    if (!range || !focusRange.current) return;
    focusRange.current = false;
    svg.current?.querySelector<SVGRectElement>("[data-text-range]")?.focus();
  }, [range]);

  /** @param event The key. @param lines The focused lines. @returns Nothing. */
  const onKeyDown = (event: KeyboardEvent<SVGElement>, lines: TextUnit["members"]) => {
    const keyboard = keyboardSpan.current;
    const focused = units.filter(({ members }) => lines.some(({ id }) => members.some((member) => member.id === id)));
    const anchor = keyboard?.anchor ?? focused[0]?.id ?? lines[0].id;
    if (event.shiftKey && event.key === " ") {
      event.preventDefault();
      keyboardSpan.current = null;
      const unit = units.find(({ id }) => id === anchor);
      // A frame that only has the focus is not selected yet.
      if (unit && blocks.range) toggleUnit(unit);
      else if (unit) selectUnits([unit.id], 1);
      return;
    }
    if (event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      const index = ordered.findIndex(({ id }) => id === (keyboard?.end ?? anchor));
      const end = ordered[index + (event.key === "ArrowUp" ? -1 : 1)]?.id;
      if (!end || index < 0) return;
      keyboardSpan.current = { anchor, end };
      focusRange.current = true;
      const ids = spanIds(ordered, anchor, end);
      selectUnits(ids, 1);
      return;
    }
    if (focused.length > 1 && event.key === "Enter") {
      event.preventDefault();
      openPicked();
      return;
    }
    if (focused.length === 1 && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      openUnit(focused[0]!);
      return;
    }
    const arrow = ARROWS[event.key];
    if (!arrow) return;
    event.preventDefault();
    const step = event.shiftKey ? NUDGE_FAR : NUDGE;
    const delta = screenDeltaToPdf({ x: arrow[0] * step, y: arrow[1] * step }, frame);
    move(lines, delta.x, delta.y);
  };

  const actions = useRef({ blocks, gesture, drag, editAt, openUnit, onKeyDown, toggleUnit, boxed });
  useLayoutEffect(() => {
    actions.current = { blocks, gesture, drag, editAt, openUnit, onKeyDown, toggleUnit, boxed };
  });
  const unitHandlers = useMemo(
    () =>
      new Map(
        units.map((unit) => [
          unit.id,
          {
            /** @param event The focused frame. @returns Nothing. */
            onFocus(event: React.FocusEvent<SVGRectElement>) {
              if (!event.currentTarget.matches(":focus-visible")) return;
              keyboardSpan.current = null;
              actions.current.blocks.select(idsOf(unit), Infinity);
            },
            /** @param event The key pressed. @returns Nothing. */
            onKeyDown(event: KeyboardEvent<SVGRectElement>) {
              actions.current.onKeyDown(event, unit.members);
            },
            /** @param event The context menu event. @returns Nothing. */
            onContextMenu(event: React.MouseEvent<SVGRectElement>) {
              if (touchPointer.current) event.preventDefault();
            },
            /** @param event The pressed pointer. @returns Nothing. */
            onPointerDown(event: PointerEvent<SVGRectElement>) {
              const { blocks, gesture, drag, toggleUnit, boxed } = actions.current;
              keyboardSpan.current = null;
              touchPointer.current = event.pointerType === "touch";
              if (touchPointer.current) {
                event.preventDefault();
                gesture.startTouch(event, unit.id);
                return;
              }
              if (event.button !== 0) return;
              if (event.shiftKey) toggleUnit(unit);
              else if (boxed) drag.onPointerDown(event, boxed[0], boxed);
              else {
                // Pressed, not picked: the format controls stay away until the press turns out to be a selection.
                blocks.select(idsOf(unit), Infinity);
                drag.onPointerDown(event, unit.members[0], unit.members);
              }
            },
            /** @param event The moved pointer. @returns Nothing. */
            onPointerMove(event: PointerEvent<SVGRectElement>) {
              if (event.pointerType === "touch") actions.current.gesture.update(event);
              else actions.current.drag.onPointerMove(event);
            },
            /** @param event The released pointer. @returns Nothing. */
            onPointerUp(event: PointerEvent<SVGRectElement>) {
              const { gesture, drag, editAt, openUnit } = actions.current;
              const point = { x: event.clientX, y: event.clientY };
              if (event.pointerType === "touch") {
                if (gesture.release(event)) openUnit(unit, point);
                return;
              }
              if (!drag.onPointerUp(event)) return;
              if (!svg.current) return;
              const rect = svg.current.getBoundingClientRect();
              void editAt({ x: point.x - rect.left, y: point.y - rect.top }, "click", point, unit);
            },
            /** @param event The cancelled pointer. @returns Nothing. */
            onPointerCancel(event: PointerEvent<SVGRectElement>) {
              actions.current.gesture.cancel(event);
              actions.current.drag.onPointerCancel(event);
            },
          },
        ]),
      ),
    [units],
  );

  const hidden = new Set([
    ...(editing ? idsOf(editing.unit) : []),
    ...(drag.moving?.lines ?? []).map(({ id }) => id),
    ...(settling?.ids ?? []),
  ]);

  return (
    <>
      <svg
        ref={svg}
        className="pointer-events-none absolute inset-0 overflow-visible"
        style={tool === "select" ? ({ "--page-cursor": SELECT_CURSOR } as CSSProperties) : undefined}
        width={width}
        height={height}
      >
        {(tool === "select" || tool === "editText") && (
          <rect
            x={0}
            y={0}
            width={width}
            height={height}
            role={tool === "select" ? "group" : undefined}
            aria-label={tool === "select" ? "Page text layer" : undefined}
            tabIndex={tool === "select" ? 0 : undefined}
            aria-description={tool === "select" ? "Drag or use Shift and arrow keys to select lines" : undefined}
            fill="transparent"
            className="pointer-events-auto cursor-[var(--page-cursor,text)]"
            onDoubleClick={(event) => {
              if (touchPointer.current) return;
              if (event.target !== event.currentTarget) return;
              const rect = event.currentTarget.getBoundingClientRect();
              void editAt({ x: event.clientX - rect.left, y: event.clientY - rect.top }, "double", {
                x: event.clientX,
                y: event.clientY,
              });
            }}
            onKeyDown={tool === "select" ? selectText.onKeyDown : undefined}
            onPointerDown={(event) => {
              keyboardSpan.current = null;
              if (tool !== "select") {
                gesture.startMarquee(event);
                return;
              }
              const rect = event.currentTarget.getBoundingClientRect();
              // White space in the box may still turn out to be a click, which opens it.
              if (!inBox({ x: event.clientX - rect.left, y: event.clientY - rect.top })) setBoxing(false);
              useTextSelection.getState().setSpot(null);
              touchPointer.current = event.pointerType === "touch";
              press.current = {
                at: { x: event.clientX, y: event.clientY },
                time: event.timeStamp,
                id: event.pointerId,
              };
              selectText.onPointerDown(event);
            }}
            onPointerMove={(event) => {
              gesture.update(event);
              if (tool === "select") selectText.onPointerMove(event);
            }}
            onPointerUp={(event) => {
              gesture.release(event);
              if (tool === "select") release(event);
            }}
            onPointerCancel={(event) => {
              gesture.cancel(event);
              if (tool !== "select") return;
              lastTap.current = null;
              press.current = null;
              selectText.onPointerCancel();
            }}
          />
        )}
        {active &&
          (tool === "editText" ? units : units.filter(({ id }) => selected.has(id))).map((unit) => (
            <ParagraphFrame
              key={unit.id}
              bounds={unit.bounds}
              data-text-line={unit.id}
              text={unit.text}
              frame={frame}
              hidden={hidden.has(unit.id)}
              selected={selected.has(unit.id)}
              withinRange={!!range && selected.has(unit.id)}
              onActivate={
                /** @returns Nothing. */
                () => actions.current.openUnit(unit)
              }
              {...unitHandlers.get(unit.id)}
            />
          ))}
        {active && range && (
          <ParagraphFrame
            bounds={range.bounds}
            text=""
            frame={frame}
            rangeId={range.id}
            selected
            hidden={range.members.every(({ id }) => hidden.has(id))}
            onActivate={() => openPicked()}
            onKeyDown={(event) => onKeyDown(event, range.members)}
            onPointerDown={(event) => drag.onPointerDown(event, range.members[0], range.members)}
            onPointerMove={drag.onPointerMove}
            onPointerUp={(event) => {
              const box = svg.current?.getBoundingClientRect();
              if (drag.onPointerUp(event) && box)
                openBeside({ x: event.clientX - box.left, y: event.clientY - box.top });
            }}
            onPointerCancel={drag.onPointerCancel}
          />
        )}
        {gesture.marquee && active && (
          <rect {...gesture.marquee} className="pointer-events-none fill-paper-focus/8 stroke-paper-focus" />
        )}
      </svg>
      <span className="sr-only" aria-live="polite">
        {range ? `${range.members.length} ${range.members.length === 1 ? "line" : "lines"} selected` : ""}
      </span>
      {drag.moving && (
        <div ref={dragPicture} className="pointer-events-none absolute inset-0">
          <DraggedText objects={drag.moving.lines} offset={drag.moving.offset} frame={frame} />
        </div>
      )}
      {showPhoneBlock && (
        <PhoneBlockControls
          key={selectedBlock}
          pageId={page.id}
          revision={page.revision}
          paragraphOpenByDefault={formatting}
          onDone={formatting ? clearSelection : () => blocks.select([])}
        />
      )}
      {selectedBlock && !showPhoneBlock && (
        <BlockControls
          paragraphId={selectedBlock}
          pageId={page.id}
          revision={page.revision}
          paragraphOpenByDefault={formatting}
          actions={ready ? { edit: () => openPicked(), copy: copyPicked, remove: removePicked } : undefined}
        />
      )}
      {drag.guides && <SnapGuides guides={drag.guides} />}
      {tool === "select" && (
        <SelectedText
          pageId={page.id}
          frame={frame}
          width={width}
          height={height}
          bounds={formatting ? range?.bounds : selectionBounds}
          paragraphId={formatting ? selectedBlock : null}
          formatting={formatting}
          onFormat={lineIds.length ? openFormat : undefined}
        />
      )}
      {at && tool === "select" && (
        <Suspense fallback={null}>
          <NewTextEditor
            at={at.point}
            paste={at.paste}
            pageColor={at.pageColor}
            pageId={page.id}
            revision={page.revision}
            frame={frame}
            onDone={() => setAt(null)}
          />
        </Suspense>
      )}
      {editing?.unit.block && (
        <BlockEditor
          key={editing.unit.id}
          block={editing.unit.block}
          joined={editing.unit.joined?.text}
          paste={editing.paste}
          objects={editing.objects}
          pageId={page.id}
          revision={page.revision}
          caretAt={caretAt}
          frame={frame}
          onPendingCommit={prepareNextEdit}
          onDone={finishBlock}
        />
      )}
      {editing && !editing.unit.block && (
        <PageTextEditor
          key={editing.unit.id}
          object={editing.unit.members[0]}
          paste={editing.paste}
          pageId={page.id}
          revision={page.revision}
          caretAt={caretAt}
          frame={frame}
          onPendingCommit={prepareNextEdit}
          onDone={finish}
        />
      )}
    </>
  );
}
