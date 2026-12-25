import { samples } from "../testing/corpus-pages";
import { beforeAll, describe, expect, it } from "bun:test";
import { editableBlock } from "../page-text/block-items";
import type { EditableBlock } from "../page-text/block-layout";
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
 * @param encoding Extra entries of the font, such as its encoding.
 * @returns The serialized PDF.
 */
function textPage(stream: string, height: number, bold = false, encoding = ""): ArrayBuffer {
  const fonts = bold ? "/F1 4 0 R /F2 6 0 R" : "/F1 4 0 R";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 ${height}] ` +
      `/Resources << /Font << ${fonts} >> >> /Contents 5 0 R >>`,
    `<< /Type /Font /Subtype /Type1 /BaseFont /Courier ${encoding}>>`,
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

const overlappingLines =
  [
    "BT /F1 10 Tf 40 100 Td (A) Tj 6 0 Td (B) Tj 9 0 Td (CD) Tj ET",
    "BT /F1 10 Tf 43 120 Td (W) Tj 6 0 Td (X) Tj 6 0 Td (YZ) Tj ET",
  ].join("\n") + "\n";

const coincidentLines = overlappingLines.replace(/43 120 Td.*ET/, "40 120 Td (A) Tj 6 0 Td (B) Tj 9 0 Td (CD) Tj ET");
const singleObjectLines = "BT /F1 10 Tf 40 100 Td (AB CD) Tj 0 20 Td (AB CD) Tj ET\n";
const overlaps = [
  ["overlapping", overlappingLines, 19.5, "WXYZ"],
  ["coincident identical", coincidentLines, 20, "AB CD"],
  ["coincident single-object", singleObjectLines, 20, "AB CD"],
] as const;

it.each(overlaps)("keeps %s lines intact after a move onto the same baseline and back", (_, pdf, dy, other) => {
  const { docId } = value(engine.open(textPage(pdf, 240)));
  const at = { docId, pageIndex: 0 };
  try {
    const before = value(engine.getTextObjects(at));
    expect(before.map(({ text }) => text)).toEqual(["AB CD", other]);
    const [moving, neighbor] = before;
    const rendered = value(engine.renderTextObject(at, moving!.id, 2));
    value(engine.movePageText(at, moving!.id, 0, dy));
    const after = value(engine.getTextObjects(at));
    expect(after.map(({ id, text }) => ({ id, text }))).toEqual(before.map(({ id, text }) => ({ id, text })));
    // PDFium reads only one of two lines drawn in the same place, so the gaps of the other cannot be measured there.
    expect({ ...neighbor!, ...after[1]! }).toEqual(neighbor!);
    expect(value(engine.renderTextObject(at, moving!.id, 2))).toEqual(rendered);
    value(engine.movePageText(at, moving!.id, 0, -dy));
    expect(value(engine.getTextObjects(at))).toEqual(before);
  } finally {
    engine.close(docId);
  }
});

it.each(overlaps)("preserves %s ink on reopen even if the baseline is regrouped", (_, pdf, dy) => {
  const { docId } = value(engine.open(textPage(pdf, 240)));
  const at = { docId, pageIndex: 0 };
  const size = { width: 320, height: 240 };
  try {
    const [moving] = value(engine.getTextObjects(at));
    value(engine.movePageText(at, moving!.id, 0, dy));
    const reopened = value(engine.open(value(engine.assemble([{ ...at, rotation: 0 }])))).docId;
    try {
      const savedAt = { ...at, docId: reopened };
      expect(value(engine.getTextObjects(savedAt)).length).toBeGreaterThan(0);
      expect(value(engine.renderPage(savedAt, size)).pixels).toEqual(value(engine.renderPage(at, size)).pixels);
    } finally {
      engine.close(reopened);
    }
  } finally {
    engine.close(docId);
  }
});

it("reads, selects and rewrites a paragraph whose lines end in the middle of a word", async () => {
  const lines = ["We published a very long exam-", "ple of the well-known way to des-", "cribe the tide."];
  const stream = `BT /F1 10 Tf 14 TL 40 150 Td ${lines.map((line) => `(${line}) Tj T*`).join(" ")} ET\n`;
  const { docId } = value(engine.open(textPage(stream, 200)));
  const at = { docId, pageIndex: 0 };
  try {
    const texts = () => value(engine.getTextObjects(at)).map(({ text }) => text);
    expect(texts()).toEqual(lines);
    const selection = value(engine.getTextSelection(at, { x: 41, y: 153 }, { x: 129, y: 125 }));
    expect(selection!.text).toBe(lines.join("\n"));
    const objects = value(engine.getTextObjects(at));
    const block = editableBlock(detectTextBlocks(objects)[0]!, objects);
    const [item] = block.items;
    const runs = item!.runs.map((run) => ({ ...run, text: run.text.replace("published", "printed") }));
    value(await engine.rewritePageBlock(at, { ...block, items: [{ ...item!, runs }] }, "new"));
    const words = (all: string[]) => all.join(" ").replaceAll("- ", "-");
    expect(words(texts())).toBe(words(lines).replace("published", "printed"));
  } finally {
    engine.close(docId);
  }
});

it("opens old leaked marks as native text and leaves them alone across a move and save", () => {
  const leaked = "/P <</MCID 0>> BDC /TrangPDFLine <</id (leaked) /gap -1>> BDC\n";
  const { docId } = value(engine.open(textPage(leaked + overlappingLines + "EMC EMC\n", 240)));
  const at = { docId, pageIndex: 0 };
  try {
    const before = value(engine.getTextObjects(at));
    expect(before.map(({ text }) => text)).toEqual(["AB CD", "WXYZ"]);
    value(engine.movePageText(at, before[0]!.id, 9, -20));
    const reopened = value(engine.open(value(engine.assemble([{ ...at, rotation: 0 }])))).docId;
    try {
      expect(value(engine.getTextObjects({ ...at, docId: reopened })).map(({ text }) => text)).toEqual([
        "AB CD",
        "WXYZ",
      ]);
    } finally {
      engine.close(reopened);
    }
  } finally {
    engine.close(docId);
  }
});

it.each(["edited", "undone"] as const)("reads a line by position after an old %s edit leaked its mark", (state) => {
  /** @param x Where it starts. @param y Its baseline. @param text What it says. @returns One text object. */
  const word = (x: number, y: number, text: string): string => `BT /F1 10 Tf ${x} ${y} Td (${text}) Tj ET\n`;
  const mark = "/TrangPDFLine <</id (x) /gap 6>> BDC\n";
  // The old layout: one tagged section holds the leaked mark, and the letters it wrote hold the same id.
  const written = mark + word(76, 100, "Y") + "EMC\n" + mark + word(88, 100, "ee") + "EMC\n";
  const kept = state === "undone" ? word(76, 100, "Y") + word(88, 100, "ee") : "";
  const shared = "/P <</MCID 0>> BDC " + mark + word(40, 100, "SUMMAR") + kept + word(40, 70, "Plot 27") + "EMC EMC\n";
  const stream = shared + (state === "edited" ? written : "");
  const { docId } = value(engine.open(textPage(stream, 240)));
  const at = { docId, pageIndex: 0 };
  try {
    const before = value(engine.getTextObjects(at));
    expect(before.map(({ text }) => text).sort()).toEqual(["Plot 27", "SUMMARY ee"]);
    const line = before.find(({ text }) => text.startsWith("SUMMARY"))!;
    value(engine.movePageText(at, line.id, 9, -5));
    const after = value(engine.getTextObjects(at));
    expect(after.filter(({ id }) => id !== line.id)).toEqual(before.filter(({ id }) => id !== line.id));
    const reopened = value(engine.open(value(engine.assemble([{ ...at, rotation: 0 }])))).docId;
    try {
      const texts = value(engine.getTextObjects({ ...at, docId: reopened })).map(({ text }) => text);
      expect(texts.sort()).toEqual(["Plot 27", "SUMMARY ee"]);
    } finally {
      engine.close(reopened);
    }
  } finally {
    engine.close(docId);
  }
});

it("keeps a rotated line whole, blanks included, when it is moved onto its own twin", () => {
  /** @param x The baseline's x. @returns A line of three objects that reads upwards, its last one a blank. */
  const upwards = (x: number): string =>
    ["(AB)", "( CD)", "( )"]
      .map((text, index) => `BT /F1 10 Tf 0 1 -1 0 ${x} ${[40, 52, 70][index]} Tm ${text} Tj ET\n`)
      .join("");
  const { docId } = value(engine.open(textPage(upwards(100) + upwards(200), 240)));
  const at = { docId, pageIndex: 0 };
  try {
    const [moving, twin] = value(engine.getTextObjects(at));
    const dx = twin!.bounds.x - moving!.bounds.x;
    value(engine.movePageText(at, moving!.id, dx, 0));
    /** @param point A place on the line before the move. @returns Where it is after. */
    const over = (point: { x: number; y: number }) => ({ x: expect.closeTo(point.x + dx, 3), y: point.y });
    const [onTop, under] = value(engine.getTextObjects(at));
    expect(under).toEqual(twin);
    expect(onTop).toEqual({
      ...moving!,
      bounds: { ...moving!.bounds, x: expect.closeTo(twin!.bounds.x, 3) },
      runs: moving!.runs!.map((run) => ({
        ...run,
        ...(run.baseline && { baseline: over(run.baseline) }),
        ...(run.textStart && { textStart: over(run.textStart) }),
      })),
    });
    value(engine.movePageText(at, moving!.id, moving!.bounds.x - twin!.bounds.x, 0));
    expect(value(engine.getTextObjects(at))).toEqual([moving!, twin!]);
  } finally {
    engine.close(docId);
  }
});

it("keeps marked lines independent on duplicated and imported pages", async () => {
  const { docId } = value(engine.open(textPage(overlappingLines, 240)));
  const at = { docId, pageIndex: 0 };
  try {
    const [moving] = value(engine.getTextObjects(at));
    const runs = [...moving!.runs!];
    runs[0] = { ...runs[0]!, text: "E" };
    value(await engine.editPageText(at, moving!.id, "marked", runs));
    value(engine.movePageText(at, moving!.id, 0, 19.5));
    const part = { ...at, rotation: 0 as const };
    const bytes = value(engine.assemble([part]));
    const imported = value(engine.open(bytes)).docId;
    try {
      const copy = { ...part, docId: imported };
      const copies = value(engine.assemble([part, copy, copy]));
      const reopened = value(engine.open(copies)).docId;
      try {
        const firstPage = { ...at, docId: reopened };
        const secondPage = { ...firstPage, pageIndex: 1 };
        const thirdPage = { ...firstPage, pageIndex: 2 };
        const before = value(engine.getTextObjects(firstPage));
        for (const page of [secondPage, thirdPage]) {
          expect(value(engine.getTextObjects(page)).map(({ text }) => text)).toEqual(["EB CD", "WXYZ"]);
        }
        value(engine.movePageText(firstPage, before[0]!.id, 0, -19.5));
        value(engine.movePageText(firstPage, before[0]!.id, 0, 19.5));
        expect(value(engine.getTextObjects(firstPage))).toEqual(before);
      } finally {
        engine.close(reopened);
      }
    } finally {
      engine.close(imported);
    }
  } finally {
    engine.close(docId);
  }
});

it.each(["block", "single-line"])("keeps neighbor bounds through %s edit, undo and redo", async (writer) => {
  const row =
    [
      "BT /F1 10 Tf 40 99.25 Td (left text) Tj ET",
      "BT /F1 10 Tf 94 100 Td ( ) Tj 6 0 Td ( ) Tj 6 0 Td ( ) Tj ET",
      "BT /F1 10 Tf 114 100.5 Td (right text) Tj ET",
    ].join("\n") + "\n";
  const { docId } = value(engine.open(textPage(row, 240)));
  const at = { docId, pageIndex: 0 };
  try {
    const before = value(engine.getTextObjects(at));
    expect(before.map(({ text }) => text.trim())).toEqual(["left text", "right text"]);
    const [left, right] = before;
    const runs = [{ ...left!.runs![0]!, text: "updated" }];
    let toggle: (applied: boolean) => void;
    if (writer === "block") {
      const block = editableBlock(detectTextBlocks([left!])[0]!, [left!]);
      const { added, hidden } = value(
        await engine.rewritePageBlock(
          at,
          {
            ...block,
            items: [{ ...block.items[0]!, runs }],
          },
          "block-edit",
        ),
      );
      expect(added).toHaveLength(1);
      expect(hidden).toEqual([left!.id]);
      /** @param applied Whether to show the changed line. @returns Nothing. */
      toggle = (applied) => {
        value(engine.togglePageTextEdit(at, "block-edit", applied));
      };
    } else {
      value(await engine.editPageText(at, left!.id, "row-edit", runs));
      /** @param applied Whether to show the changed line. @returns Nothing. */
      toggle = (applied) => {
        value(engine.togglePageTextEdit(at, "row-edit", applied));
      };
    }
    const edited = value(engine.getTextObjects(at));
    expect(edited.map(({ text }) => text.trim()).sort()).toEqual(["right text", "updated"]);
    expect(edited).toContainEqual(right!);
    toggle(false);
    expect(value(engine.getTextObjects(at))).toEqual(before);
    toggle(true);
    expect(value(engine.getTextObjects(at))).toEqual(edited);
  } finally {
    engine.close(docId);
  }
});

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
  ])("keeps the leading blank of %s when it is moved", (_name, text, left) => {
    const { at, objects } = read(`BT /F1 12 Tf 50 100 Td ${text} ET\n`);
    const block = editableBlock(detectTextBlocks(objects())[0]!, objects());
    expect(block.items[0]!.firstLeft).toBeCloseTo(left, 2);
    for (const { id } of objects()) value(engine.movePageText(at, id, 10, 0));
    const name = objects()
      .flatMap(({ runs }) => runs!)
      .find((run) => run.text.includes("Simon"))!;
    expect((name.textStart ?? name.baseline)!.x).toBeCloseTo(left + 10, 2);
  });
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
 * @param at A page.
 * @returns The same page of a saved copy.
 */
function reopened(at: { docId: string; pageIndex: number }) {
  const saved = value(engine.assemble([{ ...at, rotation: 0 }]));
  return { docId: value(engine.open(saved)).docId, pageIndex: 0 };
}

/**
 * @param at The page.
 * @returns The saved file's lines in content order.
 */
function savedLines(at: { docId: string; pageIndex: number }): string[] {
  return value(engine.getTextObjects(reopened(at))).map(({ text }) => text.trim());
}

/**
 * @param at The page.
 * @param text The start of one of the box's lines.
 * @returns The box holding it, as the editor opens it.
 */
function boxOf(at: { docId: string; pageIndex: number }, text: string): EditableBlock {
  const objects = value(engine.getTextObjects(at));
  const { id } = objects.find((object) => object.text.startsWith(text))!;
  const detected = detectTextBlocks(objects).find(({ lineIds }) => lineIds.includes(id))!;
  return editableBlock(detected, objects, { x: 0, y: 0, width: 320, height: 240 });
}

/**
 * Types into a box, writes it, and undoes and redoes the write once.
 * @param at The page.
 * @param change The start of one of the box's lines, a word in it, and its replacement.
 * @param idBase The prefix of the new ids.
 * @returns Nothing.
 */
async function retype(at: { docId: string; pageIndex: number }, change: readonly string[], idBase: string) {
  const [start = "", from = "", to = ""] = change;
  const block = boxOf(at, start);
  const items = block.items.map((item) => ({
    ...item,
    runs: item.runs.map((run) => ({ ...run, text: run.text.replace(from, to) })),
  }));
  value(await engine.rewritePageBlock(at, { ...block, items }, idBase));
  for (const applied of [false, true]) value(engine.togglePageTextEdit(at, idBase, applied));
}

it("keeps the reading order through a first wrap of a lone line and a second edit", async () => {
  const at = openPage(`${tj(40, 200, "Heading")}${tj(150, 200, "Riverside")}${tj(40, 100, "Last row")}`);
  await retype(at, ["Heading", "Heading", "Heading in plain letters"], "first");
  expect(savedLines(at).join(" ")).toBe("Heading in plain letters Riverside Last row");
  await retype(at, ["Heading", "Heading", "A Heading"], "second");
  expect(savedLines(at).join(" ")).toBe("A Heading in plain letters Riverside Last row");
});

it("keeps the reading order when a paragraph grows", async () => {
  const lines = ["The first line of this paragraph is", "long enough to make it wrap and then", "it stops."];
  const at = openPage(`${lines.map((line, row) => tj(40, 200 - row * 15, line)).join("")}${tj(40, 60, "Footer")}`);
  await retype(at, ["The first", "stops.", "stops only after quite a few more words are typed at its end."], "grown");
  const saved = savedLines(at).join(" ");
  expect(saved.startsWith("The first line")).toBe(true);
  expect(saved.endsWith("at its end. Footer")).toBe(true);
});

it("keeps a paragraph that grew over the next one apart from it after a save", async () => {
  const upper = ["The first line of this paragraph is", "long enough to make it wrap and then", "it stops."];
  const lower = ["A second paragraph starts down here", "and it also runs on for two lines."];
  const at = openPage(
    [
      ...upper.map((line, row) => tj(40, 200 - row * 15, line)),
      ...lower.map((line, row) => tj(40, 140 - row * 15, line)),
    ].join(""),
  );
  await retype(
    at,
    ["The first", "stops.", "stops only after quite a few more words are typed at its end, far past it."],
    "over",
  );
  const after = reopened(at);
  const boxes = detectTextBlocks(value(engine.getTextObjects(after))).map(({ lines }) => lines.length);
  expect(boxes).toHaveLength(2);
  expect(boxOf(after, "A second").items).toHaveLength(1);
  expect(boxOf(after, "A second").items[0]!.source).toHaveLength(2);
});

it("sends a horizontally scaled line to the line writer", () => {
  const at = openPage("BT /F1 12 Tf 60 Tz 1 0 0 1 40 100 Tm (Condensed line) Tj ET\n");
  expect(value(engine.getTextObjects(at))[0]!.lineWriterOnly).toBe(true);
  expect(value(engine.getTextObjects(openPage(tj(40, 100, "Plain line"))))[0]!.lineWriterOnly).toBeUndefined();
});

it("sends a right-to-left line to the line writer", () => {
  const at = { docId: value(engine.open(corpusFile(samples.arabic.file))).docId, pageIndex: samples.arabic.pageIndex };
  const lines = value(engine.getTextObjects(at)).filter(({ text }) => /\p{Script=Arabic}/u.test(text));
  expect(lines.length).toBeGreaterThan(0);
  expect(lines.every(({ lineWriterOnly }) => lineWriterOnly)).toBe(true);
});

describe("the frame of a line with blanks at its edges", () => {
  /**
   * @param stream The page's text.
   * @returns The page and a reader of its text.
   */
  function open(stream: string) {
    // Code 1 is a zero-width space.
    const opened = value(engine.open(textPage(stream, 200, false, "/Encoding << /Differences [1 /uni200B] >> ")));
    const at = { docId: opened.docId, pageIndex: 0 };
    /** @returns The page's text now. */
    const objects = () => value(engine.getTextObjects(at));
    return { at, objects };
  }

  /**
   * @param objects The page's only line.
   * @returns The block offered for editing it.
   */
  const offered = (objects: ReturnType<ReturnType<typeof open>["objects"]>) =>
    editableBlock(detectTextBlocks(objects)[0]!, objects);

  /** What one upright or turned line looks like with its blanks, and drawn without them. */
  const cases = [
    ["a blank in its own object before it", "50 100 Td ( ) Tj (Simon) Tj", "57.2 100 Td (Simon) Tj"],
    ["a blank inside its string before it", "30 Tw 50 100 Td ( Simon) Tj", "87.2 100 Td (Simon) Tj"],
    ["a blank inside its string after it", "30 Tw 50 100 Td (Simon ) Tj", "50 100 Td (Simon) Tj"],
    ["a blank in its own object after it", "50 100 Td (Simon) Tj (  ) Tj", "50 100 Td (Simon) Tj"],
    ["several blanks inside its string after it", "50 100 Td (Simon    ) Tj", "50 100 Td (Simon) Tj"],
    ["a blank moved far from it in the same operator", "50 100 Td [(Simon) -2000 ( )] TJ", "50 100 Td (Simon) Tj"],
    ["a blank far before it in the same operator", "50 100 Td [( ) -2000 (Simon)] TJ", "81.2 100 Td (Simon) Tj"],
    ["a zero-width space after it", "50 100 Td (Simon\\001) Tj", "50 100 Td (Simon) Tj"],
    ["a blank before it, turned", "0 1 -1 0 100 50 Tm ( Simon) Tj", "0 1 -1 0 100 57.2 Tm (Simon) Tj"],
  ] as const;

  it.each(cases)("runs over the letters only, with %s", async (_name, blank, clean) => {
    const { objects } = open(`BT /F1 12 Tf ${blank} ET\n`);
    const expected = open(`BT /F1 12 Tf ${clean} ET\n`).objects()[0]!.bounds;
    expect(objects()).toHaveLength(1);
    const { bounds } = objects()[0]!;
    for (const key of ["x", "y", "width", "height"] as const) expect(bounds[key]).toBeCloseTo(expected[key], 2);
    expect(
      offered(objects())
        .items[0]!.runs.map(({ text }) => text)
        .join(""),
    ).toBe("Simon");
  });

  it.each(cases.slice(0, -1))("is rewritten where its letters were, with %s", async (_name, blank) => {
    const { at, objects } = open(`BT /F1 12 Tf ${blank} ET\n`);
    const before = objects()[0]!.bounds;
    const block = offered(objects());
    const [item] = block.items;
    const runs = item!.runs.map((run) => ({ ...run, text: `${run.text}s` }));
    value(await engine.rewritePageBlock(at, { ...block, items: [{ ...item!, runs }] }, "edited"));
    expect(objects()[0]!.text).toBe("Simons");
    expect(objects()[0]!.bounds.x).toBeCloseTo(before.x, 2);
    expect(objects()[0]!.bounds.y).toBeCloseTo(before.y, 2);
  });

  it.each(cases)("keeps the original objects when nothing changes, with %s", async (_name, blank) => {
    const { at, objects } = open(`BT /F1 12 Tf ${blank} ET\n`);
    const result = value(await engine.rewritePageBlock(at, offered(objects()), "same"));
    expect(result).toEqual({ added: [], hidden: [] });
  });

  it.each([
    ["right", 1],
    ["center", 0.5],
  ] as const)("reads a %s-aligned paragraph whose lines end in blanks", (align, share) => {
    const lines = ["Alpha beta gamma delta", "epsilon zeta eta", "theta iota"];
    const stream = lines
      .map((line, row) => {
        const x = 40 + (lines[0]!.length - line.length) * 7.2 * share;
        return `1 0 0 1 ${x} ${150 - row * 14} Tm (${line}${" ".repeat(row + 1)}) Tj`;
      })
      .join(" ");
    const { objects } = open(`BT /F1 12 Tf ${stream} ET\n`);
    // The detector leaves ragged left edges apart, so the lines are grouped the way a user groups them.
    const joined = [objects().map(({ id }) => id)];
    const blocks = detectTextBlocks(objects(), { apart: new Set(), joined });
    expect(blocks).toHaveLength(1);
    const [item] = editableBlock(blocks[0]!, objects()).items;
    expect(item!.align).toBe(align);
    expect(item!.runs.map(({ text }) => text).join("")).toBe(lines.join(" "));
  });

  it("keeps the letters of a turned line in place when the line writer rewrites it", async () => {
    const { at, objects } = open(`BT /F1 12 Tf ${cases.at(-1)![1]} ET\n`);
    const [line] = objects();
    const runs = line!.runs!.map((run) => ({ ...run, text: `${run.text}s` }));
    value(await engine.editPageText(at, line!.id, "edit", runs));
    expect(objects()[0]!.text.trim()).toBe("Simons");
    expect(objects()[0]!.bounds.x).toBeCloseTo(line!.bounds.x, 2);
    expect(objects()[0]!.bounds.y).toBeCloseTo(line!.bounds.y, 2);
  });

  it("lists no line made of blanks only", () => {
    expect(open("BT /F1 12 Tf 50 100 Td (   ) Tj ET\n").objects()).toHaveLength(0);
  });
});
