/**
 * Page text the reader selected with the Select tool: one selection in the whole document, as in
 * any reader. View state only; copying and marking it go through the menu or Ctrl/Cmd+C.
 */
import type { PdfPoint, PdfRect } from "@pdf-editor/shared";
import { create } from "zustand";

export interface PageTextSelection {
  readonly pageId: string;
  /** One rectangle per line, in PDF space. */
  readonly rects: readonly PdfRect[];
  readonly text: string;
  /** False while the pointer is still dragging (the menu waits until it is let go). */
  readonly settled: boolean;
}

export interface TextSelectionState {
  readonly selection: PageTextSelection | null;
  /** Writes the selection as HTML with its look, once the page's text has been read. */
  readonly html: (() => string | null) | null;
  /** The empty place on a page that was pressed last, where pasted text goes. */
  readonly spot: { readonly pageId: string; readonly at: PdfPoint } | null;
  select(selection: PageTextSelection | null): void;
  setHtml(html: TextSelectionState["html"]): void;
  setSpot(spot: TextSelectionState["spot"]): void;
}

export const useTextSelection = create<TextSelectionState>((set) => ({
  selection: null,
  html: null,
  spot: null,
  select: (selection) => set({ selection, html: null }),
  setHtml: (html) => set({ html }),
  setSpot: (spot) => set({ spot }),
}));
