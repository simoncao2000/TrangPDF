import { init } from "@embedpdf/pdfium";
import { expect, it, spyOn } from "bun:test";
import type { TextRun } from "../page-text/page-text";
import { addedText } from "../testing/added-text";
import { pdfiumWasm } from "../testing/fixtures";
import { BlockFaces } from "./block-faces";
import { PdfiumHeap, INT_BYTES } from "./pdfium-heap";
import { PageTextObjects, TextObjectIds } from "./pdfium-page-text";
import { TextMeasure } from "./pdfium-text-measure";

it("allocates a fresh id for a recycled font handle and keeps ids for remaining owners", () => {
  const ids = new TextObjectIds();
  const original = ids.fontId(10, 20);
  expect(ids.fontId(10, 21)).toBe(original);

  ids.forget(20);
  expect(ids.fontId(10, 21)).toBe(original);
  ids.forget(21);
  const recycled = ids.fontId(10, 20);
  expect(recycled).not.toBe(original);

  ids.clearFontIds();
  const reopened = ids.fontId(10, 20);
  expect(reopened).not.toBe(original);
  expect(reopened).not.toBe(recycled);
});

it("removes destroyed runs from their line without transferring the id to recycled handles", () => {
  const ids = new TextObjectIds();
  const line = ids.newLineId();
  ids.register(line, [10, 20]);

  ids.forget(10);
  expect(ids.lineOf(10)).toBeUndefined();
  expect(ids.lineOf(20)).toBe(line);
  expect(ids.handlesOf(line)).toEqual([20]);

  const recycled = ids.newLineId();
  ids.register(recycled, [10]);
  ids.forget(20);
  expect(ids.handlesOf(line)).toEqual([]);
  expect(ids.lineOf(10)).toBe(recycled);
});

it("writes text and underlines atomically and toggles both kinds of object together", async () => {
  const pdfium = await init({ wasmBinary: pdfiumWasm() });
  pdfium.PDFiumExt_Init();
  const doc = pdfium.FPDF_CreateNewDocument();
  const page = pdfium.FPDFPage_New(doc, 0, 612, 792);
  const at = { doc, page, index: 0, ids: new TextObjectIds() };
  const writer = new PageTextObjects(pdfium);
  const run: TextRun = {
    text: "A ",
    fontFamily: "Courier",
    fontSize: 20,
    bold: false,
    italic: false,
    underline: true,
    color: { r: 31, g: 78, b: 121 },
  };
  const bold = { ...run, text: "B", bold: true };
  const block = addedText([[run, bold]], { x: 72, y: 500 }, { fontSize: 20 });
  const faces = new BlockFaces();
  faces.add({ ...run, text: "A" }, run, { spaced: true, standIn: false });
  faces.add(bold, bold, { spaced: true, standIn: false });
  const options = { idBase: "new", faces };

  try {
    const drawMode = pdfium.FPDFPath_SetDrawMode.bind(pdfium);
    const failSecondUnderline = spyOn(pdfium, "FPDFPath_SetDrawMode")
      .mockImplementationOnce(drawMode)
      .mockImplementationOnce(() => false);
    expect(writer.rewriteBlock(at, block, options)).toBeNull();
    failSecondUnderline.mockRestore();
    expect(pdfium.FPDFPage_CountObjects(page)).toBe(0);
    expect(at.ids.handlesOf("new:0")).toEqual([]);

    expect(writer.rewriteBlock(at, block, options)).toEqual({ added: ["new:0"], hidden: [] });
    const objects = Array.from({ length: 4 }, (_, index) => pdfium.FPDFPage_GetObject(page, index));
    expect(pdfium.FPDFPage_CountObjects(page)).toBe(4);
    expect(objects.map((handle) => pdfium.FPDFPageObj_GetType(handle))).toEqual([1, 2, 1, 2]);
    expect(new TextMeasure(pdfium).matrixOf(objects[2]!).slice(4)).toEqual([96, 500]);
    const heap = new PdfiumHeap(pdfium);
    /** @returns Which of the four objects are switched on. */
    const active = () =>
      objects.map((handle) =>
        heap.withBuffer(INT_BYTES, (ptr) => pdfium.FPDFPageObj_GetIsActive(handle, ptr) && heap.int(ptr)),
      );
    expect(writer.show(at, [], ["new:0"])).toBe(true);
    expect(active()).toEqual([0, 0, 0, 0]);
    expect(writer.show(at, ["new:0"], [])).toBe(true);
    expect(active()).toEqual([1, 1, 1, 1]);
  } finally {
    pdfium.FPDF_ClosePage(page);
    pdfium.FPDF_CloseDocument(doc);
  }
});

it("recovers several coincident native objects with one extra text page", async () => {
  const pdfium = await init({ wasmBinary: pdfiumWasm() });
  pdfium.PDFiumExt_Init();
  const doc = pdfium.FPDF_CreateNewDocument();
  const page = pdfium.FPDFPage_New(doc, 0, 612, 792);
  const at = { doc, page, index: 0, ids: new TextObjectIds() };
  const writer = new PageTextObjects(pdfium);
  const heap = new PdfiumHeap(pdfium);

  try {
    for (const y of [500, 520]) {
      for (const [index, letter] of [..."A B "].entries()) {
        const object = pdfium.FPDFPageObj_NewTextObj(doc, "Courier", 12);
        expect(heap.withWideString(letter, (ptr) => pdfium.FPDFText_SetText(object, ptr))).toBe(true);
        pdfium.FPDFPageObj_Transform(object, 1, 0, 0, 1, 72 + index * 7.2, y);
        pdfium.FPDFPage_InsertObject(page, object);
      }
    }
    const original = writer.list(at);
    expect(original.map(({ text }) => text)).toEqual(["A B", "A B"]);
    const load = spyOn(pdfium, "FPDFText_LoadPage");
    try {
      expect(writer.list(at)).toEqual(original);
      expect(load).toHaveBeenCalledTimes(1);
      load.mockClear();
      expect(writer.move(at, original[0]!.id, 0, 20)).toBe(true);
      expect(writer.list(at).map(({ id, text }) => [id, text])).toEqual(original.map(({ id, text }) => [id, text]));
      expect(load).toHaveBeenCalledTimes(2);
      load.mockClear();
      expect(writer.move(at, original[0]!.id, 0, -20)).toBe(true);
      expect(writer.list(at)).toEqual(original);
      expect(load).toHaveBeenCalledTimes(1);
    } finally {
      load.mockRestore();
    }
  } finally {
    pdfium.FPDF_ClosePage(page);
    pdfium.FPDF_CloseDocument(doc);
  }
});
