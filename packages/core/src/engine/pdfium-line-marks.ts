/**
 * The mark that ties page text objects into one line. A line the editor writes one object per word
 * (because its font cannot draw spaces) has every word wrapped in marked content
 * `/TrangPDFLine <</id (…) /gap …>> BDC … EMC`, which PDFium keeps when it writes the page, so the
 * words are read back as one line after a save. Other PDF readers ignore marks they do not know.
 */
import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import type { LineWrap } from "../page-text/page-text";
import { FLOAT_BYTES, INT_BYTES, PdfiumHeap } from "./pdfium-heap";

/** The mark's name. */
export const LINE_MARK = "TrangPDFLine";
const ID_KEY = "id";
/** The gap between words, in text space units (points before the text matrix). */
const GAP_KEY = "gap";
const ORDER_KEY = "order";
/** Ties the lines one paragraph was wrapped into. */
const FLOW_KEY = "flow";
/** Set on a line that ends midway through a word. */
const CONTINUED_KEY = "continued";
/** Set on a paragraph's first line when no list marker is drawn apart from it. */
const MARKERLESS_KEY = "markerless";
/** The width of the box the user sized, and where in it the line starts. */
const WIDTH_KEY = "wrapWidth";
const INSET_KEY = "inset";
const ALIGN_KEY = "align";
const ALIGNMENTS: readonly (string | undefined)[] = ["center", "right", "justify"] satisfies LineWrap["align"][];
/** The longest side a PDF page can have, in points. */
const MAX_SIDE = 14400;
const UTF16_BYTES = 2;

/** What a line mark records. */
export interface LineMark {
  /** The line's id; every word of the line has the same one. */
  readonly id: string;
  /** The space between two words, in text space units. */
  readonly gap: number;
  /** The one-based reading position, when present. */
  readonly order?: number;
  readonly flow?: string;
  readonly continuesWord?: true;
  readonly markerless?: true;
  readonly wrap?: LineWrap;
}

export type AttachedLineMark = LineMark & { readonly handle: number };

/** What one look at an object's marks tells. */
export interface MarkRead {
  /** The line mark the object can call its own. */
  readonly line: AttachedLineMark | null;
  /** The line id found on a record other objects can share: it says nothing about which objects form the line. */
  readonly leaked: string | null;
}

const UNMARKED: MarkRead = { line: null, leaked: null };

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
    return mark ? this.text((ptr, bytes, out) => this.pdfium.FPDFPageObjMark_GetName(mark, ptr, bytes, out)) : "";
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
    if (this.write({ doc, object, mark }, line)) return mark;
    this.remove(object, mark);
    return 0;
  }

  /**
   * @param target The document, the object and its new mark.
   * @param line What the mark records.
   * @returns Whether PDFium took every value.
   */
  private write(target: { doc: number; object: number; mark: number }, line: LineMark): boolean {
    const { doc, object, mark } = target;
    /** @param key A key. @param value A string. @returns Whether it was set. */
    const text = (key: string, value: string) =>
      this.pdfium.FPDFPageObjMark_SetStringParam(doc, object, mark, key, value);
    /** @param key A key. @param value A number. @returns Whether it was set. */
    const float = (key: string, value: number) =>
      this.pdfium.FPDFPageObjMark_SetFloatParam(doc, object, mark, key, value);
    /** @param key A key. @param value A whole number. @returns Whether it was set. */
    const int = (key: string, value: number) => this.pdfium.FPDFPageObjMark_SetIntParam(doc, object, mark, key, value);
    const { id, gap, order, flow, continuesWord, markerless, wrap } = line;
    return (
      text(ID_KEY, id) &&
      float(GAP_KEY, gap) &&
      (order === undefined || int(ORDER_KEY, order)) &&
      (!flow || text(FLOW_KEY, flow)) &&
      (!continuesWord || int(CONTINUED_KEY, 1)) &&
      (!markerless || int(MARKERLESS_KEY, 1)) &&
      (!wrap || (float(WIDTH_KEY, wrap.width) && float(INSET_KEY, wrap.inset))) &&
      (!wrap?.align || text(ALIGN_KEY, wrap.align))
    );
  }

  /**
   * The line a page object belongs to.
   * @param object A page object.
   * @returns Its line mark, or `null` if it has none it can call its own.
   */
  lineOf(object: number): AttachedLineMark | null {
    return this.read(object, false).line;
  }

  /**
   * Looks at an object's marks once. Older versions could leak one editor mark across an entire tagged section.
   * @param object A page object.
   * @param wantLeak Whether to read the id of a leaked mark.
   * @returns The object's own line mark, or the id of one it shares.
   */
  read(object: number, wantLeak = true): MarkRead {
    const count = object ? this.pdfium.FPDFPageObj_CountMarks(object) : 0;
    let found = 0;
    let shared = false;
    for (let index = 0; index < count; index++) {
      const mark = this.pdfium.FPDFPageObj_GetMark(object, index);
      if (this.nameOf(mark) !== LINE_MARK) shared = true;
      else found ||= mark;
    }
    if (!found) return UNMARKED;
    if (shared) return wantLeak ? { line: null, leaked: this.stringOf(found, ID_KEY) || null } : UNMARKED;
    return { line: this.parse(found), leaked: null };
  }

  /**
   * @param mark A line mark.
   * @returns What it records, or `null` without an id.
   */
  private parse(mark: number): AttachedLineMark | null {
    const id = this.stringOf(mark, ID_KEY);
    if (!id) return null;
    const gap = this.floatOf(mark, GAP_KEY) ?? 0;
    const order = this.intOf(mark, ORDER_KEY);
    const line = { id, gap, order, handle: mark };
    const flow = this.stringOf(mark, FLOW_KEY);
    const width = this.floatOf(mark, WIDTH_KEY);
    // Lines the editor never wrapped carry neither, so nothing more is asked of them.
    if (!flow && width === undefined) return line;
    const wrap = width !== undefined && this.wrapOf(mark, width);
    return {
      ...line,
      ...(flow && { flow }),
      ...(this.intOf(mark, CONTINUED_KEY) === 1 && { continuesWord: true }),
      ...(this.intOf(mark, MARKERLESS_KEY) === 1 && { markerless: true }),
      ...(wrap && { wrap }),
    };
  }

  /**
   * Reads a sized box. The file may have been damaged or written by something else, so its numbers are checked.
   * @param mark A line mark.
   * @param width The width it gives.
   * @returns The box, or undefined when no page could hold it or the line would start outside it.
   */
  private wrapOf(mark: number, width: number): LineWrap | undefined {
    const inset = this.floatOf(mark, INSET_KEY) ?? 0;
    if (!(width > 0 && width <= MAX_SIDE && Math.abs(inset) <= width)) return undefined;
    const align = this.stringOf(mark, ALIGN_KEY);
    return { width, inset, ...(ALIGNMENTS.includes(align) && { align: align as LineWrap["align"] }) };
  }

  /**
   * @param mark A mark.
   * @param key A key.
   * @returns The string under the key, or "".
   */
  private stringOf(mark: number, key: string): string {
    return this.text((ptr, bytes, out) => this.pdfium.FPDFPageObjMark_GetParamStringValue(mark, key, ptr, bytes, out));
  }

  /**
   * @param mark A mark.
   * @param key A key.
   * @returns The number under the key, if there is one.
   */
  private floatOf(mark: number, key: string): number | undefined {
    return this.heap.withBuffer(FLOAT_BYTES, (ptr) =>
      this.pdfium.FPDFPageObjMark_GetParamFloatValue(mark, key, ptr) ? this.heap.float(ptr) : undefined,
    );
  }

  /**
   * @param mark A mark.
   * @param key A key.
   * @returns The whole number under the key, if there is one.
   */
  private intOf(mark: number, key: string): number | undefined {
    return this.heap.withBuffer(INT_BYTES, (ptr) =>
      this.pdfium.FPDFPageObjMark_GetParamIntValue(mark, key, ptr) ? this.heap.int(ptr) : undefined,
    );
  }

  /**
   * Reads a UTF-16 string from a mark call that reports the length it needs in an out parameter.
   * @param read Calls PDFium with (buffer, byteLength, outLengthPtr) and returns whether it worked.
   * @returns The string, or "" if PDFium has none.
   */
  private text(read: (ptr: number, bytes: number, out: number) => boolean): string {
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
