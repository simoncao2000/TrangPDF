import { beforeAll, describe, expect, it } from "bun:test";
import { createDocumentSession } from "../document/document-session";
import { editableBlock } from "../page-text/block-items";
import { resizeBlock, type EditableBlock } from "../page-text/block-layout";
import type { PageTextObject } from "../page-text/page-text";
import { editPageBlock } from "../page-text/page-text-commands";
import { detectTextBlocks, type TextBlock } from "../page-text/text-blocks";
import { textOf } from "../page-text/wrap-text";
import { corpusFile, createTestEngine, pdfiumWasm } from "../testing/fixtures";
import { PdfiumEngine } from "./pdfium-engine";

type Address = { docId: string; pageIndex: number };

/** The letter size page of `text.pdf`. */
const PAGE = { x: 0, y: 0, width: 612, height: 792 };
let engine: PdfiumEngine;

beforeAll(async () => {
  engine = await PdfiumEngine.create(pdfiumWasm());
});

/** @param result An engine result. @returns Its value. */
function value<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

/**
 * @param name A corpus file.
 * @param pageIndex The page.
 * @returns A fresh copy of the page.
 */
function open(name: string, pageIndex = 0): Address {
  return { docId: value(engine.open(corpusFile(name))).docId, pageIndex };
}

/** @param at A page. @returns Its text. */
function read(at: Address): PageTextObject[] {
  return value(engine.getTextObjects(at));
}

/** @param at A page. @returns The same page of a saved copy. */
function reopen(at: Address): Address {
  return { pageIndex: 0, docId: value(engine.open(value(engine.assemble([{ ...at, rotation: 0 }])))).docId };
}

/**
 * @param at A page.
 * @param text Text one of the box's lines starts with.
 * @returns The box holding that line.
 */
function boxOf(at: Address, text: string): { block: EditableBlock; detected: TextBlock; lines: string[] } {
  const objects = read(at);
  const exact = objects.find((object) => object.text.trimEnd() === text);
  const id = (exact ?? objects.find((object) => object.text.startsWith(text))!).id;
  const detected = detectTextBlocks(objects).find(({ lineIds }) => lineIds.includes(id))!;
  const lines = detected.lineIds.map((line) => objects.find((object) => object.id === line)!.text.trimEnd());
  return { block: editableBlock(detected, objects), detected, lines };
}

/**
 * @param block A box.
 * @param share The part of its width to keep.
 * @returns The box, narrowed from the right.
 */
function narrowed(block: EditableBlock, share: number): EditableBlock {
  const left = Math.min(...block.items.map(({ marker, firstLeft }) => marker?.x ?? firstLeft));
  return resizeBlock(block, { left, right: left + (block.right - left) * share });
}

/**
 * @param block A box.
 * @param from A word in it.
 * @param to Its replacement.
 * @returns The box with the word replaced.
 */
function replaceWord(block: EditableBlock, from: string, to: string): EditableBlock {
  const items = block.items.map((item) => ({
    ...item,
    runs: item.runs.map((run) => ({ ...run, text: run.text.replace(from, to) })),
  }));
  return { ...block, items };
}

/**
 * @param at A page.
 * @param block The edited box.
 * @param idBase The prefix of the new ids.
 * @returns The page's text before and after, having undone and redone the edit once.
 */
async function rewrite(at: Address, block: EditableBlock, idBase: string) {
  const before = read(at);
  const { added, hidden } = value(await engine.rewritePageBlock(at, block, idBase));
  const after = read(at);
  value(engine.showPageText(at, hidden, added));
  expect(read(at)).toEqual(before);
  value(engine.showPageText(at, added, hidden));
  expect(read(at)).toEqual(after);
  return { added, hidden, after };
}

describe.each([0, 4])("a resized paragraph of block page %d", (pageIndex) => {
  it("keeps its lines and column through save, and its column through a later edit", async () => {
    const at = open("text-blocks.pdf", pageIndex);
    const objects = read(at);
    const detected = detectTextBlocks(objects).find(({ lines }) => lines.length > 2)!;
    const block = editableBlock(detected, objects);
    const resized = narrowed(block, 0.6);
    const { added, after } = await rewrite(at, resized, "narrow");
    expect(added.length).toBeGreaterThan(detected.lines.length);
    const written = after.filter(({ id }) => added.includes(id));
    const saved = reopen(at);
    const again = boxOf(saved, written[0]!.text.trimEnd());
    expect(again.lines).toEqual(written.map(({ text }) => text.trimEnd()));
    expect(again.block.fixedWidth).toBe(true);
    expect(again.block.right).toBeCloseTo(resized.right, 2);

    const word = textOf(again.block.items.at(-1)!.runs).trim().split(" ").at(-1)!;
    const edited = await rewrite(saved, replaceWord(again.block, word, "so"), "word");
    expect(edited.hidden.length).toBeLessThan(again.detected.lines.length);
    expect(boxOf(reopen(saved), written[0]!.text.trimEnd()).block.right).toBeCloseTo(resized.right, 2);

    // Editing one of its lines on its own, then moving them all, keeps the box with its text.
    const box = boxOf(saved, written[0]!.text.trimEnd());
    const line = read(saved).find(({ id }) => id === box.detected.lineIds[0])!;
    const [head, ...rest] = line.runs!;
    const runs = [{ ...head!, text: [...head!.text].slice(1).join("") }, ...rest];
    value(await engine.editPageText(saved, line.id, "letter", runs));
    for (const id of box.detected.lineIds) value(engine.movePageText(saved, id, 7, -3));
    const shorter = runs
      .map(({ text }) => text)
      .join("")
      .trimEnd();
    const again2 = reopen(saved);
    expect(read(again2).find(({ text }) => text.trimEnd() === shorter)?.wrap?.width).toBeGreaterThan(0);
    const moved = boxOf(again2, shorter).block;
    expect(moved).toMatchObject({ fixedWidth: true });
    expect(moved.right).toBeCloseTo(resized.right + 7, 2);
  });
});

it("keeps a resized box of two items in one column through save", async () => {
  const at = open("text.pdf");
  const first = boxOf(at, "Tide tables").block;
  const second = boxOf(at, "Check before").block;
  const spacing = first.baseline - second.baseline;
  const block = { ...first, items: [first.items[0]!, { ...second.items[0]!, spacing }] };
  const resized = narrowed({ ...block, right: Math.max(first.right, second.right) }, 0.5);
  const { added, after } = await rewrite(at, resized, "two");
  expect(added.length).toBeGreaterThan(2);
  const saved = reopen(at);
  for (const { text } of after.filter(({ id }) => added.includes(id))) {
    const again = boxOf(saved, text.trimEnd()).block;
    expect(again.fixedWidth).toBe(true);
    expect(again.right).toBeCloseTo(resized.right, 2);
  }
});

it("wraps a lone line in the free space, and unwraps it to the original text", async () => {
  const at = open("text.pdf");
  const before = read(at);
  const line = before.find(({ text }) => text.startsWith("Tide tables"))!;
  const block = editableBlock(boxOf(at, "Tide tables").detected, before, PAGE);
  const extra = " and every other shore along the western reach of the bay in the autumn";
  const longer = `${line.text}${extra}`;
  const items = [{ ...block.items[0]!, runs: [{ ...block.items[0]!.runs[0]!, text: longer }] }];
  const { added } = await rewrite(at, { ...block, items }, "long");
  expect(added.length).toBeGreaterThan(1);
  const saved = reopen(at);
  const again = boxOf(saved, "Tide tables").block;
  expect(again.items).toHaveLength(1);
  expect(textOf(again.items[0]!.runs)).toBe(longer);
  const [item] = again.items;
  const shorter = [{ ...item!, runs: [{ ...item!.runs[0]!, text: line.text }] }];
  await rewrite(saved, { ...again, items: shorter }, "short");
  const texts = read(reopen(saved)).map(({ text }) => text.trimEnd());
  expect(texts.sort()).toEqual(before.map(({ text }) => text.trimEnd()).sort());
});

it("undoes and redoes a resize as one step of the block edit command", async () => {
  const client = await createTestEngine();
  const session = createDocumentSession(client);
  await session.load({ name: "Tide.pdf", bytes: corpusFile("text.pdf") });
  const pageId = session.store.getState().pages[0]!.id;
  const before = await session.readTextObjects(pageId);
  const detected = detectTextBlocks(before)[0]!;
  const block = narrowed(editableBlock(detected, before), 0.5);
  session.dispatch((content) => editPageBlock(content, pageId, block));
  const after = await session.readTextObjects(pageId);
  expect(after).not.toEqual(before);
  session.undo();
  expect(await session.readTextObjects(pageId)).toEqual(before);
  expect(session.store.getState().undoLabel).toBeNull();
  session.redo();
  expect(await session.readTextObjects(pageId)).toEqual(after);
});

/** @param x Where the text starts. @param y Its baseline. @param text The text. @returns Content drawing it. */
function drawn(x: number, y: number, text: string): string {
  return `BT /F1 12 Tf 1 0 0 1 ${x} ${y} Tm (${text}) Tj ET\n`;
}

/**
 * @param stream A page's content.
 * @returns The opened 320 by 240 page, with Courier as F1.
 */
function openContent(stream: string): Address {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 240] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return { docId: value(engine.open(new TextEncoder().encode(pdf).buffer)).docId, pageIndex: 0 };
}

/**
 * @param at The page.
 * @param text A lone line on it.
 * @returns The box the editor would open for it, free to use the space beside it.
 */
function loneBox(at: Address, text: string): EditableBlock {
  const objects = read(at);
  return editableBlock(boxOf(at, text).detected, objects, { x: 0, y: 0, width: 320, height: 240 });
}

it("keeps a line on one line after a same-width letter swap next to a rule at its ink end", async () => {
  const text = "Hello there wonderful world";
  const { x, width } = read(openContent(drawn(40, 100, text)))[0]!.bounds;
  const at = openContent(`${drawn(40, 100, text)}0.5 w ${x + width} 80 m ${x + width} 130 l S\n`);
  const { added } = value(await engine.rewritePageBlock(at, replaceWord(loneBox(at, text), "ful", "fui"), "swap"));
  expect(added).toHaveLength(1);
});

it("keeps a heading that ends at the column edge on one line after a same-width letter swap", async () => {
  const text = "A long heading that reaches the edge";
  const at = openContent(drawn(40, 100, text));
  const { added } = value(await engine.rewritePageBlock(at, replaceWord(loneBox(at, text), "edge", "edga"), "swap"));
  expect(added).toHaveLength(1);
});

it("adds no line when the same swap is made in a reopened wrapped line", async () => {
  const at = openContent(`${drawn(40, 160, "Heading")}${drawn(150, 160, "Riverside")}`);
  const longer = replaceWord(loneBox(at, "Heading"), "Heading", "Heading in plain letters");
  value(await engine.rewritePageBlock(at, longer, "long"));
  const count = read(at).length;
  const again = boxOf(at, "Heading").block;
  const [widest] = [...again.items[0]!.source].sort((a, b) => b.right - a.right);
  const text = textOf(widest!.runs).trim();
  value(await engine.rewritePageBlock(at, replaceWord(again, text, `${text.slice(0, -1)}z`), "swap"));
  expect(read(at)).toHaveLength(count);
});
