import {
  hasText,
  newTextBlock,
  screenDeltaToPdf,
  screenToPdf,
  uprightFrame,
  type EditableBlock,
  type PageFrame,
  type ScreenPoint,
} from "@pdf-editor/core";
import type { PdfRect, Rgb } from "@pdf-editor/shared";
import { useState } from "react";
import { useEditorServices } from "../../editor/hooks";
import { commitBlockDraft } from "../page-text/draft-commands";
import { TextDraft, type BlockDraft } from "../page-text/TextDraft";
import type { ClipboardText } from "../text-format/copied-text";
import { getNextTextStyle } from "../text-format/use-text-style";
import { usePageTextObjects } from "./use-page-annotations";

/** New text wraps this far (in points) before the page's right edge. */
const PAGE_INSET = 12;
/** The room new text gets at least, in ems, however close to the page's edge it is put. */
const MIN_ROOM_EM = { across: 4, down: 1.5 };

interface NewTextEditorProps {
  /** The top left corner of its first line, in pixels on the page. */
  readonly at: ScreenPoint;
  readonly frame: PageFrame;
  readonly pageId: string;
  readonly revision: number;
  /** The colour of the page's text, which it starts with unless the user picked another. */
  readonly pageColor?: Rgb | undefined;
  /** Text to start with. */
  readonly paste?: ClipboardText | undefined;
  /** @returns Nothing. */
  onDone(): void;
}

/**
 * @param at The pressed place on the page.
 * @param frame The upright page.
 * @param fontSize The size the text starts with.
 * @returns Where the text starts, on the page with some room, and the edge it wraps at.
 */
function startOf({ x, y }: ScreenPoint, frame: PageFrame, fontSize: number): { corner: PdfRect; right: number } {
  const { cropBox } = frame;
  const pressed = screenToPdf({ x, y }, frame);
  const right = cropBox.x + cropBox.width - PAGE_INSET;
  const left = Math.max(cropBox.x, Math.min(pressed.x, right - MIN_ROOM_EM.across * fontSize));
  const top = Math.max(pressed.y, cropBox.y + MIN_ROOM_EM.down * fontSize);
  return { corner: { x: left, y: top, width: 0, height: 0 }, right };
}

/**
 * Opens a box for new text: the same one page text is edited in, with nothing in it yet.
 * @param props The pressed position, the page and the completion callback.
 * @returns The editor and its formatting controls.
 */
export function NewTextEditor({ at, frame, pageId, revision, pageColor, paste, onDone }: NewTextEditorProps) {
  const { session } = useEditorServices();
  const objects = usePageTextObjects(pageId, revision, true);
  const [defaults] = useState(() => getNextTextStyle(pageId, session, pageColor));
  const [{ block, corner }] = useState((): { block: EditableBlock; corner: PdfRect } => {
    const { corner, right } = startOf(at, uprightFrame(frame), defaults.fontSize);
    return { corner, block: newTextBlock(corner, right, defaults.fontSize, frame.rotation) };
  });

  /** @param draft The typed text, or null when there is none. @returns The write result when there is any. */
  const finish = (draft: BlockDraft | null) => {
    if (!draft) onDone();
    if (!draft?.block?.items.some(hasText)) return;
    const delta = screenDeltaToPdf(draft.offset, uprightFrame(frame));
    return commitBlockDraft(session, pageId, [], { block: draft.block, delta });
  };

  return (
    <TextDraft
      block={block}
      bounds={corner}
      objects={objects}
      lineIds={[]}
      defaults={defaults}
      frame={frame}
      pageId={pageId}
      revision={revision}
      paste={paste}
      onPendingCommit={onDone}
      onDone={finish}
    />
  );
}
