import { beforeAll, expect, it } from "bun:test";
import labels from "../../../../test-corpus/text-blocks.json";
import { corpusFile, pdfiumWasm } from "../testing/fixtures";
import { PdfiumEngine } from "../engine/pdfium-engine";
import type { PageTextObject } from "./page-text";
import { detectTextBlocks, type BlockChoices } from "./text-blocks";

const PAGES = ["paper", "tables", "invoice", "slide", "letter"];
let engine: PdfiumEngine;
let docId: string;

beforeAll(async () => {
  engine = await PdfiumEngine.create(pdfiumWasm());
  const opened = engine.open(corpusFile("text-blocks.pdf"));
  if (!opened.ok) throw new Error(opened.error);
  docId = opened.value.docId;
});

/**
 * @param pageIndex The page.
 * @returns Its text.
 */
function objectsOf(pageIndex: number): PageTextObject[] {
  const listed = engine.getTextObjects({ docId, pageIndex });
  if (!listed.ok) throw new Error(listed.error);
  return listed.value;
}

/**
 * @param objects The page's text.
 * @param choices The user's own grouping.
 * @returns Each block as the text of its lines, in a fixed order.
 */
function blocksOf(objects: readonly PageTextObject[], choices?: BlockChoices): string[] {
  const texts = new Map(objects.map(({ id, text }) => [id, text.trim()]));
  return detectTextBlocks(objects, choices)
    .map(({ lines }) => lines.map(({ lineIds }) => lineIds.map((id) => texts.get(id)).join(" ")).join("\n"))
    .sort();
}

for (const [index, name] of PAGES.entries()) {
  it(`finds the labelled blocks of the ${name}`, () => {
    expect(blocksOf(objectsOf(index))).toEqual(labels[index]!.map((lines) => lines.join("\n")).sort());
  });
}

it("follows the user's own joins and splits", () => {
  const objects = objectsOf(0);
  const blocks = detectTextBlocks(objects);
  const paragraph = blocks.find(({ lines }) => lines.length > 3)!;
  const [first, second] = blocks.filter(({ lines }) => lines.length === 1);
  const joined = [...first!.lineIds, ...second!.lineIds];
  const changed = detectTextBlocks(objects, { apart: new Set(paragraph.lineIds), joined: [joined] });
  const holding = (id: string) => changed.find(({ lineIds }) => lineIds.includes(id))!;
  for (const id of paragraph.lineIds) expect(holding(id).lines).toHaveLength(1);
  expect(holding(joined[0]!).lineIds.toSorted()).toEqual(joined.toSorted());
  expect(changed.flatMap(({ lineIds }) => lineIds).toSorted()).toEqual(objects.map(({ id }) => id).toSorted());
});

it("keeps separate lines apart whether they are aligned left or centred", () => {
  const widths = { "Tide tables for the headland": 307, "Check before you walk": 245, "Low tide at noon": 176 };
  for (const share of [0, 0.5]) {
    const objects = Object.entries(widths).map(([text, width], index): PageTextObject => ({
      id: text,
      text,
      bounds: { x: 72 + (307 - width) * share, y: 700 - index * 40, width, height: 22 },
      fontSize: 24,
      color: { r: 0, g: 0, b: 0 },
      style: { family: "sans", bold: false, italic: false },
    }));
    expect(detectTextBlocks(objects)).toHaveLength(3);
  }
});

/**
 * Sets one line of text at 10 pt.
 * @param text The text; a leading `Label:` is bold.
 * @param x Its left edge.
 * @param y Its bottom edge.
 * @param width Its width.
 * @returns The fragment.
 */
function setLine(text: string, x: number, y: number, width: number): PageTextObject {
  const label = /^[^:]+:/.exec(text)?.[0] ?? "";
  const base = { fontSize: 10, color: { r: 0, g: 0, b: 0 }, italic: false, underline: false };
  const runs = [
    { ...base, text: label, bold: true },
    { ...base, text: text.slice(label.length), bold: false },
  ].filter((run) => run.text);
  const style = { family: "serif" as const, bold: !!label, italic: false };
  return { id: text, text, bounds: { x, y, width, height: 10 }, fontSize: 10, color: base.color, style, runs };
}

it("keeps wrapped entries with a bold label whole in side-by-side columns", () => {
  const objects = [
    setLine("An older section, narrower than the page", 40, 745, 270),
    setLine("A summary that runs across the whole page, over both of the columns below", 40, 730, 370),
    setLine("Boats: dinghy, cutter, ketch, yawl, sloop, lugger,", 40, 700, 215),
    setLine("Schooner, brig", 40, 688, 60),
    setLine("Knots and hitches: bowline, reef, sheet bend,", 40, 670, 190),
    setLine("Fisherman, prusik", 40, 658, 75),
    setLine("Weather and tides: forecasts read from the harbour board", 320, 700, 247),
    setLine("(daily), pressure charts, tide tables, swell", 320, 688, 180),
    setLine("Languages: English (spoken every day), Portuguese", 320, 670, 238),
    setLine("(Basic)", 320, 658, 30),
  ];
  expect(blocksOf(objects)).toEqual(
    [
      objects[0]!.text,
      objects[1]!.text,
      ...[2, 4, 6, 8].map((index) => `${objects[index]!.text}\n${objects[index + 1]!.text}`),
    ].sort(),
  );
});

it("keeps table rows apart, with or without a bold label", () => {
  const rows = [
    ["Mooring by the outer harbour wall", "Paid"],
    ["Berth: twelve metres, with water", "Open"],
    ["fuel dock", "Paid"],
    ["Slipway: launch and recovery included", "Open"],
    ["winter storage", "Paid"],
  ];
  const objects = rows.flatMap(([item, state], index) => [
    setLine(item!, 40, 700 - index * 12, item!.length * 4.4),
    { ...setLine(state!, 320, 700 - index * 12, 20), id: `state-${index}` },
  ]);
  expect(detectTextBlocks(objects)).toHaveLength(objects.length);
});

it("joins an entry whose bold label is longer than the text after it", () => {
  const objects = [
    setLine("Weather, tides and harbour lights: charts,", 40, 700, 190),
    setLine("Forecasts, swell", 40, 688, 70),
    setLine("Languages: English (spoken every day), Portuguese", 320, 700, 238),
  ];
  expect(detectTextBlocks(objects)).toHaveLength(2);
});

it("keeps separate items under a bold label apart", () => {
  const pairs = [
    ["Office: 12 Harbour Road, Halong Bay", "Open 9 to 5"],
    ["Name: Tran Thi Lan of Halong Bay", "Signature"],
    ["Mooring: outer harbour wall, monthly", "Fuel dock"],
  ];
  for (const [upper, lower] of pairs) {
    const objects = [
      setLine(upper!, 40, 700, upper!.length * 4.4),
      setLine("Weekdays", 320, 700, 40),
      setLine(lower!, 40, 688, lower!.length * 4.4),
      setLine("Weekends", 320, 688, 40),
    ];
    expect(detectTextBlocks(objects)).toHaveLength(4);
  }
});

it("keeps table rows apart under a wide line", () => {
  const rows = [
    "Boat hire for two days in the bay",
    "Fuel and cleaning for both boats",
    "Life jackets for a group of ten",
  ];
  const objects = [
    setLine("Thank you for your order, the items below were delivered to the harbour office", 40, 724, 400),
    ...rows.flatMap((row, index) => [
      setLine(row, 40, 700 - index * 12, 145),
      { ...setLine("120.00", 400, 700 - index * 12, 30), id: `price-${index}` },
    ]),
  ];
  expect(detectTextBlocks(objects)).toHaveLength(objects.length);
});

it("wraps a labelled entry within its own lines, not under the next column", () => {
  const entry = [
    setLine("A summary that runs across the whole page, over both of the columns below", 40, 730, 370),
    setLine("Boats: dinghy, cutter, ketch, yawl, sloop, lugger,", 40, 700, 215),
    setLine("Schooner, brig", 40, 688, 60),
    setLine("Weather and tides: forecasts from the harbour board", 320, 700, 247),
  ];
  const block = detectTextBlocks(entry).find(({ lines }) => lines.length > 1)!;
  expect(block.right).toBe(255);
  expect(block.lines[0]!.hardBreakAfter).toBe(false);
  // Opening a block records its lines as a group, which must not change how it wraps.
  expect(detectTextBlocks(entry, { apart: new Set(), joined: [block.lineIds] })).toContainEqual(block);
});

it("keeps recorded groups while one of them is dragged over another", () => {
  const objects = objectsOf(4);
  const blocks = detectTextBlocks(objects);
  const choices = {
    apart: new Set(blocks.filter(({ lines }) => lines.length < 2).flatMap(({ lineIds }) => lineIds)),
    joined: blocks.filter(({ lines }) => lines.length > 1).map(({ lineIds }) => lineIds),
  };
  const groupsOf = (found: typeof blocks) => found.map(({ lineIds }) => lineIds.toSorted().join()).toSorted();
  expect(detectTextBlocks(objects, choices)).toEqual(blocks);

  const [upper, lower] = blocks.filter(({ lines }) => lines.length > 1);
  const dy = upper!.bounds.y - lower!.bounds.y;
  const moved = objects.map((object) =>
    lower!.lineIds.includes(object.id)
      ? { ...object, bounds: { ...object.bounds, x: object.bounds.x + 30, y: object.bounds.y + dy } }
      : object,
  );
  expect(groupsOf(detectTextBlocks(moved, choices))).toEqual(groupsOf(blocks));
});
