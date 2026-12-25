/**
 * Copies of document fonts that browsers can load, drawn from PDFium's own glyph outlines and widths,
 * so text looks the same while it is typed as it does once it is written.
 */
import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import { outlineFont, OUTLINE_EM, type OutlineGlyph, type OutlineStep } from "../page-text/outline-font";
import { FLOAT_BYTES, PdfiumHeap } from "./pdfium-heap";
import { MIN_SPACE_EM } from "./pdfium-text-measure";

/** How wide a space is, in em, when the font gives it no width. */
const DEFAULT_WORD_GAP_EM = 0.3;
/** FPDF_SEGMENT_*. */
const LINE_TO = 0;
const BEZIER_TO = 1;

/** Letters a reader may type that are not on the page yet: Latin with Vietnamese, Greek, Cyrillic, symbols. */
const TYPED_RANGES = [
  [0x21, 0x7e],
  [0xa1, 0x17f],
  [0x1a0, 0x1b0],
  [0x391, 0x3c9],
  [0x401, 0x45f],
  [0x1ea0, 0x1ef9],
  [0x2010, 0x2044],
  [0x20ac, 0x20ac],
  [0x2122, 0x2122],
  [0x2190, 0x2193],
  [0x2200, 0x2265],
  [0x25a0, 0x25cf],
  [0xfb00, 0xfb04],
] as const;

export const TYPED_CHARACTERS = TYPED_RANGES.flatMap(([first, last]) =>
  Array.from({ length: last - first + 1 }, (_, index) => String.fromCharCode(first + index)),
);

/** Characters no typeface draws alike: two that share an outline are both missing. */
const UNLIKE_CHARACTERS = [..."@#%&$?§©®é•"];
const NO_SHAPE = "[]";

/**
 * Describes a glyph's outline so two can be compared.
 * @param glyph The glyph.
 * @returns A key equal for equal outlines.
 */
function shapeOf(glyph: OutlineGlyph): string {
  return JSON.stringify(glyph.steps);
}

export class FontOutlines {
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
   * Reads the glyphs a font really has. A subset font can keep the encoding of letters it left out;
   * PDFium then draws nothing, or the font's box for missing glyphs.
   * @param font The document font.
   * @param characters The characters to look for, without spaces.
   * @returns The glyphs of the characters it draws.
   */
  read(font: number, characters: readonly string[]): OutlineGlyph[] {
    return this.heap.withBuffer(2 * FLOAT_BYTES, (ptr) => {
      const unlike = UNLIKE_CHARACTERS.map((char) => shapeOf(this.glyphOf(font, char, ptr)));
      const box = unlike.find((shape, index) => unlike.indexOf(shape) !== index && shape !== NO_SHAPE);
      return characters
        .map((char) => this.glyphOf(font, char, ptr))
        .filter((glyph) => glyph.steps.length > 0 && shapeOf(glyph) !== box);
    });
  }

  /**
   * Builds a font a browser can load from what PDFium draws.
   * @param font The document font.
   * @param glyphs Its glyphs, from `read`.
   * @returns The font bytes, or undefined when there are no glyphs.
   */
  build(font: number, glyphs: readonly OutlineGlyph[]): ArrayBuffer | undefined {
    if (!glyphs.length) return;
    return this.heap.withBuffer(2 * FLOAT_BYTES, (ptr) => {
      const space = this.widthOf(font, 0x20, ptr);
      const width = space < MIN_SPACE_EM * OUTLINE_EM ? DEFAULT_WORD_GAP_EM * OUTLINE_EM : space;
      const blanks = [0x20, 0xa0].map((code): OutlineGlyph => ({ code, width, steps: [] }));
      this.pdfium.FPDFFont_GetAscent(font, OUTLINE_EM, ptr);
      this.pdfium.FPDFFont_GetDescent(font, OUTLINE_EM, ptr + FLOAT_BYTES);
      const extents = { ascent: this.heap.float(ptr), descent: -this.heap.float(ptr + FLOAT_BYTES) };
      return outlineFont([...blanks, ...glyphs], extents);
    });
  }

  /**
   * Reads a character's advance as the document sets it.
   * @param font The document font.
   * @param code The Unicode codepoint.
   * @param ptr Room for a float.
   * @returns The advance in font units; zero when the font has none.
   */
  private widthOf(font: number, code: number, ptr: number): number {
    return this.pdfium.FPDFFont_GetGlyphWidth(font, code, OUTLINE_EM, ptr) ? this.heap.float(ptr) : 0;
  }

  /**
   * Reads one character's advance and outline.
   * @param font The document font.
   * @param char The character.
   * @param ptr Room for two floats.
   * @returns The glyph, without steps when the font does not draw it.
   */
  private glyphOf(font: number, char: string, ptr: number): OutlineGlyph {
    const code = char.codePointAt(0)!;
    const path = this.pdfium.FPDFFont_GetGlyphPath(font, code, 1);
    const count = path ? this.pdfium.FPDFGlyphPath_CountGlyphSegments(path) : 0;
    const steps: OutlineStep[] = [];
    let curve: number[] = [];
    for (let index = 0; index < count; index++) {
      const segment = this.pdfium.FPDFGlyphPath_GetGlyphPathSegment(path, index);
      this.pdfium.FPDFPathSegment_GetPoint(segment, ptr, ptr + FLOAT_BYTES);
      const point = [this.heap.float(ptr) * OUTLINE_EM, this.heap.float(ptr + FLOAT_BYTES) * OUTLINE_EM];
      const type = this.pdfium.FPDFPathSegment_GetType(segment);
      if (type !== BEZIER_TO) {
        steps.push({ type: type === LINE_TO ? "L" : "M", points: point });
        continue;
      }
      curve.push(...point);
      if (curve.length < 6) continue;
      steps.push({ type: "C", points: curve });
      curve = [];
    }
    return { code, width: this.widthOf(font, code, ptr), steps };
  }
}
