import { samples } from "../testing/corpus-pages";
import { beforeAll, expect, it } from "bun:test";
import { editableBlock, itemsForKeys } from "../page-text/block-items";
import { resizeBlock, type EditableBlock } from "../page-text/block-layout";
import type { PageTextObject } from "../page-text/page-text";
import { detectTextBlocks } from "../page-text/text-blocks";
import { corpusFile, pdfiumWasm } from "../testing/fixtures";
import { PdfiumEngine } from "./pdfium-engine";

type Address = { docId: string; pageIndex: number };

const BULLET = "";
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

/** @param at A page. @returns Its text. */
function read(at: Address): PageTextObject[] {
  return value(engine.getTextObjects(at));
}

/** @returns A fresh copy of the list Word wrote. */
function open(): Address {
  return { docId: value(engine.open(corpusFile(samples.wordList.file))).docId, pageIndex: samples.wordList.pageIndex };
}

/** @param at A page. @returns A saved and reopened copy. */
function reopen(at: Address): Address {
  return { pageIndex: 0, docId: value(engine.open(value(engine.assemble([{ ...at, rotation: 0 }])))).docId };
}

/**
 * @param at A page.
 * @param start How a list item's text starts.
 * @returns The item's box.
 */
function itemBox(at: Address, start: string) {
  const objects = read(at);
  const id = objects.find(({ text }) => text.replace(/^[o]\s+/, "").startsWith(start))!.id;
  const detected = detectTextBlocks(objects).find(({ lineIds }) => lineIds.includes(id))!;
  return { block: editableBlock(detected, objects), detected };
}

/** @param block A box. @returns Its left edge. */
function leftOf(block: EditableBlock): number {
  return Math.min(...block.items.map(({ marker, firstLeft }) => marker?.x ?? firstLeft));
}

/** @param block A box. @returns It with words added to its item. */
function typed(block: EditableBlock): EditableBlock {
  const items = block.items.map((item) => ({
    ...item,
    runs: item.runs.map((run) => ({ ...run, text: `${run.text} and then some more` })),
  }));
  return { ...block, items };
}

/** @param block A box. @returns It with a new item typed above its own, which pushes that one down. */
function entered(block: EditableBlock): EditableBlock {
  const [first] = block.items;
  const [, added] = [...itemsForKeys(new Map([["0", first!]]), ["0", "new"]).values()];
  const run = first!.runs[0]!;
  return { ...block, items: [{ ...first!, runs: [{ ...run, text: "Mend the gate latch" }], source: [] }, added!] };
}

/** @param at A page. @returns The list bullets the page draws, one per line that starts with one. */
function bullets(at: Address) {
  return read(at)
    .filter(({ text }) => /^(|o(\s|$))/.test(text))
    .map(({ runs, bounds }) => {
      const { text, font, fontFamily, fontSize, color, baseline } = runs![0]!;
      const face = font?.kind === "embedded" ? font.name : fontFamily;
      return { glyph: text.trim(), face, fontSize, color, x: baseline?.x ?? bounds.x };
    });
}

/**
 * @param at The page.
 * @param block The edited box.
 * @returns The page before and after, having checked that undo and redo are exact.
 */
async function rewrite(at: Address, block: EditableBlock) {
  const before = read(at);
  const idBase = `list${bases++}`;
  const { added, hidden } = value(await engine.rewritePageBlock(at, block, idBase));
  const after = read(at);
  value(engine.togglePageTextEdit(at, idBase, false));
  expect(read(at)).toEqual(before);
  value(engine.togglePageTextEdit(at, idBase, true));
  expect(read(at)).toEqual(after);
  return { before, after, added, hidden };
}

/**
 * @param at The edited page.
 * @param block The box that was written.
 * @param start How the item's text starts.
 * @returns Nothing, having checked the saved box reads back the same.
 */
function checkReopened(at: Address, block: EditableBlock, start: string): void {
  const again = reopen(at);
  try {
    const found = itemBox(again, start);
    const here = itemBox(at, start);
    expect(found.detected.lines.length).toBe(here.detected.lines.length);
    expect(found.block.items.length).toBe(here.block.items.length);
    expect(found.block.right).toBeCloseTo(here.block.right, 1);
    expect(found.block.items[0]!.firstLeft - leftOf(found.block)).toBeCloseTo(
      here.block.items[0]!.firstLeft - leftOf(here.block),
      1,
    );
    expect(leftOf(found.block)).toBeCloseTo(leftOf(block), 1);
  } finally {
    engine.close(again.docId);
  }
}

const ITEMS = [
  { start: "Note which", glyph: BULLET },
  { start: "Finish at", glyph: "o" },
];

it("reads every list item as one box, bullet included", () => {
  const at = open();
  for (const { start, glyph } of ITEMS) {
    const { block } = itemBox(at, start);
    expect(block.items.map(({ marker }) => marker?.run.text)).toEqual([glyph]);
  }
  engine.close(at.docId);
});

it("keeps a bullet's own object when typing and resizing from the right", async () => {
  for (const { start, glyph } of ITEMS) {
    for (const share of [1, 0.7]) {
      const at = open();
      const { block, detected } = itemBox(at, start);
      const left = leftOf(block);
      const sized = share < 1 ? resizeBlock(block, { left, right: left + (block.right - left) * share }) : block;
      const next = typed(sized);
      const marker = read(at).find(({ id, text }) => detected.lineIds.includes(id) && text.trim() === glyph)!;
      const { after, hidden } = await rewrite(at, next);
      expect(hidden).not.toContain(marker.id);
      expect(after.find(({ id }) => id === marker.id)).toEqual(marker);
      checkReopened(at, next, start);
      engine.close(at.docId);
    }
  }
});

it("draws moved and new bullets with the original font", async () => {
  for (const { start, glyph } of ITEMS) {
    for (const change of ["left", "enter"] as const) {
      const at = open();
      const { block } = itemBox(at, start);
      const next =
        change === "enter" ? entered(block) : resizeBlock(block, { left: leftOf(block) + 20, right: block.right });
      const all = bullets(at);
      const original = all.find(({ x, glyph: found }) => found === glyph && Math.abs(x - leftOf(block)) < 0.1)!;
      await rewrite(at, next);
      const drawn = bullets(at);
      expect(drawn.length).toBe(all.length + (change === "enter" ? 1 : 0));
      /** @param list Bullets. @returns Those of this item's level, in the box's left column. */
      const here = (list: typeof all) => list.filter((one) => Math.abs(one.x - leftOf(next)) < 0.1);
      // A new item adds a bullet; a box resized from the left takes its own bullet with it.
      expect(here(drawn).length).toBeGreaterThanOrEqual(change === "enter" ? 2 : 1);
      for (const bullet of here(drawn)) expect(bullet).toEqual({ ...original, x: bullet.x });
      checkReopened(at, next, change === "enter" ? "Mend the" : start);
      engine.close(at.docId);
    }
  }
});

it("draws a bullet its own font cannot give with another face", async () => {
  const at = open();
  const { block } = itemBox(at, "Note which");
  const [item] = block.items;
  const marker = { ...item!.marker!, run: { ...item!.marker!.run, text: "\u2022" } };
  const odd = { ...block, items: [{ ...item!, marker }] };
  await rewrite(at, resizeBlock(odd, { left: leftOf(odd) + 20, right: odd.right }));
  expect(read(at).some(({ text }) => text.startsWith("\u2022"))).toBe(true);
  engine.close(at.docId);
});

it("refuses only the changes that must draw a bullet its font cannot give", async () => {
  const at = open();
  const { block } = itemBox(at, "Note which");
  const [item] = block.items;
  const marker = { ...item!.marker!, run: { ...item!.marker!.run, text: "" } };
  const odd = { ...block, items: [{ ...item!, marker }] };
  const before = read(at);
  const moved = resizeBlock(odd, { left: leftOf(odd) + 20, right: odd.right });
  expect((await engine.rewritePageBlock(at, moved, "refused")).ok).toBe(false);
  expect(read(at)).toEqual(before);
  await rewrite(at, typed(odd));
  engine.close(at.docId);
});
