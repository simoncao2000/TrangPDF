import { samples } from "../testing/corpus-pages";
import { inflateSync } from "node:zlib";
import { beforeAll, expect, it } from "bun:test";
import { corpusFile, pdfiumWasm } from "../testing/fixtures";
import { PdfiumEngine } from "./pdfium-engine";

let engine: PdfiumEngine;

beforeAll(async () => {
  engine = await PdfiumEngine.create(pdfiumWasm());
});

/**
 * Wraps a content stream in a one-page Courier document.
 * @param stream The page's drawing operators.
 * @returns The PDF.
 */
function courierPage(stream: string): ArrayBuffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  const body = objects.map((object, index) => `${index + 1} 0 obj\n${object}\nendobj\n`).join("");
  return new TextEncoder().encode(`%PDF-1.4\n${body}trailer << /Root 1 0 R /Size 6 >>\n%%EOF`).buffer;
}

/**
 * Opens a document and lists the selected page’s text.
 * @param bytes The PDF.
 * @param pageIndex Source page.
 * @returns The page address and its text regions.
 */
function open(bytes: ArrayBuffer, pageIndex = 0) {
  const opened = engine.open(bytes);
  if (!opened.ok) throw new Error(opened.error);
  const at = { docId: opened.value.docId, pageIndex };
  return { at, texts: texts(at) };
}

/**
 * @param at The page.
 * @returns Its text regions.
 */
function texts(at: { docId: string; pageIndex: number }) {
  const listed = engine.getTextObjects(at);
  if (!listed.ok) throw new Error(listed.error);
  return listed.value;
}

/**
 * @param at The page.
 * @returns Its pixels at double size, with some ink among them.
 */
function pixels(at: { docId: string; pageIndex: number }) {
  const page = engine.renderPage(at, { width: 1000, height: 400 });
  if (!page.ok) throw new Error(page.error);
  expect(page.value.pixels.some((value, index) => index % 4 === 0 && value < 100)).toBe(true);
  return page.value.pixels;
}

const JUMP = "BT /F1 10 Tf 20 100 Td [(Left) -600 (te) 30 (xt) -15000 (right) -600 (link)] TJ ET";

it("splits one object at a jump across the page and keeps every glyph in place", () => {
  const bytes = courierPage(JUMP);
  const plain = engine.open(bytes.slice(0));
  if (!plain.ok) throw new Error(plain.error);
  const before = pixels({ docId: plain.value.docId, pageIndex: 0 });
  const { at, texts: found } = open(bytes);
  expect(found.map(({ text }) => text)).toEqual(["Left text", "right link"]);
  expect(found[1]!.bounds.x).toBeGreaterThan(200);
  expect(pixels(at)).toEqual(before);
});

it("keeps the other side of the object when one side is edited, saved and reopened", async () => {
  const { at, texts: found } = open(courierPage(JUMP));
  const [left, right] = found;
  const runs = right!.runs!.map((run, index) => (index ? run : { ...run, text: "wrong " }));
  const edited = await engine.editPageText(at, right!.id, "edit-1", runs);
  expect(edited.ok).toBe(true);
  const saved = engine.assemble([{ ...at, rotation: 0 }]);
  if (!saved.ok) throw new Error(saved.error);
  const [savedLeft, savedRight] = open(saved.value).texts;
  expect(savedLeft).toMatchObject({ text: "Left text", bounds: left!.bounds });
  expect(savedRight!.text).toBe("wrong link");
  engine.togglePageTextEdit(at, "edit-1", false);
  expect(texts(at).map(({ text }) => text)).toEqual(["Left text", "right link"]);
});

it("leaves a loosely justified line whole", () => {
  const { texts: found } = open(courierPage("BT /F1 10 Tf 20 100 Td [(aa) -950 (bb) -950 (cc) -950 (dd)] TJ ET"));
  expect(found).toHaveLength(1);
});

it("does not rewrite a page that was only looked at", () => {
  const { at } = open(courierPage(JUMP));
  const saved = engine.assemble([{ ...at, rotation: 0 }]);
  if (!saved.ok) throw new Error(saved.error);
  const bytes = Buffer.from(saved.value);
  const start = bytes.indexOf("stream\r\n", bytes.indexOf("/FlateDecode")) + "stream\r\n".length;
  expect(inflateSync(bytes.subarray(start, bytes.indexOf("\r\nendstream", start))).toString("latin1")).toContain(
    "-15000",
  );
});

it("still reads the corpus page whose word gaps are pen moves as one line", () => {
  expect(open(corpusFile(samples.latex.file), samples.latex.pageIndex).texts).toHaveLength(1);
});
