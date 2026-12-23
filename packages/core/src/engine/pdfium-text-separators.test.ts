import { init, type WrappedPdfiumModule } from "@embedpdf/pdfium";
import { beforeAll, expect, it } from "bun:test";
import { pdfiumWasm } from "../testing/fixtures";
import { readTextSeparators } from "./pdfium-text-separators";

const qty = { angle: 0, baseline: 100, start: 40, end: 58, em: 10 };
const count = { ...qty, start: 60, end: 66 };
let pdfium: WrappedPdfiumModule;

beforeAll(async () => {
  pdfium = await init({ wasmBinary: pdfiumWasm() });
  pdfium.PDFiumExt_Init();
});

it("separates Qty and 5 across a transformed stroke in a 2 pt gap", () => {
  const doc = pdfium.FPDF_CreateNewDocument();
  const page = pdfium.FPDFPage_New(doc, 0, 320, 240);
  try {
    const path = pdfium.FPDFPageObj_CreateNewPath(9, 40);
    pdfium.FPDFPath_LineTo(path, 9, 55);
    pdfium.FPDFPath_SetDrawMode(path, 0, true);
    pdfium.FPDFPageObj_Transform(path, 1, 0, 0, 2, 50, 0);
    pdfium.FPDFPage_InsertObject(page, path);

    const separates = readTextSeparators(pdfium, page);
    expect(separates(qty, count)).toBe(true);
    expect(separates({ ...qty, end: 59 }, count)).toBe(false);
    expect(separates({ ...qty, end: 60 }, count)).toBe(false);
    expect(separates({ ...qty, baseline: 150 }, { ...count, baseline: 150 })).toBe(false);
    expect(separates({ ...qty, angle: 1 }, { ...count, angle: 1 })).toBe(false);
  } finally {
    pdfium.FPDF_ClosePage(page);
    pdfium.FPDF_CloseDocument(doc);
  }
});

it("includes a stroke-only rectangle's implicit closing edge", () => {
  const doc = pdfium.FPDF_CreateNewDocument();
  const page = pdfium.FPDFPage_New(doc, 0, 320, 240);
  try {
    const path = pdfium.FPDFPageObj_CreateNewPath(59, 80);
    pdfium.FPDFPath_LineTo(path, 90, 80);
    pdfium.FPDFPath_LineTo(path, 90, 110);
    pdfium.FPDFPath_LineTo(path, 59, 110);
    pdfium.FPDFPath_Close(path);
    pdfium.FPDFPath_SetDrawMode(path, 0, true);
    pdfium.FPDFPage_InsertObject(page, path);

    expect(readTextSeparators(pdfium, page)(qty, count)).toBe(true);
  } finally {
    pdfium.FPDF_ClosePage(page);
    pdfium.FPDF_CloseDocument(doc);
  }
});

it("ignores filled backgrounds, hidden and transparent strokes, short marks, and diagonal rules", () => {
  const doc = pdfium.FPDF_CreateNewDocument();
  const page = pdfium.FPDFPage_New(doc, 0, 320, 240);
  try {
    const background = pdfium.FPDFPageObj_CreateNewRect(59, 80, 31, 30);
    pdfium.FPDFPath_SetDrawMode(background, 1, true);
    pdfium.FPDFPage_InsertObject(page, background);

    const marks = [
      { x: 59, topX: 59, bottom: 80, top: 110, alpha: 0, active: true },
      { x: 59, topX: 59, bottom: 80, top: 110, alpha: 255, active: false },
      { x: 59, topX: 59, bottom: 99, top: 103, alpha: 255, active: true },
      { x: 58.5, topX: 59.5, bottom: 80, top: 110, alpha: 255, active: true },
      { x: 52, topX: 52, bottom: 80, top: 110, alpha: 255, active: true },
    ];
    for (const { x, topX, bottom, top, alpha, active } of marks) {
      const path = pdfium.FPDFPageObj_CreateNewPath(x, bottom);
      pdfium.FPDFPath_LineTo(path, topX, top);
      pdfium.FPDFPath_SetDrawMode(path, 0, true);
      pdfium.FPDFPageObj_SetStrokeColor(path, 0, 0, 0, alpha);
      pdfium.FPDFPage_InsertObject(page, path);
      pdfium.FPDFPageObj_SetIsActive(path, active);
    }

    expect(readTextSeparators(pdfium, page)(qty, count)).toBe(false);
  } finally {
    pdfium.FPDF_ClosePage(page);
    pdfium.FPDF_CloseDocument(doc);
  }
});
