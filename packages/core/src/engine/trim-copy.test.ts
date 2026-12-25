/** What a built file still holds of pages that were left out. */
import { beforeAll, expect, it } from "bun:test";
import { Buffer } from "node:buffer";
import { inflateSync } from "node:zlib";
import { createTestEngine, type FakeBitmap } from "../testing/fixtures";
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
  const look = "/Type /XObject /Subtype /Form /BBox [0 0 9 9]";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R /AcroForm 6 0 R /StructTreeRoot 21 0 R >>",
    "<< /Type /Pages /Count 3 /Kids [3 0 R 4 0 R 5 0 R] >>",
    `<< ${page} [7 0 R 10 0 R 13 0 R 16 0 R] >>`,
    `<< ${page} 24 0 R /Contents 26 0 R >>`,
    `<< ${page} [<< /Type /Annot /Subtype /Square /Rect [9 9 20 20] /P 5 0 R >>] >>`,
    "<< /Fields [7 0 R 8 0 R 9 0 R 12 0 R 28 0 R 18 0 R] /CO [8 0 R 7 0 R] /XFA [(datasets) 19 0 R] >>",
    widget(3, "first", "/V (FIRSTKEPT) /MK << /CA#20B (\\(\\)) >>"),
    widget(4, "second", "/V (SECONDLEFT) /AP << /N 20 0 R >>"),
    "<< /T (person) /V (GROUPLEFT) /Kids [10 0 R 11 0 R] >>",
    widget(3, "name", "/Parent 9 0 R /V (NAMEKEPT)"),
    widget(4, "number", "/Parent 9 0 R /V (NUMBERLEFT)"),
    "<< /FT /Tx /T (shared) /V (SHAREDKEPT) /Kids [13 0 R 14 0 R] >>",
    widget(3, "", "/Parent 12 0 R"),
    widget(4, "", "/Parent 12 0 R /TU (WIDGETLEFT)"),
    "<< /Parent 28 0 R /Ff 49152 /T (choice) /V /1 /Opt [(OPTIONLEFT) (OPTIONKEPT)] /Kids [17 0 R 16 0 R] >>",
    widget(3, "", "/Parent 15 0 R /AS /1 /AP << /N << /1 25 0 R >> >>"),
    widget(4, "", "/Parent 15 0 R /TU (BUTTONLEFT) /AS 27 0 R /AP << /N << /0 25 0 R >> >>"),
    "<< /FT /Tx /T (unplaced) /V (UNPLACEDKEPT) >>",
    stream("", "<name>XFALEFT</name>"),
    stream(look, "BT (DRAWNLEFT) Tj ET"),
    "<< /Type /StructTreeRoot /K [22 0 R] >>",
    "<< /S /Form /P 21 0 R /K [<< /Type /OBJR /Obj 8 0 R >> << /Type /OBJR /Obj 23 0 R >>] >>",
    "<< /Type /Annot /Subtype /Text /Rect [9 9 20 20] /P 4 0 R /Contents (NOTELEFT) >>",
    "[8 0 R 11 0 R 14 0 R 17 0 R 23 0 R]",
    stream(look, "n"),
    stream("", "BT (TEXTLEFT) Tj ET"),
    "/Off",
    "<< /FT /Btn /T (set) /Kids [15 0 R] >>",
  ];
  return pdfOf(objects);
}

/**
 * Describes a book of three pages with one list of drawings, tags and bookmarks for all of them.
 * @param where Which object holds the list: every page or the page tree above them.
 * @returns The file.
 */
function bookPdf(where: "pages" | "tree"): ArrayBuffer {
  const [own, above] = where === "pages" ? ["/Resources 6 0 R", ""] : ["", "/Resources 6 0 R"];
  const page = `/Type /Page /Parent 2 0 R /MediaBox [0 0 320 320] ${own}`;
  const form = "/Type /XObject /Subtype /Form /BBox [0 0 320 320]";
  const [first, second] = ["/Type /StructElem /P 14 0 R /Pg 3 0 R", "/Type /StructElem /P 14 0 R /Pg 4 0 R"];
  return pdfOf([
    "<< /Type /Catalog /Pages 2 0 R /StructTreeRoot 13 0 R /Outlines 20 0 R /Dests << /there [4 0 R /Fit] >> >>",
    `<< /Type /Pages /Count 3 /Kids [3 0 R 4 0 R 5 0 R] ${above} >>`,
    `<< ${page} /Contents 7 0 R /Annots [<< /Subtype /Stamp /F 4 /Rect [0 0 320 320] /AP << /N 33 0 R >> >>] >>`,
    `<< ${page} /Contents 8 0 R >>`,
    `<< ${page} >>`,
    "<< /Font << /F1 12 0 R >> /XObject << /One 9 0 R /Two 10 0 R /My#20Logo 11 0 R /Deep 29 0 R /Veil 32 0 R /Seal 34 0 R >> " +
      "/ExtGState << /G1 << /ca 1 /SMask << /S /Alpha /G 31 0 R >> >> /G2 << /SMask << /S /Alpha /G 30 0 R >> >> >> >>",
    stream("", "/G1 gs /One Do /My#20Logo Do"),
    stream("", "/G2 gs /Two Do /My#20Logo Do"),
    stream(form, "BT /F1 12 Tf 9 200 Td (DRAWNKEPT) Tj ET /Deep Do"),
    stream(`${form} /Resources 35 0 R`, "BT /F1 12 Tf 9 200 Td (DRAWNLEFT) Tj ET /Frame Do"),
    stream(`${form} /Resources 35 0 R`, "BT /F1 12 Tf 9 150 Td (LOGOKEPT) Tj ET /Line Do"),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /StructTreeRoot /K 14 0 R /ParentTree << /Nums [0 [15 0 R 17 0 R] 1 [16 0 R 17 0 R 18 0 R]] >> >>",
    "<< /Type /StructElem /S /Document /P 13 0 R /K [15 0 R 16 0 R 17 0 R 18 0 R 19 0 R] >>",
    `<< ${first} /S /Figure /Alt (PICTUREKEPT) /K 0 >>`,
    `<< ${second} /S /Figure /Alt (PICTURELEFT) /K [0] >>`,
    `<< ${first} /S /P /ActualText (BOTHLEFT) /K [1 << /Type /MCR /Pg 4 0 R /MCID 1 >>] >>`,
    "<< /Type /StructElem /S /Sect /P 14 0 R /K << /Type /StructElem /S /Span /Pg 4 0 R /E (SHORTLEFT) /K 2 >> >>",
    "<< /Type /StructElem /S /Part /P 14 0 R /T (NOTHINGKEPT) >>",
    "<< /Type /Outlines /First 21 0 R /Last 26 0 R /Count 6 >>",
    "<< /Title (CHAPTERKEPT) /Parent 20 0 R /Next 24 0 R /First 22 0 R /Last 23 0 R /Count 2 /Dest [3 0 R /Fit] >>",
    "<< /Title (SECTIONLEFT) /Parent 21 0 R /Next 23 0 R /Dest /there >>",
    "<< /Title (SECTIONKEPT) /Parent 21 0 R /Prev 22 0 R /Next 99 0 R /A << /S /GoTo /D [5 0 R /Fit] >> >>",
    "<< /Title (MIDDLELEFT) /Parent 20 0 R /Prev 21 0 R /Next 25 0 R /Dest [4 0 R /Fit] >>",
    "<< /Title (PARTKEPT) /Parent 20 0 R /Prev 24 0 R /Next 26 0 R /First 27 0 R /Last 28 0 R /Count -2 /Dest [4 0 R /Fit] >>",
    "<< /Title (WEBKEPT) /Parent 20 0 R /Prev 25 0 R /A << /S /URI /URI (https://example.com) >> >>",
    "<< /Title (INSIDEKEPT) /Parent 25 0 R /Next 28 0 R /Dest [5 0 R /Fit] >>",
    "<< /Title (INSIDELEFT) /Parent 25 0 R /Prev 27 0 R /Dest [4 0 R /Fit] >>",
    stream(`${form} /Resources 6 0 R`, "BT /F1 12 Tf 9 100 Td (DEEPKEPT) Tj ET"),
    stream(`${form} /Group << /S /Transparency >>`, "BT /F1 12 Tf 9 200 Td (MASKLEFT) Tj ET"),
    stream(`${form} /Group << /S /Transparency >>`, "/Veil Do"),
    stream(form, "0 90 320 90 re f % VEILKEPT"),
    stream(form, "/Seal Do"),
    stream(form, "9 9 20 20 re f % SEALKEPT"),
    "<< /Font << /F1 12 0 R >> /XObject << /Line 36 0 R /Frame 37 0 R >> >>",
    stream(form, "9 140 99 2 re f % LINEKEPT"),
    stream(form, "9 9 99 99 re f % FRAMELEFT"),
  ]);
}

/**
 * Describes three pages that inherit a list of drawings with a very long text in it. The first and the
 * third page use different ones.
 * @returns The file.
 */
function wallpaperPdf(): ArrayBuffer {
  const page = "/Type /Page /Parent 2 0 R /MediaBox [0 0 320 320]";
  const fade = "/ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 320 0] /Extend [true true]";
  const colors = "/FunctionType 2 /Domain [0 1] /C0 [0 0 0] /C1 [1 0 0] /N 1";
  const dots = `<< /PatternType 2 /Shading << ${fade} /Function << ${colors} >> /Note (${"dots".repeat(1e6)}) >> >>`;
  return pdfOf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count 3 /Kids [3 0 R 4 0 R 5 0 R] /Resources << /XObject << /X 9 0 R >> /Pattern << /P ${dots} >> >> >>`,
    `<< ${page} /Contents 6 0 R >>`,
    `<< ${page} /Contents 7 0 R >>`,
    `<< ${page} /Contents 8 0 R >>`,
    stream("", "/Pattern cs /P scn 0 0 200 200 re f"),
    stream("", "n"),
    stream("", "/X Do"),
    stream("/Type /XObject /Subtype /Form /BBox [0 0 320 320] /Resources << >>", "0 0 90 90 re f"),
  ]);
}

/**
 * Describes a stream.
 * @param entries Further entries of its dictionary.
 * @param data Its content.
 * @returns The object.
 */
function stream(entries: string, data: string): string {
  return `<< ${entries} /Length ${data.length} >>\nstream\n${data}\nendstream`;
}

/**
 * Writes a PDF.
 * @param objects Its objects from number 1, the catalog first.
 * @returns The file.
 */
function pdfOf(objects: readonly string[]): ArrayBuffer {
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
      text += `\n${inflateSync(pdf.subarray(index + 8, pdf.indexOf("endstream", index))).toString("latin1")}`;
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
 * @param source The file to take the pages from.
 * @returns The words left in the file, and the fields of each page.
 */
async function build(pageIndexes: readonly number[], flatten: boolean, source = formPdf()) {
  const docId = await openBytes(source);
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
  expect(built.words).toEqual(["FIRSTKEPT", "NAMEKEPT", "OPTIONKEPT", "SHAREDKEPT", "UNPLACEDKEPT"]);
  expect(built.fields.map((page) => page.map(({ name, value }) => [name, value]))).toEqual([
    [
      ["first", "FIRSTKEPT"],
      ["person.name", "NAMEKEPT"],
      ["shared", "SHAREDKEPT"],
      ["set.choice", "OPTIONKEPT"],
    ],
    [],
  ]);
  expect(built.raw).not.toContain("/XFA");
  expect(built.raw.slice(built.raw.lastIndexOf("trailer"))).toMatch(/^trailer\s*<<\s*\/Root 1 0 R\s*\/Size \d+/);
});

it("keeps a button's export value when another button of its group was left out", async () => {
  const [all, some] = [await build([0, 1, 2], false), await build([0], false)];
  for (const { fields } of [all, some])
    expect(fields[0]!.find(({ name }) => name === "set.choice")).toMatchObject({
      exportValue: "OPTIONKEPT",
      checked: true,
    });
});

it("forgets which button was chosen when only that button was left out", async () => {
  const [all, some] = [await build([0, 1, 2], false), await build([1], false)];
  expect(all.raw).toContain("/V/1");
  expect(some.fields[0]!.find(({ name }) => name === "set.choice")).toMatchObject({ checked: false });
  expect(some.raw).not.toContain("/V/1");
});

it("keeps the whole form when every page stays, in any order", async () => {
  const built = await build([2, 1, 0], false);
  const all =
    "BUTTONLEFT DRAWNLEFT FIRSTKEPT GROUPLEFT NAMEKEPT NOTELEFT NUMBERLEFT OPTIONKEPT OPTIONLEFT SECONDLEFT SHAREDKEPT TEXTLEFT UNPLACEDKEPT WIDGETLEFT XFALEFT";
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

for (const where of ["pages", "tree"] as const) {
  it(`leaves out drawings, tags and bookmarks of a page when the ${where} share one list of drawings`, async () => {
    const kept = "CHAPTER DEEP DRAWN INSIDE LINE LOGO NOTHING PART PICTURE SEAL SECTION VEIL WEB".split(" ");
    const { words: found, raw } = await build([0, 2], false, bookPdf(where));
    expect(found).toEqual(kept.map((word) => `${word}KEPT`));
    const flat = await build([0, 2], true, bookPdf(where));
    expect(flat.words.filter((word) => word.endsWith("LEFT"))).toEqual([]);
    /** @param number An object. @returns The entries of a bookmark that place it among the others. */
    const links = (number: number) =>
      new RegExp(`\\n${number} 0 obj\\r\\n(.*)`)
        .exec(raw)?.[1]
        ?.match(/\/(First|Last|Prev|Next|Count) ?-?\d+/g)
        ?.sort();
    expect(links(20)).toEqual(["/Count 4", "/First 21", "/Last 26"]);
    expect(links(21)).toEqual(["/Count 1", "/First 23", "/Last 23", "/Next 25"]);
    expect(links(23)).toBeUndefined();
    expect(links(25)).toEqual(["/Count -1", "/First 27", "/Last 27", "/Next 26", "/Prev 21"]);
    expect(links(26)).toEqual(["/Prev 25"]);
    expect(links(27)).toBeUndefined();
  });
}

it("draws the pages that stay as before", async () => {
  for (const source of [bookPdf("pages"), bookPdf("tree"), wallpaperPdf()]) {
    const docId = await openBytes(source);
    const parts = [0, 2].map((pageIndex) => ({ docId, pageIndex, rotation: 0 }) as const);
    const copy = await openBytes((await engine.call("assemble", { parts }).promise).bytes);
    const before = [await pixels(docId, 0), await pixels(docId, 2)];
    expect(before[0]!.some((value) => value < 128)).toBe(true);
    expect([await pixels(copy, 0), await pixels(copy, 1)]).toEqual(before);
  }
});

/**
 * Describes four pages that take their size, turn and drawings from two branches of the page tree.
 * @returns The file.
 */
function branchesPdf(): ArrayBuffer {
  const form = "/Type /XObject /Subtype /Form /BBox [0 0 320 320] /Resources << >>";
  const note = "/Annots [<< /Subtype /Stamp /F 4 /Rect [9 9 40 40] /AP << /N 11 0 R >> >>]";
  return pdfOf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 4 /Kids [3 0 R 4 0 R] >>",
    "<< /Parent 2 0 R /Count 2 /Kids [5 0 R 6 0 R] /MediaBox [0 0 200 320] /Resources << /XObject << /A 9 0 R >> >> >>",
    "<< /Parent 2 0 R /Count 2 /Kids [7 0 R 8 0 R] /MediaBox [0 0 320 99] /Rotate 90 /Resources << /XObject << /A 10 0 R >> >> >>",
    ...[3, 3, 4, 4].map((parent) => `<< /Type /Page /Parent ${parent} 0 R /Contents 12 0 R ${note} >>`),
    stream(form, "0 0 90 90 re f"),
    stream(form, "50 50 200 40 re f"),
    stream(form, "0.5 g 0 0 320 320 re f"),
    stream("", "/A Do"),
  ]);
}

it("keeps the size, turn and drawings that pages take from the page tree", async () => {
  const { docId, pages } = await engine.call("open", { source: { bytes: branchesPdf() } }).promise;
  const before = await Promise.all(pages.map((_, index) => pixels(docId, index)));
  expect(new Set(before.map((picture) => picture.join())).size).toBe(2);
  for (const flatten of [false, true])
    for (const order of [[0, 1, 2, 3], [3, 0, 2, 1], [0], [2], [1, 3]]) {
      const parts = order.map((pageIndex) => ({ docId, pageIndex, rotation: 0 }) as const);
      const { bytes } = await engine.call("assemble", { parts, flatten }).promise;
      const copy = await engine.call("open", { source: { bytes } }).promise;
      expect(copy.pages).toEqual(order.map((index) => pages[index]!));
      for (const [index, source] of order.entries()) expect(await pixels(copy.docId, index)).toEqual(before[source]!);
    }
});

/**
 * Draws a page.
 * @param docId Its document.
 * @param pageIndex Its index.
 * @returns Its pixels.
 */
async function pixels(docId: string, pageIndex: number): Promise<Uint8ClampedArray> {
  const { bitmap } = await engine.call("renderPage", { docId, pageIndex, width: 320, height: 320 }).promise;
  return (bitmap as unknown as FakeBitmap).pixels;
}
