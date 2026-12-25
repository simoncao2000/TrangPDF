/**
 * The worker's side of the protocol: queues calls, honours cancellation and talks to the engine.
 * Kept free of `self`/`postMessage` so it can be tested in Node; `engine.worker.ts` wires it up.
 */
import { mapBlockRuns, type EditableBlock } from "../page-text/block-layout";
import { legacyTextRuns, textRunFont, type TextRun, type TextRunLineLayout } from "../page-text/page-text";
import { prepareFont } from "./font-subset";
import type { EngineParams } from "./protocol";
import type { PdfiumEngine, PagePixels } from "./pdfium-engine";
import type { Result } from "@pdf-editor/shared";
import type {
  EngineError,
  EngineErrorCode,
  EngineMethod,
  EngineRequest,
  EngineResponse,
  OpenSource,
  PageAddress,
} from "./protocol";

/** The engine methods the host forwards calls to. */
type EngineApi = Pick<
  PdfiumEngine,
  | "open"
  | "close"
  | "renderPage"
  | "assemble"
  | "getAnnotations"
  | "getFormFields"
  | "setFormField"
  | "putAnnotation"
  | "moveAnnotation"
  | "renderAnnotationImage"
  | "putReply"
  | "removeAnnotation"
  | "restoreAnnotation"
  | "getTextRects"
  | "getTextSelection"
  | "findText"
  | "getTextObjects"
  | "getTextObjectAt"
  | "replacePageText"
  | "editPageText"
  | "togglePageTextEdit"
  | "dropPageTextEdit"
  | "addPageText"
  | "measurePageBlock"
  | "rewritePageBlock"
  | "registerTextFont"
  | "releaseFont"
  | "checkPageTextFont"
  | "getPageFonts"
  | "showPageText"
  | "movePageText"
  | "renderTextObject"
>;

/** What the host needs from its environment. */
export interface EngineHostDeps {
  /** Loads the engine from its WebAssembly URL. */
  createEngine(wasmUrl: string): Promise<EngineApi>;
  /** Turns raw pixels into a transferable bitmap. */
  toBitmap(pixels: PagePixels): Promise<ImageBitmap>;
  /** Sends a response, moving `transfer` objects instead of copying them. */
  post(response: EngineResponse, transfer?: Transferable[]): void;
}

type CallRequest = Extract<EngineRequest, { kind: "call" }>;
type Engine = Awaited<ReturnType<EngineHostDeps["createEngine"]>>;

/** Thrown inside a handler to send a typed error back to the caller. */
class HostError extends Error {
  readonly detail: EngineError;

  /**
   * @param detail The error to send back.
   */
  constructor(detail: EngineError) {
    super(detail.message);
    this.detail = detail;
  }
}

/** Messages for the engine failures a caller can act on. */
const FAILURE_MESSAGES: Partial<Record<EngineErrorCode, string>> = {
  "unknown-document": "The document or page is not open.",
  "unknown-annotation": "The page has no annotation with that id.",
  "annotation-failed": "The annotation could not be written.",
  "form-field-write-failed": "PDFium could not set the form field value.",
  "text-edit-failed": "That text could not be changed.",
};

/**
 * Returns a result's value, or throws it as an error for the caller.
 * @param result An engine result.
 * @returns The value.
 */
function unwrap<T>(result: Result<T, EngineErrorCode>): T {
  if (result.ok) return result.value;
  throw new HostError({ code: result.error, message: FAILURE_MESSAGES[result.error] ?? "The engine failed." });
}

/** @returns The error returned for cancelled work. */
function cancelledCall(): HostError {
  return new HostError({ code: "cancelled", message: "Cancelled." });
}

/** @returns A typed request failure for an invalid added text block. */
function invalidTextRuns(): HostError {
  return new HostError({ code: "invalid-text-runs", message: "Invalid added text block." });
}

/**
 * Bounds a size to the engine's supported range.
 * @param size The requested font size.
 * @returns The supported font size.
 */
function clampTextSize(size: number): number {
  return Math.max(6, Math.min(96, size));
}

/**
 * Validates and normalizes a single run before it reaches PDFium.
 * @param run The requested run.
 * @returns The validated run.
 */
function checkedTextRun(run: TextRun): TextRun {
  if (
    !run ||
    typeof run.text !== "string" ||
    !run.text ||
    !Number.isFinite(run.fontSize) ||
    !(run.font?.kind === "embedded"
      ? typeof run.font.fontId === "string" &&
        typeof run.font.name === "string" &&
        [400, 700].includes(run.font.weight) &&
        typeof run.font.italic === "boolean"
      : ["Helvetica", "Times", "Courier"].includes(
          (run.font?.kind === "standard" ? run.font.family : run.fontFamily) ?? "",
        )) ||
    !run.color ||
    ![run.bold, run.italic, run.underline].every((flag) => typeof flag === "boolean") ||
    ![run.color.r, run.color.g, run.color.b].every((c) => Number.isInteger(c) && c >= 0 && c <= 255)
  ) {
    throw invalidTextRuns();
  }
  return { ...run, font: textRunFont(run) };
}

/**
 * Checks a baseline origin.
 * @param point The baseline origin.
 * @returns Whether the origin is finite.
 */
function pointIsValid(point: { x: number; y: number } | undefined): boolean {
  return Boolean(point && Number.isFinite(point.x) && Number.isFinite(point.y));
}

/**
 * Validates and bounds added text before it reaches PDFium.
 * @param input The request payload.
 * @returns The validated runs and placement.
 */
function checkedTextBlock(input: EngineParams<"addPageText">) {
  const source = "runs" in input ? input.runs : input.lines;
  if (
    !Array.isArray(source) ||
    source.length > 256 ||
    !Number.isFinite(input.angle) ||
    !Number.isFinite(input.fontSize) ||
    !Array.isArray(input.ids)
  )
    throw invalidTextRuns();

  if (!("runs" in input) && Array.from(input.lines).some((line) => !line || !pointIsValid(line.origin))) {
    throw invalidTextRuns();
  }
  const lines: readonly TextRunLineLayout[] = "runs" in input ? input.runs : legacyTextRuns(input.lines, input);
  const origin = "runs" in input ? input.origin : { x: 0, y: 0 };
  if (!pointIsValid(origin)) throw invalidTextRuns();
  let characters = 0;
  let count = 0;
  const runs = Array.from(lines, (line) => {
    if (
      !line ||
      !Array.isArray(line.runs) ||
      line.runs.length > 256 ||
      (line.origin !== undefined && !pointIsValid(line.origin))
    )
      throw invalidTextRuns();
    return {
      ...line,
      runs: Array.from(line.runs, (run: TextRun) => {
        const checked = checkedTextRun(run);
        characters += run.text.length;
        count += run.underline ? 2 : 1;
        if (characters > 65536) throw invalidTextRuns();
        return { ...checked, fontSize: clampTextSize(checked.fontSize) };
      }),
    };
  });
  if (
    input.ids.length !== count ||
    new Set(input.ids).size !== count ||
    !input.ids.every((id) => typeof id === "string" && id.length > 0 && id.length <= 128)
  )
    throw invalidTextRuns();
  return { runs, placement: { origin, angle: input.angle, fontSize: clampTextSize(input.fontSize) } };
}

/** The most runs and characters one block may carry. */
const MAX_BLOCK_RUNS = 4096;
const MAX_BLOCK_CHARACTERS = 262_144;

/**
 * Validates a block before it reaches PDFium.
 * @param block The edited block.
 * @returns The block with every run it may write validated.
 */
function checkedBlock(block: EditableBlock): EditableBlock {
  if (!Array.isArray(block?.items) || ![block.right, block.baseline].every(Number.isFinite)) throw invalidTextRuns();
  let count = 0;
  let characters = 0;
  for (const item of block.items) {
    const lefts = [item?.firstLeft, item?.restLeft, item?.marker?.x ?? 0];
    const numbers = [...lefts, item?.pitch, item?.fontSize, item?.spacing];
    const lists = [item?.runs, item?.source].every(Array.isArray);
    if (!numbers.every(Number.isFinite) || item.pitch <= 0 || item.fontSize <= 0 || !lists) throw invalidTextRuns();
  }
  return mapBlockRuns(block, (run) => {
    const checked = checkedTextRun(run);
    count += 1;
    characters += checked.text.length;
    const tooLong = count > MAX_BLOCK_RUNS || characters > MAX_BLOCK_CHARACTERS;
    if (tooLong || checked.fontSize <= 0 || /[\0\r\n]/.test(checked.text)) throw invalidTextRuns();
    return checked;
  });
}

/**
 * Validates a line edit while preserving existing font sizes, including imported PDF sizes.
 * @param runs The requested line and its styles.
 * @returns The validated runs.
 */
function checkedEditRuns(runs: readonly TextRun[]): readonly TextRun[] {
  if (!Array.isArray(runs) || runs.length > 256) throw invalidTextRuns();
  let characters = 0;
  return Array.from(runs, (run: TextRun) => {
    const checked = checkedTextRun(run);
    characters += checked.text.length;
    if (characters > 65536 || checked.fontSize <= 0 || /[\0\r\n]/.test(checked.text)) throw invalidTextRuns();
    return checked;
  });
}

/**
 * Identifies the page of a render or text edit.
 * @param at The page address.
 * @returns A key shared by work on this page.
 */
function pageKey(at: PageAddress): string {
  return `${at.docId}#${at.pageIndex}`;
}

/**
 * Creates the request handler that runs inside the worker.
 * @param deps Environment hooks (fetch, engine factory, bitmap conversion, postMessage).
 * @returns `receive`, to be called with every message the worker gets.
 */
export function createEngineHost(deps: EngineHostDeps): { receive(request: EngineRequest): void } {
  const queue: CallRequest[] = [];
  const cancelled = new Set<number>();
  const renders = new Map<string, Set<number>>();
  /** Bytes of encrypted files waiting for a password, so a retry does not resend the file. */
  const locked = new Map<string, ArrayBuffer>();
  let engine: Engine | null = null;
  let initializationError: HostError | undefined;
  let draining = false;
  let nextLockedId = 1;

  /** @returns The engine. Throws the initialization failure if startup failed. */
  const requireEngine = (): Engine => {
    if (engine) return engine;
    throw (
      initializationError ?? new HostError({ code: "not-initialized", message: "Call init before using the engine." })
    );
  };

  const resolveSource = (source: OpenSource): ArrayBuffer => {
    if ("bytes" in source) return source.bytes;
    const bytes = locked.get(source.lockedId);
    if (!bytes) throw new HostError({ code: "unknown-document", message: "The locked file is no longer held." });
    return bytes;
  };

  const handlers: {
    [M in EngineMethod]: (params: Extract<CallRequest, { method: M }>["params"]) => Promise<[unknown, Transferable[]?]>;
  } = {
    /** @param params PDFium's asset URL. @returns The successful initialization response. */
    async init({ wasmUrl }) {
      try {
        engine ??= await deps.createEngine(wasmUrl);
      } catch (error) {
        initializationError = new HostError({ code: "engine-failed", message: String(error) });
        throw initializationError;
      }
      return [null];
    },
    async open({ source, password }) {
      const bytes = resolveSource(source);
      const opened = requireEngine().open(bytes, password);
      if (opened.ok) {
        if ("lockedId" in source) locked.delete(source.lockedId);
        const { docId, pages } = opened.value;
        return [{ docId, pageCount: pages.length, pages }];
      }
      if (opened.error === "damaged")
        throw new HostError({ code: "damaged", message: "The file could not be parsed." });
      const lockedId = "lockedId" in source ? source.lockedId : `locked-${nextLockedId++}`;
      locked.set(lockedId, bytes);
      throw new HostError({ code: opened.error, message: "The file needs a password.", lockedId });
    },
    async close({ docId }) {
      requireEngine().close(docId);
      return [null];
    },
    async renderPage({ docId, pageIndex, width, height, rotation, hideEditable }) {
      const rendered = requireEngine().renderPage({ docId, pageIndex }, { width, height }, rotation, hideEditable);
      if (!rendered.ok) throw new HostError({ code: "unknown-document", message: `No open document ${docId}.` });
      const bitmap = await deps.toBitmap(rendered.value);
      return [{ bitmap, width, height }, [bitmap]];
    },
    /**
     * @param params The page address and whether to leave rich comments undecoded.
     * @returns The page annotations.
     */
    async getAnnotations({ plainOnly, ...at }) {
      return [unwrap(requireEngine().getAnnotations(at, plainOnly))];
    },
    /**
     * @param at The page to inspect.
     * @returns The widgets in page order.
     */
    async getFormFields(at) {
      return [unwrap(requireEngine().getFormFields(at))];
    },
    /**
     * @param params The page address, widget id, and new value.
     * @returns Null in the response payload.
     */
    async setFormField({ id, value, ...at }) {
      return [unwrap(requireEngine().setFormField(at, id, value))];
    },
    /**
     * @param params The annotation, its page and whether this is a comment edit.
     * @returns The stored annotation.
     */
    async putAnnotation({ annotation, editComment, ...at }) {
      return [unwrap(requireEngine().putAnnotation(at, annotation, editComment))];
    },
    /**
     * @param params The annotation as it lands, the ids it and its replies have now, its page and the page it goes to.
     * @returns Null in the response payload.
     */
    async moveAnnotation({ ids, to, annotation, ...at }) {
      return [unwrap(requireEngine().moveAnnotation(at, ids, to, annotation))];
    },
    /**
     * @param params The annotation's id, its page and the size to draw it at.
     * @returns The picture as a bitmap, transferred.
     */
    async renderAnnotationImage({ id, size, ...at }) {
      const rendered = unwrap(requireEngine().renderAnnotationImage(at, id, size));
      const bitmap = await deps.toBitmap(rendered);
      return [{ bitmap, width: rendered.width, height: rendered.height }, [bitmap]];
    },
    async putReply({ parentId, reply, ...at }) {
      return [unwrap(requireEngine().putReply(at, parentId, reply))];
    },
    async removeAnnotation({ id, ...at }) {
      return [unwrap(requireEngine().removeAnnotation(at, id))];
    },
    async restoreAnnotation({ id, ...at }) {
      return [unwrap(requireEngine().restoreAnnotation(at, id))];
    },
    async getTextRects({ from, to, ...at }) {
      return [unwrap(requireEngine().getTextRects(at, from, to))];
    },
    async getTextSelection({ from, to, ...at }) {
      return [unwrap(requireEngine().getTextSelection(at, from, to))];
    },
    async findText({ docId, pageIndexes, query, limit }) {
      return [unwrap(requireEngine().findText(docId, pageIndexes, query, limit))];
    },
    async getTextObjects(at) {
      return [unwrap(requireEngine().getTextObjects(at))];
    },
    async getTextObjectAt({ point, ...at }) {
      return [unwrap(requireEngine().getTextObjectAt(at, point))];
    },
    async replacePageText({ id, newId, text, ...at }) {
      return [unwrap(requireEngine().replacePageText(at, id, newId, text))];
    },
    async editPageText({ id, editId, runs, ...at }) {
      return [unwrap(await requireEngine().editPageText(at, id, editId, checkedEditRuns(runs)))];
    },
    async togglePageTextEdit({ editId, applied, ...at }) {
      return [unwrap(requireEngine().togglePageTextEdit(at, editId, applied))];
    },
    async dropPageTextEdit({ editId, ...at }) {
      requireEngine().dropPageTextEdit(at, editId);
      return [null];
    },
    /**
     * @param params The page and run to probe, with optional standard face coverage.
     * @returns The run's glyph coverage.
     */
    async checkPageTextFont({ run, includeFallback, ...at }) {
      return [unwrap(requireEngine().checkPageTextFont(at, checkedEditRuns([run])[0]!, includeFallback))];
    },
    async getPageFonts(at) {
      const fonts = unwrap(requireEngine().getPageFonts(at));
      return [fonts, fonts.flatMap(({ bytes, preview }) => [bytes, preview].filter((font) => font !== undefined))];
    },
    async prepareFont({ bytes }) {
      try {
        const font = await prepareFont(bytes);
        return [font, [font]];
      } catch (error) {
        const message = error instanceof Error ? error.message : "The font file is invalid.";
        throw new HostError({ code: "engine-failed", message });
      }
    },
    async releaseTextFont({ fontId }) {
      requireEngine().releaseFont(fontId);
      return [null];
    },
    async registerTextFont({ docId, fontId, bytes }) {
      return [unwrap(requireEngine().registerTextFont(docId, fontId, bytes))];
    },
    async addPageText(input) {
      const { runs, placement } = checkedTextBlock(input);
      const { docId, pageIndex, ids } = input;
      return [unwrap(await requireEngine().addPageText({ docId, pageIndex }, runs, placement, ids))];
    },
    async measurePageBlock({ block, ...at }) {
      return [unwrap(await requireEngine().measurePageBlock(at, checkedBlock(block)))];
    },
    async rewritePageBlock({ block, idBase, ...at }) {
      if (typeof idBase !== "string" || !idBase || idBase.length > 64) throw invalidTextRuns();
      return [unwrap(await requireEngine().rewritePageBlock(at, checkedBlock(block), idBase))];
    },
    async movePageText({ id, dx, dy, ...at }) {
      return [unwrap(requireEngine().movePageText(at, id, dx, dy))];
    },
    async renderTextObject({ id, scale, ...at }) {
      const rendered = unwrap(requireEngine().renderTextObject(at, id, scale));
      const bitmap = await deps.toBitmap(rendered);
      return [{ bitmap, width: rendered.width, height: rendered.height }, [bitmap]];
    },
    async showPageText({ show, hide, ...at }) {
      return [unwrap(requireEngine().showPageText(at, show, hide))];
    },
    async assemble({ parts, flatten }) {
      const built = requireEngine().assemble(parts, { flatten });
      if (!built.ok) {
        const code = built.error;
        const message =
          code === "flatten-failed" ? "The form could not be flattened." : "The new file could not be built.";
        throw new HostError({ code, message });
      }
      return [{ bytes: built.value }, [built.value]];
    },
  };

  const run = async (request: CallRequest): Promise<void> => {
    try {
      if (cancelled.delete(request.requestId)) throw cancelledCall();
      const handler = handlers[request.method] as (params: unknown) => Promise<[unknown, Transferable[]?]>;
      const [result, transfer] = await handler(request.params);
      if (
        (request.method === "renderPage" ||
          request.method === "renderTextObject" ||
          request.method === "renderAnnotationImage") &&
        cancelled.delete(request.requestId)
      ) {
        (result as { bitmap: ImageBitmap }).bitmap.close();
        throw cancelledCall();
      }
      deps.post({ requestId: request.requestId, ok: true, result }, transfer);
    } catch (error) {
      const detail: EngineError =
        error instanceof HostError ? error.detail : { code: "engine-failed", message: String(error) };
      deps.post({ requestId: request.requestId, ok: false, error: detail });
    } finally {
      cancelled.delete(request.requestId);
      if (request.method === "renderPage") {
        const key = pageKey(request.params);
        const pending = renders.get(key);
        pending?.delete(request.requestId);
        if (!pending?.size) renders.delete(key);
      }
    }
  };

  // Calls run one at a time. Draining on a later task lets cancel messages that arrive in the same
  // burst land before the render they cancel starts.
  const drain = async (): Promise<void> => {
    if (draining) return;
    draining = true;
    while (queue.length > 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      const next = queue.shift();
      if (next) await run(next);
    }
    draining = false;
  };

  return {
    receive(request) {
      if (request.kind === "cancel") {
        cancelled.add(request.requestId);
        return;
      }
      if (request.method === "renderPage") {
        const key = pageKey(request.params);
        const pending = renders.get(key) ?? new Set<number>();
        pending.add(request.requestId);
        renders.set(key, pending);
      } else if (request.method === "editPageText" || request.method === "togglePageTextEdit") {
        for (const id of renders.get(pageKey(request.params)) ?? []) cancelled.add(id);
      }
      queue.push(request);
      void drain();
    },
  };
}
