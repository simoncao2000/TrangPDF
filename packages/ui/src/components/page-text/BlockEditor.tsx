import {
  editableBlock,
  type EditableBlock,
  type PageFrame,
  type PageTextObject,
  type TextBlock,
} from "@pdf-editor/core";
import { useState } from "react";
import type { ClipboardText } from "../text-format/copied-text";
import type { RunStyle } from "../text-format/text-runs";
import type { CaretPlace } from "./page-editor-hooks";
import { TextDraft, type BlockDraft } from "./TextDraft";

interface BlockEditorProps {
  readonly block: TextBlock;
  /** The block's paragraphs when it is several blocks edited as one text. */
  readonly joined?: EditableBlock | undefined;
  /** The page's text, which holds the block's fragments. */
  readonly objects: readonly PageTextObject[];
  readonly frame: PageFrame;
  readonly pageId: string;
  readonly revision: number;
  readonly caretAt?: CaretPlace | undefined;
  /** Text to put in place of all of it as it opens. */
  readonly paste?: ClipboardText | undefined;
  /** @param commit Completion of font registration and draft dispatch. @returns Nothing. */
  onPendingCommit?(commit: Promise<void>): void;
  /** @param draft The changes, or null on cancel. @returns The write result when a command is needed. */
  onDone(draft: BlockDraft | null): Promise<boolean> | void;
}

/**
 * Opens a block of page text in place.
 * @param props The block, the page geometry and the completion callback.
 * @returns The editor and its formatting controls.
 */
export function BlockEditor({ block, joined, ...props }: BlockEditorProps) {
  const [editable] = useState(() => joined ?? editableBlock(block, props.objects, props.frame.cropBox));
  const [defaults] = useState<RunStyle>(() => {
    const { fontFamily = "Helvetica", fontSize, color, bold, italic } = editable.items[0]!.runs[0]!;
    return { fontFamily, fontSize, color, bold, italic, underline: false };
  });
  const first = editable.items[0]!.source[0]?.ids[0];
  const line = block.lines.length === 1 ? props.objects.find(({ id }) => id === first) : undefined;
  return (
    <TextDraft
      {...props}
      block={editable}
      bounds={block.bounds}
      lineIds={block.lineIds}
      line={line}
      defaults={defaults}
    />
  );
}
