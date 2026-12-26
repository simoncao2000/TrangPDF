/**
 * Text geometry on a loaded PDFium page: which characters lie between two points, and where they are.
 */
import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import type { PdfPoint, PdfRect } from "@pdf-editor/shared";
import { mergeIntoLines } from "../annotations/text-lines";
import type { TextMatch, TextSelection } from "../page-text/page-text";
import { DOUBLE_BYTES, PdfiumHeap } from "./pdfium-heap";

/** Characters of context either side of a search match. */
const SNIPPET_CONTEXT = 32;
const UTF16_BYTES = 2;
/** How far from a character a point may be and still hit it, in points. */
const HIT_TOLERANCE = 6;
/** Wider than any page: the nearest character of a line, however far along it. */
const WHOLE_LINE = 1e6;
const NO_SELECTION: TextSelection = { rects: [], text: "" };

/** @param value A position. @param start Where a span starts. @param length Its length. @returns How far off it is. */
const distance = (value: number, start: number, length: number) => Math.max(start - value, value - start - length, 0);

export class PageText {
  private readonly pdfium: WrappedPdfiumModule;
  private readonly heap: PdfiumHeap;

  /**
   * @param pdfium An initialised PDFium module.
   */
  constructor(pdfium: WrappedPdfiumModule) {
    this.pdfium = pdfium;
    this.heap = new PdfiumHeap(pdfium);
  }

  /**
   * The rectangles of the text between two points, as a reader would select it.
   * @param page A loaded page.
   * @param from Where the selection started, in PDF space.
   * @param to Where it ends, in PDF space.
   * @returns One rectangle per line, top line first; empty when there is no text between them.
   */
  rectsBetween(page: number, from: PdfPoint, to: PdfPoint): PdfRect[] {
    return [...this.selectionBetween(page, from, to).rects];
  }

  /**
   * The text between two points, as a reader would select it: where it is and what it says.
   * @param page A loaded page.
   * @param from Where the selection started, in PDF space.
   * @param to Where it ends, in PDF space.
   * @returns One rectangle per line (top line first) and the characters, lines ending in "\n";
   *   empty when there is no text between them.
   */
  selectionBetween(page: number, from: PdfPoint, to: PdfPoint): TextSelection {
    const textPage = this.pdfium.FPDFText_LoadPage(page);
    if (!textPage) return NO_SELECTION;
    try {
      const ends = this.endsOf(textPage, from, to);
      if (!ends) return NO_SELECTION;
      const start = Math.min(...ends);
      const count = Math.max(...ends) - start + 1;
      return {
        rects: this.rectsOf(textPage, start, count),
        text: this.textOf(textPage, start, count).replace(/\r\n?/g, "\n"),
      };
    } finally {
      this.pdfium.FPDFText_ClosePage(textPage);
    }
  }

  /**
   * Finds a query on a page, ignoring case.
   * @param page A loaded page.
   * @param pageIndex The page's index (copied into each match).
   * @param query The text to find.
   * @param limit Stop after this many matches.
   * @returns The matches in reading order.
   */
  find(page: number, pageIndex: number, query: string, limit: number): TextMatch[] {
    const textPage = this.pdfium.FPDFText_LoadPage(page);
    if (!textPage) return [];
    const search = this.heap.withWideString(query, (ptr) => this.pdfium.FPDFText_FindStart(textPage, ptr, 0, 0));
    const matches: TextMatch[] = [];
    try {
      const total = this.pdfium.FPDFText_CountChars(textPage);
      while (matches.length < limit && this.pdfium.FPDFText_FindNext(search)) {
        const start = this.pdfium.FPDFText_GetSchResultIndex(search);
        const count = this.pdfium.FPDFText_GetSchCount(search);
        const from = Math.max(0, start - SNIPPET_CONTEXT);
        const to = Math.min(total, start + count + SNIPPET_CONTEXT);
        matches.push({
          pageIndex,
          rects: this.rectsOf(textPage, start, count),
          snippet: {
            before: this.textOf(textPage, from, start - from)
              .replace(/\s+/g, " ")
              .trimStart(),
            match: this.textOf(textPage, start, count),
            after: this.textOf(textPage, start + count, to - start - count)
              .replace(/\s+/g, " ")
              .trimEnd(),
          },
        });
      }
    } finally {
      this.pdfium.FPDFText_FindClose(search);
      this.pdfium.FPDFText_ClosePage(textPage);
    }
    return matches;
  }

  /**
   * The rectangles of a run of characters, one per line.
   * @param textPage A loaded text page.
   * @param start First character index.
   * @param count Number of characters.
   * @returns Line rectangles in PDF space.
   */
  private rectsOf(textPage: number, start: number, count: number): PdfRect[] {
    return mergeIntoLines(this.boxesOf(textPage, start, count));
  }

  /**
   * The rectangles of a run of characters, one per piece of text.
   * @param textPage A loaded text page.
   * @param start First character index.
   * @param count Number of characters.
   * @returns Rectangles in PDF space, in reading order.
   */
  private boxesOf(textPage: number, start: number, count: number): PdfRect[] {
    const rects: PdfRect[] = [];
    this.heap.withBuffer(4 * DOUBLE_BYTES, (ptr) => {
      const at = (slot: number) => this.pdfium.pdfium.getValue(ptr + slot * DOUBLE_BYTES, "double");
      const total = this.pdfium.FPDFText_CountRects(textPage, start, count);
      for (let index = 0; index < total; index++) {
        if (
          !this.pdfium.FPDFText_GetRect(
            textPage,
            index,
            ptr,
            ptr + DOUBLE_BYTES,
            ptr + 2 * DOUBLE_BYTES,
            ptr + 3 * DOUBLE_BYTES,
          )
        )
          continue;
        rects.push({ x: at(0), y: at(3), width: at(2) - at(0), height: at(1) - at(3) });
      }
    });
    return rects;
  }

  /**
   * A run of a text page's characters as a string.
   * @param textPage A loaded text page.
   * @param start First character index.
   * @param count Number of characters.
   * @returns The text.
   */
  private textOf(textPage: number, start: number, count: number): string {
    if (count <= 0) return "";
    // FPDFText_GetText writes `count` UTF-16 characters plus a terminator.
    return this.heap.withBuffer((count + 1) * UTF16_BYTES, (ptr) => {
      const written = this.pdfium.FPDFText_GetText(textPage, start, count, ptr);
      let text = "";
      for (let i = 0; i < Math.max(0, written - 1); i++)
        text += String.fromCharCode(this.pdfium.pdfium.getValue(ptr + i * UTF16_BYTES, "i16") & 0xffff);
      // PDFium's sign for a hyphen that breaks a word, and the line, in two.
      return text.replaceAll("\ufffe", "-\n");
    });
  }

  /**
   * The characters a drag goes from and to. An end beside the text, such as in the margin, takes the nearest character
   * of the nearest line that the drag came across.
   * @param textPage A loaded text page.
   * @param from Where the drag started, in PDF space.
   * @param to Where it ends, in PDF space.
   * @returns Both character indexes, or null when there is no text between the points.
   */
  private endsOf(textPage: number, from: PdfPoint, to: PdfPoint): readonly [number, number] | null {
    const a = this.charAt(textPage, from);
    const b = this.charAt(textPage, to);
    if (a >= 0 && b >= 0) return [a, b];
    const near = HIT_TOLERANCE / 2;
    const [left, right] = [Math.min(from.x, to.x) - near, Math.max(from.x, to.x) + near];
    const [bottom, top] = [Math.min(from.y, to.y) - near, Math.max(from.y, to.y) + near];
    const crossed = this.boxesOf(textPage, 0, this.pdfium.FPDFText_CountChars(textPage)).filter(
      ({ x, y, width, height }) => x < right && left < x + width && y < top && bottom < y + height,
    );
    if (!crossed.length) return null;
    /** @param point An end beside the text. @returns The character it takes. */
    const nearest = (point: PdfPoint) => {
      const { x, y, width, height } = crossed.reduce((best, box) => {
        const lower = distance(point.y, box.y, box.height) - distance(point.y, best.y, best.height);
        return (lower || distance(point.x, box.x, box.width) - distance(point.x, best.x, best.width)) < 0 ? box : best;
      });
      const at = { x: Math.min(Math.max(point.x, x), x + width), y: y + height / 2 };
      return this.charAt(textPage, at, WHOLE_LINE);
    };
    const ends = [a < 0 ? nearest(from) : a, b < 0 ? nearest(to) : b] as const;
    return ends.every((index) => index >= 0) ? ends : null;
  }

  /**
   * The character under a point.
   * @param textPage A loaded text page.
   * @param point A point in PDF space.
   * @param width How far to both sides together it may be.
   * @returns The character index, or -1 if no character is close enough.
   */
  private charAt(textPage: number, point: PdfPoint, width = HIT_TOLERANCE): number {
    return this.pdfium.FPDFText_GetCharIndexAtPos(textPage, point.x, point.y, width, HIT_TOLERANCE);
  }
}
