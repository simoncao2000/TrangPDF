import { beforeAll, expect, it } from "bun:test";
import type { EditableBlock } from "../page-text/block-layout";
import { joinBlocks } from "../page-text/joined-blocks";
import type { PageTextObject } from "../page-text/page-text";
import { detectTextBlocks, type TextBlock } from "../page-text/text-blocks";
import { samples } from "../testing/corpus-pages";
import { corpusFile, pdfiumWasm } from "../testing/fixtures";
import { PdfiumEngine } from "./pdfium-engine";

const PAGE = { x: 0, y: 0, width: 612, height: 792 };
let engine: PdfiumEngine;
let bases = 0;

beforeAll(async () => {
  engine = await PdfiumEngine.create(pdfiumWasm());
});

/** @param result An engine result. @returns Its value. */
function value<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

/** @returns A fresh copy of a page of separate lines, and its text. */
function open() {
  const { docId } = value(engine.open(corpusFile(samples.standard.file)));
  const at = { docId, pageIndex: samples.standard.pageIndex };
  return { at, objects: value(engine.getTextObjects(at)) };
}

/** @param objects The page's text. @returns Its first three lines as one text. */
function firstLines(objects: readonly PageTextObject[]): EditableBlock {
  const blocks = [...objects]
    .sort((a, b) => b.bounds.y - a.bounds.y)
    .slice(0, 3)
    .map(({ id, bounds }) => ({
      id,
      bounds,
      lineIds: [id],
      lines: [{ lineIds: [id], bounds, hardBreakAfter: true }],
      right: bounds.x + bounds.width,
    }));
  return joinBlocks(blocks, objects, PAGE)!;
}

/** @param at A page. @returns Its lines from top to bottom, with their places. */
function linesOn(at: { docId: string; pageIndex: number }) {
  return [...value(engine.getTextObjects(at))]
    .sort((a, b) => b.bounds.y - a.bounds.y)
    .map(({ text, bounds }) => ({ text: text.trim(), x: bounds.x, y: bounds.y }));
}

it("changes nothing when a joined text was not edited", async () => {
  const { at, objects } = open();
  const change = value(await engine.rewritePageBlock(at, firstLines(objects), `joined-${bases++}`));
  expect(change).toEqual({ added: [], hidden: [] });
});

it("rewrites only the edited lines of a joined text", async () => {
  const { at, objects } = open();
  const before = linesOn(at);
  const block = firstLines(objects);
  const items = block.items.map((item, index) =>
    index === 1 ? { ...item, runs: [{ ...item.runs[0]!, text: "Changed" }] } : item,
  );
  const change = value(await engine.rewritePageBlock(at, { ...block, items }, `joined-${bases++}`));
  expect(change.added).toHaveLength(1);
  const after = linesOn(at);
  expect(after.map(({ text }) => text)).toEqual(before.map(({ text }, index) => (index === 1 ? "Changed" : text)));
  expect(after.filter((_, index) => index !== 1)).toEqual(before.filter((_, index) => index !== 1));
});

it("takes a paragraph that was deleted off the page", async () => {
  const { at, objects } = open();
  const before = linesOn(at);
  const block = firstLines(objects);
  const removed = block.items[1]!.source.flatMap(({ ids }) => ids);
  const items = [block.items[0]!, block.items[2]!];
  value(await engine.rewritePageBlock(at, { ...block, items, removed }, `joined-${bases++}`));
  const texts = linesOn(at).map(({ text }) => text);
  expect(texts).toEqual(before.map(({ text }) => text).filter((_, index) => index !== 1));
});

it("deletes a whole joined text", async () => {
  const { at, objects } = open();
  const before = linesOn(at);
  const block = firstLines(objects);
  const items = block.items.map((item) => ({ ...item, runs: [] }));
  const change = value(await engine.rewritePageBlock(at, { ...block, items }, `joined-${bases++}`));
  expect(change.added).toEqual([]);
  expect(linesOn(at)).toEqual(before.slice(3));
});

/**
 * @param sample A page.
 * @returns A fresh copy of it, its text and its paragraphs from top to bottom.
 */
function openBlocks(sample: { file: string; pageIndex: number }) {
  const { docId } = value(engine.open(corpusFile(sample.file)));
  const at = { docId, pageIndex: sample.pageIndex };
  const objects = value(engine.getTextObjects(at));
  /** @param block A block. @returns Its top edge. */
  const top = ({ bounds }: TextBlock) => bounds.y + bounds.height;
  return { at, objects, blocks: detectTextBlocks(objects).sort((a, b) => top(b) - top(a)) };
}

it("leaves untouched paragraphs alone when an edited one grows onto the text below", async () => {
  const { at, objects, blocks } = openBlocks(samples.paper);
  const block = joinBlocks(blocks.slice(2, 8), objects, PAGE)!;
  const last = block.items.at(-1)!;
  const longer = last.runs.with(-1, {
    ...last.runs.at(-1)!,
    text: `${last.runs.at(-1)!.text} ${"more words ".repeat(12)}`,
  });
  const items = block.items.with(-1, { ...last, runs: longer });
  const change = value(await engine.rewritePageBlock(at, { ...block, items }, `joined-${bases++}`));
  expect(change.added.length).toBeGreaterThan(1);
  const own = last.source.flatMap(({ ids }) => ids);
  expect(change.hidden.filter((id) => !own.includes(id))).toEqual([]);
});

it("reads paragraphs side by side as rows, and columns that do not line up not at all", () => {
  const { objects, blocks } = openBlocks(samples.paper);
  const [left, right] = blocks.filter(({ lineIds }) => lineIds.length > 4).sort((a, b) => a.bounds.x - b.bounds.x);
  const beside = blocks.find(({ bounds }) => bounds.x > left!.bounds.x + 100 && bounds.y === left!.bounds.y) ?? right!;
  const rows = joinBlocks([left!, beside], objects, PAGE)!;
  expect(rows.items.map(({ row }) => row)).toEqual([0, 0]);
  /** @param from The first line. @param to The line after the last. @returns A paragraph of only those lines. */
  const part = (from: number, to: number): TextBlock => {
    const lines = beside.lines.slice(from, to);
    const y = Math.min(...lines.map(({ bounds }) => bounds.y));
    const height = Math.max(...lines.map(({ bounds }) => bounds.y + bounds.height)) - y;
    return {
      ...beside,
      id: `${from}`,
      lines,
      lineIds: lines.flatMap(({ lineIds }) => lineIds),
      bounds: { ...beside.bounds, y, height },
    };
  };
  const half = Math.floor(beside.lines.length / 2);
  expect(joinBlocks([left!, part(0, half), part(half, beside.lines.length)], objects, PAGE)).toBeUndefined();
});
