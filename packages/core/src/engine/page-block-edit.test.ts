import { samples } from "../testing/corpus-pages";
import { beforeAll, describe, expect, it } from "bun:test";
import { editableBlock } from "../page-text/block-items";
import { idsOfItems, type BlockItem, type EditableBlock } from "../page-text/block-layout";
import type { PageTextObject } from "../page-text/page-text";
import { detectTextBlocks } from "../page-text/text-blocks";
import { textOf } from "../page-text/wrap-text";
import { corpusFile, pdfiumWasm } from "../testing/fixtures";
import { PdfiumEngine } from "./pdfium-engine";

type Address = { docId: string; pageIndex: number };

const PAGES = ["paper", "tables", "invoice", "slide", "letter"] as const;
let engine: PdfiumEngine;

beforeAll(async () => {
  engine = await PdfiumEngine.create(pdfiumWasm());
});

/**
 * @param pageIndex The page to use.
 * @returns A fresh copy of the block corpus.
 */
function open(pageIndex: number): Address {
  const opened = engine.open(corpusFile(samples.paper.file));
  if (!opened.ok) throw new Error(opened.error);
  return { docId: opened.value.docId, pageIndex };
}

/**
 * @param at The page.
 * @returns Its text.
 */
function objectsOf(at: Address): PageTextObject[] {
  const listed = engine.getTextObjects(at);
  if (!listed.ok) throw new Error(listed.error);
  return listed.value;
}

/**
 * @param at The page.
 * @returns Its blocks of two lines or more, ready to edit.
 */
function paragraphs(at: Address): EditableBlock[] {
  const objects = objectsOf(at);
  return detectTextBlocks(objects)
    .filter(({ lines }) => lines.length > 1)
    .map((block) => editableBlock(block, objects));
}

/**
 * @param at The page.
 * @param block The edited block.
 * @param idBase The prefix of the new ids.
 * @returns What changed.
 */
async function rewrite(at: Address, block: EditableBlock, idBase = "new") {
  const done = await engine.rewritePageBlock(at, block, idBase);
  if (!done.ok) throw new Error(done.error);
  return done.value;
}

/**
 * @param at The page.
 * @returns Its pixels at full size.
 */
function pixels(at: Address): Uint8ClampedArray {
  const page = engine.renderPage(at, { width: 1190, height: 1684 });
  if (!page.ok) throw new Error(page.error);
  return page.value.pixels;
}

/**
 * @param a A page's pixels.
 * @param b The page's pixels at another time.
 * @returns The number of channels that clearly differ.
 */
function differences(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  return a.reduce((sum, value, index) => sum + (Math.abs(value - b[index]!) > 64 ? 1 : 0), 0);
}

/**
 * @param item An item.
 * @param text What to put in.
 * @param at The character offset.
 * @returns The item with the text typed into it, in the style found there.
 */
function type(item: BlockItem, text: string, at: number): BlockItem {
  let start = 0;
  const runs = item.runs.map((run) => {
    const cut = at - start;
    start += run.text.length;
    const inside = cut >= 0 && cut < run.text.length;
    return inside ? { ...run, text: run.text.slice(0, cut) + text + run.text.slice(cut) } : run;
  });
  return { ...item, runs };
}

/**
 * @param objects The page's text.
 * @returns Every letter on it, sorted, so a lost or doubled word shows whatever the order.
 */
function letters(objects: readonly PageTextObject[]): string {
  const text = objects.map((object) => object.text).join("");
  return [...text.replace(/[\s\u200b]+/g, "")].sort().join("");
}

describe.each(PAGES.map((name) => [name, samples[name].pageIndex] as const))("blocks of the %s", (_name, pageIndex) => {
  it("changes nothing when nothing was edited", async () => {
    const at = open(pageIndex);
    for (const block of paragraphs(at)) expect(await rewrite(at, block)).toEqual({ added: [], hidden: [] });
  });

  it("measures every line as wide as the page has it, and leaves the page alone", async () => {
    const at = open(pageIndex);
    const before = pixels(at);
    for (const block of paragraphs(at)) {
      const measured = await engine.measurePageBlock(at, block);
      if (!measured.ok) throw new Error(measured.error);
      expect(measured.value).toHaveLength(block.items.length);
      for (const [index, { source, align }] of block.items.entries()) {
        const { styles } = measured.value[index]!;
        const letters = Object.values(styles).reduce((sum, style) => sum + style.letters, 0);
        const blanks = source.flatMap(({ runs }) => textOf(runs).trim().match(/\s/g) ?? []).length;
        const { fontSize } = source[0]!.runs[0]!;
        const space = Object.values(styles)[0]!.space;
        const width = source.reduce((sum, line) => sum + line.right - line.left, 0);
        const share = ((letters + blanks * space) * fontSize) / width;
        expect(share).toBeLessThan(1.02);
        // Justified lines are spread to the edge of their column.
        expect(share).toBeGreaterThan(align === "justify" ? 0.9 : 0.98);
      }
    }
    expect(differences(before, pixels(at))).toBe(0);
  });

  it("rewraps from the edited line down and undoes exactly", async () => {
    const at = open(pageIndex);
    const before = pixels(at);
    const original = letters(objectsOf(at));
    for (const [number, block] of paragraphs(at).entries()) {
      const row = block.items.findIndex(({ source }) => source.length > 1);
      if (row < 0) continue;
      const item = block.items[row]!;
      const start = textOf(item.source[0]!.runs).trimEnd().length + 2;
      const edited = type(item, " more words here ", Math.max(start, textOf(item.runs).indexOf(" ", start)));
      const items = block.items.map((other) => (other === item ? edited : other));
      const { added, hidden } = await rewrite(at, { ...block, items }, `edit${number}`);
      expect(added.length).toBeGreaterThan(0);
      const objects = objectsOf(at);
      // A paragraph that grew onto the text below is tied together, so it is written whole.
      if (!objects.some(({ id, flow }) => flow && added.includes(id))) {
        for (const id of item.source[0]!.ids) expect(hidden).not.toContain(id);
      }
      const right = Math.max(
        ...objects.filter(({ id }) => added.includes(id)).map(({ bounds }) => bounds.x + bounds.width),
      );
      expect(right).toBeLessThan(block.right + 2);
      expect(letters(objects)).toBe([...original, ..."morewordshere"].sort().join(""));
      const shown = engine.togglePageTextEdit(at, `edit${number}`, false);
      expect(shown.ok).toBe(true);
      expect(differences(before, pixels(at))).toBe(0);
    }
  });

  it("takes a paragraph that was deleted from its box off the page, and undoes exactly", async () => {
    const at = open(pageIndex);
    const [before, objects] = [pixels(at), objectsOf(at)];
    const [kept, gone] = paragraphs(at);
    if (!kept || !gone) return;
    const ids = idsOfItems(gone.items);
    const { added, hidden } = await rewrite(at, { ...kept, removed: ids });
    expect(added).toEqual([]);
    expect(hidden.toSorted()).toEqual(ids.toSorted());
    expect(objectsOf(at)).toEqual(objects.filter(({ id }) => !ids.includes(id)));
    expect(engine.togglePageTextEdit(at, "new", false).ok).toBe(true);
    expect(differences(before, pixels(at))).toBe(0);
  });

  it("looks the same after a move away and back", () => {
    const at = open(pageIndex);
    const before = pixels(at);
    const groups = detectTextBlocks(objectsOf(at)).filter(({ lines }) => lines.length > 1);
    for (const { lineIds } of groups) {
      for (const id of lineIds) expect(engine.movePageText(at, id, 40, 9).ok).toBe(true);
      for (const id of lineIds) expect(engine.movePageText(at, id, -40, -9).ok).toBe(true);
    }
    expect(differences(before, pixels(at))).toBe(0);
  });
});
