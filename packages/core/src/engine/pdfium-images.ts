/**
 * Pictures placed on a page, as stamp annotations whose appearance is one image object stretched
 * over the stamp's rectangle. PDFium draws them. The picture is put in once, at the first size;
 * moving or resizing changes only the stamp's rectangle, and PDFium stretches the appearance to it.
 */
import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import type { ImageAnnotation, ImageFile } from "../annotations/annotation";
import type { PageSize, PdfRect } from "@pdf-editor/shared";
import { MATRIX_BYTES } from "./pdfium-text-measure";
import { INT_BYTES, PdfiumHeap, type BitmapPixels } from "./pdfium-heap";

/** FPDF_PAGEOBJ_IMAGE. */
const PAGE_OBJECT_IMAGE = 3;
/** How PDF names the JPEG format. */
const JPEG_FILTER = "DCTDecode";

/** An annotation handle and the document it belongs to. */
export interface AnnotPlace {
  readonly doc: number;
  readonly annot: number;
}

export class AnnotationImages {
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
   * Puts the picture in a stamp the first time, stretched over the stamp's rectangle. Later writes
   * have nothing to do here: the stamp's new rectangle already moves and stretches its appearance.
   * @param doc The document handle (the picture belongs to it).
   * @param annot The stamp's handle; its rectangle is already set.
   * @param annotation The image record (its picture is needed only the first time).
   * @returns False if the stamp has no picture and the record brings none, or PDFium refused it.
   */
  write(doc: number, annot: number, annotation: ImageAnnotation): boolean {
    if (this.pdfium.FPDFAnnot_GetObjectCount(annot) > 0) return true;
    const picture = annotation.image ? this.load(doc, annotation.image) : 0;
    if (!picture) return false;
    this.place(picture, annotation.rect);
    return this.pdfium.FPDFAnnot_AppendObject(annot, picture);
  }

  /**
   * Gives a new stamp the picture of another one, which may belong to another document. A JPEG is
   * copied as it is stored; any other picture is redrawn at its own resolution, transparency included.
   * @param from The stamp that has the picture.
   * @param to The stamp that gets it.
   * @param annotation The new stamp's record, for its rectangle.
   * @returns False if there is no picture to copy or PDFium refused it.
   */
  copy(from: AnnotPlace, to: AnnotPlace, annotation: ImageAnnotation): boolean {
    if (this.pdfium.FPDFAnnot_GetObjectCount(to.annot) > 0) return true;
    const source = this.pdfium.FPDFAnnot_GetObject(from.annot, 0);
    if (!source) return false;
    const jpeg = this.jpegOf(source);
    const picture = jpeg ? this.load(to.doc, { bytes: jpeg, format: "jpeg" }) : this.redraw(from.doc, source, to.doc);
    if (!picture) return false;
    this.place(picture, annotation.rect);
    return this.pdfium.FPDFAnnot_AppendObject(to.annot, picture);
  }

  /**
   * The JPEG file an image object is stored as.
   * @param source The image object.
   * @returns The file, or `null` when it is stored another way.
   */
  private jpegOf(source: number): ArrayBuffer | null {
    const { pdfium, heap } = this;
    if (pdfium.FPDFImageObj_GetImageFilterCount(source) !== 1) return null;
    const isJpeg = heap.withBuffer(JPEG_FILTER.length + 1, (ptr) => {
      const length = pdfium.FPDFImageObj_GetImageFilter(source, 0, ptr, JPEG_FILTER.length + 1);
      return length === JPEG_FILTER.length + 1 && pdfium.pdfium.UTF8ToString(ptr) === JPEG_FILTER;
    });
    if (!isJpeg) return null;
    const size = pdfium.FPDFImageObj_GetImageDataRaw(source, 0, 0);
    return heap.withBuffer(size, (ptr) => {
      pdfium.FPDFImageObj_GetImageDataRaw(source, ptr, size);
      return pdfium.pdfium.HEAPU8.slice(ptr, ptr + size).buffer;
    });
  }

  /**
   * Whether a stamp has a picture that can be drawn on its own.
   * @param annot The stamp's handle.
   * @returns True when its appearance starts with an image.
   */
  has(annot: number): boolean {
    const object = this.pdfium.FPDFAnnot_GetObject(annot, 0);
    return object !== 0 && this.pdfium.FPDFPageObj_GetType(object) === PAGE_OBJECT_IMAGE;
  }

  /**
   * Draws a stamp's picture on its own, for the annotation layer.
   * @param from The stamp.
   * @param size The size to draw it at, in pixels.
   * @returns Its pixels, or `null` if the stamp has no picture.
   */
  render(from: AnnotPlace, size: PageSize): BitmapPixels | null {
    const source = this.pdfium.FPDFAnnot_GetObject(from.annot, 0);
    return source ? this.draw(from.doc, source, size, (bitmap) => this.heap.readBitmap(bitmap)) : null;
  }

  /**
   * Copies an image object by drawing it at its own resolution, so no detail is lost.
   * @param fromDoc The document it belongs to.
   * @param source The image object.
   * @param toDoc The document the copy belongs to.
   * @returns The copy, or 0 if PDFium could not draw it.
   */
  private redraw(fromDoc: number, source: number, toDoc: number): number {
    const { pdfium, heap } = this;
    const size = heap.withBuffer(2 * INT_BYTES, (ptr) =>
      pdfium.FPDFImageObj_GetImagePixelSize(source, ptr, ptr + INT_BYTES)
        ? { width: heap.int(ptr), height: heap.int(ptr + INT_BYTES) }
        : null,
    );
    if (!size) return 0;
    const copy = this.draw(fromDoc, source, size, (bitmap) => {
      const picture = pdfium.FPDFPageObj_NewImageObj(toDoc);
      // (pages, page count, image object, bitmap): no pages need refreshing.
      if (!picture || pdfium.FPDFImageObj_SetBitmap(0, 0, picture, bitmap)) return picture;
      pdfium.FPDFPageObj_Destroy(picture);
      return 0;
    });
    return copy ?? 0;
  }

  /**
   * Draws an image object on a transparent bitmap. PDFium sizes the bitmap by the object's matrix,
   * so the matrix is changed for the drawing and put back.
   * @param doc The document it belongs to.
   * @param source The image object.
   * @param size The bitmap's size, in pixels.
   * @param work What to do with the bitmap, which is freed afterwards.
   * @returns What `work` returned, or `null` if PDFium could not draw it.
   */
  private draw<T>(doc: number, source: number, size: PageSize, work: (bitmap: number) => T): T | null {
    const { pdfium, heap } = this;
    const bitmap = heap.withBuffer(MATRIX_BYTES, (ptr) => {
      if (!pdfium.FPDFPageObj_GetMatrix(source, ptr)) return 0;
      this.place(source, { x: 0, y: 0, ...size });
      const drawn = pdfium.FPDFImageObj_GetRenderedBitmap(doc, 0, source);
      pdfium.FPDFPageObj_SetMatrix(source, ptr);
      return drawn;
    });
    if (!bitmap) return null;
    try {
      return work(bitmap);
    } finally {
      pdfium.FPDFBitmap_Destroy(bitmap);
    }
  }

  /**
   * Makes an image object from a PNG or JPEG file.
   * @param doc The document handle.
   * @param file The file and its format.
   * @returns The image object, or 0 if PDFium could not read the file.
   */
  private load(doc: number, { bytes, format }: ImageFile): number {
    const picture = this.pdfium.FPDFPageObj_NewImageObj(doc);
    if (!picture) return 0;
    const data = new Uint8Array(bytes);
    const loaded = this.heap.withBuffer(data.length, (ptr) => {
      this.pdfium.pdfium.HEAPU8.set(data, ptr);
      // (pages, page count, image object, data, length): no pages need refreshing.
      return format === "png"
        ? this.pdfium.EPDFImageObj_SetPng(0, 0, picture, ptr, data.length)
        : this.pdfium.EPDFImageObj_SetJpeg(0, 0, picture, ptr, data.length);
    });
    if (loaded) return picture;
    this.pdfium.FPDFPageObj_Destroy(picture);
    return 0;
  }

  /**
   * Stretches an image object over a rectangle (an image is drawn in a 1 × 1 box its matrix scales).
   * @param picture The image object.
   * @param rect The rectangle, in PDF space.
   */
  private place(picture: number, { x, y, width, height }: PdfRect): void {
    this.heap.withBuffer(MATRIX_BYTES, (ptr) => {
      this.heap.writeFloats(ptr, [width, 0, 0, height, x, y]);
      this.pdfium.FPDFPageObj_SetMatrix(picture, ptr);
    });
  }
}
