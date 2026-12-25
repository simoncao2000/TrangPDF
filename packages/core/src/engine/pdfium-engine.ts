/**
 * PDFium, wrapped. The only file that calls the PDFium C API. It runs anywhere WebAssembly does
 * (the worker in the app, Node in tests) and returns plain pixels, never DOM objects.
 */
import type { EditableBlock, ItemFit } from "../page-text/block-layout";
import { blockWords, lettersOf } from "../page-text/wrap-text";
import { BlockFaces } from "./block-faces";
import type { WrappedPdfiumModule } from "@embedpdf/pdfium";
import { loadPdfium } from "./pdfium-loader";
import type { BookmarkTarget } from "./trim-bookmarks";
import { trimCopy } from "./trim-copy";
import {
  err,
  ok,
  type PageSize,
  type PdfPoint,
  type PdfRect,
  type Result,
  type TextRunFontCheck,
} from "@pdf-editor/shared";
import type { Annotation, EditableAnnotation } from "../annotations/annotation";
import type { CommentReply } from "../annotations/comment";
import type { FormField } from "../forms/form-field";
import type { PageFont, PageTextObject, TextRun, TextMatch, TextSelection } from "../page-text/page-text";
import { PageAnnotations } from "./pdfium-annotations";
import { PdfiumForms, type FormEnvironment, type FormFieldWriteError } from "./pdfium-forms";
import {
  fontRequestKey,
  PageTextObjects,
  RIGHT_TO_LEFT,
  subsetKey,
  TextObjectIds,
  type HeldLineEdit,
  type LineEditPlan,
  type PageContext,
} from "./pdfium-page-text";
import { subsetFont } from "./font-subset";
import { missingFontCharacter, validFontBytes } from "../page-text/sfnt";
import { PageText } from "./pdfium-text";
import type {
  AssembleOptions,
  AssemblePart,
  BlockChange,
  DocId,
  EngineErrorCode,
  EngineResult,
  PageAddress,
  PageGeometry,
  Rotation,
} from "./protocol";

/** FPDF_GetLastError code for a missing or wrong password. Every other failure is treated as damage. */
const PDFIUM_ERROR_PASSWORD = 4;
/** FPDFBitmap_BGRA. With FPDF_REVERSE_BYTE_ORDER the buffer comes out in RGBA order. */
const BITMAP_FORMAT_BGRA = 4;
const RENDER_FLAGS = 0x01 /* FPDF_ANNOT */ | 0x10; /* FPDF_REVERSE_BYTE_ORDER */
const WHITE = 0xffffffff;
const BYTES_PER_PIXEL = 4;
const FLOAT_BYTES = 4;

/** A bitmap's size in device pixels. */
export interface PixelSize {
  readonly width: number;
  readonly height: number;
}

/** Raw RGBA pixels of one rendered page. */
export interface PagePixels {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray<ArrayBuffer>;
}

interface OpenDoc {
  readonly handle: number;
  readonly form: FormEnvironment;
  /** PDFium reads the file lazily from this buffer, so it lives until the document closes. */
  readonly bufferPtr: number;
  /** Password the document was opened with, needed to open it a second time when saving. */
  readonly password: string;
  /**
   * Pages kept loaded because their text was edited: switched-off text objects live only in a
   * loaded page, so it must not be closed until the document is. Page index → page handle.
   */
  readonly held: Map<number, number>;
  /** Indices of held pages whose objects were changed; the others keep their original content when saved. */
  readonly edited: Set<number>;
  /** Ids of the text objects on held pages. */
  readonly textIds: TextObjectIds;
  readonly textEdits: Map<string, { pageIndex: number; edit: HeldLineEdit; applied: boolean }>;
  readonly blockEdits: Map<string, BlockChange>;
}

interface EditFonts {
  readonly borrowed: Map<string, number>;
  readonly sources: Map<string, { bytes: ArrayBuffer; text: string; weight: number }>;
}

/** Where faces are chosen, and what the choices collect. */
interface FaceContext {
  readonly at: PageAddress;
  readonly page: PageContext;
  readonly fonts: EditFonts;
  readonly faces: BlockFaces;
}

/** A run in the face that writes it. */
interface FaceChoice extends TextRunFontCheck {
  readonly run: TextRun;
  /** The document's own font object. */
  readonly borrowed?: number;
  /** The face stands in for one that lacks a letter. */
  readonly standIn: boolean;
}

const QUARTER_TURN = 90;
/** FLAT_NORMALDISPLAY: flatten annotations as they show on screen (hidden and no-view ones are left out). */
const FLATTEN_AS_SHOWN = 0;
/** A link to a page of the same document. */
const ACTION_GOTO = 1;
/** Box types for EPDF_GetPageBoxByIndex. */
const BOX_MEDIA = 0;
const BOX_CROP = 1;
/** Fallback page size (US Letter, points) if a page reports no box at all. */
const LETTER_WIDTH = 612;
const LETTER_HEIGHT = 792;
const INT_BYTES = 4;

export type OpenFailure = Extract<EngineErrorCode, "password-required" | "wrong-password" | "damaged">;

export class PdfiumEngine {
  private readonly docs = new Map<DocId, OpenDoc>();
  private nextDocNumber = 1;
  private readonly pdfium: WrappedPdfiumModule;
  private readonly annotations: PageAnnotations;
  private readonly forms: PdfiumForms;
  private readonly text: PageText;
  private readonly textObjects: PageTextObjects;

  private readonly fontBytes = new Map<string, ArrayBuffer>();
  private readonly documentFonts = new Map<DocId, Set<string>>();

  /**
   * Registers a transferred font for an open document.
   * @param docId The document using the font.
   * @param fontId The stable font identifier.
   * @param bytes The original TrueType bytes.
   * @returns Whether registration succeeded.
   */
  registerTextFont(
    docId: DocId,
    fontId: string,
    bytes?: ArrayBuffer,
  ): Result<null, "unknown-document" | "text-edit-failed"> {
    if (!this.docs.has(docId)) return err("unknown-document");
    if (!this.fontBytes.has(fontId)) {
      if (!bytes || !validFontBytes(bytes)) return err("text-edit-failed");
      this.fontBytes.set(fontId, bytes);
    }
    const fonts = this.documentFonts.get(docId) ?? new Set<string>();
    fonts.add(fontId);
    this.documentFonts.set(docId, fonts);
    return ok(null);
  }

  /**
   * Releases a font registration while leaving existing PDF objects intact.
   * @param id The registered font id.
   * @returns Nothing.
   */
  releaseFont(id: string): void {
    this.fontBytes.delete(id);
    for (const fonts of this.documentFonts.values()) fonts.delete(id);
  }

  /**
   * Use `PdfiumEngine.create()`.
   * @param pdfium An initialised PDFium module.
   */
  private constructor(pdfium: WrappedPdfiumModule) {
    this.pdfium = pdfium;
    this.annotations = new PageAnnotations(pdfium);
    this.forms = new PdfiumForms(pdfium);
    this.text = new PageText(pdfium);
    this.textObjects = new PageTextObjects(pdfium);
  }

  /**
   * Starts PDFium from its WebAssembly binary.
   * @param wasm The URL or binary of `pdfium.wasm`, matching the installed `@embedpdf/pdfium` version.
   * @returns A ready engine.
   */
  static async create(wasm: string | ArrayBuffer): Promise<PdfiumEngine> {
    const pdfium = await loadPdfium(wasm);
    pdfium.PDFiumExt_Init();
    return new PdfiumEngine(pdfium);
  }

  /**
   * Parses a PDF held in memory.
   * @param bytes The whole file.
   * @param password The user password, if the file is encrypted.
   * @returns The new document's id and each page's geometry, or why it could not be opened.
   */
  open(bytes: ArrayBuffer, password?: string): Result<{ docId: DocId; pages: PageGeometry[] }, OpenFailure> {
    const loaded = this.loadCopy(bytes, password ?? "");
    if (!loaded) {
      if (this.pdfium.FPDF_GetLastError() === PDFIUM_ERROR_PASSWORD)
        return err(password ? "wrong-password" : "password-required");
      return err("damaged");
    }
    const { handle, bufferPtr } = loaded;
    const form = this.forms.open(handle);
    if (!form) {
      this.pdfium.FPDF_CloseDocument(handle);
      this.pdfium.pdfium.wasmExports.free(bufferPtr);
      return err("damaged");
    }
    const docId = `doc-${this.nextDocNumber++}`;
    this.docs.set(docId, {
      handle,
      form,
      bufferPtr,
      password: password ?? "",
      held: new Map(),
      edited: new Set(),
      textIds: new TextObjectIds(),
      textEdits: new Map(),
      blockEdits: new Map(),
    });
    return ok({ docId, pages: this.readPageGeometry(handle) });
  }

  /**
   * Closes a document and frees its memory. Unknown ids are ignored.
   * @param docId The document to close.
   */
  close(docId: DocId): void {
    const doc = this.docs.get(docId);
    if (!doc) return;
    for (const { edit, applied } of doc.textEdits.values()) this.textObjects.dropEdit(doc.textIds, edit, applied);
    doc.textIds.clearFontIds();
    for (const page of doc.held.values()) this.closePage(page, doc.form);
    this.forms.close(doc.form);
    this.pdfium.FPDF_CloseDocument(doc.handle);
    this.pdfium.pdfium.wasmExports.free(doc.bufferPtr);
    this.docs.delete(docId);
    const fonts = this.documentFonts.get(docId);
    this.documentFonts.delete(docId);
    for (const id of fonts ?? []) {
      if (![...this.documentFonts.values()].some((registered) => registered.has(id))) this.releaseFont(id);
    }
  }

  /**
   * Draws one page into an RGBA buffer, stretched to exactly `size` pixels on white.
   * @param at An open document's page.
   * @param size Output width and height in device pixels.
   * @param rotation Extra clockwise rotation on top of the page's own (the user's Rotate command).
   * @param hideEditable Leave out the annotations the editor draws itself (the annotation layer
   *   draws them on top); annotations from other apps are still drawn.
   * @returns The pixels, or `unknown-document` if the page is not open.
   */
  renderPage(
    at: PageAddress,
    size: PixelSize,
    rotation: Rotation = 0,
    hideEditable = false,
  ): Result<PagePixels, "unknown-document"> {
    const opened = this.openPage(at);
    if (!opened) return err("unknown-document");
    const { page, form } = opened;
    const { width, height } = size;
    const quarterTurns = rotation / QUARTER_TURN;
    const bitmap = this.pdfium.FPDFBitmap_CreateEx(width, height, BITMAP_FORMAT_BGRA, 0, 0);
    const showEditable = hideEditable ? this.annotations.hideEditable(page) : undefined;
    try {
      this.pdfium.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, WHITE);
      this.pdfium.FPDF_RenderPageBitmap(bitmap, page, 0, 0, width, height, quarterTurns, RENDER_FLAGS);
      this.forms.draw(page, form, { bitmap, width, height, quarterTurns, flags: RENDER_FLAGS });
      const start = this.pdfium.FPDFBitmap_GetBuffer(bitmap);
      const length = width * height * BYTES_PER_PIXEL;
      const pixels = new Uint8ClampedArray(this.pdfium.pdfium.HEAPU8.buffer, start, length).slice();
      return ok({ width, height, pixels });
    } finally {
      showEditable?.();
      this.pdfium.FPDFBitmap_Destroy(bitmap);
      opened.release();
    }
  }

  /**
   * Lists a page's visible annotations.
   * @param at An open document's page.
   * @param plainOnly Whether to skip rich comment decoding.
   * @returns The annotations in drawing order.
   */
  getAnnotations(at: PageAddress, plainOnly = false): Result<Annotation[], "unknown-document"> {
    return this.withPage(at, (page) => ok(this.annotations.list(page, plainOnly)));
  }

  /**
   * Lists an open page's form widgets.
   * @param at An open document's page.
   * @returns The widgets in page order, or an error if the page or a widget could not be read.
   */
  getFormFields(at: PageAddress): Result<FormField[], "unknown-document" | "engine-failed"> {
    const doc = this.docs.get(at.docId);
    if (!doc) return err("unknown-document");
    return this.withPage(at, (page) => this.forms.list(page, doc.form));
  }

  /**
   * Sets an open page's form field through its widget.
   * @param at An open document's page.
   * @param id The widget id.
   * @param value The new field value.
   * @returns Null on success, or an error if the page or widget is unavailable or the write fails.
   */
  setFormField(at: PageAddress, id: string, value: string): Result<null, "unknown-document" | FormFieldWriteError> {
    const doc = this.docs.get(at.docId);
    if (!doc) return err("unknown-document");
    return this.withPage(at, (page) => this.forms.setValue(page, doc.form, id, value));
  }

  /**
   * Creates or updates an annotation the editor draws itself.
   * @param at An open document's page.
   * @param annotation The annotation; its id decides whether it is new.
   * @param editComment Whether to replace the stored comment on an existing annotation.
   * @returns The annotation as stored (PDFium may grow the box to fit line widths).
   */
  putAnnotation(
    at: PageAddress,
    annotation: EditableAnnotation,
    editComment = false,
  ): Result<Annotation, "unknown-document" | "annotation-failed" | "rich-comment-too-large"> {
    const doc = this.docs.get(at.docId)?.handle ?? 0;
    return this.withPage(at, (page) => this.annotations.put(doc, page, annotation, editComment));
  }

  /**
   * Moves an annotation to another page, which may belong to another document. Nothing changes when it fails.
   * @param at The page it is on.
   * @param ids Its id there, then its replies' ids. `restoreAnnotation` brings each one back.
   * @param to The page it goes to.
   * @param annotation The annotation as it lands, with a fresh id (its replies too).
   * @returns Null on success, or why it could not be moved.
   */
  moveAnnotation(
    at: PageAddress,
    ids: readonly string[],
    to: PageAddress,
    annotation: EditableAnnotation,
  ): Result<null, "unknown-document" | "unknown-annotation" | "annotation-failed" | "rich-comment-too-large"> {
    const [fromDoc, doc] = [this.docs.get(at.docId)?.handle ?? 0, this.docs.get(to.docId)?.handle ?? 0];
    return this.withPage(at, (fromPage) =>
      this.withPage(to, (page) =>
        this.annotations.move({ doc: fromDoc, page: fromPage, ids }, { doc, page }, annotation),
      ),
    );
  }

  /**
   * Draws an image annotation's picture on its own, for the annotation layer.
   * @param at An open document's page.
   * @param id The annotation's id.
   * @param size The size to draw it at, in pixels.
   * @returns Transparent RGBA pixels, or `unknown-annotation` if the page has no such image.
   */
  renderAnnotationImage(
    at: PageAddress,
    id: string,
    size: PageSize,
  ): Result<PagePixels, "unknown-document" | "unknown-annotation"> {
    const doc = this.docs.get(at.docId)?.handle ?? 0;
    return this.withPage(at, (page) => {
      const drawn = this.annotations.renderImage({ doc, page }, id, size);
      return drawn ? ok(drawn) : err("unknown-annotation");
    });
  }

  /**
   * Removes an annotation, in a way `restoreAnnotation` can undo.
   * @param at An open document's page.
   * @param id The annotation's id.
   * @returns `unknown-annotation` if the page has no annotation with that id.
   */
  removeAnnotation(at: PageAddress, id: string): Result<null, "unknown-document" | "unknown-annotation"> {
    return this.withPage(at, (page) => (this.annotations.remove(page, id) ? ok(null) : err("unknown-annotation")));
  }

  /**
   * Creates or updates a reply to an annotation (removing and restoring replies works like
   * annotations: `removeAnnotation` and `restoreAnnotation` with the reply's id).
   * @param at An open document's page.
   * @param parentId The annotation it answers.
   * @param reply The reply.
   * @returns `unknown-annotation` if the page has no annotation `parentId`.
   */
  putReply(
    at: PageAddress,
    parentId: string,
    reply: CommentReply,
  ): Result<null, "unknown-document" | "unknown-annotation" | "rich-comment-too-large"> {
    return this.withPage(at, (page) => this.annotations.putReply(page, parentId, reply));
  }

  /**
   * Brings back a removed annotation.
   * @param at An open document's page.
   * @param id The annotation's id.
   * @returns `unknown-annotation` if the page has no annotation with that id.
   */
  restoreAnnotation(at: PageAddress, id: string): Result<null, "unknown-document" | "unknown-annotation"> {
    return this.withPage(at, (page) => (this.annotations.restore(page, id) ? ok(null) : err("unknown-annotation")));
  }

  /**
   * The text between two points, one rectangle per line.
   * @param at An open document's page.
   * @param from Where the selection started, in PDF space.
   * @param to Where it ends, in PDF space.
   * @returns The line rectangles; empty when a point misses the text.
   */
  getTextRects(at: PageAddress, from: PdfPoint, to: PdfPoint): Result<PdfRect[], "unknown-document"> {
    return this.withPage(at, (page) => ok(this.text.rectsBetween(page, from, to)));
  }

  /**
   * The text between two points, as a reader selects it.
   * @param at An open document's page.
   * @param from Where the selection started, in PDF space.
   * @param to Where it ends, in PDF space.
   * @returns Its line rectangles and its characters; empty when a point misses the text.
   */
  getTextSelection(at: PageAddress, from: PdfPoint, to: PdfPoint): Result<TextSelection, "unknown-document"> {
    return this.withPage(at, (page) => ok(this.text.selectionBetween(page, from, to)));
  }

  /**
   * Finds a query on some pages of a document, ignoring case.
   * @param docId An open document.
   * @param pageIndexes The pages to search, in the order to search them.
   * @param query The text to find; blank finds nothing.
   * @param limit Stop after this many matches.
   * @returns The matches, page by page.
   */
  findText(
    docId: DocId,
    pageIndexes: readonly number[],
    query: string,
    limit: number,
  ): Result<TextMatch[], "unknown-document"> {
    if (!this.docs.has(docId)) return err("unknown-document");
    if (!query.trim()) return ok([]);
    const matches: TextMatch[] = [];
    for (const pageIndex of pageIndexes) {
      if (matches.length >= limit) break;
      const found = this.withPage({ docId, pageIndex }, (page) =>
        ok(this.text.find(page, pageIndex, query, limit - matches.length)),
      );
      if (found.ok) matches.push(...found.value);
    }
    return ok(matches);
  }

  /**
   * The line of page text under a point.
   * @param at An open document's page.
   * @param point A point in PDF space.
   * @returns The line, or `null` when there is no text there.
   */
  getTextObjectAt(at: PageAddress, point: PdfPoint): Result<PageTextObject | null, "unknown-document"> {
    return this.withHeldPage(at, (page) => ok(this.textObjects.objectAt(page, point)));
  }

  /**
   * Every visible line of page text.
   * @param at An open document's page.
   * @returns The lines in drawing order.
   */
  getTextObjects(at: PageAddress): Result<PageTextObject[], "unknown-document"> {
    return this.withHeldPage(at, (page) => ok(this.textObjects.list(page)));
  }

  /**
   * Lists font programs used by text on the requested page.
   * @param at An open document's page.
   * @returns The page's font choices.
   */
  getPageFonts(at: PageAddress): Result<PageFont[], "unknown-document"> {
    return this.withHeldPage(at, (page) => ok(this.textObjects.listFonts(page)));
  }

  /**
   * Checks whether a draft run can use the requested document font.
   * @param at The target page.
   * @param run The draft and its style.
   * @param includeFallback Whether to also probe the standard face for fallback coverage.
   * @returns The first missing character if the font cannot encode the run.
   */
  checkPageTextFont(
    at: PageAddress,
    run: TextRun,
    includeFallback = false,
  ): Result<EngineResult<"checkPageTextFont">, "unknown-document"> {
    return this.withHeldPage(at, (page) => {
      const { font, missingCharacter, fallbackFamily } = this.textObjects.checkDocumentFont(page, run);
      const standard = {
        ...run,
        fontFamily: fallbackFamily ?? run.fontFamily,
        font: run.font?.kind === "standard" ? run.font : undefined,
      };
      const needsFallback = includeFallback && !font && !this.textObjects.standardSupports(page, standard);
      return ok({ ...(missingCharacter && { missingCharacter }), ...(needsFallback && { needsFallback: true }) });
    });
  }

  /**
   * Stages and commits one rich line edit, retaining exactly the detached PDF objects.
   * @param at The target page.
   * @param id The current line id.
   * @param editId The history key.
   * @param runs The replacement runs.
   * @returns Any missing glyph from the requested document face, or an engine error.
   */
  async editPageText(
    at: PageAddress,
    id: string,
    editId: string,
    runs: readonly TextRun[],
  ): Promise<Result<TextRunFontCheck, "unknown-document" | "text-edit-failed">> {
    const doc = this.docs.get(at.docId);
    if (!doc) return err("unknown-document");
    if (doc.textEdits.has(editId)) return err("text-edit-failed");
    const source = this.withHeldPage(at, (page) => ok({ page, plan: this.textObjects.planEdit(page, id, runs) }));
    if (!source.ok) return source;
    const { page, plan } = source.value;
    if (!plan) return err("text-edit-failed");
    const fonts: EditFonts = { borrowed: new Map(), sources: new Map() };
    const subsets = new Map<string, ArrayBuffer>();
    const resolved: TextRun[] = [];
    const slots: LineEditPlan["slots"][number][] = [];
    const fallbackSlots = new Set<number>();
    let missingCharacter: string | undefined;
    try {
      for (const [index, run] of runs.entries()) {
        const slot = plan.slots[index]!;
        if (slot.retained !== undefined) {
          resolved.push(run);
          slots.push(slot);
          continue;
        }
        const faces = new BlockFaces();
        const missing = this.chooseFaces({ at, page, fonts, faces }, run, lettersOf(run.text));
        const pieces = faces.split(run).map((piece) => faces.resolve(piece));
        // Only a run whose every letter needs a stand-in is fitted into the place of the original.
        if (missing && pieces.length === 1) fallbackSlots.add(resolved.length);
        missingCharacter ??= missing;
        for (const [order, piece] of pieces.entries()) {
          if (!piece) return err("text-edit-failed");
          resolved.push(piece);
          slots.push(order ? {} : slot);
        }
      }
      for (const [key, { bytes, text, weight }] of fonts.sources) {
        subsets.set(key, await subsetFont(bytes, text, weight, true));
      }
    } catch {
      return err("text-edit-failed");
    }
    const destination = { ...page, subsets, borrowed: fonts.borrowed, fallbackSlots };
    const edit = this.textObjects.commitEdit(destination, { ...plan, slots }, resolved);
    if (!edit) return err("text-edit-failed");
    doc.edited.add(at.pageIndex);
    doc.textEdits.set(editId, { pageIndex: at.pageIndex, edit, applied: true });
    return ok(missingCharacter ? { missingCharacter } : {});
  }

  /**
   * Chooses the face of each letter of a run, so that a letter its own face lacks changes only itself.
   * @param context The destination and the edit's staging resources.
   * @param run The requested run.
   * @param letters The letters to choose for. Those no face can write are left out.
   * @returns The first letter the document face lacks, if any.
   */
  private chooseFaces(context: FaceContext, run: TextRun, letters: readonly string[]): string | undefined {
    const { page, fonts, faces } = context;
    const all = [...new Set(letters)];
    const whole = this.chooseFace(context, { ...run, text: all.join("") });
    // Right-to-left text stays one object: its pieces would be placed in the wrong order.
    const one = whole && (!whole.standIn || RIGHT_TO_LEFT.test(run.text)) ? whole : undefined;
    let missingCharacter: string | undefined;
    for (const text of all) {
      const letter = { ...run, text };
      const choice = one ?? this.chooseFace(context, letter);
      if (!choice) continue;
      missingCharacter ??= choice.missingCharacter;
      this.stageFont(fonts, choice, text);
      const spaced = !this.textObjects.checkDocumentFont(page, { ...choice.run, text: " " }).missingCharacter;
      faces.add(letter, choice.run, { spaced, standIn: choice.standIn });
    }
    return missingCharacter;
  }

  /**
   * Collects the font resource a chosen face needs.
   * @param fonts The edit's staging resources.
   * @param choice The chosen face.
   * @param text What it will write.
   * @returns Nothing.
   */
  private stageFont(fonts: EditFonts, { run: { font }, borrowed }: FaceChoice, text: string): void {
    if (font?.kind !== "embedded") return;
    if (borrowed) {
      fonts.borrowed.set(fontRequestKey(font), borrowed);
      return;
    }
    const { fontId, weight } = font;
    const source = fonts.sources.get(subsetKey(font)) ?? { bytes: this.fontBytes.get(fontId)!, text: "", weight };
    source.text += text;
    fonts.sources.set(subsetKey(font), source);
  }

  /**
   * Finds one face for a whole run: its document font, a standard face or an available bundled face.
   * @param context The destination.
   * @param run The requested run.
   * @returns The run in that face and the first missing document glyph, if any.
   */
  private chooseFace({ at, page }: Pick<FaceContext, "at" | "page">, run: TextRun): FaceChoice | null {
    const { font, missingCharacter, fallbackFamily } = this.textObjects.checkDocumentFont(page, run);
    const reference = run.font;
    const standIn = missingCharacter !== undefined;
    if (font && reference?.kind === "embedded") return { run, borrowed: font, standIn };
    const fontFamily = fallbackFamily ?? run.fontFamily;
    const standard = { ...run, fontFamily, font: reference?.kind === "standard" ? reference : undefined };
    if (reference?.kind !== "embedded" || reference.documentFontId) {
      if (this.textObjects.standardSupports(page, standard)) return { run: standard, missingCharacter, standIn };
    }
    const available = this.documentFonts.get(at.docId);
    const family = fontFamily === "Times" ? "lora" : fontFamily === "Courier" ? "jet-brains-mono" : "inter";
    const preferred = `bundled:${family}:${run.italic ? "italic" : "regular"}`;
    const bundled = missingCharacter
      ? [preferred]
      : [...(available ?? [])].filter((id) => id.startsWith("bundled:")).sort();
    const candidates = new Set([...(reference?.kind === "embedded" ? [reference.fontId] : []), ...bundled]);
    for (const id of candidates) {
      const bytes = available?.has(id) ? this.fontBytes.get(id) : undefined;
      if (!bytes || missingFontCharacter(bytes, run.text + " ", true)) continue;
      const embedded = {
        kind: "embedded",
        fontId: id,
        name: reference?.kind === "embedded" ? reference.name : (run.fontFamily ?? "Helvetica"),
        weight: run.bold ? 700 : 400,
        italic: run.italic,
      } as const;
      const asked = reference?.kind === "embedded" && reference.fontId === id;
      return { run: { ...run, font: embedded }, missingCharacter, standIn: standIn || !asked };
    }
    return null;
  }

  /**
   * Shows the version of a line or a block selected by undo or redo.
   * @param at The original page address.
   * @param editId The history key.
   * @param applied Whether to show the edited version.
   * @returns `text-edit-failed` if the page has no such edit.
   */
  togglePageTextEdit(
    at: PageAddress,
    editId: string,
    applied: boolean,
  ): Result<null, "unknown-document" | "text-edit-failed"> {
    const doc = this.docs.get(at.docId);
    const block = doc?.blockEdits.get(editId);
    if (block) {
      const { added, hidden } = block;
      return applied ? this.showPageText(at, added, hidden) : this.showPageText(at, hidden, added);
    }
    const record = doc?.textEdits.get(editId);
    if (!record || record.pageIndex !== at.pageIndex) return err("text-edit-failed");
    if (record.applied === applied) return ok(null);
    return this.withHeldPage(
      at,
      (page) => {
        if (!this.textObjects.toggleEdit(page, record.edit, applied)) return err("text-edit-failed");
        record.applied = applied;
        return ok(null);
      },
      true,
    );
  }

  /**
   * Releases a history entry and any PDF objects it owns.
   * @param at The original page address.
   * @param editId The history key.
   * @returns Nothing.
   */
  dropPageTextEdit(at: PageAddress, editId: string): void {
    const doc = this.docs.get(at.docId);
    const record = doc?.textEdits.get(editId);
    if (!doc || !record || record.pageIndex !== at.pageIndex) return;
    doc.textEdits.delete(editId);
    this.textObjects.dropEdit(doc.textIds, record.edit, record.applied);
  }

  /**
   * Chooses the face of every letter a block may write. Blanks are left out: a face that draws no space can still be
   * used.
   * @param at An open document's page.
   * @param block The edited block.
   * @returns The chosen faces and the font resources they need.
   */
  private async prepareBlock(at: PageAddress, block: EditableBlock) {
    const held = this.withHeldPage(at, (page) => ok(page));
    if (!held.ok) return held;
    const page = held.value;
    const fonts: EditFonts = { borrowed: new Map(), sources: new Map() };
    const faces = new BlockFaces();
    const runs = block.items.flatMap(({ runs: own, source, marker }) => [
      ...own,
      ...source.flatMap((line) => line.runs),
      // A copied bullet needs a face too, for when its own font cannot draw it.
      ...(marker ? [marker.run] : []),
    ]);
    for (const run of runs) {
      const letters = blockWords(run.text).flatMap(lettersOf);
      const unknown = letters.filter((text) => !faces.has({ ...run, text }));
      if (unknown.length) this.chooseFaces({ at, page, fonts, faces }, run, unknown);
    }
    const subsets = new Map<string, ArrayBuffer>();
    try {
      for (const [key, { bytes, text, weight }] of fonts.sources) {
        subsets.set(key, await subsetFont(bytes, `${text} `, weight, true));
      }
    } catch {
      return err("text-edit-failed" as const);
    }
    return ok({ faces, subsets, borrowed: fonts.borrowed });
  }

  /**
   * Tells how the page writer sets a block's text, so that a draft can look the same.
   * @param at An open document's page.
   * @param block The block as it was read.
   * @returns The numbers of each item.
   */
  async measurePageBlock(
    at: PageAddress,
    block: EditableBlock,
  ): Promise<Result<ItemFit[], "unknown-document" | "text-edit-failed">> {
    const prepared = await this.prepareBlock(at, block);
    if (!prepared.ok) return prepared;
    const { subsets, borrowed, faces } = prepared.value;
    return this.withHeldPage(at, (page) =>
      ok(this.textObjects.measureBlock({ ...page, subsets, borrowed }, block, faces)),
    );
  }

  /**
   * Shows an edited block: writes the lines that changed and switches their originals off. Nothing changes when any
   * part fails.
   * @param at An open document's page.
   * @param block The edited block.
   * @param idBase The prefix of the new lines' ids, and the edit's history key.
   * @returns The new lines' ids and the switched-off fragments' ids.
   */
  async rewritePageBlock(
    at: PageAddress,
    block: EditableBlock,
    idBase: string,
  ): Promise<Result<BlockChange, "unknown-document" | "text-edit-failed">> {
    const prepared = await this.prepareBlock(at, block);
    if (!prepared.ok) return prepared;
    const { subsets, borrowed, faces } = prepared.value;
    return this.withHeldPage(
      at,
      (page) => {
        const target = { ...page, subsets, borrowed };
        const changed = this.textObjects.rewriteBlock(target, block, { idBase, faces });
        if (!changed) return err("text-edit-failed");
        this.docs.get(at.docId)!.blockEdits.set(idBase, changed);
        return ok(changed);
      },
      true,
    );
  }

  /**
   * Moves a line (undo moves it back by the opposite distance).
   * @param at An open document's page.
   * @param id The line's id.
   * @param dx Distance along x, in points.
   * @param dy Distance along y, in points (positive is up).
   * @returns `text-edit-failed` if the id is not on the page.
   */
  movePageText(
    at: PageAddress,
    id: string,
    dx: number,
    dy: number,
  ): Result<null, "unknown-document" | "text-edit-failed"> {
    return this.withHeldPage(
      at,
      (page) => (this.textObjects.move(page, id, dx, dy) ? ok(null) : err("text-edit-failed")),
      true,
    );
  }

  /**
   * Draws one line on its own, for dragging it.
   * @param at An open document's page.
   * @param id The line's id.
   * @param scale Device pixels per point.
   * @returns Transparent RGBA pixels cropped to the text, or `text-edit-failed`.
   */
  renderTextObject(
    at: PageAddress,
    id: string,
    scale: number,
  ): Result<PagePixels, "unknown-document" | "text-edit-failed"> {
    return this.withHeldPage(at, (page) => {
      const rendered = this.textObjects.render(page, id, scale);
      return rendered ? ok(rendered) : err("text-edit-failed");
    });
  }

  /**
   * Switches lines of page text on and off: undo and redo of a block edit.
   * @param at An open document's page.
   * @param show Ids to switch on.
   * @param hide Ids to switch off.
   * @returns `text-edit-failed` if an id is not on the page.
   */
  private showPageText(
    at: PageAddress,
    show: readonly string[],
    hide: readonly string[],
  ): Result<null, "unknown-document" | "text-edit-failed"> {
    return this.withHeldPage(
      at,
      (page) => (this.textObjects.show(page, show, hide) ? ok(null) : err("text-edit-failed")),
      true,
    );
  }

  /**
   * Holds a page (it stays loaded until the document closes) and runs `work` on it.
   * @param at An open document's page.
   * @param work What to do with the page, its document and the document's text ids.
   * @param edits Whether the work changes what the page draws.
   * @returns `work`'s result, or `unknown-document`.
   */
  private withHeldPage<T, E>(
    at: PageAddress,
    work: (page: PageContext) => Result<T, E>,
    edits = false,
  ): Result<T, E | "unknown-document"> {
    const doc = this.docs.get(at.docId);
    const page = this.holdPage(at);
    if (!doc || !page) return err("unknown-document");
    if (edits) doc.edited.add(at.pageIndex);
    return work({ doc: doc.handle, page, index: at.pageIndex, ids: doc.textIds });
  }

  /**
   * A loaded page: the held one if the page is held, otherwise a fresh load.
   * @param at An open document's page.
   * @returns The page and how to let go of it, or `null` if it does not exist.
   */
  private openPage(at: PageAddress): { page: number; form: FormEnvironment; release(): void } | null {
    const doc = this.docs.get(at.docId);
    if (!doc) return null;
    const held = doc.held.get(at.pageIndex);
    if (held) return { page: held, form: doc.form, release: () => {} };
    const page = this.pdfium.FPDF_LoadPage(doc.handle, at.pageIndex);
    return page ? { page, form: doc.form, release: () => this.closePage(page, doc.form) } : null;
  }

  /**
   * Closes a loaded page and releases any form state for it first.
   * @param page The loaded page handle.
   * @param form Its document's form environment.
   * @returns Nothing.
   */
  private closePage(page: number, form: FormEnvironment): void {
    this.forms.beforeClosePage(page, form);
    this.pdfium.FPDF_ClosePage(page);
  }

  /**
   * Keeps a page loaded until its document closes.
   * @param at An open document's page.
   * @returns The held page handle, or 0 if it does not exist.
   */
  private holdPage(at: PageAddress): number {
    const doc = this.docs.get(at.docId);
    if (!doc) return 0;
    const held = doc.held.get(at.pageIndex);
    if (held) return held;
    const page = this.pdfium.FPDF_LoadPage(doc.handle, at.pageIndex);
    if (page) doc.held.set(at.pageIndex, page);
    return page;
  }

  /**
   * Writes the objects of edited pages into their content streams, so copies and imports of the
   * document see the edited text. Switched-off objects stay in memory for undo but are not written.
   * @param docIds The documents to write.
   */
  private writeHeldPages(docIds: Iterable<DocId>): void {
    for (const docId of docIds) {
      const doc = this.docs.get(docId);
      for (const index of doc?.edited ?? []) this.pdfium.FPDFPage_GenerateContent(doc!.held.get(index)!);
    }
  }

  /**
   * Loads a page (or uses the held one), runs `work`, and lets go of the page.
   * @param at An open document's page.
   * @param work What to do with the page handle.
   * @returns `work`'s result, or `unknown-document` if the document or page does not exist.
   */
  private withPage<T, E>(at: PageAddress, work: (page: number) => Result<T, E>): Result<T, E | "unknown-document"> {
    const opened = this.openPage(at);
    if (!opened) return err("unknown-document");
    try {
      return work(opened.page);
    } finally {
      opened.release();
    }
  }

  /**
   * Builds a new PDF from pages of open documents, in order, with extra rotation (architecture §7.3).
   * Starts from a copy of the first page's document as it is now (annotations and form values
   * included), so its bookmarks, metadata and form keep working; pages from other files are
   * imported, then everything is put in order. Unused pages, their fields and removed annotations
   * are dropped.
   * The result is reopened to check it before it is returned.
   * @param parts The pages of the new file, in order.
   * @param options `flatten`: draw annotations and form fields into the pages, so they can no
   *   longer be edited (for a copy to send).
   * @returns The new file's bytes, or why it could not be built.
   */
  assemble(
    parts: readonly AssemblePart[],
    options: AssembleOptions = {},
  ): Result<ArrayBuffer, "unknown-document" | "assemble-failed" | "flatten-failed"> {
    const first = parts[0];
    const base = first ? this.docs.get(first.docId) : undefined;
    if (!first || !base || parts.some((part) => !this.docs.has(part.docId))) return err("unknown-document");

    const failed = err(options.flatten ? ("flatten-failed" as const) : ("assemble-failed" as const));
    this.writeHeldPages(new Set(parts.map((part) => part.docId)));
    const current = this.trimmedCopy(base, first.docId, parts, options.flatten ?? false);
    const dest = current ? this.loadCopy(current, base.password) : null;
    if (!dest) return failed;
    try {
      const order = this.importForeignPages(dest.handle, first.docId, parts);
      if (!order || !this.arrange(dest.handle, order)) return failed;
      for (const [index, part] of parts.entries()) {
        if (!this.finishPage(dest.handle, index, part.rotation, options.flatten ?? false) && options.flatten)
          return failed;
      }
      const bytes = this.saveCopy(dest.handle);
      // An encrypted file stays encrypted when saved, so it is checked with the same password.
      if (!bytes || this.countPages(bytes, base.password, options.flatten) !== parts.length) return failed;
      return ok(bytes);
    } catch {
      return failed;
    } finally {
      this.pdfium.FPDF_CloseDocument(dest.handle);
      this.pdfium.pdfium.wasmExports.free(dest.bufferPtr);
    }
  }

  /**
   * Copies the document a new file starts from, without what is only on pages that are left out.
   * Those pages stay, empty, so page indexes still count.
   * @param base The document.
   * @param docId Its id.
   * @param parts The pages of the new file.
   * @param flatten Whether the copy will be flattened, so it needs no form.
   * @returns The copy's bytes, or `null` if it could not be written.
   */
  private trimmedCopy(
    base: OpenDoc,
    docId: DocId,
    parts: readonly AssemblePart[],
    flatten: boolean,
  ): ArrayBuffer | null {
    const wanted = new Set(parts.filter((part) => part.docId === docId).map((part) => part.pageIndex));
    const kept: number[] = [];
    const left: number[] = [];
    for (let index = 0; index < this.pdfium.FPDF_GetPageCount(base.handle); index++)
      (wanted.has(index) ? kept : left).push(this.pdfium.EPDFDoc_GetPageObjectNumberByIndex(base.handle, index));
    const copy = this.saveCopy(base.handle);
    if (!copy) return null;
    try {
      const trimmed = trimCopy(copy, {
        kept,
        left,
        flatten,
        bookmarks: left.length ? this.bookmarkTargets(base.handle, wanted) : [],
        readAttachments: (file) => this.readAttachments(file, base.password),
      });
      if (!left.length || parts.every((part) => part.docId === docId)) return trimmed;
      // Imported pages keep references by number into their own file. PDFium then also writes the
      // objects of this file with those numbers, so the ones just taken out have to be gone before.
      const opened = this.loadCopy(trimmed, base.password);
      if (!opened) return null;
      const clean = this.saveCopy(opened.handle);
      this.pdfium.FPDF_CloseDocument(opened.handle);
      this.pdfium.pdfium.wasmExports.free(opened.bufferPtr);
      return clean;
    } catch {
      return null;
    }
  }

  /**
   * Finds out where the bookmarks of a document lead.
   * @param doc An open PDFium document.
   * @param wanted Indexes of the pages that stay.
   * @returns For every bookmark, in reading order, what becomes of its page.
   */
  private bookmarkTargets(doc: number, wanted: ReadonlySet<number>): BookmarkTarget[] {
    const targets: BookmarkTarget[] = [];
    const visited = new Set<number>();
    /**
     * Visits the bookmarks below another one.
     * @param parent The bookmark, or 0 for the top ones.
     */
    const visit = (parent: number): void => {
      let mark = this.pdfium.FPDFBookmark_GetFirstChild(doc, parent);
      while (mark && !visited.has(mark)) {
        visited.add(mark);
        const action = this.pdfium.FPDFBookmark_GetAction(mark);
        const inside = !action || this.pdfium.FPDFAction_GetType(action) === ACTION_GOTO;
        const dest = inside ? this.pdfium.FPDFBookmark_GetDest(doc, mark) : 0;
        const index = dest ? this.pdfium.FPDFDest_GetDestPageIndex(doc, dest) : -1;
        targets.push(index < 0 ? "nowhere" : wanted.has(index) ? "kept" : "left");
        visit(mark);
        mark = this.pdfium.FPDFBookmark_GetNextSibling(doc, mark);
      }
    };
    visit(0);
    return targets;
  }

  /**
   * Reads the attachments of a file.
   * @param file A PDF.
   * @param password Its password, if encrypted.
   * @returns Their bytes, one character per byte. Empty for one that cannot be read.
   */
  private readAttachments(file: ArrayBuffer, password: string): string[] {
    const opened = this.loadCopy(file, password);
    if (!opened) throw new Error("streams could not be read");
    const heap = this.pdfium.pdfium;
    const sizePtr = heap.wasmExports.malloc(INT_BYTES);
    const decoder = new TextDecoder("latin1");
    try {
      return Array.from({ length: this.pdfium.FPDFDoc_GetAttachmentCount(opened.handle) }, (_, index) => {
        const attachment = this.pdfium.FPDFDoc_GetAttachment(opened.handle, index);
        if (!attachment || !this.pdfium.FPDFAttachment_GetFile(attachment, 0, 0, sizePtr)) return "";
        const size = heap.getValue(sizePtr, "i32");
        const dataPtr = heap.wasmExports.malloc(size);
        this.pdfium.FPDFAttachment_GetFile(attachment, dataPtr, size, sizePtr);
        const text = decoder.decode(heap.HEAPU8.subarray(dataPtr, dataPtr + size));
        heap.wasmExports.free(dataPtr);
        return text;
      });
    } finally {
      heap.wasmExports.free(sizePtr);
      this.pdfium.FPDF_CloseDocument(opened.handle);
      heap.wasmExports.free(opened.bufferPtr);
    }
  }

  /**
   * Opens a temporary document from bytes, without registering it.
   * @param bytes A PDF.
   * @param password Its password, if encrypted.
   * @returns The handle and the buffer to free after closing, or `null` if it does not open.
   */
  private loadCopy(bytes: ArrayBuffer, password: string): { handle: number; bufferPtr: number } | null {
    const heap = this.pdfium.pdfium;
    const bufferPtr = heap.wasmExports.malloc(bytes.byteLength);
    heap.HEAPU8.set(new Uint8Array(bytes), bufferPtr);
    const handle = this.pdfium.FPDF_LoadMemDocument(bufferPtr, bytes.byteLength, password);
    if (handle) return { handle, bufferPtr };
    heap.wasmExports.free(bufferPtr);
    return null;
  }

  /**
   * Appends pages from documents other than the base, and works out each part's index in `dest`.
   * @param dest A fresh copy of the base document.
   * @param baseDocId The document `dest` was copied from.
   * @param parts The pages of the new file.
   * @returns For each part, its current page index in `dest`; `null` if an import failed.
   */
  private importForeignPages(dest: number, baseDocId: DocId, parts: readonly AssemblePart[]): number[] | null {
    const indexPtr = this.pdfium.pdfium.wasmExports.malloc(INT_BYTES);
    try {
      return parts.map((part) => {
        if (part.docId === baseDocId) return part.pageIndex;
        const source = this.docs.get(part.docId)!.handle;
        const appendAt = this.pdfium.FPDF_GetPageCount(dest);
        this.pdfium.pdfium.setValue(indexPtr, part.pageIndex, "i32");
        const imported = this.pdfium.FPDF_ImportPagesByIndex(dest, source, indexPtr, 1, appendAt);
        if (!imported || !this.preserveImportedGeometry(source, part.pageIndex, dest, appendAt))
          throw new Error("import failed");
        return appendAt;
      });
    } catch {
      return null;
    } finally {
      this.pdfium.pdfium.wasmExports.free(indexPtr);
    }
  }

  /**
   * Pins the source's effective geometry so the imported page cannot inherit the destination's.
   * @param source The foreign document.
   * @param sourceIndex The page in the foreign document.
   * @param dest The document being built.
   * @param destIndex The imported page.
   * @returns Whether the imported page's geometry was set.
   */
  private preserveImportedGeometry(source: number, sourceIndex: number, dest: number, destIndex: number): boolean {
    const heap = this.pdfium.pdfium;
    const rectPtr = heap.wasmExports.malloc(4 * FLOAT_BYTES);
    if (!rectPtr) return false;
    try {
      const { cropBox, rotation } = this.readPageGeometryAt(source, sourceIndex, rectPtr);
      const importedPage = this.pdfium.FPDF_LoadPage(dest, destIndex);
      if (!importedPage) return false;
      try {
        const { x, y, width, height } = cropBox;
        this.pdfium.FPDFPage_SetCropBox(importedPage, x, y, x + width, y + height);
        this.pdfium.FPDFPage_SetRotation(importedPage, rotation / QUARTER_TURN);
        return true;
      } finally {
        this.pdfium.FPDF_ClosePage(importedPage);
      }
    } finally {
      heap.wasmExports.free(rectPtr);
    }
  }

  /**
   * Moves the wanted pages to the front in order, then deletes the rest.
   * @param dest The document being built.
   * @param order Current indexes of the wanted pages, in their final order.
   * @returns True on success.
   */
  private arrange(dest: number, order: readonly number[]): boolean {
    const heap = this.pdfium.pdfium;
    const listPtr = heap.wasmExports.malloc(order.length * INT_BYTES);
    try {
      order.forEach((pageIndex, i) => heap.setValue(listPtr + i * INT_BYTES, pageIndex, "i32"));
      if (!this.pdfium.FPDF_MovePages(dest, listPtr, order.length, 0)) return false;
      for (let index = this.pdfium.FPDF_GetPageCount(dest) - 1; index >= order.length; index--)
        this.pdfium.FPDFPage_Delete(dest, index);
      return true;
    } finally {
      heap.wasmExports.free(listPtr);
    }
  }

  /**
   * Final touches on one page of a file being built: drops annotations removed in the editor and
   * turns the page further clockwise.
   * @param dest The document being built.
   * @param pageIndex The page.
   * @param rotation Extra rotation.
   * @param flatten Draw the annotations into the page.
   * @returns Whether PDFium processed the page successfully.
   */
  private finishPage(dest: number, pageIndex: number, rotation: Rotation, flatten: boolean): boolean {
    const page = this.pdfium.FPDF_LoadPage(dest, pageIndex);
    if (!page) return false;
    this.annotations.stripRemoved(page);
    const success = !flatten || this.pdfium.FPDFPage_Flatten(page, FLATTEN_AS_SHOWN) !== 0;
    if (rotation !== 0) {
      const quarterTurns = (this.pdfium.FPDFPage_GetRotation(page) + rotation / QUARTER_TURN) % 4;
      this.pdfium.FPDFPage_SetRotation(page, quarterTurns);
    }
    this.pdfium.FPDF_ClosePage(page);
    return success;
  }

  /**
   * Serialises a document.
   * @param doc An open PDFium document.
   * @returns The file's bytes, or `null` if PDFium could not write it.
   */
  private saveCopy(doc: number): ArrayBuffer | null {
    const heap = this.pdfium.pdfium;
    const writer = this.pdfium.PDFiumExt_OpenFileWriter();
    try {
      if (!this.pdfium.PDFiumExt_SaveAsCopy(doc, writer)) return null;
      const size = this.pdfium.PDFiumExt_GetFileWriterSize(writer);
      const dataPtr = heap.wasmExports.malloc(size);
      try {
        this.pdfium.PDFiumExt_GetFileWriterData(writer, dataPtr, size);
        return heap.HEAPU8.slice(dataPtr, dataPtr + size).buffer;
      } finally {
        heap.wasmExports.free(dataPtr);
      }
    } finally {
      this.pdfium.PDFiumExt_CloseFileWriter(writer);
    }
  }

  /**
   * Opens bytes just to count their pages (the save verification step).
   * @param bytes A PDF.
   * @param password Its password, if it is encrypted.
   * @param flattened Whether a surviving form invalidates the copy.
   * @returns The page count, or -1 if the bytes do not open.
   */
  private countPages(bytes: ArrayBuffer, password: string, flattened = false): number {
    const opened = this.loadCopy(bytes, password);
    if (!opened) return -1;
    try {
      if (flattened && this.pdfium.FPDF_GetFormType(opened.handle) !== 0) return -1;
      return this.pdfium.FPDF_GetPageCount(opened.handle);
    } finally {
      this.pdfium.FPDF_CloseDocument(opened.handle);
      this.pdfium.pdfium.wasmExports.free(opened.bufferPtr);
    }
  }

  /**
   * Reads every page's crop box and own rotation without loading page content.
   * @param handle An open PDFium document handle.
   * @returns One entry per page.
   */
  private readPageGeometry(handle: number): PageGeometry[] {
    const heap = this.pdfium.pdfium;
    const count = this.pdfium.FPDF_GetPageCount(handle);
    const rectPtr = heap.wasmExports.malloc(4 * FLOAT_BYTES);
    try {
      return Array.from({ length: count }, (_, index) => this.readPageGeometryAt(handle, index, rectPtr));
    } finally {
      heap.wasmExports.free(rectPtr);
    }
  }

  /**
   * Reads one page's crop box (media box, then Letter, as fallbacks) and own rotation.
   * @param handle An open PDFium document handle.
   * @param index The page.
   * @param rectPtr Scratch space for one FS_RECTF (left, top, right, bottom).
   * @returns The page's geometry.
   */
  private readPageGeometryAt(handle: number, index: number, rectPtr: number): PageGeometry {
    const read = (offset: number) => this.pdfium.pdfium.getValue(rectPtr + offset * FLOAT_BYTES, "float");
    const found =
      this.pdfium.EPDF_GetPageBoxByIndex(handle, index, BOX_CROP, rectPtr) ||
      this.pdfium.EPDF_GetPageBoxByIndex(handle, index, BOX_MEDIA, rectPtr);
    const [left, top, right, bottom] = found
      ? [read(0), read(1), read(2), read(3)]
      : [0, LETTER_HEIGHT, LETTER_WIDTH, 0];
    const quarterTurns = this.pdfium.EPDF_GetPageRotationByIndex(handle, index);
    return {
      cropBox: {
        x: Math.min(left, right),
        y: Math.min(top, bottom),
        width: Math.abs(right - left),
        height: Math.abs(top - bottom),
      },
      rotation: ((((quarterTurns % 4) + 4) % 4) * QUARTER_TURN) as Rotation,
    };
  }
}
