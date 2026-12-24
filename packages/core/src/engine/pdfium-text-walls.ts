/** Finds the ruled lines and pictures that text must not be grouped across. */
import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import type { PdfRect } from "@pdf-editor/shared";
import type { TextWalls } from "../page-text/page-text";
import { INT_BYTES, PdfiumHeap } from "./pdfium-heap";
import { MATRIX_BYTES } from "./pdfium-text-measure";
import { TextObjectAccess } from "./pdfium-text-object";
import { readPathSegments } from "./pdfium-text-separators";

const PATH_OBJECT = 2;
const IMAGE_OBJECT = 3;
/** A path at most this thick (in points) is a rule; anything thicker is a box or a drawing. */
const RULE_THICKNESS = 2;
/** Shorter rules are underlines of a word, tick marks or parts of a drawing. */
const MIN_RULE_LENGTH = 24;
/** Walls further away than this many ems cannot come between two lines of one paragraph. */
const REACH_EM = 3;
/** A rule this close under a line (in ems), and no wider, underlines it. */
const UNDERLINE_EM = 0.35;
/** A page with more edges than this is a drawing; its edges say nothing about text. */
const MAX_WALLS = 4000;

/** The obstacles of a page: those that split paragraphs, and those that bound a row. */
export interface PageWalls {
  readonly grouping: readonly PdfRect[];
  readonly row: readonly PdfRect[];
}

/**
 * Lists the page's walls: thin rules, the edges of boxes, and pictures.
 * @param pdfium The initialised PDFium module.
 * @param page The loaded page.
 * @returns The walls in PDF space, or none when the page is mostly drawing.
 */
export function readTextWalls(pdfium: WrappedPdfiumModule, page: number): PageWalls {
  const heap = new PdfiumHeap(pdfium);
  const objects = new TextObjectAccess(pdfium);
  const grouping: PdfRect[] = [];
  const row: PdfRect[] = [];
  const count = pdfium.FPDFPage_CountObjects(page);
  for (let index = 0; index < count; index++) {
    const object = pdfium.FPDFPage_GetObject(page, index);
    const kind = pdfium.FPDFPageObj_GetType(object);
    if (kind !== PATH_OBJECT && kind !== IMAGE_OBJECT) continue;
    if (!isActive(pdfium, heap, object)) continue;
    const bounds = objects.boundsOf(object);
    const thin = Math.min(bounds.width, bounds.height) <= RULE_THICKNESS;
    const edges =
      kind === IMAGE_OBJECT
        ? edgesOf(bounds)
        : thin
          ? [bounds]
          : heap.withBuffer(MATRIX_BYTES, (ptr) =>
              readPathSegments(pdfium, heap, object, ptr).map(({ left, right, bottom, top }) => ({
                x: left,
                y: bottom,
                width: right - left,
                height: top - bottom,
              })),
            );
    for (const edge of edges) {
      if (Math.max(edge.width, edge.height) >= MIN_RULE_LENGTH) grouping.push(edge);
      if (edge.height > edge.width) row.push(edge);
    }
    if (grouping.length > MAX_WALLS && row.length > MAX_WALLS) break;
  }
  return { grouping: grouping.length > MAX_WALLS ? [] : grouping, row: row.length > MAX_WALLS ? [] : row };
}

/**
 * @param pdfium The initialised PDFium module.
 * @param heap Its heap.
 * @param object A page object.
 * @returns Whether the object is drawn.
 */
function isActive(pdfium: WrappedPdfiumModule, heap: PdfiumHeap, object: number): boolean {
  return heap.withBuffer(INT_BYTES, (ptr) => !pdfium.FPDFPageObj_GetIsActive(object, ptr) || heap.int(ptr) !== 0);
}

/**
 * Takes a picture apart, so text drawn inside one (a scanned or coloured background) is not cut up by it.
 * @param bounds The picture's bounds.
 * @returns Its four edges.
 */
function edgesOf(bounds: PdfRect): PdfRect[] {
  const { x, y, width, height } = bounds;
  return [
    { x, y, width, height: 0 },
    { x, y: y + height, width, height: 0 },
    { x, y, width: 0, height },
    { x: x + width, y, width: 0, height },
  ];
}

/**
 * Finds the walls next to a line of text.
 * @param bounds The line's bounds.
 * @param em Its font size.
 * @param walls The page's walls.
 * @returns The nearby grouping walls and the nearest row obstacles on both sides.
 */
export function wallsAround(bounds: PdfRect, em: number, walls: PageWalls): TextWalls | undefined {
  const right = bounds.x + bounds.width;
  const middle = bounds.y + bounds.height / 2;
  let below: number | undefined;
  let beside: number | undefined;
  for (const wall of walls.grouping) {
    const end = wall.x + wall.width;
    if (wall.width > wall.height) {
      const shared = Math.min(end, right) - Math.max(wall.x, bounds.x);
      const y = wall.y + wall.height;
      const near = y < middle && y > bounds.y - REACH_EM * em;
      if (!near || shared < Math.min(MIN_RULE_LENGTH, bounds.width / 2)) continue;
      const underlines = wall.x >= bounds.x - em / 4 && end <= right + em / 4 && y > bounds.y - UNDERLINE_EM * em;
      if (!underlines) below = Math.max(below ?? -Infinity, y);
    } else if (wall.y < middle && wall.y + wall.height > middle && wall.x > bounds.x + bounds.width / 2) {
      if (wall.x < right + REACH_EM * em) beside = Math.min(beside ?? Infinity, wall.x);
    }
  }
  let rowLeft: number | undefined;
  let rowRight: number | undefined;
  for (const wall of walls.row) {
    if (wall.y >= bounds.y + bounds.height || wall.y + wall.height <= bounds.y) continue;
    if (wall.x >= bounds.x + bounds.width / 2) rowRight = Math.min(rowRight ?? Infinity, wall.x);
    else rowLeft = Math.max(rowLeft ?? -Infinity, wall.x + wall.width);
  }
  if ([below, beside, rowLeft, rowRight].every((edge) => edge === undefined)) return undefined;
  return {
    ...(below !== undefined && { below }),
    ...(beside !== undefined && { right: beside }),
    ...(rowLeft !== undefined && { rowLeft }),
    ...(rowRight !== undefined && { rowRight }),
  };
}
