/**
 * The page's own text (PDF text objects) on a loaded PDFium page: finding it, changing it, adding
 * new lines of it.
 *
 * Line edits exchange detached objects with their exact originals. Written blocks use the active flag for undo.
 * The engine holds pages open so their object handles remain valid.
 *
 * A line is one text object or several: a piece per style or, where the font cannot draw spaces, per word. Its id
 * stands for all of them (`pdfium-line-marks.ts`).
 */
import {
  blockFit,
  layoutBlock,
  type EditableBlock,
  type ItemFit,
  type PlacedLine,
  type PlacedPiece,
} from "../page-text/block-layout";
import { lineSpacing, type LineSpacing, type SetLetter } from "../page-text/letter-spacing";
import { lettersOf, type TextMetrics } from "../page-text/wrap-text";
import { BlockFaces, faceKey } from "./block-faces";
import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import type { PdfPoint, PdfRect } from "@pdf-editor/shared";
import {
  sameRunStyle,
  withoutSubsetTag,
  type FontStyle,
  type PageFont,
  standardFontFor,
  type PageTextObject,
  type TextRun,
  type TextRunFont,
  type TextRunFamily,
} from "../page-text/page-text";
import { canSubsetFont, fontTable, missingFontCharacter } from "../page-text/sfnt";
import { DOUBLE_BYTES, FLOAT_BYTES, PdfiumHeap, RECT_BYTES, type BitmapPixels } from "./pdfium-heap";
import { LineMarks, type AttachedLineMark, type LineMark } from "./pdfium-line-marks";
import { FontOutlines, TYPED_CHARACTERS } from "./pdfium-font-outlines";
import { MATRIX_BYTES, MIN_SPACE_EM, TextMeasure, type FontFace } from "./pdfium-text-measure";
import { SpacedText } from "./pdfium-spaced-text";
import { TextObjectAccess } from "./pdfium-text-object";
import { readTextSeparators } from "./pdfium-text-separators";
import type { BlockChange, Rotation } from "./protocol";
import { readTextWalls, wallsAround, type PageWalls } from "./pdfium-text-walls";
import { WideTextSplitter } from "./pdfium-text-split";
import { detectTextRegions, needsTextSpace, type TextFragment } from "./text-regions";

/** A point this close to a text object's box (in points) still hits it. */
const HIT_TOLERANCE = 2;
const OPAQUE = 255;
const PATH_OBJECT = 2;
const WINDING_FILL = 2;
const MIN_FIT_SCALE = 0.9;
const BASELINE_TOLERANCE = 0.5;
const EXACT_RUN = -1;
/** A character that draws nothing: a blank or a zero-width mark. */
const BLANK = /[\s\u200b\u2060\ufeff]/u;
/** A text that draws nothing at all. */
const ONLY_BLANKS = /^[\s\u200b\u2060\ufeff]+$/u;
/** The characters a symbol font maps into Unicode's private area. */
const PRIVATE_USE = /[\uf020-\uf0ff]/u;
/** A text with a blank at its start, and one with a blank at its end. */
const LEADING_BLANK = /^[\s\u200b\u2060\ufeff]/u;
const TRAILING_BLANK = /[\s\u200b\u2060\ufeff]$/u;
/** Edges closer than this many points are the same place. */
const EDGE_SLACK = 0.01;
const UNDERLINE = -2;
const RUN_WITH_TRAILING_SPACE = -3;
/** A line stretched or squeezed by more than this share of its height keeps its own writer. */
const SCALE_TOLERANCE = 0.02;
export const RIGHT_TO_LEFT = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;
const RUN_FAMILIES = { Helvetica: "sans", Times: "serif", Courier: "mono" } as const;
/** How far (in points, both ways) switched-off objects are moved: well off any page. */
const PARKING_OFFSET = -100_000;

/**
 * Identifies a static instance of an embedded face.
 * @param font The embedded run font.
 * @returns A subset key for this block.
 */
export function fontRequestKey(font: Extract<TextRunFont, { kind: "embedded" }>): string {
  return JSON.stringify([font.fontId, font.weight, font.italic, font.documentFontId]);
}

/**
 * Identifies the static subset for an original font file at a given weight.
 * @param font The embedded reference with a concrete file id.
 * @returns The subset key shared by runs using the same font instance.
 */
export function subsetKey(font: Extract<TextRunFont, { kind: "embedded" }>): string {
  return JSON.stringify([font.fontId, font.weight]);
}

/** A run and how far it moves the pen. */
interface WrittenRun {
  readonly run: TextRun;
  readonly advance: number;
}

/** A text object that is not on the page yet, how far it moves the pen, and the linear part of its matrix. */
interface DetachedRun {
  readonly handle: number;
  readonly advance: number;
  /** An identity matrix when missing. */
  readonly matrix?: readonly number[];
}

/** The page being edited: its document, the loaded page and the document's text ids. */
export interface PageContext {
  readonly fallbackSlots?: ReadonlySet<number>;
  readonly borrowed?: ReadonlyMap<string, number>;
  readonly subsets?: ReadonlyMap<string, ArrayBuffer>;
  /** The document handle; new objects belong to it. */
  readonly doc: number;
  /** A loaded (held) page handle. */
  readonly page: number;
  /** The page's index in the document. */
  readonly index: number;
  readonly ids: TextObjectIds;
}

/**
 * Ids for the text of one document's loaded pages (an id stands for one object or a line of
 * words), and where switched-off objects really belong.
 */
export class TextObjectIds {
  private readonly byHandle = new Map<number, string>();
  private readonly byId = new Map<string, readonly number[]>();
  /** PDFium can omit explicit blanks at the end of a row after moving the row. */
  readonly blanks = new Map<number, { fragment: ImportedMember; origin: PdfPoint }>();
  /** Switched-off objects' own matrices, while they are parked off the page. */
  private readonly parked = new Map<number, readonly number[]>();
  private next = 1;
  private nextFont = 1;
  private readonly fontIds = new Map<number, { id: string; owners: Set<number> }>();
  private readonly objectFonts = new Map<number, number>();
  /** Held pages whose wide-jump objects have been looked for. */
  readonly splitPages = new Set<number>();

  /**
   * Resolves an opaque font id and records the text object that keeps the font alive.
   * @param font A PDFium font handle.
   * @param object A text object that owns the font.
   * @returns The id shared by the font picker and line extraction.
   */
  fontId(font: number, object: number): string {
    let entry = this.fontIds.get(font);
    if (!entry) {
      entry = { id: `font-${this.nextFont++}`, owners: new Set() };
      this.fontIds.set(font, entry);
    }
    entry.owners.add(object);
    this.objectFonts.set(object, font);
    return entry.id;
  }

  /**
   * Forgets the fonts of all held pages before document teardown frees them.
   * @returns Nothing.
   */
  clearFontIds(): void {
    this.fontIds.clear();
    this.objectFonts.clear();
  }

  /**
   * Finds the line assigned to an object.
   * @param handle The page object.
   * @returns The line id, or undefined before the object is classified.
   */
  lineOf(handle: number): string | undefined {
    return this.byHandle.get(handle);
  }

  /**
   * Forgets a destroyed object so a recycled handle gets a fresh id.
   * @param handle The destroyed object.
   * @returns Nothing.
   */
  forget(handle: number): void {
    const id = this.lineOf(handle);
    if (id !== undefined)
      this.register(
        id,
        this.handlesOf(id).filter((candidate) => candidate !== handle),
      );
    this.parked.delete(handle);
    this.blanks.delete(handle);
    const font = this.objectFonts.get(handle);
    if (font === undefined) return;
    const entry = this.fontIds.get(font)!;
    entry.owners.delete(handle);
    if (!entry.owners.size) this.fontIds.delete(font);
    this.objectFonts.delete(handle);
  }

  /**
   * Allocates an unused id for a newly found line.
   * @returns The new id.
   */
  newLineId(): string {
    let id: string;
    do id = `text-${this.next++}`;
    while (this.byId.has(id));
    return id;
  }

  /**
   * Records a line's current objects, in logical order.
   * @param id The line id.
   * @param handles The objects attached to this line.
   * @returns Nothing.
   */
  register(id: string, handles: readonly number[]): void {
    for (const handle of this.handlesOf(id)) this.byHandle.delete(handle);
    for (const handle of handles) this.byHandle.set(handle, id);
    if (handles.length) this.byId.set(id, handles);
    else this.byId.delete(id);
  }

  /**
   * The objects an id stands for.
   * @param id An id.
   * @returns Their handles; empty if the id is unknown.
   */
  handlesOf(id: string): readonly number[] {
    return this.byId.get(id) ?? [];
  }

  /**
   * Remembers a switched-off object's matrix before it is moved off the page.
   * @param handle The object.
   * @param matrix Its matrix.
   */
  park(handle: number, matrix: readonly number[]): void {
    this.parked.set(handle, matrix);
  }

  /**
   * Takes back a parked object's matrix.
   * @param handle The object.
   * @returns Its own matrix, or `undefined` if it was not parked.
   */
  unpark(handle: number): readonly number[] | undefined {
    const matrix = this.parked.get(handle);
    this.parked.delete(handle);
    return matrix;
  }
}

interface LineMember {
  readonly handle: number;
  readonly index: number;
}

interface ImportedMember extends LineMember, TextFragment {
  /** Where its first letter starts, when blanks come before it. */
  readonly textStart?: PdfPoint;
}

interface TextRegion {
  readonly id: string;
  readonly firstIndex: number;
  readonly members: readonly LineMember[];
}

interface RegionMember extends LineMember {
  readonly imported?: ImportedMember;
  readonly mark: AttachedLineMark | null;
}

interface PageRegions {
  readonly regions: readonly TextRegion[];
  readonly imported: ReadonlyMap<number, ImportedMember>;
  /** Each object's own line mark, read once. */
  readonly marks: ReadonlyMap<number, AttachedLineMark>;
}

/** The source run and any underline that belongs to it. */
interface EditSourceRun extends LineMember {
  readonly underline?: LineMember;
  readonly matrix: readonly number[];
  readonly advance: number;
  readonly trailingSpace: boolean;
  readonly mark: LineMark | null;
}

export interface LineEditPlan {
  readonly id: string;
  readonly markId: string;
  readonly original: readonly EditSourceRun[];
  readonly slots: readonly RunSlot[];
}

interface RunSlot {
  source?: number;
  retained?: number;
}

interface RunTranslation {
  readonly handle: number;
  readonly dx: number;
  readonly dy: number;
  readonly originalMatrix: readonly number[];
}

export interface HeldLineEdit {
  readonly id: string;
  readonly before: readonly LineMember[];
  readonly after: readonly LineMember[];
  readonly originalLine: readonly number[];
  readonly editedLine: readonly number[];
  readonly translations: readonly RunTranslation[];
  readonly markTargets: readonly EditMarkTarget[];
}

interface EditMarkTarget {
  readonly handle: number;
  readonly before: LineMark | null;
  readonly after: LineMark | null;
}

interface EditLayout {
  readonly incoming: { handle: number; anchor: number; retained?: boolean }[];
  readonly inPlace: Set<number>;
  readonly translations: RunTranslation[];
}

export class PageTextObjects {
  private readonly coverage = new WeakMap<
    TextObjectIds,
    Map<
      string,
      {
        bytes?: ArrayBuffer;
        style: FontStyle;
        characters: Map<string, boolean>;
        anchor?: string;
      }
    >
  >();
  private readonly pdfium: WrappedPdfiumModule;
  private readonly heap: PdfiumHeap;
  private readonly objects: TextObjectAccess;
  private readonly measure: TextMeasure;
  private readonly marks: LineMarks;
  private readonly splitter: WideTextSplitter;
  private readonly outlines: FontOutlines;

  /**
   * @param pdfium An initialised PDFium module.
   */
  constructor(pdfium: WrappedPdfiumModule) {
    this.pdfium = pdfium;
    this.heap = new PdfiumHeap(pdfium);
    this.objects = new TextObjectAccess(pdfium);
    this.measure = new TextMeasure(pdfium);
    this.marks = new LineMarks(pdfium);
    this.splitter = new WideTextSplitter(pdfium);
    this.outlines = new FontOutlines(pdfium);
  }

  /**
   * Splits the page's wide-jump objects, once, before its text is first listed.
   * @param page The page.
   * @returns Nothing.
   */
  private splitWideText(page: PageContext): void {
    if (page.ids.splitPages.has(page.page)) return;
    page.ids.splitPages.add(page.page);
    this.splitter.split(page.doc, page.page, (handle) => page.ids.forget(handle));
  }

  /**
   * Lists fonts used by active text objects on this loaded page.
   * @param page The page to inspect.
   * @returns The distinct faces, including their programs when available.
   */
  listFonts(page: PageContext): PageFont[] {
    const seen = new Set<number>();
    const fonts: PageFont[] = [];
    const used = this.objects.withTextPage(page.page, (textPage) => this.objects.readPageText(textPage));
    const typed = [...new Set([...TYPED_CHARACTERS, ...used])].filter((char) => char.trim());
    const count = this.pdfium.FPDFPage_CountObjects(page.page);
    for (let index = 0; index < count; index++) {
      const object = this.pdfium.FPDFPage_GetObject(page.page, index);
      if (!this.objects.isActiveText(object)) continue;
      const font = this.pdfium.FPDFTextObj_GetFont(object);
      if (!font) continue;
      const id = page.ids.fontId(font, object);
      if (seen.has(font)) continue;
      seen.add(font);
      const name = withoutSubsetTag(this.objects.fontName(font));
      if (!name) continue;
      const bytes = this.fontData(font);
      const preview = this.previewFont(page, font, typed);
      const style = this.pageFontStyle(font, bytes);
      fonts.push({ id, name, style, ...(bytes && { bytes }), ...(preview && { preview }) });
    }
    return fonts;
  }

  /**
   * Redraws an embedded font for browsers when its own program does not map every character it can write.
   * @param page The page the font is used on.
   * @param font The document font.
   * @param typed The characters to cover where the font has them.
   * @returns The font to show while typing, or undefined when the program itself will do.
   */
  private previewFont(page: PageContext, font: number, typed: readonly string[]): ArrayBuffer | undefined {
    if (this.pdfium.FPDFFont_GetIsEmbedded(font) !== 1) return;
    const probe = this.pdfium.FPDFPageObj_CreateTextObj(page.doc, font, 1);
    const written = new Set(this.probeText(page, probe, typed.join("")));
    const writable = typed.filter((char) => written.has(char));
    const glyphs = this.outlines.read(font, writable).filter(({ width }) => width > 0);
    const covered = String.fromCodePoint(...glyphs.map(({ code }) => code));
    const bytes = this.fontData(font);
    if (bytes && missingFontCharacter(bytes, covered, true) === undefined) return;
    return this.outlines.build(font, glyphs);
  }

  /**
   * Reads a borrowed font's program without retaining its PDFium handle.
   * @param font A font owned by a page object.
   * @returns A copy of the font bytes if available.
   */
  private fontData(font: number): ArrayBuffer | undefined {
    return this.heap.withBuffer(4, (sizePtr) => {
      if (!sizePtr || !this.pdfium.FPDFFont_GetFontData(font, 0, 0, sizePtr)) return;
      const length = this.heap.int(sizePtr);
      if (length <= 0) return;
      return this.heap.withBuffer(length, (ptr) => {
        if (!ptr || !this.pdfium.FPDFFont_GetFontData(font, ptr, length, sizePtr)) return;
        return this.pdfium.pdfium.HEAPU8.slice(ptr, ptr + length).buffer;
      });
    });
  }

  /**
   * Uses the font program to identify static instances whose base names are unchanged.
   * @param font The borrowed PDFium font handle.
   * @param bytes Its font program if readable.
   * @returns The face's family and variant.
   */
  private pageFontStyle(font: number, bytes?: ArrayBuffer): FontStyle {
    const style = this.objects.styleOf(font);
    const metrics = bytes && fontTable(bytes, "OS/2");
    if (!metrics || metrics.byteLength < 64) return style;
    return {
      ...style,
      bold: style.bold || metrics.getUint16(4) >= 600,
      italic: style.italic || Boolean(metrics.getUint16(62) & 1),
    };
  }

  /**
   * Resolves a page font only when its outline and PDF encoding cover the entire block.
   * @param page The loaded destination page.
   * @param reference The requested face and style.
   * @param text The normalized block text.
   * @returns A borrowed font handle usable while the page is held, or zero.
   */
  borrowFont(page: PageContext, reference: Extract<TextRunFont, { kind: "embedded" }>, text: string): number {
    if (!reference.documentFontId) return 0;
    const font = this.findFont(page, reference.documentFontId);
    if (!font || withoutSubsetTag(this.objects.fontName(font)) !== reference.name) return 0;
    const bytes = this.fontData(font);
    const style = this.pageFontStyle(font, bytes);
    if (style.italic !== reference.italic || style.bold !== (reference.weight === 700)) return 0;
    const sample = [...new Set(text)].join("");
    if (!bytes || !canSubsetFont(bytes) || missingFontCharacter(bytes, sample + " ")) return 0;
    const probe = this.pdfium.FPDFPageObj_CreateTextObj(page.doc, font, 12);
    return this.probeText(page, probe, sample) === sample ? font : 0;
  }

  /**
   * Finds a currently visible font by its document id.
   * @param page The page to read.
   * @param id The font id.
   * @returns The borrowed handle, or zero.
   */
  private findFont(page: PageContext, id: string): number {
    const count = this.pdfium.FPDFPage_CountObjects(page.page);
    for (let index = 0; index < count; index++) {
      const object = this.pdfium.FPDFPage_GetObject(page.page, index);
      if (!this.objects.isActiveText(object)) continue;
      const font = this.pdfium.FPDFTextObj_GetFont(object);
      if (font && page.ids.fontId(font, object) === id) return font;
    }
    return 0;
  }

  /**
   * Checks the requested document face against both its glyph program and its PDF encoding.
   * @param page The target page.
   * @param run The run to write.
   * @returns A usable handle or the first missing character.
   */
  checkDocumentFont(
    page: PageContext,
    run: TextRun,
  ): {
    font?: number;
    missingCharacter?: string;
    fallbackFamily?: TextRunFamily;
  } {
    const reference = run.font;
    if (reference?.kind !== "embedded" || !reference.documentFontId || !run.text) return {};
    const characters = [...new Set(run.text)];
    const font = this.findFont(page, reference.documentFontId);
    if (!font || withoutSubsetTag(this.objects.fontName(font)) !== reference.name) {
      return { missingCharacter: characters[0] };
    }
    if (this.pdfium.FPDFFont_GetIsEmbedded(font) !== 1) return {};
    let faces = this.coverage.get(page.ids);
    if (!faces) this.coverage.set(page.ids, (faces = new Map()));
    let face = faces.get(reference.documentFontId);
    if (!face) {
      const bytes = this.fontData(font);
      face = { bytes, style: this.pageFontStyle(font, bytes), characters: new Map() };
      faces.set(reference.documentFontId, face);
    }
    if (face.bytes && !canSubsetFont(face.bytes)) return { missingCharacter: characters[0] };
    for (const char of characters) {
      if (!face.characters.has(char)) {
        const mapped =
          (face.bytes && !missingFontCharacter(face.bytes, char, true)) ||
          this.heap.withBuffer(
            4,
            (ptr) => this.pdfium.FPDFFont_GetGlyphWidth(font, char.codePointAt(0)!, 1, ptr) && this.heap.float(ptr) > 0,
          );
        const draws = !char.trim() || this.outlines.read(font, [char]).length > 0;
        const sample = char.trim() ? char : (face.anchor ?? "") + char + (face.anchor ?? "");
        const covered = Boolean(mapped && draws && this.fontRoundTrips(page, font, sample));
        face.characters.set(char, covered);
        if (covered && char.trim()) face.anchor = char;
      }
      if (!face.characters.get(char)) {
        const family = face.style.family;
        const fallbackFamily = family === "serif" ? "Times" : family === "mono" ? "Courier" : "Helvetica";
        return { missingCharacter: char, fallbackFamily };
      }
    }
    return face.style.bold === run.bold && face.style.italic === run.italic ? { font } : {};
  }

  /**
   * Tests PDFium's inverse Unicode mapping for an existing font.
   * @param page The target page.
   * @param font The borrowed document font.
   * @param text The probe text.
   * @returns Whether extraction agrees with the requested encoding.
   */
  private fontRoundTrips(page: PageContext, font: number, text: string): boolean {
    const probe = this.pdfium.FPDFPageObj_CreateTextObj(page.doc, font, 12);
    return this.probeText(page, probe, text) === text;
  }

  /**
   * Verifies that a standard face writes the request losslessly.
   * @param page The target page.
   * @param run A standard run.
   * @returns Whether the text can be written with this face.
   */
  standardSupports(page: PageContext, run: TextRun): boolean {
    const probe = this.newRunObject(page, run, new Map());
    const sample = `A${run.text}A`;
    return this.probeText(page, probe, sample) === sample;
  }

  /**
   * Round-trips an encoding using a temporary object.
   * @param page The destination page.
   * @param probe An owned scratch object, or zero.
   * @param text The candidate text.
   * @returns Its extracted text, or undefined on failure.
   */
  private probeText(page: PageContext, probe: number, text: string): string | undefined {
    if (!probe) return;
    let inserted = false;
    try {
      if (!this.heap.withWideString(text, (ptr) => this.pdfium.FPDFText_SetText(probe, ptr))) return;
      this.pdfium.FPDFPage_InsertObject(page.page, probe);
      inserted = true;
      return this.objects.withTextPage(page.page, (textPage) => this.objects.readText(textPage, probe));
    } finally {
      if (inserted) this.objects.discard(page.page, [probe]);
      else this.pdfium.FPDFPageObj_Destroy(probe);
    }
  }

  /**
   * The line under a point; the topmost one when they overlap.
   * @param page The page.
   * @param point A point in PDF space.
   * @returns The line, or `null` when there is no visible text there.
   */
  objectAt(page: PageContext, point: PdfPoint): PageTextObject | null {
    this.splitWideText(page);
    const count = this.pdfium.FPDFPage_CountObjects(page.page);
    for (let index = count - 1; index >= 0; index--) {
      const handle = this.pdfium.FPDFPage_GetObject(page.page, index);
      if (!this.objects.isActiveText(handle) || !hits(this.objects.boundsOf(handle), point)) continue;
      const context: DescribeContext = { ...page, fonts: new Map(), widths: new Map() };
      return this.objects.withTextPage(page.page, (textPage) => {
        const read = this.pageRegions(page, textPage);
        const region = read.regions.find(({ members }) => members.some((member) => member.handle === handle));
        if (!region) return null;
        const line = this.describeLine(textPage, context, region.id, this.regionMembers(region, read));
        return line.text.trim() ? withWalls(line, readTextWalls(this.pdfium, page.page)) : null;
      });
    }
    return null;
  }

  /**
   * Every visible line on a page, ordered by its first drawing slot.
   * @param page The page.
   * @returns The lines.
   */
  list(page: PageContext): PageTextObject[] {
    this.splitWideText(page);
    const context: DescribeContext = { ...page, fonts: new Map(), widths: new Map() };
    return this.objects.withTextPage(page.page, (textPage) => {
      const read = this.pageRegions(page, textPage);
      const walls = readTextWalls(this.pdfium, page.page);
      return read.regions
        .map((region) => this.describeLine(textPage, context, region.id, this.regionMembers(region, read)))
        .filter((line) => line.text.trim())
        .map((line) => withWalls(line, walls));
    });
  }

  /**
   * Looks up known lines and classifies only objects that have no assigned line yet.
   * @param page The loaded page.
   * @param textPage Its loaded PDFium text page.
   * @returns Region membership and imported text geometry.
   */
  private pageRegions(page: PageContext, textPage: number): PageRegions {
    const count = this.pdfium.FPDFPage_CountObjects(page.page);
    const known = new Map<string, LineMember[]>();
    const marked = new Map<string, (LineMember & { order?: number })[]>();
    const leaked = new Set<string>();
    const readable: LineMember[] = [];
    const candidates: LineMember[] = [];
    let hasPaths = false;
    const recoverable: LineMember[] = [];
    const marks = new Map<number, AttachedLineMark>();
    for (let index = 0; index < count; index++) {
      const handle = this.pdfium.FPDFPage_GetObject(page.page, index);
      if (!this.objects.isActiveText(handle)) {
        hasPaths ||= handle !== 0 && this.pdfium.FPDFPageObj_GetType(handle) === PATH_OBJECT;
        continue;
      }
      const member = { handle, index };
      const id = page.ids.lineOf(handle);
      // A known line is not up for a new reading, so a leaked mark on it says nothing new.
      const { line: mark, leaked: leakedId } = this.marks.read(handle, id === undefined);
      if (leakedId !== null) leaked.add(leakedId);
      if (mark) marks.set(handle, mark);
      readable.push(member);
      if (id !== undefined || mark) recoverable.push(member);
      if (id !== undefined) {
        const members = known.get(id) ?? [];
        members.push(member);
        known.set(id, members);
      } else if (mark) {
        const members = marked.get(mark.id) ?? [];
        members.push({ ...member, order: mark.order });
        marked.set(mark.id, members);
      } else {
        candidates.push(member);
      }
    }

    // Every object of a line has its own place in it. One mark around several objects is not a line the editor wrote.
    for (const [id, members] of marked) {
      const orders = members.flatMap(({ order }) => order ?? []);
      if (new Set(orders).size < orders.length) leaked.add(id);
    }
    candidates.push(...this.voidMarks(leaked, marked, marks));
    candidates.sort((a, b) => a.index - b.index);

    const imported = this.readImported(textPage, readable);
    this.restoreBlanks(page.ids, readable, imported);
    this.recoverOccludedMembers(page.page, recoverable, imported);
    const regions: TextRegion[] = [];
    for (const [id, members] of known) {
      const firstIndex = members[0]!.index;
      const order = new Map(page.ids.handlesOf(id).map((handle, index) => [handle, index]));
      members.sort((a, b) => order.get(a.handle)! - order.get(b.handle)!);
      if (!members.every(({ handle }) => imported.get(handle)?.text.trim() === "")) {
        regions.push({ id, firstIndex, members });
      }
    }
    for (const [savedId, members] of marked) {
      const firstIndex = members[0]!.index;
      if (members.every(({ order }) => order !== undefined)) {
        members.sort((a, b) => a.order! - b.order!);
      }
      // Imported copies can carry the same saved mark id on different pages.
      const id = page.ids.handlesOf(savedId).length ? page.ids.newLineId() : savedId;
      page.ids.register(
        id,
        members.map(({ handle }) => handle),
      );
      regions.push({ id, firstIndex, members });
    }

    const inferred: ImportedMember[] = [];
    for (const member of candidates) {
      const fragment = imported.get(member.handle);
      if (fragment) inferred.push(fragment);
      else {
        const id = page.ids.newLineId();
        page.ids.register(id, [member.handle]);
        regions.push({ id, firstIndex: member.index, members: [member] });
      }
    }
    let separators: ReturnType<typeof readTextSeparators> | undefined;
    const pdfium = this.pdfium;
    /**
     * Loads the page's separator lookup on the first pair that can straddle a divider.
     * @param left The preceding fragment.
     * @param right The following fragment.
     * @returns Whether a divider separates the fragments.
     */
    function hasDivider(left: TextFragment, right: TextFragment): boolean {
      if (left.angle !== 0 || left.end >= right.start) return false;
      separators ??= readTextSeparators(pdfium, page.page);
      return separators(left, right);
    }

    const detected = inferred.length ? detectTextRegions(inferred, hasPaths ? hasDivider : undefined) : [];
    for (const members of detected) {
      const id = page.ids.newLineId();
      page.ids.register(
        id,
        members.map(({ handle }) => handle),
      );
      if (!members.some(({ text }) => text.trim())) continue;
      const firstIndex = members.reduce((min, member) => Math.min(min, member.index), count);
      regions.push({ id, firstIndex, members });
    }
    return { regions: regions.sort((a, b) => a.firstIndex - b.firstIndex), imported, marks };
  }

  /**
   * Attaches source Unicode and geometry to each logical run.
   * @param region The ordered region.
   * @param read What was read from this text page.
   * @returns Ordered members ready for reconstruction.
   */
  private regionMembers(region: TextRegion, { imported, marks }: PageRegions): RegionMember[] {
    return region.members.map((member) => ({
      ...member,
      imported: imported.get(member.handle),
      mark: marks.get(member.handle) ?? null,
    }));
  }

  /**
   * Collects PDFium characters by source object and keeps generated spaces only inside that object.
   * @param textPage The loaded PDFium text page.
   * @param members Objects that use native character extraction.
   * @returns Readable objects with Unicode and projected geometry.
   */
  private readImported(textPage: number, members: readonly LineMember[]): Map<number, ImportedMember> {
    const imported = new Map<number, ImportedMember>();
    if (!members.length) return imported;
    const characters = new Map(members.map(({ handle }) => [handle, { text: "", first: -1, letter: -1, last: -1 }]));
    const count = this.pdfium.FPDFText_CountChars(textPage);
    let previous = 0;
    let pendingSpace = false;
    for (let index = 0; index < count; index++) {
      const unicode = this.pdfium.FPDFText_GetUnicode(textPage, index);
      if (this.pdfium.FPDFText_IsGenerated(textPage, index) === 1) {
        pendingSpace = unicode === 32;
        if (!pendingSpace) previous = 0;
        continue;
      }
      const handle = this.pdfium.FPDFText_GetTextObject(textPage, index);
      const target = characters.get(handle);
      if (target && unicode > 0 && unicode <= 0x10ffff) {
        if (pendingSpace && handle === previous) target.text += " ";
        target.text += String.fromCodePoint(unicode);
        if (target.first < 0) target.first = index;
        if (target.letter < 0 && !BLANK.test(String.fromCodePoint(unicode))) target.letter = index;
        target.last = index;
      }
      pendingSpace = false;
      previous = handle;
    }
    for (const member of members) {
      const source = characters.get(member.handle)!;
      if (source.last < 0) continue;
      imported.set(member.handle, this.projectMember(textPage, member, source));
    }
    return imported;
  }

  /**
   * Gives up leaked ids for the whole page: their objects are read from their position, like unmarked text.
   * @param leaked Ids found on records that objects can share.
   * @param marked The page's marked lines by id; the leaked ones are taken out.
   * @param marks Each object's line mark; the removed ones are taken out.
   * @returns The objects that now have no line.
   */
  private voidMarks(
    leaked: ReadonlySet<string>,
    marked: Map<string, LineMember[]>,
    marks: Map<number, AttachedLineMark>,
  ): LineMember[] {
    return [...leaked].flatMap((id) => {
      const members = marked.get(id) ?? [];
      marked.delete(id);
      // A mark left behind would still set the word gap of a line it no longer describes.
      for (const { handle } of members) {
        this.marks.remove(handle, marks.get(handle)!.handle);
        marks.delete(handle);
      }
      return members.map(({ handle, index }) => ({ handle, index }));
    });
  }

  /**
   * Keeps explicit blanks in known lines when PDFium suppresses them after a change of position.
   * @param ids The document's text registry.
   * @param members Visible objects to check.
   * @param imported The fragments already read from the page.
   * @returns Nothing.
   */
  private restoreBlanks(
    ids: TextObjectIds,
    members: readonly LineMember[],
    imported: Map<number, ImportedMember>,
  ): void {
    for (const member of members) {
      const fragment = imported.get(member.handle);
      const saved = ids.blanks.get(member.handle);
      if (!saved && (!fragment || !ONLY_BLANKS.test(fragment.text))) continue;
      const [a = 1, b = 0, , , x = 0, y = 0] = this.measure.matrixOf(member.handle);
      if (!saved) {
        ids.blanks.set(member.handle, { fragment: fragment!, origin: { x, y } });
      } else if (!fragment) {
        const scale = Math.hypot(a, b) || 1;
        const dx = x - saved.origin.x;
        const dy = y - saved.origin.y;
        const along = (a * dx + b * dy) / scale;
        const across = (a * dy - b * dx) / scale;
        imported.set(member.handle, {
          ...saved.fragment,
          ...member,
          start: saved.fragment.start + along,
          end: saved.fragment.end + along,
          baseline: saved.fragment.baseline + across,
        });
      }
    }
  }

  /**
   * Recovers inked objects omitted by PDFium's coincident-text deduplication in one text-page load.
   * @param page The held page.
   * @param members Known or marked objects.
   * @param imported The fragments already read from the page.
   * @returns Nothing.
   */
  private recoverOccludedMembers(
    page: number,
    members: readonly LineMember[],
    imported: Map<number, ImportedMember>,
  ): void {
    let top = this.pdfium.FPDF_GetPageHeightF(page);
    const missing = members.flatMap((member) => {
      if (imported.has(member.handle)) return [];
      const bounds = this.objects.boundsOf(member.handle);
      return bounds.width && bounds.height ? [{ member, bounds, matrix: this.measure.matrixOf(member.handle) }] : [];
    });
    if (!missing.length) return;
    for (const { handle } of members) {
      const bounds = this.objects.boundsOf(handle);
      top = Math.max(top, bounds.y + bounds.height);
    }
    try {
      for (const { member, bounds } of missing) {
        const padding = Math.max(bounds.height, this.objects.fontSizeOf(member.handle)) + 1;
        this.pdfium.FPDFPageObj_Transform(member.handle, 1, 0, 0, 1, 0, top + padding - bounds.y);
        top += bounds.height + 2 * padding;
      }
      const fragments = this.objects.withTextPage(page, (textPage) =>
        this.readImported(
          textPage,
          missing.map(({ member }) => member),
        ),
      );
      for (const { member, matrix } of missing) {
        const fragment = fragments.get(member.handle);
        if (!fragment) continue;
        const [a = 1, b = 0, , , , y = 0] = matrix;
        const shift = (this.measure.matrixOf(member.handle)[5] ?? 0) - y;
        const scale = Math.hypot(a, b) || 1;
        const along = (b / scale) * shift;
        const textStart = fragment.textStart;
        imported.set(member.handle, {
          ...fragment,
          start: fragment.start - along,
          end: fragment.end - along,
          baseline: fragment.baseline - (a / scale) * shift,
          ...(textStart && { textStart: { x: textStart.x, y: textStart.y - shift } }),
        });
      }
    } finally {
      for (const { member, matrix } of missing) this.setMatrix(member.handle, matrix);
    }
  }

  /**
   * Projects an object's origin and end onto its writing direction.
   * @param textPage The loaded PDFium text page.
   * @param member The source object.
   * @param source Its text and the native indices of its first character, first letter and last character.
   * @returns Geometry for the region detector.
   */
  private projectMember(
    textPage: number,
    member: LineMember,
    source: { text: string; first: number; letter: number; last: number },
  ): ImportedMember {
    const { handle } = member;
    const [a = 1, b = 0, c = 0, d = 1, x = 0, y = 0] = this.measure.matrixOf(handle);
    const scale = Math.hypot(a, b) || 1;
    const u = a / scale;
    const v = b / scale;
    const origin = this.measure.charOrigin(textPage, source.first) ?? { x, y };
    const letter = source.letter > source.first ? this.measure.charOrigin(textPage, source.letter) : null;
    const start = u * origin.x + v * origin.y;
    // Negative word spacing can put the letters before the blank; the box then starts at the letters.
    const textStart = letter && u * letter.x + v * letter.y > start ? letter : null;
    const verticalScale = Math.hypot(c, d);
    const em = this.objects.fontSizeOf(handle) * verticalScale;
    const end = this.heap.withBuffer(4 * FLOAT_BYTES, (ptr) => {
      if (
        Math.min(Math.abs(u), Math.abs(v)) > 0.001 ||
        !this.pdfium.FPDFText_GetLooseCharBox(textPage, source.last, ptr)
      ) {
        return start + scale * this.measure.lengthAlongBaseline(handle);
      }
      const box = this.heap.readRect(ptr);
      return u * (box.x + (u > 0 ? box.width : 0)) + v * (box.y + (v > 0 ? box.height : 0));
    });
    return {
      ...member,
      text: source.text,
      start,
      end,
      em,
      stretch: scale / (verticalScale || 1),
      angle: Math.round(Math.atan2(v, u) * 10000),
      baseline: u * origin.y - v * origin.x,
      ...(textStart && { textStart }),
    };
  }

  /**
   * Reads one line and matches its unchanged runs before any font is prepared.
   * @param page The loaded page.
   * @param id The line id.
   * @param runs The requested runs.
   * @returns A plan for staging the edit, or null if the line is stale.
   */
  planEdit(page: PageContext, id: string, runs: readonly TextRun[]): LineEditPlan | null {
    const handles = page.ids.handlesOf(id);
    if (!handles.length) return null;
    const context: DescribeContext = { ...page, fonts: new Map(), widths: new Map() };
    return this.objects.withTextPage(page.page, (textPage) => {
      const read = this.pageRegions(page, textPage);
      const region = read.regions.find((candidate) => candidate.id === id);
      if (
        !region ||
        region.members.length !== handles.length ||
        region.members.some(({ handle }, index) => handle !== handles[index])
      )
        return null;
      const members = this.regionMembers(region, read);
      const line = this.describeLine(textPage, context, id, members);
      const original = members.map((member, index) => this.editSource(page, member, line.runs![index]!));
      const markId = members[0]!.mark?.id ?? crypto.randomUUID();
      return { id, markId, original, slots: matchRuns(line.runs!, runs) };
    });
  }

  /**
   * Records the original geometry for a run.
   * @param page The original page.
   * @param member The run object.
   * @param run Its extracted style and text.
   * @returns The run and its baseline geometry.
   */
  private editSource(page: PageContext, member: RegionMember, run: TextRun): EditSourceRun {
    const { handle, index } = member;
    const matrix = this.measure.matrixOf(handle);
    const font = this.pdfium.FPDFTextObj_GetFont(handle);
    const size = this.objects.fontSizeOf(handle);
    const { mark } = member;
    const trailingSpace =
      mark?.gap === RUN_WITH_TRAILING_SPACE || (!mark && !!member.imported && member.imported.text !== run.text);
    const width = this.measure.advanceOf({ doc: page.doc, font, size }, run.text);
    const spacing = width === null ? 0 : lettersOf(run.text).length * spacingAfter({ ...run, fontSize: size });
    const advance =
      ((width ?? this.measure.lengthAlongBaseline(handle)) + spacing) * Math.hypot(matrix[0]!, matrix[1]!);
    const underline = this.underlineAt(page.page, index + 1);
    return { handle, index, matrix, advance, underline, trailingSpace, mark };
  }

  /**
   * Stages a new line and applies it only when every replacement is ready.
   * @param page The loaded page and prepared fonts.
   * @param plan The original line and the correspondence between runs.
   * @param runs The resolved runs.
   * @returns The exact objects retained for history, or null on failure.
   */
  commitEdit(page: PageContext, plan: LineEditPlan, runs: readonly TextRun[]): HeldLineEdit | null {
    const fonts = new Map<string, number>();
    const spaced = new SpacedText(this.pdfium, page.doc, page.index);
    const layout: EditLayout = { incoming: [], inPlace: new Set(), translations: [] };
    let committed = false;
    try {
      const editedLine = this.stageEdit({ page, plan, fonts, spaced, layout }, runs);
      if (!editedLine) return null;
      const originals = plan.original.flatMap(({ handle, index, underline }) =>
        underline ? [{ handle, index }, underline] : [{ handle, index }],
      );
      const before = originals.filter(({ handle }) => !layout.inPlace.has(handle)).sort((a, b) => a.index - b.index);
      const after = layout.incoming
        .sort((a, b) => a.anchor - b.anchor)
        .map(({ handle, anchor }, offset) => ({
          handle,
          index: anchor - before.filter((object) => object.index < anchor).length + offset,
        }));
      const originalLine = plan.original.map(({ handle }) => handle);
      const changed = before.length || after.length || layout.translations.length;
      const needsOrder = plan.original.some(
        ({ mark, index }, offset) =>
          mark?.order !== undefined || (offset > 0 && index < plan.original[offset - 1]!.index),
      );
      const sources = new Map(plan.original.map((source) => [source.handle, source]));
      const { flow, continuesWord, markerless, wrap } = plan.original.find(({ mark }) => mark)?.mark ?? {};
      const privateLine = editedLine.every((handle) => this.marks.canChange(handle));
      const markTargets = changed
        ? editedLine.flatMap<EditMarkTarget>((handle, index) => {
            const source = sources.get(handle);
            const before = source?.mark ?? null;
            if (!privateLine) return before ? [{ handle, before, after: null }] : [];
            const order = needsOrder ? index + 1 : undefined;
            if (before && before.order === order) return [];
            if (source && editedLine.length === 1 && !needsOrder) return [];
            const gap = before?.gap ?? (source?.trailingSpace ? RUN_WITH_TRAILING_SPACE : EXACT_RUN);
            const after = { id: plan.markId, order, gap, flow, continuesWord, markerless, wrap };
            return [{ handle, before, after }];
          })
        : [];
      const edit = {
        id: plan.id,
        before,
        after,
        originalLine,
        editedLine,
        translations: layout.translations,
        markTargets,
      };
      committed = this.toggleEdit(page, edit, true);
      if (committed) {
        for (const handle of editedLine) page.ids.fontId(this.pdfium.FPDFTextObj_GetFont(handle), handle);
      }
      return committed ? edit : null;
    } finally {
      if (!committed) {
        for (const { handle, retained } of layout.incoming) {
          if (!retained) this.pdfium.FPDFPageObj_Destroy(handle);
        }
      }
      spaced.close();
      for (const font of fonts.values()) this.pdfium.FPDFFont_Close(font);
    }
  }

  /**
   * Places new objects at the original baseline, preserving spacing between corresponding runs.
   * @param context The staging state and original line.
   * @param runs The runs to place.
   * @returns The text handles in the edited line, or null on failure.
   */
  private stageEdit(context: EditStageContext, runs: readonly TextRun[]): number[] | null {
    const { plan, layout } = context;
    const first = plan.original[0]!;
    const [a = 1, b = 0, , , startX = 0, startY = 0] = first.matrix;
    const scale = Math.hypot(a, b) || 1;
    const axis = { x: a / scale, y: b / scale };
    const changes = plan.slots.length !== plan.original.length || plan.slots.some((slot, i) => slot.retained !== i);
    if (!changes) {
      for (const { handle, underline } of plan.original) {
        layout.inPlace.add(handle);
        if (underline) layout.inPlace.add(underline.handle);
      }
      return plan.original.map(({ handle }) => handle);
    }
    const handles: number[] = [];
    let previousSource: number | undefined;
    let shift = 0;
    for (const [index, run] of runs.entries()) {
      const { source, retained } = plan.slots[index]!;
      const original = source === undefined ? undefined : plan.original[source];
      const previous = previousSource === undefined ? undefined : plan.original[previousSource];
      const model = original ?? previous ?? first;
      if (original && previous && source === previousSource! + 1) {
        const distance =
          (original.matrix[4]! - previous.matrix[4]!) * axis.x + (original.matrix[5]! - previous.matrix[5]!) * axis.y;
        shift += distance - previous.advance;
      }
      const matrix = [...model.matrix];
      const originalOffset = (matrix[4]! - startX) * axis.x + (matrix[5]! - startY) * axis.y;
      if (previous && original) {
        const dx = original.matrix[4]! - previous.matrix[4]!;
        const dy = original.matrix[5]! - previous.matrix[5]!;
        if (Math.abs(dx * axis.y - dy * axis.x) > BASELINE_TOLERANCE) shift = originalOffset;
      }
      matrix[4] = matrix[4]! + axis.x * (shift - originalOffset);
      matrix[5] = matrix[5]! + axis.y * (shift - originalOffset);
      const next = plan.slots.slice(index + 1).find((slot) => slot.source !== undefined)?.source;
      const anchor =
        original?.index ??
        (next === undefined ? (model.underline?.index ?? model.index) + 1 : plan.original[next]!.index);
      const slot = context.page.fallbackSlots?.has(index) ? original : undefined;
      const retainInPlace = retained === source;
      const staged =
        retained === undefined
          ? this.stageEditRun(context, run, matrix, { anchor, slot })
          : this.stageRetainedRun(layout, plan.original[retained]!, matrix, retainInPlace ? undefined : anchor);
      if (!staged) return null;
      handles.push(staged.handle);
      shift += staged.advance;
      if (original) previousSource = source;
    }
    return handles;
  }

  /**
   * Stages an unchanged object for translation and, if reordered, an indexed reinsert.
   * @param layout The work to apply atomically.
   * @param source The retained object and its underline.
   * @param matrix The target baseline.
   * @param anchor The new drawing slot, or undefined to keep the existing slot.
   * @returns The original text handle and its advance.
   */
  private stageRetainedRun(layout: EditLayout, source: EditSourceRun, matrix: number[], anchor?: number) {
    const dx = matrix[4]! - source.matrix[4]!;
    const dy = matrix[5]! - source.matrix[5]!;
    for (const handle of [source.handle, source.underline?.handle]) {
      if (!handle) continue;
      if (anchor === undefined) layout.inPlace.add(handle);
      else layout.incoming.push({ handle, anchor, retained: true });
      if (Math.abs(dx) > 1e-6 || Math.abs(dy) > 1e-6) {
        const originalMatrix = handle === source.handle ? source.matrix : this.measure.matrixOf(handle);
        layout.translations.push({ handle, dx, dy, originalMatrix });
      }
    }
    return { handle: source.handle, advance: source.advance };
  }

  /**
   * Writes one changed run and stages its underline if requested.
   * @param context The destination and owned resources.
   * @param run The run to write.
   * @param model Its baseline transform.
   * @param target Its drawing order and optional original fallback slot.
   * @returns The text handle and advance, or null on failure.
   */
  private stageEditRun(
    context: EditStageContext,
    run: TextRun,
    model: number[],
    target: { anchor: number; slot?: EditSourceRun },
  ) {
    const { page, layout } = context;
    const { anchor, slot } = target;
    const prepared = this.prepareGeometry(context, run, model, slot);
    if (!prepared) return null;
    const { handle, advance, matrix, sized, width, scale } = prepared;
    layout.incoming.push({ handle, anchor });
    if (slot && !slot.trailingSpace && width > slot.advance) {
      if (this.crossesDivider(page, slot, matrix[4]! + width)) return null;
      this.shiftFollowing(context, slot, width - slot.advance);
    }

    if (!this.setMatrix(handle, [...matrix.slice(0, 4).map((value) => value * scale), ...matrix.slice(4)])) return null;
    if (run.underline) {
      const paths: number[] = [];
      const staged = this.stageUnderline({ run: sized, advance }, matrix, paths);
      for (const path of paths) layout.incoming.push({ handle: path, anchor });
      if (!staged || !this.tagUnderline(page, paths[0]!)) return null;
    }
    return { handle, advance: width };
  }

  /**
   * Prepares the detached drawing object and its advance with the same font, size and transform.
   * @param context The staged edit.
   * @param run The resolved font and text.
   * @param model The source transform at the target baseline.
   * @param slot The original slot when substituting a missing face.
   * @returns The drawing geometry, or null if the text could not be written.
   */
  private prepareGeometry(context: EditStageContext, run: TextRun, model: number[], slot?: EditSourceRun) {
    const sized = { ...run, fontSize: run.fontSize / (Math.hypot(model[2]!, model[3]!) || 1) };
    const spaced = this.writeSpaced(context.page, sized, context.fonts, context.spaced);
    // shortcut: a face the page does not space the letters of sets them by itself; the block writer places each letter.
    const written = spaced ?? this.writeRun(context.page, sized, context.fonts);
    if (!written) return null;
    const advance = written.advance + (spaced ? lettersOf(run.text).length * spacingAfter(sized) : 0);
    const natural = advance * Math.hypot(model[0]!, model[1]!);
    const fit = slot && natural > 0 ? Math.max(MIN_FIT_SCALE, Math.min(1, slot.advance / natural)) : 1;
    const matrix = [...model];
    matrix[0] = model[0]! * fit;
    matrix[1] = model[1]! * fit;
    return { handle: written.handle, advance, sized, matrix, width: natural * fit, scale: spaced?.matrix?.[0] ?? 1 };
  }

  /**
   * Checks whether the expanded fallback run reaches across a divider in its row.
   * @param page The loaded page.
   * @param slot The original run and its baseline geometry.
   * @param right The staged right extent in page coordinates.
   * @returns Whether the expansion crosses a recognized divider.
   */
  private crossesDivider(page: PageContext, slot: EditSourceRun, right: number): boolean {
    const [a = 1, b = 0, c = 0, d = 1, x = 0, y = 0] = slot.matrix;
    const angle = Math.round(Math.atan2(b, a) * 10000);
    const end = x + slot.advance;
    if (angle !== 0 || right <= end) return false;
    const em = this.objects.fontSizeOf(slot.handle) * Math.hypot(c, d);
    const original = { angle, baseline: y, start: x, end, em };
    return readTextSeparators(this.pdfium, page.page)(original, { ...original, start: right, end: right });
  }

  /**
   * Records translations for independent text objects following an overflowing slot.
   * @param context The staged page and history record.
   * @param slot The original slot.
   * @param overflow The extra advance in page points.
   * @returns Nothing.
   */
  private shiftFollowing(context: EditStageContext, slot: EditSourceRun, overflow: number): void {
    const { page, plan, layout } = context;
    const [a, b, , , x, y] = slot.matrix as [number, number, number, number, number, number];
    const scale = Math.hypot(a, b);
    if (!scale) return;
    const excluded = new Set(plan.original.map(({ handle }) => handle));
    const em = this.objects.fontSizeOf(slot.handle) * Math.hypot(slot.matrix[2]!, slot.matrix[3]!);
    const count = this.pdfium.FPDFPage_CountObjects(page.page);
    for (let index = 0; index < count; index++) {
      const handle = this.pdfium.FPDFPage_GetObject(page.page, index);
      if (excluded.has(handle) || !this.objects.isActiveText(handle)) continue;
      const matrix = this.measure.matrixOf(handle);
      const dx = matrix[4]! - x;
      const dy = matrix[5]! - y;
      const distance = (dx * a + dy * b) / scale;
      const gap = distance - slot.advance;
      if (distance <= 0 || Math.abs(gap) > em * 0.2) continue;
      if (Math.abs(dx * b - dy * a) / scale > BASELINE_TOLERANCE) continue;
      const direction = Math.hypot(matrix[0]!, matrix[1]!);
      if (!direction || matrix[0]! * a + matrix[1]! * b < 0.999 * scale * direction) continue;
      const existing = layout.translations.find((translation) => translation.handle === handle);
      const translation = { handle, originalMatrix: matrix, dx: (overflow * a) / scale, dy: (overflow * b) / scale };
      if (existing) {
        layout.translations.splice(layout.translations.indexOf(existing), 1, {
          ...translation,
          dx: translation.dx + existing.dx,
          dy: translation.dy + existing.dy,
        });
      } else layout.translations.push(translation);
    }
  }

  /**
   * Exchanges the detached and attached objects, rolling back a rejected exchange.
   * @param page The held page.
   * @param edit The history record.
   * @param apply Whether to attach the edited version.
   * @returns Whether the exchange succeeded.
   */
  toggleEdit(page: PageContext, edit: HeldLineEdit, apply: boolean): boolean {
    const [outgoing, incoming] = apply ? [edit.before, edit.after] : [edit.after, edit.before];
    const count = this.pdfium.FPDFPage_CountObjects(page.page);
    if (count < 0) return false;
    if (outgoing.some(({ handle, index }) => this.pdfium.FPDFPage_GetObject(page.page, index) !== handle)) return false;
    if (incoming.some(({ index }, offset) => index < 0 || index > count - outgoing.length + offset)) return false;

    const removed: LineMember[] = [];
    const inserted: LineMember[] = [];
    for (const object of outgoing) {
      if (!this.pdfium.FPDFPage_RemoveObject(page.page, object.handle)) break;
      removed.push(object);
    }
    if (removed.length === outgoing.length) {
      for (const object of incoming) {
        // Insertion takes ownership even on failure. The page and insertion indices were validated above.
        this.pdfium.FPDFPage_InsertObjectAtIndex(page.page, object.handle, object.index);
        inserted.push(object);
      }
      if (inserted.length === incoming.length && this.toggleEditMarks(page, edit, apply)) {
        this.translateRuns(edit.translations, apply);
        page.ids.register(edit.id, apply ? edit.editedLine : edit.originalLine);
        return true;
      }
    }
    for (const { handle } of inserted) this.pdfium.FPDFPage_RemoveObject(page.page, handle);
    for (const { handle, index } of removed) this.pdfium.FPDFPage_InsertObjectAtIndex(page.page, handle, index);
    return false;
  }

  /**
   * Exchanges private line marks without mutating their original dictionaries.
   * @param page The held page.
   * @param edit The history entry.
   * @param apply Whether the new line is attached.
   * @returns Whether the required marks were applied.
   */
  private toggleEditMarks(page: PageContext, edit: HeldLineEdit, apply: boolean): boolean {
    // Stage fresh marks before removing any so a failed allocation leaves the old line intact.
    const staged: { handle: number; previous?: number; added: number }[] = [];
    for (const { handle, before, after } of edit.markTargets) {
      const previous = this.marks.lineOf(handle)?.handle;
      const desired = apply ? after : before;
      const added = desired ? this.marks.add(page.doc, handle, desired) : 0;
      if (desired && !added) {
        for (const mark of staged) {
          if (mark.added) this.marks.remove(mark.handle, mark.added);
        }
        return false;
      }
      staged.push({ handle, previous, added });
    }
    for (const { handle, previous } of staged) {
      if (previous) this.marks.remove(handle, previous);
    }
    return true;
  }

  /**
   * Moves retained objects and restores their source matrices exactly on undo.
   * @param translations The baseline shifts computed at commit.
   * @param apply Whether to apply the shifts.
   * @returns Nothing.
   */
  private translateRuns(translations: readonly RunTranslation[], apply: boolean): void {
    const sign = apply ? 1 : -1;
    for (const { handle, dx, dy, originalMatrix } of translations) {
      this.pdfium.FPDFPageObj_Transform(handle, 1, 0, 0, 1, dx * sign, dy * sign);
      // PDFium's transforms use floats. Reset the matrix after the inverse translation to avoid drift.
      if (!apply) this.setMatrix(handle, originalMatrix);
    }
  }

  /**
   * Destroys only the objects detached from the page by this history entry.
   * @param ids The document's object registry.
   * @param edit The history record.
   * @param applied Whether the edited version is on the page.
   * @returns Nothing.
   */
  dropEdit(ids: TextObjectIds, edit: HeldLineEdit, applied: boolean): void {
    const [detached, attached] = applied ? [edit.before, edit.after] : [edit.after, edit.before];
    const live = new Set(attached.map(({ handle }) => handle));
    for (const { handle } of detached) {
      if (live.has(handle)) continue;
      ids.forget(handle);
      this.pdfium.FPDFPageObj_Destroy(handle);
    }
  }

  /**
   * Writes a block's changed lines and switches their originals off.
   * @param page The destination page with its prepared faces.
   * @param block The edited block.
   * @param options The prefix of the new ids, and the face of every letter.
   * @returns The new and the switched-off ids, or null (and an unchanged page) on failure.
   */
  rewriteBlock(
    page: PageContext,
    block: EditableBlock,
    options: { readonly idBase: string; readonly faces: BlockFaces },
  ): BlockChange | null {
    const fonts = new Map<string, number>();
    const lines: { id: string; texts: number[]; all: number[] }[] = [];
    const spaced = new SpacedText(this.pdfium, page.doc, page.index);
    let inserted = false;
    try {
      const metrics = this.blockMetrics(page, options.faces, fonts);
      const changes = layoutBlock(block, metrics, () => this.list(page));
      const positions = this.positionsOn(page);
      if (!changes || !changes.hide.every((id) => this.onPage(page, id, positions))) return null;
      for (const [index, line] of changes.write.entries()) {
        const staged = { id: `${options.idBase}:${index}`, texts: [], all: [] };
        lines.push(staged);
        const flow = typeof line.flow === "number" ? `${options.idBase}:flow:${line.flow}` : line.flow;
        const turnedLine = { ...line, flow, angle: block.angle ?? 0 };
        if (page.ids.handlesOf(staged.id).length || !this.stageBlockLine(page, turnedLine, { fonts, spaced }, staged))
          return null;
      }
      this.show(page, [], changes.hide);
      const placed = lines.map(({ all }, index) => ({ all, baseline: changes.write[index]!.baseline }));
      if (!this.insertInPlace(page, block, placed, changes.hide)) {
        this.show(page, changes.hide, []);
        return null;
      }
      for (const { id, texts } of lines) {
        page.ids.register(id, texts);
        for (const handle of texts) page.ids.fontId(this.pdfium.FPDFTextObj_GetFont(handle), handle);
      }
      inserted = true;
      return { added: lines.map(({ id }) => id), hidden: changes.hide };
    } finally {
      if (!inserted) for (const { all } of lines) for (const handle of all) this.pdfium.FPDFPageObj_Destroy(handle);
      spaced.close();
      for (const font of fonts.values()) this.pdfium.FPDFFont_Close(font);
    }
  }

  /**
   * @param page The page with its prepared faces.
   * @param block A block as it was read.
   * @param faces The face of every letter.
   * @returns What this writer goes by when it writes the block's items.
   */
  measureBlock(page: PageContext, block: EditableBlock, faces: BlockFaces): ItemFit[] {
    const fonts = new Map<string, number>();
    try {
      return blockFit(block, this.blockMetrics(page, faces, fonts));
    } finally {
      for (const font of fonts.values()) this.pdfium.FPDFFont_Close(font);
    }
  }

  /**
   * Puts staged lines where the text they replace was, after any line above them that stays, so that the page still
   * reads in order. New text goes on top of everything.
   * @param page The destination page.
   * @param block The edited block.
   * @param lines Each new line's objects and baseline, top to bottom; an object PDFium refused is taken out.
   * @param hide The ids of the lines being replaced.
   * @returns False, with none of them on the page, if PDFium refused one.
   */
  private insertInPlace(
    page: PageContext,
    block: EditableBlock,
    lines: readonly { readonly all: number[]; readonly baseline: number }[],
    hide: readonly string[],
  ): boolean {
    const positions = this.positionsOn(page);
    /** @param ids Lines of the page as it was. @returns The slots they are drawn in. */
    const slotsOf = (ids: readonly string[]) =>
      ids.flatMap((id) => this.drawnBy(page, id, positions).map((handle) => positions.get(handle)!));
    const hidden = new Set(hide);
    const staying = block.items
      .flatMap(({ source }) => source)
      .filter(({ ids }) => !ids.some((id) => hidden.has(id)))
      .map(({ ids, baseline }) => ({ baseline, end: Math.max(-1, ...slotsOf(ids)) + 1 }));
    let slot = Math.min(...slotsOf(hide));
    // Text that was only added follows the block it was added to.
    if (!Number.isFinite(slot)) slot = staying.length ? Math.max(...staying.map(({ end }) => end)) : positions.size;
    const inserted: number[] = [];
    for (const { all, baseline } of lines) {
      const above = staying.filter((line) => line.baseline > baseline + 1);
      slot = Math.max(slot, ...above.map(({ end }) => end));
      for (const [index, handle] of all.entries()) {
        // Slots only grow from line to line, so everything inserted so far lies before this one.
        if (this.pdfium.FPDFPage_InsertObjectAtIndex(page.page, handle, slot + inserted.length)) {
          inserted.push(handle);
          continue;
        }
        // PDFium has destroyed the object it refused.
        all.splice(index, 1);
        for (const done of inserted) this.pdfium.FPDFPage_RemoveObject(page.page, done);
        return false;
      }
    }
    return true;
  }

  /**
   * Measures words and spaces on scratch objects.
   * @param page The page with its prepared faces.
   * @param faces The face of every letter.
   * @param fonts Font handles owned by this write.
   * @returns The widths; each is measured once.
   */
  private blockMetrics(page: PageContext, faces: BlockFaces, fonts: Map<string, number>): TextMetrics {
    const known = new Map<string, number | null>();
    /** @param run A run in its final face. @returns Its advance, or null when it cannot be written. */
    const measure = (run: TextRun): number | null => {
      const key = faceKey(run) + run.text;
      let value = known.get(key);
      if (value === undefined) {
        const written = this.writeRun(page, run, fonts);
        if (written) this.pdfium.FPDFPageObj_Destroy(written.handle);
        known.set(key, (value = written?.advance ?? null));
      }
      return value;
    };
    return {
      split: (run) => faces.split(run),
      face: (run) => faces.resolve(run) ?? run,
      width: (run) => {
        const written = faces.resolve(run);
        const width = written && measure(written);
        return width && width + lettersOf(run.text).length * spacingAfter(run);
      },
      space: (run) => {
        const letter = faces.spaceProbe(run);
        const blank = faces.resolve(run);
        if (!letter || !blank) return 0;
        const pair = measure({ ...blank, text: `${letter} ${letter}` });
        const single = measure({ ...blank, text: letter });
        const space = pair === null || single === null ? 0 : pair - 2 * single;
        return space < MIN_SPACE_EM * run.fontSize ? 0 : space + spacingAfter(run);
      },
    };
  }

  /**
   * Creates one line's objects without adding them to the page.
   * @param page The page with its prepared faces.
   * @param line Where its pieces go, and how far its points are turned to the page's.
   * @param owned Font handles owned by this write, and the page's own objects for spaced letters.
   * @param staged Collects the line's text objects, and all its objects in drawing order.
   * @returns Whether every piece is ready.
   */
  private stageBlockLine(
    page: PageContext,
    line: PlacedLine & { readonly flow?: string; readonly angle: Rotation },
    { fonts, spaced }: { readonly fonts: Map<string, number>; readonly spaced: SpacedText },
    staged: { readonly id: string; readonly texts: number[]; readonly all: number[] },
  ): boolean {
    const { angle, flow, continuesWord, markerless, wrap } = line;
    let pen = 0;
    for (const piece of line.pieces) {
      const whole = piece.copyOf === undefined ? this.writeSpaced(page, piece.run, fonts, spaced) : null;
      for (const { run, spaceAfter, copyOf, x = pen } of whole ? [piece] : lettersApart(piece)) {
        const written: DetachedRun | null =
          whole ?? (copyOf === undefined ? this.writeRun(page, run, fonts) : this.copyBullet(page, run, copyOf, fonts));
        if (!written) return false;
        staged.texts.push(written.handle);
        staged.all.push(written.handle);
        const advance = written.advance + lettersOf(run.text).length * spacingAfter(run);
        pen = x + advance;
        const matrix = turned([...(written.matrix ?? [1, 0, 0, 1]), x, line.baseline], angle);
        const gap = spaceAfter ? RUN_WITH_TRAILING_SPACE : EXACT_RUN;
        const mark = { id: staged.id, order: staged.texts.length, gap, flow, continuesWord, markerless, wrap };
        if (!this.setMatrix(written.handle, matrix) || !this.marks.tag(page.doc, written.handle, mark)) return false;
        if (!run.underline) continue;
        const under = turned([1, 0, 0, 1, x, line.baseline], angle);
        if (!this.stageUnderline({ run, advance }, under, staged.all)) return false;
        if (!this.tagUnderline(page, staged.all.at(-1)!)) return false;
      }
    }
    return true;
  }

  /**
   * Writes a run with spaced letters as one object.
   * @param page The page with its prepared faces.
   * @param run The run in its final face.
   * @param fonts Font handles owned by this write.
   * @param spaced The page's own objects for spaced letters.
   * @returns The detached run and its advance without the spacing, or null when its letters are not spaced or the page
   * has no object that spaces them so.
   */
  private writeSpaced(
    page: PageContext,
    run: TextRun,
    fonts: Map<string, number>,
    spaced: SpacedText,
  ): DetachedRun | null {
    if (!run.letterSpacing || lettersOf(run.text).length < 2) return null;
    const plain = this.writeRun(page, run, fonts);
    if (!plain) return null;
    try {
      const font = this.pdfium.FPDFTextObj_GetFont(plain.handle);
      const object = spaced.take({ font, text: run.text, spacing: run.letterSpacing });
      if (!object) return null;
      const scale = run.fontSize / object.size;
      if (this.fillRun(object.handle, run)) return { ...plain, ...object, matrix: [scale, 0, 0, scale] };
      this.pdfium.FPDFPageObj_Destroy(object.handle);
      return null;
    } finally {
      this.pdfium.FPDFPageObj_Destroy(plain.handle);
    }
  }

  /**
   * Draws a list marker with its own font object, or else with the face resolved for it.
   * @param page The page.
   * @param run The marker in its resolved face.
   * @param sourceId The fragment holding it now.
   * @param fonts Font handles owned by this write.
   * @returns The detached run, or null when neither can draw it.
   */
  private copyBullet(page: PageContext, run: TextRun, sourceId: string, fonts: Map<string, number>) {
    // A symbol font's private character means nothing to any other face.
    return this.copyRun(page, run, sourceId) ?? (PRIVATE_USE.test(run.text) ? null : this.writeRun(page, run, fonts));
  }

  /**
   * Draws a run with the font object of text already on the page, such as a bullet from a symbol font. Refused unless
   * that font gives back the same characters at the same width.
   * @param page The page.
   * @param run The characters, with their size and colour.
   * @param sourceId The fragment holding them now.
   * @returns The detached object, its advance and the linear part of its matrix, or null on failure.
   */
  private copyRun(page: PageContext, run: TextRun, sourceId: string) {
    const source = this.objects.withTextPage(page.page, (textPage) =>
      page.ids.handlesOf(sourceId).find((handle) => this.objects.readText(textPage, handle).includes(run.text)),
    );
    if (!source) return null;
    const font = this.pdfium.FPDFTextObj_GetFont(source);
    const [a = 1, b = 0, c = 0, d = 1] = this.measure.matrixOf(source);
    const matrix = [a, b, c, d];
    const size = run.fontSize / (Math.hypot(c, d) || 1);
    const handle = this.pdfium.FPDFPageObj_CreateTextObj(page.doc, font, size);
    if (!handle) return null;
    let advance: number | null = null;
    try {
      const written = this.heap.withWideString(run.text, (ptr) => this.pdfium.FPDFText_SetText(handle, ptr));
      if (!written || !this.fillRun(handle, run) || !this.setMatrix(handle, [...matrix, 0, 0])) return null;
      this.pdfium.FPDFPage_InsertObject(page.page, handle);
      try {
        advance = this.objects.withTextPage(page.page, (textPage) => {
          if (this.objects.readText(textPage, handle).trim() !== run.text) return null;
          const copy = this.firstAdvance(textPage, handle);
          const original = this.firstAdvance(textPage, source);
          if (copy === null || original === null) return null;
          const same = original * (size / this.objects.fontSizeOf(source));
          return Math.abs(copy - same) <= SCALE_TOLERANCE * same ? copy : null;
        });
      } finally {
        this.pdfium.FPDFPage_RemoveObject(page.page, handle);
      }
      return advance === null ? null : { handle, advance, matrix };
    } finally {
      if (advance === null) this.pdfium.FPDFPageObj_Destroy(handle);
    }
  }

  /**
   * @param textPage The loaded text page.
   * @param object A text object on it.
   * @returns How far its first character moves the pen, or null when PDFium cannot tell.
   */
  private firstAdvance(textPage: number, object: number): number | null {
    const count = this.pdfium.FPDFText_CountChars(textPage);
    for (let index = 0; index < count; index++) {
      if (this.pdfium.FPDFText_GetTextObject(textPage, index) !== object) continue;
      return this.heap.withBuffer(RECT_BYTES, (ptr) => {
        if (!ptr || !this.pdfium.FPDFText_GetLooseCharBox(textPage, index, ptr)) return null;
        return this.heap.readRect(ptr).width;
      });
    }
    return null;
  }

  /**
   * Writes and measures a single run using the prepared face.
   * @param page The destination and its prepared fonts.
   * @param run The resolved text and style.
   * @param fonts Font handles owned by this write.
   * @returns The detached run and its measured advance, or null on failure.
   */
  private writeRun(page: PageContext, run: TextRun, fonts: Map<string, number>) {
    const handle = this.newRunObject(page, run, fonts);
    if (!handle) return null;
    let advance: number | null = null;
    try {
      const written = this.heap.withWideString(run.text, (ptr) => this.pdfium.FPDFText_SetText(handle, ptr));
      if (!written || !this.fillRun(handle, run)) return null;
      const font = this.pdfium.FPDFTextObj_GetFont(handle);
      const probe = run.font?.kind === "embedded" ? ([...run.text].find((char) => char.trim()) ?? " ") : "A";
      advance = this.measure.advanceOf({ doc: page.doc, font, size: run.fontSize }, run.text, probe);
      return advance === null ? null : { handle, advance };
    } finally {
      if (advance === null) this.pdfium.FPDFPageObj_Destroy(handle);
    }
  }

  /**
   * Creates a run object with a standard family or a static embedded font.
   * @param page The destination and prepared subsets.
   * @param run The text and style.
   * @param fonts Font handles owned by this addition.
   * @returns The new object handle, or zero on failure.
   */
  private newRunObject(page: PageContext, run: TextRun, fonts: Map<string, number>): number {
    if (run.font?.kind !== "embedded") {
      const family = run.font?.family ?? run.fontFamily ?? "Helvetica";
      const name = standardFontFor({ ...run, family: RUN_FAMILIES[family] });
      return this.pdfium.FPDFPageObj_NewTextObj(page.doc, name, run.fontSize);
    }
    const borrowed = page.borrowed?.get(fontRequestKey(run.font));
    if (borrowed) return this.pdfium.FPDFPageObj_CreateTextObj(page.doc, borrowed, run.fontSize);
    const key = subsetKey(run.font);
    let handle = fonts.get(key);
    if (!handle) {
      const subset = page.subsets?.get(key);
      if (!subset) return 0;
      handle = this.heap.withBuffer(subset.byteLength, (ptr) => {
        if (!ptr) return 0;
        this.pdfium.pdfium.HEAPU8.set(new Uint8Array(subset), ptr);
        return this.pdfium.FPDFText_LoadFont(page.doc, ptr, subset.byteLength, 2, true);
      });
      if (!handle) return 0;
      fonts.set(key, handle);
    }
    return this.pdfium.FPDFPageObj_CreateTextObj(page.doc, handle, run.fontSize);
  }

  /**
   * Applies the run's colour to a text or path object.
   * @param object The PDFium handle.
   * @param run The run whose colour to use.
   * @returns Whether the colour was set.
   */
  private fillRun(object: number, run: TextRun): boolean {
    const { r, g, b } = run.color;
    return this.pdfium.FPDFPageObj_SetFillColor(object, r, g, b, OPAQUE);
  }

  /**
   * Creates a filled rectangle in baseline coordinates.
   * @param written The run and its advance.
   * @param matrix The baseline transform.
   * @param staged Objects to insert or destroy together.
   * @returns Whether the underline is ready.
   */
  private stageUnderline(written: WrittenRun, matrix: number[], staged: number[]): boolean {
    const { run, advance } = written;
    const path = this.pdfium.FPDFPageObj_CreateNewRect(0, -run.fontSize * 0.13, advance, run.fontSize * 0.05);
    if (!path) return false;
    staged.push(path);
    return (
      this.pdfium.FPDFPath_SetDrawMode(path, WINDING_FILL, false) &&
      this.fillRun(path, run) &&
      this.setMatrix(path, matrix)
    );
  }

  /**
   * Identifies an underline staged by the run writer.
   * @param page The destination page.
   * @param handle The underline path.
   * @returns Whether the private marker was added.
   */
  private tagUnderline(page: PageContext, handle: number): boolean {
    return this.marks.tag(page.doc, handle, { id: "underline", gap: UNDERLINE });
  }

  /**
   * Reads an underline immediately following its text object.
   * @param page A loaded page.
   * @param index The index after the text.
   * @returns Its underline, if one was written by the run writer.
   */
  private underlineAt(page: number, index: number): LineMember | undefined {
    const handle = this.pdfium.FPDFPage_GetObject(page, index);
    // An underline is a path: the next letter's marks need not be read.
    if (!handle || this.pdfium.FPDFPageObj_GetType(handle) !== PATH_OBJECT) return undefined;
    if (this.marks.lineOf(handle)?.gap === UNDERLINE) return { index, handle };
  }

  /**
   * @param page The page.
   * @param id A line's id.
   * @param positions Where the page's objects are; the id must be on the page.
   * @returns The line's text objects and the underlines drawn with them.
   */
  private drawnBy(page: PageContext, id: string, positions: ReadonlyMap<number, number>): number[] {
    return page.ids.handlesOf(id).flatMap((handle) => {
      const underline = this.underlineAt(page.page, positions.get(handle)! + 1);
      return underline ? [handle, underline.handle] : [handle];
    });
  }

  /**
   * Finds every object's place in one pass, so callers do not search the page once per letter.
   * @param page The page.
   * @returns Each object's index on the page.
   */
  private positionsOn(page: PageContext): ReadonlyMap<number, number> {
    const positions = new Map<number, number>();
    const count = this.pdfium.FPDFPage_CountObjects(page.page);
    for (let index = 0; index < count; index++) positions.set(this.pdfium.FPDFPage_GetObject(page.page, index), index);
    return positions;
  }

  /**
   * Switches lines on and off (undo and redo).
   * @param page The page.
   * @param show Ids to switch on.
   * @param hide Ids to switch off.
   * @returns False if an id is not on this page.
   */
  show(page: PageContext, show: readonly string[], hide: readonly string[]): boolean {
    const positions = this.positionsOn(page);
    if (![...show, ...hide].every((id) => this.onPage(page, id, positions))) return false;
    for (const id of hide) for (const handle of this.drawnBy(page, id, positions)) this.switchOff(page.ids, handle);
    for (const id of show) for (const handle of this.drawnBy(page, id, positions)) this.switchOn(page.ids, handle);
    return true;
  }

  /**
   * Moves a line.
   * @param page The page.
   * @param id The line's id.
   * @param dx Distance along x, in points.
   * @param dy Distance along y, in points (positive is up).
   * @returns False if `id` is not on this page.
   */
  move(page: PageContext, id: string, dx: number, dy: number): boolean {
    const positions = this.positionsOn(page);
    if (!this.onPage(page, id, positions)) return false;
    for (const handle of this.drawnBy(page, id, positions)) {
      this.pdfium.FPDFPageObj_Transform(handle, 1, 0, 0, 1, dx, dy);
    }
    return true;
  }

  /**
   * Draws a line on its own, on a transparent background, tightly cropped to its bounds.
   * @param page The page.
   * @param id The line's id.
   * @param scale Device pixels per point.
   * @returns RGBA pixels, or `null` if `id` is not on this page.
   */
  render(page: PageContext, id: string, scale: number): BitmapPixels | null {
    if (!this.onPage(page, id)) return null;
    const handles = page.ids.handlesOf(id);
    if (handles.length === 1) return this.objects.render(page.doc, page.page, handles[0]!, scale);
    // A line of words: draw each word and lay the pictures out where the words are on the page.
    const words = handles.map((handle) => ({ handle, bounds: this.objects.boundsOf(handle) }));
    const area = unionOf(words.map(({ bounds }) => bounds));
    const width = Math.ceil(area.width * scale);
    const height = Math.ceil(area.height * scale);
    const line = { width, height, pixels: new Uint8ClampedArray(width * height * 4) };
    for (const { handle, bounds } of words) {
      if (!bounds.width || !bounds.height) continue;
      const drawn = this.objects.render(page.doc, page.page, handle, scale);
      if (!drawn) return null;
      const left = Math.round((bounds.x - area.x) * scale);
      const top = Math.round((area.y + area.height - bounds.y - bounds.height) * scale);
      copyInto(line, drawn, { left, top });
    }
    return line;
  }

  /**
   * Whether an id stands for objects on a page.
   * @param page The page.
   * @param id An id.
   * @param positions Where the page's objects are, when the caller already has them.
   * @returns True when the id is known and all its objects are on the page.
   */
  private onPage(page: PageContext, id: string, positions = this.positionsOn(page)): boolean {
    const handles = page.ids.handlesOf(id);
    return handles.length > 0 && handles.every((handle) => positions.has(handle));
  }

  /**
   * Switches an object off (not drawn, not saved) and parks it off the page. PDFium's text reader
   * still sees switched-off objects when it drops text drawn twice in the same place, so a
   * replacement identical to the original (an unchanged word, a line typed back as it was) would
   * otherwise vanish from search, selection and the line list.
   * @param ids The document's registry, which remembers where the object belongs.
   * @param handle The object.
   */
  private switchOff(ids: TextObjectIds, handle: number): void {
    if (this.pdfium.FPDFPageObj_GetType(handle) === PATH_OBJECT) {
      this.pdfium.FPDFPageObj_SetIsActive(handle, false);
      return;
    }
    if (!this.objects.isActiveText(handle)) return;
    const matrix = this.measure.matrixOf(handle);
    ids.park(handle, matrix);
    const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = matrix;
    this.setMatrix(handle, [a, b, c, d, e + PARKING_OFFSET, f + PARKING_OFFSET]);
    this.pdfium.FPDFPageObj_SetIsActive(handle, false);
  }

  /**
   * Switches an object back on, exactly where it was.
   * @param ids The document's registry.
   * @param handle The object.
   */
  private switchOn(ids: TextObjectIds, handle: number): void {
    const matrix = ids.unpark(handle);
    if (matrix) this.setMatrix(handle, matrix);
    this.pdfium.FPDFPageObj_SetIsActive(handle, true);
  }

  /**
   * Sets a page object's matrix.
   * @param handle The object.
   * @param matrix [a, b, c, d, e, f].
   * @returns Whether PDFium accepted the matrix.
   */
  private setMatrix(handle: number, matrix: readonly number[]): boolean {
    return this.heap.withBuffer(MATRIX_BYTES, (ptr) => {
      this.heap.writeFloats(ptr, matrix);
      return this.pdfium.FPDFPageObj_SetMatrix(handle, ptr);
    });
  }

  /**
   * Describes a line (one object, or a line of words) and registers its handles in the worker.
   * @param textPage The page's loaded text page.
   * @param context The document's id registry and font styles read so far.
   * @param id The line's id.
   * @param members Its objects in logical order.
   * @returns The line and each member's style.
   */
  private describeLine(
    textPage: number,
    context: DescribeContext,
    id: string,
    members: readonly RegionMember[],
  ): PageTextObject {
    const handles = members.map(({ handle }) => handle);
    const texts = members.map(({ handle, imported }) => imported?.text ?? this.objects.readText(textPage, handle));
    const { bounds, widths } = this.frameOf(textPage, context, members, texts);
    const objects = handles.map((handle, index) => this.objects.describe(handle, id, bounds, texts[index]!));
    const matrices = members.map(({ handle }) => this.measure.matrixOf(handle));
    const runs = members.map((member, index) => {
      const object = objects[index]!;
      const { mark, imported } = member;
      let text = object.text;
      if (mark && mark.gap >= 0 && members.length > 1) {
        text = text.trim() + (index < members.length - 1 ? " " : "");
      } else if (mark?.gap === RUN_WITH_TRAILING_SPACE) {
        text = text.trimEnd() + " ";
      } else if (!mark && imported && needsTextSpace(imported, members[index + 1]?.imported)) {
        text += " ";
      }
      return this.describeRun({ ...member, matrix: matrices[index]!, width: widths[index] }, object, text, context);
    });
    const { letters, space } = this.spacingOf(textPage, context, members, runs);
    // The block writer places words left to right at one scale, so it cannot redraw these.
    const lineWriterOnly =
      runs.some(({ text }) => RIGHT_TO_LEFT.test(text)) ||
      matrices.some(([a = 1, b = 0, , d = 1]) => {
        return a <= 0 || d <= 0 || Math.abs(b) > 0.001 * a || Math.abs(a - d) > SCALE_TOLERANCE * d;
      });
    const turn = quarterTurn(matrices[0]!);
    const { flow, continuesWord, markerless, wrap } = members[0]!.mark ?? {};
    return {
      ...objects[0]!,
      text: runs.map((run) => run.text).join(""),
      runs: runs.map((run) => {
        const letterSpacing = letters.get(spacingStyle(run));
        return letterSpacing ? { ...run, letterSpacing } : run;
      }),
      ...(space && { space }),
      ...(lineWriterOnly && { lineWriterOnly }),
      ...(turn && { turn }),
      ...(flow && { flow }),
      ...(continuesWord && { continuesWord }),
      ...(markerless && { markerless }),
      ...(wrap && { wrap }),
    };
  }

  /**
   * Reads how far apart a line's letters and words are.
   * @param textPage The page's loaded text page.
   * @param context The cache of the text page's letters.
   * @param members The line's objects in logical order.
   * @param runs What each of them says and looks like.
   * @returns How the line is set.
   */
  private spacingOf(
    textPage: number,
    context: DescribeContext,
    members: readonly RegionMember[],
    runs: readonly TextRun[],
  ): LineSpacing {
    context.letters ??= this.letterIndices(textPage);
    const line: SetLetter[] = [];
    for (const [index, { handle }] of members.entries()) {
      const run = runs[index]!;
      const [a = 1, b = 0] = this.measure.matrixOf(handle);
      const scale = Math.hypot(a, b) || 1;
      const face = { font: this.pdfium.FPDFTextObj_GetFont(handle), size: this.objects.fontSizeOf(handle) };
      const set = { style: spacingStyle(run), em: run.fontSize };
      const blankWidth = (this.letterWidth(context, face, " ") ?? 0) * scale;
      const leading = run.text.length - run.text.trimStart().length;
      const previous = line.at(-1);
      if (leading && previous) {
        line[line.length - 1] = { ...previous, blanks: previous.blanks + leading, blankWidth };
      }
      if (!run.text.trim()) continue;
      const trailing = run.text.length - run.text.trimEnd().length;
      const own = context.letters.get(handle) ?? [];
      // PDFium leaves some objects out of the text page.
      if (!own.length) line.push({ ...set, at: NaN, width: NaN, blanks: trailing, blankWidth });
      for (const [order, at] of own.entries()) {
        const origin = this.measure.charOrigin(textPage, at);
        const letter = String.fromCodePoint(this.pdfium.FPDFText_GetUnicode(textPage, at));
        line.push({
          ...set,
          at: origin ? (a * origin.x + b * origin.y) / scale : NaN,
          width: (this.letterWidth(context, face, letter) ?? NaN) * scale,
          blanks: order < own.length - 1 ? own[order + 1]! - at - 1 : trailing,
          blankWidth,
        });
      }
    }
    return lineSpacing(line);
  }

  /**
   * @param context The cache of widths.
   * @param face The font handle and size.
   * @param letter One character.
   * @returns How far it moves the pen in text space, or null when the font does not have it.
   */
  private letterWidth(
    { widths }: DescribeContext,
    { font, size }: Pick<FontFace, "font" | "size">,
    letter: string,
  ): number | null {
    const key = `${font} ${size} ${letter}`;
    let width = widths.get(key);
    if (width === undefined) widths.set(key, (width = this.measure.glyphWidth(font, size, letter)));
    return width;
  }

  /**
   * A line's box, narrowed along its writing direction to the letters when blanks start or end it.
   * @param textPage The page's loaded text page.
   * @param context The cache of the text page's letters.
   * @param members The line's objects in logical order.
   * @param texts Their texts.
   * @returns The box, all of it for a line of blanks only, and the width of each object whose blanks it leaves out.
   */
  private frameOf(
    textPage: number,
    context: DescribeContext,
    members: readonly RegionMember[],
    texts: readonly string[],
  ): { readonly bounds: PdfRect; readonly widths: readonly (number | undefined)[] } {
    const whole = members.map(({ handle }) => this.objects.boundsOf(handle));
    const full = unionOf(whole);
    // PDFium drops some blanks from the text, such as those that end a string, but keeps them in the box.
    const hidden = members.map(({ imported }, index) => {
      // shortcut: only upright lines are checked; a turned line shows such a blank only if its text has it.
      if (imported?.angle !== 0) return { start: false, end: false };
      const { x, width } = whole[index]!;
      return {
        start: x === full.x && x < imported.start - EDGE_SLACK,
        end: x + width === full.x + full.width && x + width > imported.end - EDGE_SLACK,
      };
    });
    const joined = texts.join("");
    const blanks = hidden.some(({ start, end }) => start || end) || LEADING_BLANK.test(joined);
    if (!blanks && !TRAILING_BLANK.test(joined)) return { bounds: full, widths: [] };
    const [a = 1, b = 0] = this.measure.matrixOf(members[0]!.handle);
    const level = 0.001 * Math.hypot(a, b);
    const widths: (number | undefined)[] = [];
    const lettered = texts.map((text) => !!text && !ONLY_BLANKS.test(text));
    const [head, tail] = [lettered.indexOf(true), lettered.lastIndexOf(true)];
    const boxes = members.flatMap(({ handle }, index) => {
      const text = texts[index]!;
      if (!lettered[index]) return [];
      // Blanks that part two objects of the line belong to it; only those at its two ends are left out.
      const start = hidden[index]!.start || (index === head && LEADING_BLANK.test(text));
      const end = hidden[index]!.end || (index === tail && TRAILING_BLANK.test(text));
      if (!start && !end) return [whole[index]!];
      context.letters ??= this.letterIndices(textPage);
      const own = context.letters.get(handle)?.map((at) => this.charBox(textPage, at));
      // An object PDFium left out of the text page keeps its whole box.
      if (!own?.length) return [whole[index]!];
      const letters = unionOf(own);
      const box = whole[index]!;
      // shortcut: a line at a slant keeps the width of the whole object, blanks and all.
      if (Math.abs(b) <= level) {
        const left = start && a > 0 ? letters.x : box.x;
        widths[index] = (end && a > 0 ? letters.x + letters.width : box.x + box.width) - left;
      } else if (Math.abs(a) <= level) widths[index] = letters.height;
      return own;
    });
    if (!boxes.length) return { bounds: full, widths: [] };
    const letters = unionOf(boxes);
    const bounds = {
      ...letters,
      ...(Math.abs(b) <= level && { y: full.y, height: full.height }),
      ...(Math.abs(a) <= level && { x: full.x, width: full.width }),
    };
    return { bounds, widths };
  }

  /**
   * @param textPage The loaded PDFium text page.
   * @returns The native indices of each object's characters that are not blanks.
   */
  private letterIndices(textPage: number): Map<number, number[]> {
    const letters = new Map<number, number[]>();
    const count = this.pdfium.FPDFText_CountChars(textPage);
    for (let index = 0; index < count; index++) {
      const unicode = this.pdfium.FPDFText_GetUnicode(textPage, index);
      if (unicode <= 0 || unicode > 0x10ffff || BLANK.test(String.fromCodePoint(unicode))) continue;
      const handle = this.pdfium.FPDFText_GetTextObject(textPage, index);
      const indices = letters.get(handle);
      if (indices) indices.push(index);
      else letters.set(handle, [index]);
    }
    return letters;
  }

  /**
   * @param textPage The loaded PDFium text page.
   * @param index A native character index.
   * @returns The box of the character's ink in PDF space.
   */
  private charBox(textPage: number, index: number): PdfRect {
    return this.heap.withBuffer(4 * DOUBLE_BYTES, (ptr) => {
      const slot = (n: number) => ptr + n * DOUBLE_BYTES;
      this.pdfium.FPDFText_GetCharBox(textPage, index, slot(0), slot(1), slot(2), slot(3));
      // FPDFText_GetCharBox writes left, right, bottom, top.
      const [left, right, bottom, top] = [0, 1, 2, 3].map((n) => this.pdfium.pdfium.getValue(slot(n), "double")) as [
        number,
        number,
        number,
        number,
      ];
      return { x: left, y: bottom, width: right - left, height: top - bottom };
    });
  }

  /**
   * Resolves a member's text style to a document font reference.
   * @param member The page object, its index and its matrix.
   * @param object Its extracted size and colour.
   * @param text The member's logical text.
   * @param context The document font ids and current style cache.
   * @returns A styled run containing no PDFium handles.
   */
  private describeRun(
    member: RegionMember & { readonly matrix: readonly number[]; readonly width?: number },
    object: PageTextObject,
    text: string,
    context: PageContext & { fonts: Map<number, FontStyle> },
  ): TextRun {
    const { ids, fonts } = context;
    const handle = this.pdfium.FPDFTextObj_GetFont(member.handle);
    const name = withoutSubsetTag(this.objects.fontName(handle));
    const style = fonts.get(handle) ?? this.pageFontStyle(handle, this.fontData(handle));
    fonts.set(handle, style);
    const { family, bold, italic } = style;
    const documentFontId = ids.fontId(handle, member.handle);
    const { matrix } = member;
    return {
      text,
      font: {
        kind: "embedded",
        fontId: `document:${documentFontId}`,
        name,
        documentFontId,
        weight: bold ? 700 : 400,
        italic,
      },
      fontFamily: family === "serif" ? "Times" : family === "mono" ? "Courier" : "Helvetica",
      fontSize: object.fontSize,
      color: object.color,
      bold,
      italic,
      underline: Boolean(this.underlineAt(context.page, member.index + 1)),
      originalWidth:
        member.width ?? this.measure.lengthAlongBaseline(member.handle) * Math.hypot(...matrix.slice(0, 2)),
      baseline: { x: matrix[4] ?? 0, y: matrix[5] ?? 0 },
      ...(member.imported?.textStart && { textStart: member.imported.textStart }),
    };
  }
}

/**
 * @param run A run read from the page.
 * @returns A key equal for runs in the same face and size, even when every object has a font object of its own.
 */
function spacingStyle({ font, fontSize, bold, italic }: TextRun): string {
  return JSON.stringify([font?.kind === "embedded" && font.name, fontSize, bold, italic]);
}

/**
 * @param run A run.
 * @returns How much further than its font it moves the pen after each letter, in points.
 */
function spacingAfter({ letterSpacing = 0, fontSize }: TextRun): number {
  return letterSpacing * fontSize;
}

/** A piece to write; one without an `x` goes where the pen is. */
type LetterPiece = Omit<PlacedPiece, "x"> & { readonly x?: number };

/**
 * Cuts text whose letters are spaced into letters, because PDFium cannot space those of one object.
 * @param piece What to write.
 * @returns It, or its letters with the blanks after them.
 */
function lettersApart(piece: PlacedPiece): LetterPiece[] {
  if (!piece.run.letterSpacing || piece.copyOf !== undefined) return [piece];
  const letters: string[] = [];
  for (const letter of lettersOf(piece.run.text)) {
    if (letter.trim() || !letters.length) letters.push(letter);
    else letters[letters.length - 1] += letter;
  }
  return letters.map((text, index) => ({
    run: { ...piece.run, text },
    spaceAfter: index === letters.length - 1 ? piece.spaceAfter : /\s$/.test(text),
    ...(index === 0 && { x: piece.x }),
  }));
}

/** What describing the lines of one loaded text page shares. */
interface DescribeContext extends PageContext {
  readonly fonts: Map<number, FontStyle>;
  /** Read on the first line that needs it. */
  letters?: Map<number, number[]>;
  /** The widths of letters measured so far, by font, size and letter. */
  readonly widths: Map<string, number | null>;
}

interface EditStageContext {
  readonly page: PageContext;
  readonly plan: LineEditPlan;
  readonly fonts: Map<string, number>;
  readonly spaced: SpacedText;
  readonly layout: EditLayout;
}

/**
 * Assigns drawing slots between unchanged anchors and matches reordered runs by identity.
 * @param original The extracted runs.
 * @param requested The requested runs.
 * @returns The source slot and retention decision for each requested run.
 */
function matchRuns(original: readonly TextRun[], requested: readonly TextRun[]): LineEditPlan["slots"] {
  /** @param a The original run. @param b The requested run. @returns Whether both runs match exactly. */
  const same = (a: TextRun, b: TextRun) => a.text === b.text && sameRunStyle(a, b);
  const count = Array.from({ length: original.length + 1 }, () => new Uint16Array(requested.length + 1));
  for (let i = original.length - 1; i >= 0; i--) {
    for (let j = requested.length - 1; j >= 0; j--) {
      count[i]![j] = same(original[i]!, requested[j]!)
        ? count[i + 1]![j + 1]! + 1
        : Math.max(count[i + 1]![j]!, count[i]![j + 1]!);
    }
  }
  const slots: RunSlot[] = requested.map(() => ({}));
  const used = new Set<number>();
  let source = 0;
  let target = 0;
  for (let i = 0, j = 0; i < original.length && j < requested.length;) {
    if (same(original[i]!, requested[j]!)) {
      for (let k = 0; k < Math.min(i - source, j - target); k++) slots[target + k]!.source = source + k;
      slots[j] = { source: i, retained: i };
      used.add(i);
      source = ++i;
      target = ++j;
    } else if (count[i + 1]![j]! >= count[i]![j + 1]!) i++;
    else j++;
  }
  for (let k = 0; k < Math.min(original.length - source, requested.length - target); k++) {
    slots[target + k]!.source = source + k;
  }
  for (const [index, slot] of slots.entries()) {
    if (slot.retained !== undefined) continue;
    const match = original.findIndex((run, i) => !used.has(i) && same(run, requested[index]!));
    if (match === -1) continue;
    slot.retained = match;
    used.add(match);
  }
  return slots;
}

/**
 * @param matrix A text object's matrix.
 * @returns How far it is turned counterclockwise when that is a whole number of quarters, otherwise nothing.
 */
function quarterTurn([a = 1, b = 0]: readonly number[]): 90 | 180 | 270 | undefined {
  const quarters = (Math.atan2(b, a) * 2) / Math.PI;
  // shortcut: a line at a slant is edited flat; give the editor its exact angle if that matters.
  if (Math.abs(quarters - Math.round(quarters)) > 0.001) return undefined;
  return ([undefined, 90, 180, 270] as const)[(Math.round(quarters) + 4) % 4];
}

/**
 * @param matrix A matrix.
 * @param angle A turn about the origin, counterclockwise.
 * @returns The matrix followed by the turn.
 */
function turned(matrix: readonly number[], angle: Rotation): number[] {
  const [cos, sin] = ({ 0: [1, 0], 90: [0, 1], 180: [-1, 0], 270: [0, -1] } as const)[angle];
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = matrix;
  return [
    a * cos - b * sin,
    a * sin + b * cos,
    c * cos - d * sin,
    c * sin + d * cos,
    e * cos - f * sin,
    e * sin + f * cos,
  ];
}

/**
 * @param line A line as read from the page.
 * @param walls The page's walls.
 * @returns The line with the walls next to it.
 */
function withWalls(line: PageTextObject, walls: PageWalls): PageTextObject {
  const around = wallsAround(line.bounds, line.fontSize, walls);
  return around ? { ...line, walls: around } : line;
}

/**
 * Whether a point is on (or within `HIT_TOLERANCE` of) a box.
 * @param bounds A box in PDF space.
 * @param point A point in PDF space.
 * @returns True on a hit.
 */
function hits(bounds: PdfRect, point: PdfPoint): boolean {
  return (
    point.x >= bounds.x - HIT_TOLERANCE &&
    point.x <= bounds.x + bounds.width + HIT_TOLERANCE &&
    point.y >= bounds.y - HIT_TOLERANCE &&
    point.y <= bounds.y + bounds.height + HIT_TOLERANCE
  );
}

/**
 * The smallest box around some boxes.
 * @param boxes At least one box.
 * @returns Their union.
 */
function unionOf(boxes: readonly PdfRect[]): PdfRect {
  const left = Math.min(...boxes.map((box) => box.x));
  const bottom = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const top = Math.max(...boxes.map((box) => box.y + box.height));
  return { x: left, y: bottom, width: right - left, height: top - bottom };
}

/**
 * Copies a picture into a larger one, skipping clear pixels and anything that falls outside.
 * @param target The larger picture.
 * @param source The picture to copy.
 * @param at Where the source's top-left corner goes, in the target's pixels.
 */
function copyInto(
  target: BitmapPixels,
  source: BitmapPixels,
  at: { readonly left: number; readonly top: number },
): void {
  for (let y = 0; y < source.height; y++) {
    const row = at.top + y;
    if (row < 0 || row >= target.height) continue;
    for (let x = 0; x < source.width; x++) {
      const column = at.left + x;
      const from = (y * source.width + x) * 4;
      if (column < 0 || column >= target.width || source.pixels[from + 3] === 0) continue;
      target.pixels.set(source.pixels.subarray(from, from + 4), (row * target.width + column) * 4);
    }
  }
}
