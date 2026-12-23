import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import type { PdfPoint } from "@pdf-editor/shared";
import { FLOAT_BYTES, INT_BYTES, PdfiumHeap } from "./pdfium-heap";
import { MATRIX_BYTES } from "./pdfium-text-measure";
import type { TextFragment } from "./text-regions";

const PAGE_OBJECT_PATH = 2;
const FILL_NONE = 0;
const SEGMENT_LINE_TO = 0;
const SEGMENT_MOVE_TO = 2;
// Allow float roundoff after applying the object matrix.
const VERTICAL_SLOP = 0.001;
const DESCENT_EM = 0.15;
const ASCENT_EM = 0.7;

/** A straight edge along the page's x or y axis. */
export interface AxisSegment {
  readonly left: number;
  readonly right: number;
  readonly bottom: number;
  readonly top: number;
}

type FragmentGeometry = Pick<TextFragment, "angle" | "baseline" | "start" | "end" | "em">;
type SeparatesText = (left: FragmentGeometry, right: FragmentGeometry) => boolean;

/**
 * Reads stroke-only paths on the page and indexes their vertical segments by page x.
 * @param pdfium The initialized PDFium module.
 * @param page The page handle.
 * @returns A lookup for dividers between adjacent, same-baseline horizontal text fragments.
 */
export function readTextSeparators(pdfium: WrappedPdfiumModule, page: number): SeparatesText {
  const heap = new PdfiumHeap(pdfium);
  const segments: AxisSegment[] = [];
  heap.withBuffer(MATRIX_BYTES, (ptr) => {
    const count = pdfium.FPDFPage_CountObjects(page);
    for (let index = 0; index < count; index++) {
      const object = pdfium.FPDFPage_GetObject(page, index);
      if (pdfium.FPDFPageObj_GetType(object) !== PAGE_OBJECT_PATH) continue;
      if (!isStrokedPath(pdfium, heap, object, ptr)) continue;
      for (const segment of readPathSegments(pdfium, heap, object, ptr)) {
        if (segment.right - segment.left <= VERTICAL_SLOP) segments.push(segment);
      }
    }
  });
  segments.sort((a, b) => a.left - b.left);
  return (left, right) => separatesText(segments, left, right);
}

/**
 * Checks whether the path has a visible stroke and no fill.
 * @param pdfium The initialized PDFium module.
 * @param heap The module's heap accessor.
 * @param path The page object handle.
 * @param ptr Scratch memory for four integers.
 * @returns Whether to inspect the path's segments.
 */
function isStrokedPath(pdfium: WrappedPdfiumModule, heap: PdfiumHeap, path: number, ptr: number): boolean {
  if (pdfium.FPDFPageObj_GetIsActive(path, ptr) && !heap.int(ptr)) return false;
  if (!pdfium.FPDFPath_GetDrawMode(path, ptr, ptr + INT_BYTES)) return false;
  if (heap.int(ptr) !== FILL_NONE || !heap.int(ptr + INT_BYTES)) return false;
  return (
    pdfium.FPDFPageObj_GetStrokeColor(path, ptr, ptr + INT_BYTES, ptr + 2 * INT_BYTES, ptr + 3 * INT_BYTES) &&
    heap.int(ptr + 3 * INT_BYTES) > 0
  );
}

/**
 * Reads line-to and closing edges in page coordinates.
 * @param pdfium The initialized PDFium module.
 * @param heap The module's heap accessor.
 * @param path The page object handle.
 * @param ptr Scratch memory for the matrix and then each point.
 * @returns The path's horizontal and vertical segments.
 */
export function readPathSegments(
  pdfium: WrappedPdfiumModule,
  heap: PdfiumHeap,
  path: number,
  ptr: number,
): AxisSegment[] {
  if (!pdfium.FPDFPageObj_GetMatrix(path, ptr)) return [];
  const a = heap.float(ptr);
  const b = heap.float(ptr + FLOAT_BYTES);
  const c = heap.float(ptr + 2 * FLOAT_BYTES);
  const d = heap.float(ptr + 3 * FLOAT_BYTES);
  const e = heap.float(ptr + 4 * FLOAT_BYTES);
  const f = heap.float(ptr + 5 * FLOAT_BYTES);
  const count = pdfium.FPDFPath_CountSegments(path);
  const segments: AxisSegment[] = [];
  let start: PdfPoint | undefined;
  let previous: PdfPoint | undefined;
  for (let index = 0; index < count; index++) {
    const segment = pdfium.FPDFPath_GetPathSegment(path, index);
    if (!pdfium.FPDFPathSegment_GetPoint(segment, ptr, ptr + FLOAT_BYTES)) return [];
    const x = heap.float(ptr);
    const y = heap.float(ptr + FLOAT_BYTES);
    const point = { x: a * x + c * y + e, y: b * x + d * y + f };
    const kind = pdfium.FPDFPathSegment_GetType(segment);
    if (kind === SEGMENT_MOVE_TO) start = point;
    if (kind === SEGMENT_LINE_TO && previous) addAxisSegment(segments, previous, point);
    const closes = pdfium.FPDFPathSegment_GetClose(segment);
    if (closes && start) addAxisSegment(segments, point, start);
    previous = closes ? start : point;
  }
  return segments;
}

/**
 * Adds a finite horizontal or vertical edge to the list.
 * @param segments The segments so far.
 * @param from The first endpoint in page coordinates.
 * @param to The second endpoint in page coordinates.
 * @returns Nothing.
 */
function addAxisSegment(segments: AxisSegment[], from: PdfPoint, to: PdfPoint): void {
  if (![from.x, from.y, to.x, to.y].every(Number.isFinite)) return;
  const across = Math.abs(from.x - to.x);
  const along = Math.abs(from.y - to.y);
  if (Math.min(across, along) > VERTICAL_SLOP || (across <= VERTICAL_SLOP && !along)) return;
  segments.push({
    left: Math.min(from.x, to.x),
    right: Math.max(from.x, to.x),
    bottom: Math.min(from.y, to.y),
    top: Math.max(from.y, to.y),
  });
}

/**
 * Checks whether a vertical stroke axis lies wholly inside the positive gap and spans the text row.
 * @param segments Vertical segments sorted by left x.
 * @param left The preceding fragment.
 * @param right The following fragment.
 * @returns Whether a divider separates the fragments.
 */
function separatesText(segments: readonly AxisSegment[], left: FragmentGeometry, right: FragmentGeometry): boolean {
  if (left.angle !== 0 || right.angle !== 0 || left.end >= right.start) return false;
  const em = Math.min(left.em, right.em);
  if (em <= 0) return false;
  const bottom = Math.min(left.baseline, right.baseline) - DESCENT_EM * em;
  const top = Math.max(left.baseline, right.baseline) + ASCENT_EM * em;
  let first = 0;
  let end = segments.length;
  while (first < end) {
    const middle = Math.floor((first + end) / 2);
    if (segments[middle]!.left <= left.end) first = middle + 1;
    else end = middle;
  }
  for (let index = first; index < segments.length; index++) {
    const segment = segments[index]!;
    if (segment.left >= right.start) break;
    if (segment.right < right.start && segment.bottom <= bottom && segment.top >= top) return true;
  }
  return false;
}
