/**
 * Text objects that space their letters. PDFium draws, saves and reads such text, but has no call to make it; an object
 * the file already has keeps its spacing when it is given other text. Written letter by letter instead, a heading with
 * wide spacing would read as single letters.
 */
import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import { FLOAT_BYTES, PdfiumHeap, RECT_BYTES } from "./pdfium-heap";
import { MATRIX_BYTES, TextMeasure, widthOf } from "./pdfium-text-measure";
import { TextObjectAccess } from "./pdfium-text-object";

/** Text render mode that only fills glyphs; other modes carry strokes or clips. */
const FILL_MODE = 0;
/** Text is as wide as asked within this many ems for each letter. */
const SAME_WIDTH_EM = 0.002;
/** A clip that ends this close (in points) to the edge of the page does not cut anything. */
const EDGE_SLACK = 1;

/** What an object must write. */
export interface SpacedRequest {
  /** A handle of the font to use. */
  readonly font: number;
  readonly text: string;
  /** How much further apart its letters must be than the font sets them, in ems. */
  readonly spacing: number;
}

/** An object that belongs to the caller, with an identity matrix, and the size its font has in it. */
export interface SpacedObject {
  readonly handle: number;
  readonly size: number;
}

/** Hands out the text objects of a page as the file has them, from copies of the page. */
export class SpacedText {
  private readonly heap: PdfiumHeap;
  private readonly measure: TextMeasure;
  private readonly objects: TextObjectAccess;
  private copy = 0;
  private free: number[] = [];
  /** The fonts and spacings the page does not have together. */
  private readonly missing = new Set<string>();

  /**
   * @param pdfium An initialised PDFium module.
   * @param doc The document handle.
   * @param index The page's index in it.
   */
  constructor(
    private readonly pdfium: WrappedPdfiumModule,
    private readonly doc: number,
    private readonly index: number,
  ) {
    this.heap = new PdfiumHeap(pdfium);
    this.measure = new TextMeasure(pdfium);
    this.objects = new TextObjectAccess(pdfium);
  }

  /**
   * Finds an object that spaces its letters as asked, and gives it the text.
   * @param request The font, the text and its spacing.
   * @returns The object, or null when the page has none.
   */
  take(request: SpacedRequest): SpacedObject | null {
    const key = `${request.font} ${request.spacing}`;
    if (this.missing.has(key)) return null;
    const found = this.takeFree(request);
    if (found) return found;
    // Each object can be handed out once, so another copy of the page may still have one.
    this.close();
    this.copy = this.pdfium.FPDF_LoadPage(this.doc, this.index);
    const count = this.copy ? this.pdfium.FPDFPage_CountObjects(this.copy) : 0;
    this.free = Array.from({ length: count }, (_, index) => this.pdfium.FPDFPage_GetObject(this.copy, index)).filter(
      (handle) => this.isPlain(handle),
    );
    const first = this.takeFree(request);
    if (!first) this.missing.add(key);
    return first;
  }

  /**
   * Lets go of the copy of the page. Objects that were handed out stay with their owners.
   * @returns Nothing.
   */
  close(): void {
    if (this.copy) this.pdfium.FPDF_ClosePage(this.copy);
    this.copy = 0;
    this.free = [];
  }

  /**
   * @param request The font, the text and its spacing.
   * @returns An object of the open copy, taken off it, or null.
   */
  private takeFree(request: SpacedRequest): SpacedObject | null {
    for (const [index, handle] of this.free.entries()) {
      const font = this.pdfium.FPDFTextObj_GetFont(handle);
      if (!this.sameFont(font, request.font)) continue;
      const size = this.objects.fontSizeOf(handle);
      if (!this.write(handle, size, request)) continue;
      if (!this.pdfium.FPDFPage_RemoveObject(this.copy, handle)) continue;
      this.free.splice(index, 1);
      for (let mark = this.pdfium.FPDFPageObj_CountMarks(handle) - 1; mark >= 0; mark--) {
        this.pdfium.FPDFPageObj_RemoveMark(handle, this.pdfium.FPDFPageObj_GetMark(handle, mark));
      }
      return { handle, size };
    }
    return null;
  }

  /**
   * @param font A font handle.
   * @param asked Another.
   * @returns Whether both set letters alike; a font that is not embedded is loaded anew for each object.
   */
  private sameFont(font: number, asked: number): boolean {
    if (font === asked) return true;
    const embedded = [font, asked].some((handle) => this.pdfium.FPDFFont_GetIsEmbedded(handle) === 1);
    return !embedded && this.objects.fontName(font) === this.objects.fontName(asked);
  }

  /**
   * Gives an object other text.
   * @param handle The object.
   * @param size Its font size.
   * @param request The font, the text and its spacing.
   * @returns Whether it is as wide as asked.
   */
  private write(handle: number, size: number, { font, text, spacing }: SpacedRequest): boolean {
    const plain = this.measure.inkOf({ doc: this.doc, font, size }, text);
    const straight = this.heap.withBuffer(MATRIX_BYTES, (ptr) => {
      this.heap.writeFloats(ptr, [1, 0, 0, 1, 0, 0]);
      return this.pdfium.FPDFPageObj_SetMatrix(handle, ptr);
    });
    if (!plain || !straight) return false;
    if (!this.heap.withWideString(text, (ptr) => this.pdfium.FPDFText_SetText(handle, ptr))) return false;
    const { width } = this.objects.boundsOf(handle);
    const letters = [...text].length;
    const wanted = widthOf(plain) + spacing * size * (letters - 1);
    return Math.abs(width - wanted) < SAME_WIDTH_EM * size * letters;
  }

  /**
   * @param handle A page object.
   * @returns Whether it is text that is only filled, and that nothing cuts off.
   */
  private isPlain(handle: number): boolean {
    if (!this.objects.isActiveText(handle)) return false;
    if (this.pdfium.FPDFTextObj_GetTextRenderMode(handle) !== FILL_MODE) return false;
    const clip = this.pdfium.FPDFPageObj_GetClipPath(handle);
    const paths = clip ? this.pdfium.FPDFClipPath_CountPaths(clip) : 0;
    return Array.from({ length: Math.max(0, paths) }, (_, path) => path).every((path) => this.isWholePage(clip, path));
  }

  /**
   * @param clip A clip.
   * @param path The index of one of its paths.
   * @returns Whether that path goes around the page, as many programs clip all they draw.
   */
  private isWholePage(clip: number, path: number): boolean {
    return this.heap.withBuffer(RECT_BYTES, (ptr) => {
      if (!this.pdfium.FPDF_GetPageBoundingBox(this.copy, ptr)) return false;
      const page = this.heap.readRect(ptr);
      const count = this.pdfium.FPDFClipPath_CountPathSegments(clip, path);
      const points = Array.from({ length: Math.max(0, count) }, (_, index) => {
        const segment = this.pdfium.FPDFClipPath_GetPathSegment(clip, path, index);
        this.pdfium.FPDFPathSegment_GetPoint(segment, ptr, ptr + FLOAT_BYTES);
        return { x: this.heap.float(ptr), y: this.heap.float(ptr + FLOAT_BYTES) };
      });
      return (
        around(
          points.map(({ x }) => x),
          page.x,
          page.width,
        ) &&
        around(
          points.map(({ y }) => y),
          page.y,
          page.height,
        )
      );
    });
  }
}

/**
 * @param values Where the points of a shape are along one axis.
 * @param start Where a range starts.
 * @param length How long it is.
 * @returns Whether they lie on both sides of the range and none inside it, as the corners of a box around it do.
 */
function around(values: readonly number[], start: number, length: number): boolean {
  const before = values.filter((value) => value <= start + EDGE_SLACK).length;
  const after = values.filter((value) => value >= start + length - EDGE_SLACK).length;
  return before > 0 && after > 0 && before + after === values.length;
}
