/**
 * The mark that ties page text objects into one line. A line the editor writes one object per word
 * (because its font cannot draw spaces) has every word wrapped in marked content
 * `/TrangPDFLine <</id (…) /gap …>> BDC … EMC`, which PDFium keeps when it writes the page, so the
 * words are read back as one line after a save. Other PDF readers ignore marks they do not know.
 */
import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import { FLOAT_BYTES, INT_BYTES, PdfiumHeap } from "./pdfium-heap";

/** The mark's name. */
export const LINE_MARK = "TrangPDFLine";
const ID_KEY = "id";
/** The gap between words, in text space units (points before the text matrix). */
const GAP_KEY = "gap";
const ORDER_KEY = "order";
const UTF16_BYTES = 2;

/** What a line mark records. */
export interface LineMark {
  /** The line's id; every word of the line has the same one. */
  readonly id: string;
  /** The space between two words, in text space units. */
  readonly gap: number;
  /** The one-based reading position, when present. */
  readonly order?: number;
}

type AttachedLineMark = LineMark & { readonly handle: number };

export class LineMarks {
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
   * Foreign marked content can share its mark record with other page objects.
   * @param object A page object.
   * @returns Whether the editor can safely change its line marks.
   */
  canChange(object: number): boolean {
    const count = this.pdfium.FPDFPageObj_CountMarks(object);
    for (let index = 0; index < count; index++) {
      if (this.nameOf(this.pdfium.FPDFPageObj_GetMark(object, index)) !== LINE_MARK) return false;
    }
    return true;
  }

  /**
   * Removes an editor mark from an object whose marks are private.
   * @param object The marked object.
   * @param mark The mark to remove.
   * @returns Nothing.
   */
  remove(object: number, mark: number): void {
    if (this.canChange(object)) this.pdfium.FPDFPageObj_RemoveMark(object, mark);
  }

  /**
   * @param mark A PDFium marked-content handle.
   * @returns The marked-content tag name.
   */
  private nameOf(mark: number): string {
    return mark ? this.read((ptr, bytes, out) => this.pdfium.FPDFPageObjMark_GetName(mark, ptr, bytes, out)) : "";
  }

  /**
   * Marks a page object as a word of a line.
   * @param doc The document handle.
   * @param object The page object.
   * @param line The line's id and word gap.
   * @returns False if PDFium could not add the mark.
   */
  tag(doc: number, object: number, line: LineMark): boolean {
    return this.add(doc, object, line) !== 0;
  }

  /**
   * Adds a line mark and returns its handle so it can be removed on undo.
   * @param doc The document handle.
   * @param object The page object.
   * @param line The line id and gap.
   * @returns The new mark, or zero on failure.
   */
  add(doc: number, object: number, line: LineMark): number {
    if (!this.canChange(object)) return 0;
    const mark = this.pdfium.FPDFPageObj_AddMark(object, LINE_MARK);
    if (!mark) return 0;
    if (
      this.pdfium.FPDFPageObjMark_SetStringParam(doc, object, mark, ID_KEY, line.id) &&
      this.pdfium.FPDFPageObjMark_SetFloatParam(doc, object, mark, GAP_KEY, line.gap) &&
      (line.order === undefined || this.pdfium.FPDFPageObjMark_SetIntParam(doc, object, mark, ORDER_KEY, line.order))
    )
      return mark;
    this.remove(object, mark);
    return 0;
  }

  /**
   * The line a page object belongs to.
   * @param object A page object.
   * @returns Its line mark, or `null` if it has none it can call its own.
   */
  lineOf(object: number): AttachedLineMark | null {
    // Older versions could leak one editor mark across an entire tagged section.
    return object && this.canChange(object) ? this.find(object) : null;
  }

  /**
   * A line id found on a record that other objects can share says nothing about which objects form the line.
   * @param object A page object.
   * @returns The leaked id, or `null` if the object carries none.
   */
  leakedIdOf(object: number): string | null {
    return this.canChange(object) ? null : (this.find(object)?.id ?? null);
  }

  /**
   * @param object A page object.
   * @returns The first line mark on its record, or `null` if there is none.
   */
  private find(object: number): AttachedLineMark | null {
    const count = this.pdfium.FPDFPageObj_CountMarks(object);
    for (let index = 0; index < count; index++) {
      const mark = this.pdfium.FPDFPageObj_GetMark(object, index);
      if (this.nameOf(mark) !== LINE_MARK) continue;
      const id = this.read((ptr, bytes, out) =>
        this.pdfium.FPDFPageObjMark_GetParamStringValue(mark, ID_KEY, ptr, bytes, out),
      );
      if (!id) return null;
      const gap = this.heap.withBuffer(FLOAT_BYTES, (ptr) =>
        this.pdfium.FPDFPageObjMark_GetParamFloatValue(mark, GAP_KEY, ptr) ? this.heap.float(ptr) : 0,
      );
      const order = this.heap.withBuffer(INT_BYTES, (ptr) =>
        this.pdfium.FPDFPageObjMark_GetParamIntValue(mark, ORDER_KEY, ptr) ? this.heap.int(ptr) : undefined,
      );
      return { id, gap, order, handle: mark };
    }
    return null;
  }

  /**
   * Reads a UTF-16 string from a mark call that reports the length it needs in an out parameter.
   * @param read Calls PDFium with (buffer, byteLength, outLengthPtr) and returns whether it worked.
   * @returns The string, or "" if PDFium has none.
   */
  private read(read: (ptr: number, bytes: number, out: number) => boolean): string {
    return this.heap.withBuffer(INT_BYTES, (out) => {
      if (!read(0, 0, out)) return "";
      const bytes = this.heap.int(out);
      if (bytes <= UTF16_BYTES) return "";
      return this.heap.withBuffer(bytes, (ptr) => {
        if (!read(ptr, bytes, out)) return "";
        let text = "";
        for (let i = 0; i < bytes / UTF16_BYTES - 1; i++)
          text += String.fromCharCode(this.pdfium.pdfium.getValue(ptr + i * UTF16_BYTES, "i16") & 0xffff);
        return text;
      });
    });
  }
}
