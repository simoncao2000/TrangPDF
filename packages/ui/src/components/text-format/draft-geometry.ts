export interface Anchor {
  readonly left: number;
  readonly top: number;
  readonly bottom: number;
  readonly dock: number;
}

/** The least room above the text box that still takes the format bar, and below it. */
const BAR_ROOM = 54;

/**
 * @param root The editable block.
 * @param caret Where the caret or draft is.
 * @returns What the format bar keeps clear of: the whole text box with its grip and handles, or only the caret when
 * the box leaves no room on either side.
 */
function clearOfFrame(root: HTMLElement, caret: DOMRect): Pick<DOMRect, "left" | "top" | "bottom"> {
  const editor = root.closest("[data-page-text-editor]");
  const parts = editor?.querySelectorAll("[data-text-editor-outline], [data-text-box-control]");
  if (!parts?.length) return caret;
  const boxes = Array.from(parts, (part) => part.getBoundingClientRect());
  const top = Math.min(caret.top, ...boxes.map((box) => box.top));
  const bottom = Math.max(caret.bottom, ...boxes.map((box) => box.bottom));
  return top >= BAR_ROOM || bottom + BAR_ROOM <= window.innerHeight ? { left: caret.left, top, bottom } : caret;
}

/** @param root The editable block. @returns The selection in it, if any. */
function selectionIn(root: HTMLElement): Range | null {
  const selection = window.getSelection();
  return selection?.rangeCount && root.contains(selection.anchorNode) ? selection.getRangeAt(0) : null;
}

/** @param root The editable block. @returns Where the caret or the start of the selection is, if it can be told. */
export function caretRect(root: HTMLElement): DOMRect | undefined {
  const start = selectionIn(root)?.getClientRects()[0];
  return start && (start.height || start.width) ? start : undefined;
}

/**
 * Reads the browser's selection position and the visible bottom edge above the keyboard.
 * @param root The editable block.
 * @returns The selection or draft bounds, and the keyboard offset.
 */
export function anchorOf(root: HTMLElement): Anchor {
  const range = selectionIn(root);
  const start = range?.getClientRects()[0];
  const caret = caretRect(root) ?? root.getBoundingClientRect();
  const rect = clearOfFrame(root, caret);
  const viewport = window.visualViewport;
  return {
    left: rect.left,
    top: rect.top,
    bottom: rect === caret && start ? (range?.getBoundingClientRect().bottom ?? rect.bottom) : rect.bottom,
    dock: viewport ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0,
  };
}
