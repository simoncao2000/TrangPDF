import { beforeAll, expect, it } from "bun:test";
import { editableBlock } from "../page-text/block-items";
import type { EditableBlock } from "../page-text/block-layout";
import type { PageTextObject } from "../page-text/page-text";
import { detectTextBlocks } from "../page-text/text-blocks";
import { corpusFile, pdfiumWasm } from "../testing/fixtures";
import { PdfiumEngine } from "./pdfium-engine";

const cases = ["character", "word", "line", "shuffled", "missing spaces"] as const;
let engine: PdfiumEngine;

beforeAll(async () => {
  engine = await PdfiumEngine.create(pdfiumWasm());
});

/**
 * Writes separate PDF text objects at known Courier advances.
 * @param mode The source text fragmentation.
 * @param styledRotation Whether to rotate the baseline and style the second word.
 * @returns A deterministic one-page PDF.
 */
function invoice(mode: (typeof cases)[number], styledRotation = false): ArrayBuffer {
  const label = "Invoice total";
  const price = "$120.00";
  const glyphs = [...label].map((text, index) => ({ text, x: 36 + index * 7.2 }));
  const priceGlyphs = [...price].map((text, index) => ({ text, x: 220 + index * 7.2 }));
  const words = [
    { text: "Invoice", x: 36 },
    { text: "total", x: 93.6 },
    { text: price, x: 220 },
  ];
  const characters = [...glyphs, ...priceGlyphs];
  const fragments = {
    character: characters,
    word: words,
    line: [
      { text: label, x: 36 },
      { text: price, x: 220 },
    ],
    shuffled: characters.filter(({ text }) => text !== " ").reverse(),
    "missing spaces": characters.filter(({ text }) => text !== " "),
  }[mode];
  const stream = fragments
    .map(({ text, x }) => {
      if (!styledRotation) return `BT /F1 12 Tf 1 0 0 1 ${x} 100 Tm (${text}) Tj ET\n`;
      const placement = `0 1 -1 0 150 ${x}`;
      const styled = styledRotation && x >= 93 && x < 220;
      const face = styled ? "F2" : "F1";
      const color = styled ? "0 0 1 rg " : "";
      return `q ${color}BT /${face} 12 Tf ${placement} Tm (${text}) Tj ET Q\n`;
    })
    .join("");
  const height = styledRotation ? 320 : 200;
  return textPage(stream, height, styledRotation);
}

/**
 * Wraps an ASCII PDF content stream in a one-page Courier fixture.
 * @param stream The page's content stream.
 * @param height The page height in PDF points.
 * @param bold Whether to include Courier Bold.
 * @returns The serialized PDF.
 */
function textPage(stream: string, height: number, bold = false): ArrayBuffer {
  const fonts = bold ? "/F1 4 0 R /F2 6 0 R" : "/F1 4 0 R";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 ${height}] ` +
      `/Resources << /Font << ${fonts} >> >> /Contents 5 0 R >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
  ];
  if (bold) objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>");
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  const size = objects.length + 1;
  pdf += `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf).buffer;
}

/**
 * Unwraps an engine result for the test.
 * @param result The engine result.
 * @returns The success value.
 */
function value<T>(result: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

const cells = "BT /F1 10 Tf 1 0 0 1 40 100 Tm (Qty) Tj ET\nBT /F1 10 Tf 1 0 0 1 60 100 Tm (5) Tj ET\n";

it("edits a cell across a 2 pt gap and preserves its neighbor and divider through save", async () => {
  const divider = "0.5 w 59 80 m 59 110 l S\n";
  const { docId } = value(engine.open(textPage(divider + cells, 240)));
  const at = { docId, pageIndex: 0 };
  try {
    const regions = value(engine.getTextObjects(at));
    expect(regions.map(({ text }) => text)).toEqual(["Qty", "5"]);
    const [label, count] = regions;
    const run = label?.runs?.[0];
    if (!label || !count || !run) throw new Error("Expected two editable cells");
    expect(value(engine.getTextObjectAt(at, { x: 43, y: 103 }))).toEqual(label);
    const size = { width: 1280, height: 960 };
    // Sample the stroke four times per point, ten points below the text baseline.
    const sample = 4 * (600 * size.width + 234);
    const before = value(engine.renderPage(at, size)).pixels.slice(sample, sample + 16);
    expect(before[8]).toBeLessThan(255);
    value(await engine.editPageText(at, label.id, "table-cell-edit", [{ ...run, text: "QTY" }]));
    expect(value(engine.getTextObjects(at))).toContainEqual(count);
    const reopened = value(engine.open(value(engine.assemble([{ ...at, rotation: 0 }])))).docId;
    try {
      const savedAt = { docId: reopened, pageIndex: 0 };
      const saved = value(engine.getTextObjects(savedAt));
      expect(saved.map(({ text }) => text).sort()).toEqual(["5", "QTY"]);
      expect(saved.find(({ text }) => text === "5")?.bounds).toEqual(count.bounds);
      expect(value(engine.renderPage(savedAt, size)).pixels.slice(sample, sample + 16)).toEqual(before);
    } finally {
      engine.close(reopened);
    }
  } finally {
    engine.close(docId);
  }
});

it("keeps one region across an underline and a vertical path in a neighboring row", () => {
  const paths = "0.5 w 40 98 m 66 98 l S 59 110 m 59 140 l S\n";
  const { docId } = value(engine.open(textPage(paths + cells, 240)));
  try {
    const regions = value(engine.getTextObjects({ docId, pageIndex: 0 }));
    expect(regions.map(({ text }) => text)).toEqual(["Qty5"]);
  } finally {
    engine.close(docId);
  }
});

it.each([
  {
    name: "borderless table",
    rightX: 77,
    rows: [
      ["Qty", "5"],
      ["Cost", "20"],
    ],
  },
  {
    name: "aligned columns",
    rightX: 180,
    rows: [
      ["Left top", "Right top"],
      ["Left bottom", "Right bottom"],
    ],
  },
])("keeps both rows of $name in separate regions", ({ rightX, rows }) => {
  const stream = rows
    .map(([left, right], index) => {
      const y = 100 - index * 14;
      return (
        `BT /F1 10 Tf 1 0 0 1 40 ${y} Tm (${left}) Tj ET\n` +
        `BT /F1 10 Tf 1 0 0 1 ${rightX} ${y} Tm (${right}) Tj ET\n`
      );
    })
    .join("");
  const { docId } = value(engine.open(textPage(stream, 240)));
  try {
    const regions = value(engine.getTextObjects({ docId, pageIndex: 0 }));
    expect(regions.map(({ text }) => text)).toEqual(rows.flat());
  } finally {
    engine.close(docId);
  }
});

for (const mode of cases) {
  it(`edits the imported invoice label in ${mode} order without changing the price`, async () => {
    const { docId } = value(engine.open(invoice(mode)));
    const at = { docId, pageIndex: 0 };
    const hit = value(engine.getTextObjectAt(at, { x: 52, y: 103 }));
    const regions = value(engine.getTextObjects(at));
    expect(regions.map(({ text }) => text).sort()).toEqual(["$120.00", "Invoice total"]);
    const label = regions.find(({ text }) => text === "Invoice total")!;
    const price = regions.find(({ text }) => text === "$120.00")!;
    expect(hit).toEqual(label);
    const changed = [{ ...label.runs![0]!, text: "Amount due" }];
    value(await engine.editPageText(at, label.id, "invoice-edit", changed));
    expect(value(engine.getTextObjects(at))).toContainEqual(price);
    value(engine.togglePageTextEdit(at, "invoice-edit", false));
    expect(value(engine.getTextObjects(at))).toContainEqual(label);
    value(engine.togglePageTextEdit(at, "invoice-edit", true));
    const bytes = value(engine.assemble([{ ...at, rotation: 0 }]));
    const reopened = value(engine.open(bytes)).docId;
    const saved = value(engine.getTextObjects({ docId: reopened, pageIndex: 0 }));
    expect(saved.map(({ text }) => text).sort()).toEqual(["$120.00", "Amount due"]);
    expect(saved.find(({ text }) => text === "$120.00")?.bounds).toEqual(price.bounds);
    expect(value(engine.findText(reopened, [0], "Invoice total", 2))).toHaveLength(0);
    expect(value(engine.findText(reopened, [0], "Amount due", 2))).toHaveLength(1);
    engine.close(reopened);
    engine.close(docId);
  });
}

it("preserves retained runs when editing shuffled objects and reopens them in geometry order", async () => {
  const { docId } = value(engine.open(invoice("shuffled")));
  const at = { docId, pageIndex: 0 };
  const label = value(engine.getTextObjects(at)).find(({ text }) => text === "Invoice total")!;
  const original = label.runs!;
  value(await engine.editPageText(at, label.id, "no-change", original));
  expect(value(engine.getTextObjects(at))).toContainEqual(label);
  const changed = [{ ...original[0]!, text: "i" }, ...original.slice(1)];
  value(await engine.editPageText(at, label.id, "replace-first", changed));
  const bytes = value(engine.assemble([{ ...at, rotation: 0 }]));
  const reopened = value(engine.open(bytes)).docId;
  const saved = value(engine.getTextObjects({ docId: reopened, pageIndex: 0 }));
  expect(saved.map(({ text }) => text).sort()).toEqual(["$120.00", "invoice total"]);
  expect(saved.find(({ text }) => text === "invoice total")?.runs?.[7]?.baseline).toEqual(original[7]?.baseline);
  engine.close(reopened);
  engine.close(docId);
});

it("preserves the paint order of a retained word over intervening artwork through save", async () => {
  const stream =
    "BT /F1 12 Tf 1 0 0 1 93.6 100 Tm (total) Tj ET\n" +
    "q 1 1 1 rg 36 98 50 12 re f Q\n" +
    "BT /F1 12 Tf 1 0 0 1 36 100 Tm (Invoice) Tj ET\n";
  const { docId } = value(engine.open(textPage(stream, 200)));
  const at = { docId, pageIndex: 0 };
  const pdfium = engine["pdfium"];
  const size = { width: 640, height: 400 };
  /** @param id The open document. @returns Its three objects in paint order. */
  const handles = (id: string) => {
    const page = engine["docs"].get(id)!.held.get(0)!;
    return Array.from({ length: pdfium.FPDFPage_CountObjects(page) }, (_, index) =>
      pdfium.FPDFPage_GetObject(page, index),
    );
  };
  /** @param id The open document. @returns RGBA bytes in the retained word's rectangle. */
  const crop = (id: string) => {
    const { pixels } = value(engine.renderPage({ ...at, docId: id }, size));
    const bytes = new Uint8Array(24 * 100 * 4);
    for (let row = 0; row < 24; row++) {
      const start = ((180 + row) * size.width + 72) * 4;
      bytes.set(pixels.subarray(start, start + 400), row * 400);
    }
    return bytes;
  };
  try {
    const [line] = value(engine.getTextObjects(at));
    const [first, second] = line!.runs!;
    expect([first?.text, second?.text]).toEqual(["Invoice ", "total"]);
    const original = handles(docId);
    const [changed, art, retained] = original;
    if (!changed || !art || !retained) throw new Error("Expected two words surrounding one path");
    const before = crop(docId);
    expect(before.some((byte) => byte < 255)).toBe(true);
    value(await engine.editPageText(at, line!.id, "artwork", [first!, { ...second!, text: "count" }]));
    expect(crop(docId).filter((byte, index) => byte !== before[index]).length).toBe(0);
    const edited = handles(docId);
    expect(edited[0]).not.toBe(changed);
    expect(edited.slice(1)).toEqual([art, retained]);

    value(engine.togglePageTextEdit(at, "artwork", false));
    expect(handles(docId)).toEqual(original);
    expect(value(engine.getTextObjects(at))[0]?.text).toBe("Invoice total");
    value(engine.togglePageTextEdit(at, "artwork", true));
    expect(handles(docId)).toEqual(edited);
    expect(crop(docId)).toEqual(before);

    const reopened = value(engine.open(value(engine.assemble([{ ...at, rotation: 0 }])))).docId;
    try {
      const saved = value(engine.getTextObjects({ ...at, docId: reopened }));
      expect(saved.map(({ text }) => text)).toEqual(["Invoice count"]);
      expect(crop(reopened)).toEqual(before);
      expect(handles(reopened).map((handle) => pdfium.FPDFPageObj_GetType(handle))).toEqual([1, 2, 1]);
    } finally {
      engine.close(reopened);
    }

    const [current] = value(engine.getTextObjects(at));
    const [invoiceRun, countRun] = current!.runs!;
    value(await engine.editPageText(at, current!.id, "reorder-artwork", [countRun!, invoiceRun!]));
    expect(value(engine.getTextObjects(at))[0]?.runs?.map(({ text }) => text)).toEqual(["count", "Invoice "]);
    value(engine.togglePageTextEdit(at, "reorder-artwork", false));
    value(engine.togglePageTextEdit(at, "artwork", false));
    expect(handles(docId)).toEqual(original);
    value(engine.togglePageTextEdit(at, "artwork", true));
    value(engine.togglePageTextEdit(at, "reorder-artwork", true));
    const reordered = value(engine.open(value(engine.assemble([{ ...at, rotation: 0 }])))).docId;
    try {
      expect(value(engine.getTextObjects({ ...at, docId: reordered }))[0]?.runs?.map(({ text }) => text)).toEqual([
        "count",
        "Invoice ",
      ]);
    } finally {
      engine.close(reordered);
    }
  } finally {
    engine.close(docId);
  }
});

it("reads rotated fragments and keeps the retained word’s font, color and baseline through save", async () => {
  const { docId } = value(engine.open(invoice("word", true)));
  const at = { docId, pageIndex: 0 };
  const hit = value(engine.getTextObjectAt(at, { x: 147, y: 95 }));
  expect(hit?.text).toBe("Invoice total");
  const [first, second] = hit!.runs!;
  expect([first?.text, second?.text]).toEqual(["Invoice ", "total"]);
  expect(second).toMatchObject({ bold: true, color: { r: 0, g: 0, b: 255 } });
  value(await engine.editPageText(at, hit!.id, "rotate-edit", [{ ...first!, text: "Balance " }, second!]));
  const reopened = value(engine.open(value(engine.assemble([{ ...at, rotation: 0 }])))).docId;
  const saved = value(engine.getTextObjects({ docId: reopened, pageIndex: 0 }));
  expect(saved.map(({ text }) => text).sort()).toEqual(["$120.00", "Balance total"]);
  const retained = saved.find(({ text }) => text === "Balance total")?.runs?.[1];
  expect(retained).toMatchObject({ bold: true, color: second!.color });
  expect(retained?.baseline?.x).toBeCloseTo(second!.baseline!.x, 3);
  expect(retained?.baseline?.y).toBeCloseTo(second!.baseline!.y, 3);
  engine.close(reopened);
  engine.close(docId);
});

/**
 * @param x The line's start.
 * @param y Its baseline.
 * @param text An ASCII line.
 * @returns The content stream that draws it in Courier 12.
 */
const tj = (x: number, y: number, text: string) => `BT /F1 12 Tf 1 0 0 1 ${x} ${y} Tm (${text}) Tj ET\n`;

/**
 * @param stream A page's content.
 * @returns The opened 320 by 240 page.
 */
function openPage(stream: string) {
  return { docId: value(engine.open(textPage(stream, 240))).docId, pageIndex: 0 };
}

/**
 * @param objects The page's text.
 * @param text The exact line.
 * @returns That line.
 */
function found(objects: readonly PageTextObject[], text: string): PageTextObject {
  const line = objects.find((object) => object.text === text);
  if (!line) throw new Error(`no line "${text}" in ${objects.map((object) => object.text).join(" | ")}`);
  return line;
}

/**
 * @param objects The page's text.
 * @param text The lone line to edit.
 * @returns The block the editor would open for it.
 */
function loneBlock(objects: readonly PageTextObject[], text: string): EditableBlock {
  const { id, bounds } = found(objects, text);
  const lines = [{ lineIds: [id], bounds, hardBreakAfter: true }];
  const block = { id, lineIds: [id], bounds, lines, right: bounds.x + bounds.width };
  return editableBlock(block, objects, { x: 0, y: 0, width: 320, height: 240 });
}

/**
 * @param block A block of one paragraph.
 * @param from Text in it.
 * @param to Its replacement.
 * @returns The block with the replacement typed.
 */
function retype(block: EditableBlock, from: string, to: string): EditableBlock {
  const [item] = block.items;
  const runs = item!.runs.map((run) => ({ ...run, text: run.text.replace(from, to) }));
  return { ...block, items: [{ ...item!, runs }] };
}

/**
 * @param at The page.
 * @param block The edited block.
 * @param idBase The prefix of the new ids.
 * @returns What changed.
 */
async function write(at: { docId: string; pageIndex: number }, block: EditableBlock, idBase = "new") {
  return value(await engine.rewritePageBlock(at, block, idBase));
}

/**
 * @param at The page.
 * @returns The saved file's text in content order.
 */
function savedText(at: { docId: string; pageIndex: number }): string {
  const saved = value(engine.assemble([{ ...at, rotation: 0 }]));
  const docId = value(engine.open(saved)).docId;
  return value(engine.getTextObjects({ docId, pageIndex: 0 }))
    .map((object) => object.text.trim())
    .join(" ");
}

it("keeps a line on one line after a same-width letter swap next to a rule at its ink end", async () => {
  const text = "Hello there wonderful world";
  const probe = found(value(engine.getTextObjects(openPage(tj(40, 100, text)))), text).bounds;
  const end = probe.x + probe.width;
  const at = openPage(`${tj(40, 100, text)}0.5 w ${end} 80 m ${end} 130 l S\n`);
  const block = loneBlock(value(engine.getTextObjects(at)), text);
  expect((await write(at, retype(block, "wonderful", "wonderfui"))).added).toHaveLength(1);
});

it("keeps a heading that ends at the column edge on one line after a same-width letter swap", async () => {
  const text = "A long heading that reaches the edge";
  const at = openPage(tj(40, 100, text));
  const block = loneBlock(value(engine.getTextObjects(at)), text);
  expect((await write(at, retype(block, "edge", "edga"))).added).toHaveLength(1);
});

it("adds no line when the same swap is made in a reopened wrapped line", async () => {
  const at = openPage(`${tj(40, 160, "Diploma")}${tj(150, 160, "Vancouver")}`);
  const block = loneBlock(value(engine.getTextObjects(at)), "Diploma");
  await write(at, retype(block, "Diploma", "Diploma in applied science"));
  const objects = value(engine.getTextObjects(at));
  const wrapped = detectTextBlocks(objects).find(({ lines }) => lines.length > 1)!;
  const reopened = editableBlock(wrapped, objects, { x: 0, y: 0, width: 320, height: 240 });
  // The widest line is the one that sets the column's edge.
  const [widest] = [...reopened.items[0]!.source].sort((a, b) => b.right - a.right);
  const text = widest!.runs
    .map((run) => run.text)
    .join("")
    .trim();
  await write(at, retype(reopened, text, `${text.slice(0, -1)}z`), "again");
  expect(value(engine.getTextObjects(at))).toHaveLength(objects.length);
});

it("moves every cell of the rows below a lengthened left cell", async () => {
  const rows = [
    ["Diploma", "Vancouver, BC", 200],
    ["Degree", "Toronto, ON", 184],
    ["Certificate", "Calgary, AB", 168],
  ] as const;
  const at = openPage(rows.map(([left, right, y]) => tj(40, y, left) + tj(150, y, right)).join(""));
  const before = value(engine.getTextObjects(at));
  const block = loneBlock(before, "Diploma");
  const { push } = await write(at, retype(block, "Diploma", "Diploma in applied science"));
  const after = value(engine.getTextObjects(at));
  expect(push.distance).toBeGreaterThan(5);
  for (const text of ["Degree", "Toronto, ON", "Certificate", "Calgary, AB"]) {
    expect(found(after, text).bounds.y).toBeCloseTo(found(before, text).bounds.y - push.distance, 1);
  }
});

it("keeps the reading order through a first wrap and a second edit", async () => {
  const at = openPage(`${tj(40, 200, "Diploma")}${tj(150, 200, "Vancouver")}${tj(40, 100, "Last row")}`);
  const block = loneBlock(value(engine.getTextObjects(at)), "Diploma");
  await write(at, retype(block, "Diploma", "Diploma in applied science"));
  expect(savedText(at)).toMatch(/^Diploma in applied science Vancouver Last row$/);
  const objects = value(engine.getTextObjects(at));
  const wrapped = detectTextBlocks(objects).find(({ lines }) => lines.length > 1)!;
  const reopened = editableBlock(wrapped, objects, { x: 0, y: 0, width: 320, height: 240 });
  await write(at, retype(reopened, "Diploma", "A Diploma"), "again");
  expect(savedText(at)).toMatch(/^A Diploma in applied science Vancouver Last row$/);
});

it("keeps the reading order when a paragraph grows", async () => {
  const lines = ["The first line of this paragraph is", "long enough to make it wrap and then", "it stops."];
  const at = openPage(`${lines.map((line, row) => tj(40, 200 - row * 15, line)).join("")}${tj(40, 60, "Footer")}`);
  const objects = value(engine.getTextObjects(at));
  const paragraph = detectTextBlocks(objects).find(({ lines }) => lines.length === 3)!;
  const block = editableBlock(paragraph, objects);
  await write(at, retype(block, "stops.", "stops only after quite a few more words are typed at its end."));
  expect(savedText(at)).toStartWith("The first line");
  expect(savedText(at)).toEndWith("at its end. Footer");
});

it("sends a horizontally scaled line to the line writer", () => {
  const at = openPage("BT /F1 12 Tf 60 Tz 1 0 0 1 40 100 Tm (Condensed line) Tj ET\n");
  expect(value(engine.getTextObjects(at))[0]!.lineWriterOnly).toBe(true);
});

it("sends a right-to-left line to the line writer", () => {
  const at = { docId: value(engine.open(corpusFile("text-rtl-arabic.pdf"))).docId, pageIndex: 0 };
  const lines = value(engine.getTextObjects(at)).filter(({ text }) => /\p{Script=Arabic}/u.test(text));
  expect(lines.length).toBeGreaterThan(0);
  expect(lines.every(({ lineWriterOnly }) => lineWriterOnly)).toBe(true);
});
