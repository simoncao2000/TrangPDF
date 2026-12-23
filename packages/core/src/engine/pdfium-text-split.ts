/**
 * Splits text objects that jump across the page. LaTeX and other generators can draw a left-hand text and a
 * right-hand one as a single object with a large pen move between them, which no object-level grouping can tell
 * apart. Such an object is replaced in memory by pieces drawn at exactly the same places.
 */
import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import type { PdfPoint, PdfRect } from "@pdf-editor/shared";
import { FLOAT_BYTES, PdfiumHeap } from "./pdfium-heap";
import { TextMeasure } from "./pdfium-text-measure";
import { TextObjectAccess } from "./pdfium-text-object";
import { MAX_GAP_EM } from "./text-regions";

const DOUBLE_BYTES = 8;
/** Text render mode that only fills glyphs; other modes carry strokes or clips a new object would lose. */
const FILL_MODE = 0;
/** A jump must also be this many times the object's usual word gap, so loosely justified lines stay whole. */
const JUMP_OF_USUAL_GAP = 2.5;
/** Glyphs further than this from where the pen would put them (in ems) start a new piece. */
const PEN_TOLERANCE_EM = 0.004;
/** Pieces must cover the original's ink to within this many points. */
const INK_TOLERANCE = 0.1;
/** Ligatures PDFium reports as several letters at one origin. */
const LIGATURES: Readonly<Record<string, string>> = { ff: "ﬀ", fi: "ﬁ", fl: "ﬂ", ffi: "ﬃ", ffl: "ﬄ" };

/** One drawn glyph: its text and where the pen stood, along the baseline in text space. */
interface Glyph {
  readonly text: string;
  readonly at: number;
}

/** Consecutive glyphs the font's own widths place correctly. */
interface Piece {
  readonly text: string;
  readonly at: number;
}

/** What a text page says about one object. */
interface ObjectText {
  readonly glyphs: { text: string; origin: PdfPoint }[];
  /** Gaps between words, in points. */
  readonly gaps: number[];
}

export class WideTextSplitter {
  private readonly pdfium: WrappedPdfiumModule;
  private readonly heap: PdfiumHeap;
  private readonly objects: TextObjectAccess;
  private readonly measure: TextMeasure;

  /**
   * @param pdfium An initialised PDFium module.
   */
  constructor(pdfium: WrappedPdfiumModule) {
    this.pdfium = pdfium;
    this.heap = new PdfiumHeap(pdfium);
    this.objects = new TextObjectAccess(pdfium);
    this.measure = new TextMeasure(pdfium);
  }

  /**
   * Replaces every wide-jump object on a page with pieces at the same places. An object whose pieces would not
   * read or measure exactly like it is left alone.
   * @param doc The document handle.
   * @param page The loaded page.
   * @param replaced Called with each replaced object just before it is freed.
   * @returns Nothing.
   */
  split(doc: number, page: number, replaced: (handle: number) => void): void {
    const wide = this.objects.withTextPage(page, (textPage) => this.wideObjects(textPage));
    for (const [handle, glyphs] of wide) {
      const pieces = this.piecesOf(handle, glyphs);
      if (!pieces || !this.write(doc, page, handle, pieces)) continue;
      replaced(handle);
      this.objects.discard(page, [handle]);
    }
  }

  /**
   * Finds objects with a jump no word gap explains.
   * @param textPage The loaded text page.
   * @returns The glyphs of each such object, by handle.
   */
  private wideObjects(textPage: number): Map<number, ObjectText["glyphs"]> {
    const gaps = this.gapsOf(textPage);
    const wide = new Map<number, ObjectText["glyphs"]>();
    for (const [handle, values] of gaps) {
      if (hasJump(values, this.emOf(handle)) && this.canReplace(handle)) wide.set(handle, []);
    }
    if (!wide.size) return wide;
    const count = this.pdfium.FPDFText_CountChars(textPage);
    for (let index = 0; index < count; index++) {
      const glyphs = wide.get(this.pdfium.FPDFText_GetTextObject(textPage, index));
      if (!glyphs || this.pdfium.FPDFText_IsGenerated(textPage, index) === 1) continue;
      const unicode = this.pdfium.FPDFText_GetUnicode(textPage, index);
      const origin = this.originOf(textPage, index);
      // A glyph PDFium cannot name or place makes the pieces incomplete, which the ink check then refuses.
      if (origin && unicode > 0) glyphs.push({ text: String.fromCodePoint(unicode), origin });
    }
    return wide;
  }

  /**
   * Measures the gaps between words inside each object.
   * @param textPage The loaded text page.
   * @returns The gaps in points, by object handle.
   */
  private gapsOf(textPage: number): Map<number, number[]> {
    const gaps = new Map<number, number[]>();
    const count = this.pdfium.FPDFText_CountChars(textPage);
    let previous = { index: -1, handle: 0 };
    let spaced = false;
    for (let index = 0; index < count; index++) {
      const blank = /\s/.test(String.fromCodePoint(Math.max(0, this.pdfium.FPDFText_GetUnicode(textPage, index))));
      if (blank || this.pdfium.FPDFText_IsGenerated(textPage, index) === 1) {
        spaced = true;
        continue;
      }
      const handle = this.pdfium.FPDFText_GetTextObject(textPage, index);
      if (spaced && handle && handle === previous.handle) {
        const values = gaps.get(handle) ?? [];
        values.push(this.gapBetween(textPage, previous.index, index));
        gaps.set(handle, values);
      }
      previous = { index, handle };
      spaced = false;
    }
    return gaps;
  }

  /**
   * Measures the blank distance between two glyphs, whichever way the text runs.
   * @param textPage The loaded text page.
   * @param left The earlier character index.
   * @param right The later one.
   * @returns The distance between their boxes in points.
   */
  private gapBetween(textPage: number, left: number, right: number): number {
    const boxes = [left, right].map((index) =>
      this.heap.withBuffer(4 * FLOAT_BYTES, (ptr) =>
        this.pdfium.FPDFText_GetLooseCharBox(textPage, index, ptr) ? this.heap.readRect(ptr) : null,
      ),
    );
    const [a, b] = boxes;
    if (!a || !b) return 0;
    const across = Math.max(b.x - a.x - a.width, a.x - b.x - b.width);
    const along = Math.max(b.y - a.y - a.height, a.y - b.y - b.height);
    return Math.max(0, across, along);
  }

  /**
   * Reads where the pen stood for a character.
   * @param textPage The loaded text page.
   * @param index The character index.
   * @returns The origin in page space, or null when PDFium cannot say.
   */
  private originOf(textPage: number, index: number): PdfPoint | null {
    return this.heap.withBuffer(2 * DOUBLE_BYTES, (ptr) =>
      this.pdfium.FPDFText_GetCharOrigin(textPage, index, ptr, ptr + DOUBLE_BYTES)
        ? {
            x: this.pdfium.pdfium.getValue(ptr, "double"),
            y: this.pdfium.pdfium.getValue(ptr + DOUBLE_BYTES, "double"),
          }
        : null,
    );
  }

  /**
   * @param handle A text object.
   * @returns Its drawn font size in points.
   */
  private emOf(handle: number): number {
    const [, , c = 0, d = 1] = this.measure.matrixOf(handle);
    return this.objects.fontSizeOf(handle) * Math.hypot(c, d);
  }

  /**
   * Whether a new object can carry everything the original does: strokes, clips and structure tags cannot.
   * @param handle A text object.
   * @returns True for plainly filled, untagged and unclipped text.
   */
  private canReplace(handle: number): boolean {
    const clip = this.pdfium.FPDFPageObj_GetClipPath(handle);
    return (
      this.objects.isActiveText(handle) &&
      this.pdfium.FPDFTextObj_GetTextRenderMode(handle) === FILL_MODE &&
      this.pdfium.FPDFPageObj_CountMarks(handle) === 0 &&
      (!clip || this.pdfium.FPDFClipPath_CountPaths(clip) <= 0)
    );
  }

  /**
   * Cuts an object's glyphs wherever the pen moved by itself.
   * @param handle The object.
   * @param glyphs Its characters with page-space origins.
   * @returns The pieces in drawing order, or null when a glyph has no known width.
   */
  private piecesOf(handle: number, glyphs: ObjectText["glyphs"]): Piece[] | null {
    const [a = 1, b = 0, , , e = 0, f = 0] = this.measure.matrixOf(handle);
    const square = a * a + b * b;
    if (!square) return null;
    const font = this.pdfium.FPDFTextObj_GetFont(handle);
    const size = this.objects.fontSizeOf(handle);
    const tolerance = PEN_TOLERANCE_EM * size;
    const placed = mergeLigatures(
      glyphs.map(({ text, origin }) => ({ text, at: ((origin.x - e) * a + (origin.y - f) * b) / square })),
      tolerance,
    );
    const pieces: Piece[] = [];
    let pen = NaN;
    for (const glyph of placed) {
      const width = this.widthOf(font, size, glyph.text);
      if (width === null) return null;
      const last = pieces.at(-1);
      if (last && Math.abs(glyph.at - pen) <= tolerance) {
        pieces[pieces.length - 1] = { ...last, text: last.text + glyph.text };
        pen += width;
      } else {
        pieces.push(glyph);
        pen = glyph.at + width;
      }
    }
    return pieces.filter(({ text }) => text.trim());
  }

  /**
   * @param font The font handle.
   * @param size The font size.
   * @param glyph One character.
   * @returns Its advance in text space, or null when the font does not have it.
   */
  private widthOf(font: number, size: number, glyph: string): number | null {
    return this.heap.withBuffer(FLOAT_BYTES, (ptr) =>
      this.pdfium.FPDFFont_GetGlyphWidth(font, glyph.codePointAt(0)!, size, ptr) ? this.heap.float(ptr) : null,
    );
  }

  /**
   * Draws the pieces right after the original, then checks that they read and measure like it.
   * @param doc The document handle.
   * @param page The loaded page.
   * @param handle The original object.
   * @param pieces What to draw.
   * @returns True when the pieces replace the original faithfully; otherwise none of them is left on the page.
   */
  private write(doc: number, page: number, handle: number, pieces: readonly Piece[]): boolean {
    const font = this.pdfium.FPDFTextObj_GetFont(handle);
    const size = this.objects.fontSizeOf(handle);
    const model = { object: handle, matrix: this.measure.matrixOf(handle) };
    const at = this.objects.indexOf(page, handle) + 1;
    const made: number[] = [];
    for (const [index, { text, at: shift }] of pieces.entries()) {
      const created = this.pdfium.FPDFPageObj_CreateTextObj(doc, font, size);
      const object = this.objects.insertLike(page, { at: at + index, model, shift }, created, text);
      if (object) made.push(object);
      else break;
    }
    if (made.length === pieces.length && this.matches(page, handle, { made, pieces })) return true;
    this.objects.discard(page, made);
    return false;
  }

  /**
   * @param page The loaded page.
   * @param handle The original, which is switched off so its copies are read on their own.
   * @param written The new objects and what each should say.
   * @returns Whether every piece reads back and together they cover the original's ink.
   */
  private matches(
    page: number,
    handle: number,
    written: { readonly made: readonly number[]; readonly pieces: readonly Piece[] },
  ): boolean {
    const { made, pieces } = written;
    const [ink, ...inks] = [handle, ...made].map((object) => this.objects.boundsOf(object));
    if (!sameInk(ink!, inks)) return false;
    // PDFium drops text drawn twice in one place, so the original has to be off the page while the copies are read.
    const at = this.objects.indexOf(page, handle);
    this.pdfium.FPDFPage_RemoveObject(page, handle);
    try {
      return this.objects.withTextPage(page, (textPage) =>
        made.every((object, index) => plain(this.objects.readText(textPage, object)) === plain(pieces[index]!.text)),
      );
    } finally {
      this.pdfium.FPDFPage_InsertObjectAtIndex(page, handle, at);
    }
  }
}

/**
 * @param gaps The word gaps inside an object, in points.
 * @param em The font size in points.
 * @returns Whether one of them separates two texts rather than two words.
 */
function hasJump(gaps: readonly number[], em: number): boolean {
  const usual = [...gaps].sort((a, b) => a - b)[Math.floor((gaps.length - 1) / 2)] ?? 0;
  const least = gaps.length > 2 ? JUMP_OF_USUAL_GAP * usual : 0;
  return gaps.some((gap) => gap > Math.max(MAX_GAP_EM * em, least));
}

/**
 * Puts letters that share one origin back into the ligature that drew them.
 * @param glyphs The characters in drawing order.
 * @param tolerance How close two origins count as one.
 * @returns One entry per drawn glyph.
 */
function mergeLigatures(glyphs: readonly Glyph[], tolerance: number): Glyph[] {
  const merged: Glyph[] = [];
  for (const glyph of glyphs) {
    const last = merged.at(-1);
    if (last && Math.abs(last.at - glyph.at) <= tolerance)
      merged[merged.length - 1] = { ...last, text: last.text + glyph.text };
    else merged.push(glyph);
  }
  return merged.map((glyph) => ({ ...glyph, text: LIGATURES[glyph.text] ?? glyph.text }));
}

/**
 * @param text Any text.
 * @returns It with ligatures spelled out and without outer blanks.
 */
function plain(text: string): string {
  return text.normalize("NFKC").trim();
}

/**
 * @param whole The original's ink.
 * @param parts The pieces' ink.
 * @returns Whether the pieces reach the same edges.
 */
function sameInk(whole: PdfRect, parts: readonly PdfRect[]): boolean {
  const left = Math.min(...parts.map(({ x }) => x));
  const bottom = Math.min(...parts.map(({ y }) => y));
  const right = Math.max(...parts.map(({ x, width }) => x + width));
  const top = Math.max(...parts.map(({ y, height }) => y + height));
  return [left - whole.x, bottom - whole.y, right - whole.x - whole.width, top - whole.y - whole.height].every(
    (delta) => Math.abs(delta) <= INK_TOLERANCE,
  );
}
