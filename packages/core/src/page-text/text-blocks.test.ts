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
