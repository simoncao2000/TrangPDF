/** What a built file still holds of the fields and annotations of pages that were left out. */
import { beforeAll, expect, it } from "bun:test";
import { Buffer } from "node:buffer";
import { inflateSync } from "node:zlib";
import { createTestEngine } from "../testing/fixtures";
import type { EngineClient } from "./engine-client";
import type { FormField } from "../forms/form-field";

let engine: EngineClient;

beforeAll(async () => {
  engine = await createTestEngine();
});

/**
 * Describes a text widget with an appearance that draws its value.
 * @param page Object number of its page.
 * @param name The field name, or nothing for a widget of a shared field.
 * @param more Further entries of the widget.
 * @returns The dictionary.
 */
function widget(page: number, name: string, more: string): string {
  const field = name ? `/FT /Tx /T (${name})` : "";
  return `<< /Type /Annot /Subtype /Widget /F 4 /Rect [72 72 272 92] /P ${page} 0 R ${field} ${more} >>`;
}

/**
 * Describes a form of three pages with every way a field can be tied to more than its own page.
 * @returns The file.
 */
function formPdf(): ArrayBuffer {
  const page = "/Type /Page /Parent 2 0 R /MediaBox [0 0 320 320] /Annots";
  const drawn = "BT (DRAWNLEFT) Tj ET";
  const data = "<name>XFALEFT</name>";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R /AcroForm 6 0 R /StructTreeRoot 21 0 R >>",
    "<< /Type /Pages /Count 3 /Kids [3 0 R 4 0 R 5 0 R] >>",
    `<< ${page} [7 0 R 10 0 R 13 0 R 16 0 R] >>`,
    `<< ${page} 24 0 R /Contents 26 0 R >>`,
    `<< ${page} [<< /Type /Annot /Subtype /Square /Rect [9 9 20 20] /P 5 0 R >>] >>`,
    "<< /Fields [7 0 R 8 0 R 9 0 R 12 0 R 15 0 R 18 0 R] /CO [8 0 R 7 0 R] /XFA [(datasets) 19 0 R] >>",
    widget(3, "first", "/V (FIRSTKEPT) /MK << /CA#20B (\\(\\)) >>"),
    widget(4, "second", "/V (SECONDLEFT) /AP << /N 20 0 R >>"),
    "<< /T (person) /V (GROUPLEFT) /Kids [10 0 R 11 0 R] >>",
    widget(3, "name", "/Parent 9 0 R /V (NAMEKEPT)"),
    widget(4, "number", "/Parent 9 0 R /V (NUMBERLEFT)"),
    "<< /FT /Tx /T (shared) /V (SHAREDKEPT) /Kids [13 0 R 14 0 R] >>",
    widget(3, "", "/Parent 12 0 R"),
    widget(4, "", "/Parent 12 0 R /TU (WIDGETLEFT)"),
    "<< /FT /Btn /Ff 49152 /T (choice) /V /1 /Opt [(one) (two)] /Kids [17 0 R 16 0 R] >>",
    widget(3, "", "/Parent 15 0 R /AS /1 /AP << /N << /1 25 0 R >> >>"),
    widget(4, "", "/Parent 15 0 R /TU (BUTTONLEFT) /AS 27 0 R /AP << /N << /0 25 0 R >> >>"),
    "<< /FT /Tx /T (unplaced) /V (UNPLACEDKEPT) >>",
    `<< /Length ${data.length} >>\nstream\n${data}\nendstream`,
    `<< /Type /XObject /Subtype /Form /BBox [0 0 9 9] /Length ${drawn.length} >>\nstream\n${drawn}\nendstream`,
    "<< /Type /StructTreeRoot /K [22 0 R] >>",
    "<< /S /Form /P 21 0 R /K [<< /Type /OBJR /Obj 8 0 R >> << /Type /OBJR /Obj 23 0 R >>] >>",
    "<< /Type /Annot /Subtype /Text /Rect [9 9 20 20] /P 4 0 R /Contents (NOTELEFT) >>",
    "[8 0 R 11 0 R 14 0 R 17 0 R 23 0 R]",
    "<< /Type /XObject /Subtype /Form /BBox [0 0 9 9] /Length 1 >>\nstream\nn\nendstream",
    "<< /Length 21 >>\nstream\nBT (TEXTLEFT) Tj ET n\nendstream",
    "/Off",
  ];
  let pdf = "%PDF-1.7\n";
  const rows = objects.map((body, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  const size = objects.length + 1;
  const xref = pdf.length;
  pdf += `xref\n0 ${size}\n0000000000 65535 f \n${rows.join("")}trailer\n<< /Size ${size} /Root 1 0 R >>\n`;
  return new TextEncoder().encode(`${pdf}startxref\n${xref}\n%%EOF`).buffer;
}

/**
 * Lists the marked words anywhere in a file, compressed streams included.
 * @param bytes The file.
 * @returns The words, sorted.
 */
function words(bytes: ArrayBuffer): string[] {
  const pdf = Buffer.from(bytes);
  let text = pdf.toString("latin1");
  for (const { index } of text.matchAll(/stream\r\n/g)) {
    if (text.slice(index - 3, index) === "end") continue;
    try {
      text += inflateSync(pdf.subarray(index + 8, pdf.indexOf("endstream", index))).toString("latin1");
    } catch {
      // Not every stream is compressed.
    }
  }
  return [...new Set(text.match(/[A-Z]+(?:LEFT|KEPT)\b/g))].sort();
}

/**
 * Opens a file.
 * @param bytes The file.
 * @returns Its document id.
 */
async function openBytes(bytes: ArrayBuffer): Promise<string> {
  return (await engine.call("open", { source: { bytes } }).promise).docId;
}

/**
 * Builds a file from some pages of the form.
 * @param pageIndexes The pages to keep.
 * @param flatten Whether to draw the fields into the pages.
 * @returns The words left in the file, and the fields of each page.
 */
async function build(pageIndexes: readonly number[], flatten: boolean) {
  const docId = await openBytes(formPdf());
  const parts = pageIndexes.map((pageIndex) => ({ docId, pageIndex, rotation: 0 }) as const);
  const { bytes } = await engine.call("assemble", { parts, flatten }).promise;
  await engine.call("close", { docId }).promise;
  const copy = await engine.call("open", { source: { bytes } }).promise;
  const fields: FormField[][] = [];
  for (const pageIndex of pageIndexes.keys())
    fields.push(await engine.call("getFormFields", { docId: copy.docId, pageIndex }).promise);
  await engine.call("close", { docId: copy.docId }).promise;
  return { words: words(bytes), fields, raw: Buffer.from(bytes).toString("latin1") };
}

it("keeps nothing of the fields and notes of a page that was left out", async () => {
  const built = await build([0, 2], false);
  expect(built.words).toEqual(["FIRSTKEPT", "NAMEKEPT", "SHAREDKEPT", "UNPLACEDKEPT"]);
  expect(built.fields.map((page) => page.map(({ name, value }) => [name, value]))).toEqual([
    [
      ["first", "FIRSTKEPT"],
      ["person.name", "NAMEKEPT"],
      ["shared", "SHAREDKEPT"],
      ["choice", "two"],
    ],
    [],
  ]);
  expect(built.raw).not.toContain("/XFA");
  expect(built.raw.slice(built.raw.lastIndexOf("trailer"))).toMatch(/^trailer\s*<<\s*\/Root 1 0 R\s*\/Size \d+/);
});

it("keeps a button's export value when another button of its group was left out", async () => {
  const [all, some] = [await build([0, 1, 2], false), await build([0], false)];
  for (const { fields } of [all, some])
    expect(fields[0]!.find(({ name }) => name === "choice")).toMatchObject({ exportValue: "two", checked: true });
});

it("forgets which button was chosen when only that button was left out", async () => {
  const [all, some] = [await build([0, 1, 2], false), await build([1], false)];
  expect(all.raw).toContain("/V/1");
  expect(some.fields[0]!.find(({ name }) => name === "choice")).toMatchObject({ checked: false });
  expect(some.raw).not.toContain("/V/1");
});

it("keeps the whole form when every page stays, in any order", async () => {
  const built = await build([2, 1, 0], false);
  const all =
    "BUTTONLEFT DRAWNLEFT FIRSTKEPT GROUPLEFT NAMEKEPT NOTELEFT NUMBERLEFT SECONDLEFT SHAREDKEPT TEXTLEFT UNPLACEDKEPT WIDGETLEFT XFALEFT";
  expect(built.words).toEqual(all.split(" "));
  expect(built.fields.map((page) => page.length)).toEqual([0, 4, 4]);
});

it("keeps nothing of a left-out page when a page of another file is added", async () => {
  const [base, form] = [await openBytes(formPdf()), await openBytes(formPdf())];
  const parts = [
    { docId: base, pageIndex: 2, rotation: 0 },
    { docId: form, pageIndex: 0, rotation: 0 },
  ] as const;
  const { bytes } = await engine.call("assemble", { parts }).promise;
  await Promise.all([base, form].map((docId) => engine.call("close", { docId }).promise));
  expect(words(bytes)).toEqual(["FIRSTKEPT", "NAMEKEPT", "UNPLACEDKEPT"]);
});

it("keeps only what its pages show in a flattened copy", async () => {
  expect((await build([0, 2], true)).words).toEqual([]);
  expect((await build([0, 1, 2], true)).words).toEqual(["DRAWNLEFT", "NOTELEFT", "SECONDLEFT", "TEXTLEFT"]);
});
