import { addAnnotation, newHighlight, pdfRectToScreen, type PageFrame } from "@pdf-editor/core";
import { Copy, Highlighter, MessageSquarePlus, Pilcrow, type LucideIcon } from "lucide-react";
import type { PdfRect } from "@pdf-editor/shared";
import { TEXT_FRAME_DASH, TEXT_FRAME_RADIUS, TEXT_FRAME_STROKE, textFrameRect } from "../text-format/frame-edge";
import { useEditorServices } from "../../editor/hooks";
import { useAnnotationUi } from "../../state/annotation-store";
import { useTextSelection, type PageTextSelection } from "../../state/text-selection-store";
import { useToast } from "../../state/toast-store";

/** Gap between the menu and the first selected line, in CSS pixels. */
const MENU_GAP = 6;

interface SelectedTextProps {
  readonly pageId: string;
  readonly frame: PageFrame;
  readonly width: number;
  readonly height: number;
  readonly bounds?: PdfRect;
  readonly paragraphId: string | null;
  readonly formatting: boolean;
  onFormat?(): void;
}

/**
 * The page text selected on this page: a tint over each line and, once the pointer is let go, a
 * range frame and a menu above it for text actions.
 * @param props The page, how it is shown and its on-screen size.
 * @returns The tint and the menu, or nothing when nothing on this page is selected.
 */
export function SelectedText({
  pageId,
  frame,
  width,
  height,
  bounds,
  paragraphId,
  formatting,
  onFormat,
}: SelectedTextProps) {
  const selection = useTextSelection((state) => (state.selection?.pageId === pageId ? state.selection : null));
  if (!selection) return null;
  const boxes = selection.rects.map((rect) => pdfRectToScreen(rect, frame));
  const top = Math.min(...boxes.map((box) => box.top));
  const left = Math.min(...boxes.map((box) => box.left));
  return (
    <>
      <svg
        data-text-selection=""
        className="pointer-events-none absolute inset-0 overflow-visible"
        width={width}
        height={height}
      >
        {!formatting &&
          boxes.map((box, i) => (
            // The page is paper in both themes, so the tint is the light theme's selection colour.
            <rect
              key={i}
              x={box.left}
              y={box.top}
              width={box.width}
              height={box.height}
              rx={2}
              className="fill-(--palette-light-selection) mix-blend-multiply"
            />
          ))}
        {bounds && (
          <rect
            data-text-range={paragraphId ?? ""}
            {...textFrameRect(bounds, frame)}
            rx={TEXT_FRAME_RADIUS}
            strokeWidth={TEXT_FRAME_STROKE}
            strokeDasharray={TEXT_FRAME_DASH}
            className="fill-none stroke-paper-focus"
          />
        )}
      </svg>
      {selection.settled && !formatting && (
        <SelectionMenu selection={selection} left={left} top={top - MENU_GAP} onFormat={onFormat} />
      )}
    </>
  );
}

interface SelectionMenuProps {
  readonly selection: PageTextSelection;
  readonly left: number;
  /** Where the menu's bottom edge goes. */
  readonly top: number;
  onFormat?(): void;
}

/**
 * @param text The text to copy.
 * @param html The same with its look, if it is known.
 * @returns Once it is on the clipboard, without its look where the browser takes only plain text.
 */
async function writeClipboard(text: string, html: string | null | undefined): Promise<void> {
  if (!html || typeof ClipboardItem === "undefined") return navigator.clipboard.writeText(text);
  const item = new ClipboardItem({
    "text/plain": new Blob([text], { type: "text/plain" }),
    "text/html": new Blob([html], { type: "text/html" }),
  });
  return navigator.clipboard.write([item]).catch(() => navigator.clipboard.writeText(text));
}

/**
 * Copy, Highlight, Comment and Format for the selected text.
 * @param props The selection and where the menu's bottom-left corner goes.
 * @returns The menu.
 */
function SelectionMenu({ selection, left, top, onFormat }: SelectionMenuProps) {
  const { session } = useEditorServices();
  const style = useAnnotationUi((state) => state.styles.highlight);
  const selectAnnotation = useAnnotationUi((state) => state.selectToComment);
  const clear = useTextSelection((state) => state.select);
  const showToast = useToast((state) => state.show);

  /** @returns The new highlight ID. */
  const highlight = () => {
    const annotation = newHighlight(crypto.randomUUID(), selection.rects, style);
    session.dispatch((content) => addAnnotation(content, selection.pageId, annotation));
    clear(null);
    return annotation.id;
  };
  /** @returns Nothing. */
  const copy = () => {
    // The blanks around a line are not part of its text.
    const text = selection.text
      .split("\n")
      .map((line) => line.trim())
      .join("\n");
    void writeClipboard(text, useTextSelection.getState().html?.()).then(
      () => showToast("Copied"),
      () => showToast("Couldn’t copy the text.", { tone: "error" }),
    );
  };
  /** Opens a comment card for a new highlight. @returns Nothing. */
  const comment = () => selectAnnotation({ pageId: selection.pageId, id: highlight() });

  return (
    <div
      role="toolbar"
      aria-label="Selected text"
      // A press here is not a press on the page: it must not clear the selection first.
      data-annotation=""
      data-selection-menu=""
      className="absolute z-20 flex -translate-y-full gap-0.5 rounded-xs bg-raised p-0.5 shadow-2 ring-1 ring-line/50"
      style={{ left, top }}
    >
      <MenuButton icon={Copy} label="Copy" onClick={copy} />
      <MenuButton icon={Highlighter} label="Highlight" onClick={highlight} />
      <MenuButton icon={MessageSquarePlus} label="Comment" onClick={comment} />
      {onFormat && <MenuButton icon={Pilcrow} label="Format" onClick={onFormat} />}
    </div>
  );
}

/**
 * One button of the selection menu.
 * @param props Icon, label and click handler.
 * @param props.icon A Lucide icon.
 * @param props.label The button's text.
 * @param props.onClick Called when it is pressed.
 * @returns The button.
 */
function MenuButton({ icon: Icon, label, onClick }: { icon: LucideIcon; label: string; onClick(): void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      // Keep the press from starting a new selection on the page under the menu.
      onPointerDown={(event) => event.stopPropagation()}
      className="coarse:min-h-11 coarse:min-w-11 flex h-11 items-center gap-1.5 rounded-[2px] px-1.5 text-sm text-ink transition-[background-color,transform] duration-(--duration-press) hover:bg-hover active:scale-[0.97] lg:h-7.5 lg:px-2.5"
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {label}
    </button>
  );
}
