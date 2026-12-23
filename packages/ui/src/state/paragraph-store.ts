/** What the Paragraph controls (Properties section and phone sheet) show and do for the selected paragraph. */
import type { ParagraphAlign, SpacingState } from "@pdf-editor/core";
import { create } from "zustand";

/** The selected paragraph as the Paragraph controls see it. */
export interface ParagraphControlState {
  /** The page the selected paragraph is on; a selection on another page replaces this one. */
  readonly owner: string;
  /** The alignment every line shares, or null when mixed. */
  readonly alignment: ParagraphAlign | null;
  readonly spacing: SpacingState;
  /** Aligns the lines inside the paragraph. */
  align(alignment: ParagraphAlign): void;
  /** Applies a new line spacing and space before and after. */
  space(spacing: SpacingState): void;
  /** Makes the selected lines one paragraph; missing when they already are. */
  merge?(): void;
  /** Makes every selected line stand alone; missing when they do. */
  split?(): void;
}

interface ParagraphStore {
  readonly selected: ParagraphControlState | null;
}

export const useParagraphControls = create<ParagraphStore>(() => ({ selected: null }));

/**
 * Publishes the selected paragraph to the controls.
 * @param selected The paragraph, or null when none is selected.
 * @returns Nothing.
 */
export function setParagraphControls(selected: ParagraphControlState | null): void {
  useParagraphControls.setState({ selected });
}
