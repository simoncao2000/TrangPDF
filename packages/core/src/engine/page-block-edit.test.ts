import { beforeAll, describe, expect, it, test } from "bun:test";
import { deletePages } from "../document/commands";
import { createDocumentSession } from "../document/document-session";
import { editPageBlock } from "../page-text/page-text-commands";
import { editableBlock } from "../page-text/block-items";
import { moveBlock, type BlockItem, type EditableBlock } from "../page-text/block-layout";
import type { PageTextObject } from "../page-text/page-text";
import { detectTextBlocks } from "../page-text/text-blocks";
import { textOf } from "../page-text/wrap-text";
import { corpusFile, createTestEngine, pdfiumWasm } from "../testing/fixtures";
import { PdfiumEngine } from "./pdfium-engine";

type Address = { docId: string; pageIndex: number };

const PAGES = ["paper", "tables", "invoice", "slide", "letter"];
let engine: PdfiumEngine;

beforeAll(async () => {
  engine = await PdfiumEngine.create(pdfiumWasm());
});

/**
 * @param pageIndex The page to use.
 * @returns A fresh copy of the block corpus.
 */
function open(pageIndex: number): Address {
  const opened = engine.open(corpusFile("text-blocks.pdf"));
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

describe.each(PAGES.map((name, index) => [name, index] as const))("blocks of the %s", (_name, pageIndex) => {
  it("changes nothing when nothing was edited", async () => {
    const at = open(pageIndex);
    for (const block of paragraphs(at))
      expect(await rewrite(at, block)).toEqual({
        added: [],
        hidden: [],
        push: { keys: [], distance: 0 },
        covered: false,
      });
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
      const { added, hidden, push } = await rewrite(at, { ...block, items }, `edit${number}`);
      expect(added.length).toBeGreaterThan(0);
      for (const id of item.source[0]!.ids) expect(hidden).not.toContain(id);
      const objects = objectsOf(at);
      const right = Math.max(
        ...objects.filter(({ id }) => added.includes(id)).map(({ bounds }) => bounds.x + bounds.width),
      );
      expect(right).toBeLessThan(block.right + 2);
      expect(letters(objects)).toBe([...original, ..."morewordshere"].sort().join(""));
      const shown = engine.showPageText(at, hidden, added, { ...push, undo: true });
      expect(shown.ok).toBe(true);
      expect(differences(before, pixels(at))).toBe(0);
    }
  });

  it("does not push when replacing the last letter with a descender", async () => {
    const at = open(pageIndex);
    for (const [index, block] of paragraphs(at).entries()) {
      const item = block.items.at(-1)!;
      const run = item.runs.at(-1)!;
      if (!/[a-z]$/i.test(run.text) || /[gjpqy]$/i.test(run.text)) continue;
      const runs = [...item.runs.slice(0, -1), { ...run, text: run.text.slice(0, -1) + "g" }];
      const items = [...block.items.slice(0, -1), { ...item, runs }];
      const result = await rewrite(at, { ...block, items }, `descender${index}`);
      expect(result.push).toEqual({ keys: [], distance: 0 });
      expect(engine.showPageText(at, result.hidden, result.added, { ...result.push, undo: true }).ok).toBe(true);
    }
  });

  it("looks the same after a move away and back", async () => {
    const at = open(pageIndex);
    const before = pixels(at);
    let ink = 0;
    for (const [number, block] of paragraphs(at).entries()) {
      await rewrite(at, moveBlock(moveBlock(block, { x: 40, y: 9 }), { x: -40, y: -9 }), `move${number}`);
      ink += 1;
    }
    const share = differences(before, pixels(at)) / before.filter((value) => value < 128).length;
    if (ink) expect(share).toBeLessThan(0.02);
  });
});

/**
 * @param at A held page containing the fixture’s link.
 * @returns The link rectangle's bottom and the first quad point's y.
 */
function linkPosition(at: Address): number[] {
  const pdfium = engine["pdfium"];
  const page = engine["holdPage"](at);
  const annot = pdfium.FPDFPage_GetAnnot(page, 0);
  const ptr = pdfium.pdfium.wasmExports.malloc(32);
  try {
    expect(pdfium.FPDFAnnot_GetRect(annot, ptr)).toBe(true);
    const bottom = pdfium.pdfium.getValue(ptr + 12, "float");
    expect(pdfium.FPDFAnnot_GetAttachmentPoints(annot, 0, ptr)).toBe(true);
    return [bottom, pdfium.pdfium.getValue(ptr + 4, "float")];
  } finally {
    pdfium.pdfium.wasmExports.free(ptr);
    pdfium.FPDFPage_CloseAnnot(annot);
  }
}

/**
 * @param at The fixture page.
 * @returns Image and rule top rows, and dark pixels in the clipped line's bounding band.
 */
function movedInk(at: Address): { image: number; rule: number; clipped: number } {
  const rendered = engine.renderPage(at, { width: 450, height: 560 });
  if (!rendered.ok) throw new Error(rendered.error);
  const { pixels } = rendered.value;
  const text = objectsOf(at).find(({ text }) => text === "Clipped text stays visible.")!;
  const textTop = Math.floor(610 - text.bounds.y - text.bounds.height);
  let image = Infinity;
  let rule = Infinity;
  let clipped = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b] = [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!];
    const row = Math.floor(i / (4 * 450));
    if (b > 180 && r < 80 && g < 150) image = Math.min(image, row);
    if (r > 180 && g < 80 && b < 80) rule = Math.min(rule, row);
    if (row >= textTop && row <= textTop + text.bounds.height && Math.max(r, g, b) < 100) clipped++;
  }
  return { image, rule, clipped };
}

/** @param objects The fixture's page text. @returns The editable first paragraph. */
function firstParagraph(objects: readonly PageTextObject[]): EditableBlock {
  const block = detectTextBlocks(objects).find(({ lines }) => {
    const first = lines[0]?.lineIds[0];
    return objects.some(({ id, text }) => id === first && text.startsWith("Paragraph starts"));
  });
  if (!block || block.lines.length < 2) throw new Error("Missing fixture paragraph");
  return editableBlock(block, objects);
}

test("pushes and restores clipped ink, a rule, an image and a link across edits and save", async () => {
  const opened = engine.open(corpusFile("paragraph-push.pdf"));
  if (!opened.ok) throw new Error(opened.error);
  const at = { docId: opened.value.docId, pageIndex: 0 };
  const before = movedInk(at);
  const link = linkPosition(at);
  const block = firstParagraph(objectsOf(at));
  const first = await rewrite(
    at,
    {
      ...block,
      items: [type(block.items[0]!, "additional words to make more lines ".repeat(4), 20)],
    },
    "first",
  );
  expect(first.push.distance).toBeGreaterThan(30);
  expect(first.covered).toBe(false);
  const after = movedInk(at);
  expect(after.clipped).toBeGreaterThan(before.clipped / 2);
  expect(after.rule - before.rule).toBeCloseTo(first.push.distance, 0);
  expect(after.image - before.image).toBeCloseTo(first.push.distance, 0);
  expect(await engine.rewritePageBlock(at, block, "stale")).toEqual({ ok: false, error: "text-edit-failed" });
  expect(movedInk(at)).toEqual(after);
  const linkAfter = linkPosition(at);
  expect(linkAfter).toEqual(link.map((y) => y - first.push.distance));
  const next = firstParagraph(objectsOf(at));
  const secondDraft = { ...next, items: [type(next.items[0]!, "then another one of these new lines ".repeat(2), 20)] };
  expect(await engine.rewritePageBlock(at, secondDraft, "first")).toEqual({ ok: false, error: "text-edit-failed" });
  expect(movedInk(at)).toEqual(after);
  expect(linkPosition(at)).toEqual(linkAfter);
  const second = await rewrite(at, secondDraft, "second");
  expect(second.push.distance).toBeGreaterThan(0);
  expect(engine.showPageText(at, second.hidden, second.added, { ...second.push, undo: true }).ok).toBe(true);
  expect(movedInk(at)).toEqual(after);
  expect(engine.showPageText(at, first.hidden, first.added, { ...first.push, undo: true }).ok).toBe(true);
  expect(movedInk(at)).toEqual(before);
  expect(linkPosition(at)).toEqual(link);
  expect(engine.showPageText(at, first.added, first.hidden, { ...first.push, undo: false }).ok).toBe(true);
  expect(movedInk(at)).toEqual(after);

  const saved = engine.assemble([{ ...at, rotation: 0 }]);
  if (!saved.ok) throw new Error(saved.error);
  const reopened = engine.open(saved.value);
  if (!reopened.ok) throw new Error(reopened.error);
  const reopenedAt = { ...at, docId: reopened.value.docId };
  expect(movedInk(reopenedAt)).toEqual(after);
  expect(linkPosition(reopenedAt)).toEqual(linkAfter);
});

test("refreshes marks and widgets across undo, redo and page removal", async () => {
  const client = await createTestEngine();
  const session = createDocumentSession(client);
  await session.load({ name: "paragraph-push.pdf", bytes: corpusFile("paragraph-push.pdf") });
  const pageId = session.store.getState().pages[0]!.id;
  const block = firstParagraph(await session.readTextObjects(pageId));
  const original = await session.readAnnotations(pageId, true);
  const fields = await session.readFormFields(pageId);
  expect(original.map(({ id }) => id)).toContain("marker");
  expect(fields.map(({ id }) => id)).toContain("field-widget");
  session.dispatch((content) =>
    editPageBlock(content, pageId, {
      ...block,
      items: [type(block.items[0]!, "additional words to make more lines ".repeat(4), 20)],
    }),
  );
  await session.settled();
  const after = await session.readAnnotations(pageId, true);
  const fieldsAfter = await session.readFormFields(pageId);
  expect(after[0]!.rect.y).toBeLessThan(original[0]!.rect.y - 30);
  expect(fieldsAfter[0]!.rect.y).toBeLessThan(fields[0]!.rect.y - 30);
  session.dispatch((content) => deletePages(content, [pageId]));
  expect(await session.readAnnotations(pageId, true)).toEqual([]);
  session.undo();
  expect(await session.readAnnotations(pageId, true)).toEqual(after);
  session.undo();
  await session.settled();
  expect(await session.readAnnotations(pageId, true)).toEqual(original);
  expect(await session.readFormFields(pageId)).toEqual(fields);
  session.redo();
  await session.settled();
  expect(await session.readAnnotations(pageId, true)).toEqual(after);
  expect(await session.readFormFields(pageId)).toEqual(fieldsAfter);
});

test("uses the cropped PDF coordinates after a page rotation", async () => {
  const opened = engine.open(corpusFile("paragraph-push.pdf"));
  if (!opened.ok) throw new Error(opened.error);
  const saved = engine.assemble([{ docId: opened.value.docId, pageIndex: 0, rotation: 90 }]);
  if (!saved.ok) throw new Error(saved.error);
  const rotated = engine.open(saved.value);
  if (!rotated.ok) throw new Error(rotated.error);
  const at = { docId: rotated.value.docId, pageIndex: 0 };
  const before = linkPosition(at);
  const block = firstParagraph(objectsOf(at));
  const result = await rewrite(at, {
    ...block,
    items: [type(block.items[0]!, "additional words to make more lines ".repeat(4), 20)],
  });
  expect(result.push.distance).toBeGreaterThan(30);
  expect(linkPosition(at)).toEqual(before.map((y) => y - result.push.distance));
  expect(engine.showPageText(at, result.hidden, result.added, { ...result.push, undo: true }).ok).toBe(true);
  expect(linkPosition(at)).toEqual(before);
});
