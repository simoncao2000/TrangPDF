import { beforeAll, describe, expect, it } from "bun:test";
import { editableBlock } from "../page-text/block-items";
import { moveBlock } from "../page-text/block-layout";
import { detectTextBlocks } from "../page-text/text-blocks";
import { pdfiumWasm } from "../testing/fixtures";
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

describe("text written after a blank in the same string", () => {
  /** What Courier advances for one character at 12 points. */
  const LETTER = 7.2;

  /**
   * @param stream The page's text.
   * @returns The page and a reader of its text.
   */
  function read(stream: string) {
    const opened = engine.open(textPage(stream, 200));
    if (!opened.ok) throw new Error(opened.error);
    const at = { docId: opened.value.docId, pageIndex: 0 };
    /** @returns The page's text now. */
    const objects = () => {
      const listed = engine.getTextObjects(at);
      if (!listed.ok) throw new Error(listed.error);
      return listed.value;
    };
    return { at, objects };
  }

  it.each([
    [" Simon", 1],
    // PDFium reads several blanks as one, but still places the letters after all of them.
    ["  Simon", 2],
  ])("tells where the letters of '%s' start", (text, blanks) => {
    const { objects } = read(`BT /F1 12 Tf 50 100 Td (${text}) Tj ET\n`);
    const run = objects()[0]!.runs![0]!;
    expect(run.baseline!.x).toBeCloseTo(50, 3);
    expect(run.textStart!.x).toBeCloseTo(50 + blanks * LETTER, 3);
  });

  it.each([
    ["starts with a letter", "(Simon) Tj"],
    ["is pulled back over its blank", "-10 Tw ( Simon) Tj"],
  ])("says nothing about text that %s", (_name, text) => {
    const { objects } = read(`BT /F1 12 Tf 50 100 Td ${text} ET\n`);
    expect(objects()[0]!.runs![0]!.textStart).toBeUndefined();
  });

  it.each([
    ["a paragraph", "( Simon Cao) Tj", 50 + LETTER],
    ["a bulleted line", "(\\267) Tj ( Simon Cao) Tj", 50 + 2 * LETTER],
  ])("keeps the letters of %s in place when it is moved", async (_name, text, left) => {
    const { at, objects } = read(`BT /F1 12 Tf 50 100 Td ${text} ET\n`);
    const block = editableBlock(detectTextBlocks(objects())[0]!, objects());
    expect(block.items[0]!.firstLeft).toBeCloseTo(left, 2);
    const moved = await engine.rewritePageBlock(at, moveBlock(block, { x: 10, y: 0 }), "moved");
    expect(moved.ok).toBe(true);
    const name = objects()
      .flatMap(({ runs }) => runs!)
      .find((run) => run.text.includes("Simon"))!;
    expect((name.textStart ?? name.baseline)!.x).toBeCloseTo(left + 10, 2);
  });
});
