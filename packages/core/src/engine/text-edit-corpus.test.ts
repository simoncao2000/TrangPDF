import { samples } from "../testing/corpus-pages";
import { beforeAll, expect, it } from "bun:test";
import { editableBlock } from "../page-text/block-items";
import { moveBlock, resizeBlock, type EditableBlock } from "../page-text/block-layout";
import type { PageTextObject, TextRun } from "../page-text/page-text";
import { detectTextBlocks, isRotated, type BlockChoices, type TextBlock } from "../page-text/text-blocks";
import { corpusFile, pdfiumWasm } from "../testing/fixtures";
import type { BitmapPixels } from "./pdfium-heap";
import { PdfiumEngine } from "./pdfium-engine";

const TAGGED = samples.tagged;
let engine: PdfiumEngine;

beforeAll(async () => {
  engine = await PdfiumEngine.create(pdfiumWasm());
});

/** @param result An engine result. @returns Its value. */
function value<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

/** @param lines Each line's text. @returns The texts, ready to compare after a reopen. */
function comparable(lines: readonly string[]): string[] {
  // PDFium can drop a blank without ink at the end of a row in a saved file.
  return lines.map((text) => text.trimEnd()).sort();
}

/** @param lines Text objects on the page. @returns Their texts. */
function texts(lines: readonly PageTextObject[]): string[] {
  return lines.map(({ text }) => text);
}

it("moves tagged letters without changing other lines", () => {
  const { docId } = value(engine.open(corpusFile(TAGGED.file)));
  const at = { docId, pageIndex: TAGGED.pageIndex };
  try {
    const before = value(engine.getTextObjects(at));
    const moving = before.find(({ text }) => text.startsWith("North ridge"))!;
    value(engine.movePageText(at, moving.id, 9, 14));
    const after = value(engine.getTextObjects(at));
    expect(after.filter(({ id }) => id !== moving.id)).toEqual(before.filter(({ id }) => id !== moving.id));
    expect(after.find(({ id }) => id === moving.id)?.text).toBe(moving.text);
    // On a fresh read PDFium can omit a trailing blank when there is no text farther along the row.
    value(engine.movePageText(at, moving.id, -9, -14));
    expect(value(engine.getTextObjects(at))).toEqual(closeNumbers(before));
    const saved = value(engine.assemble([{ ...at, rotation: 0 }]));
    const reopened = value(engine.open(saved)).docId;
    try {
      const again = texts(value(engine.getTextObjects({ pageIndex: 0, docId: reopened })));
      expect(comparable(again)).toEqual(comparable(texts(before)));
    } finally {
      engine.close(reopened);
    }
  } finally {
    engine.close(docId);
  }
});

it("does not save a line mark onto neighboring tagged letters after a single-line edit", async () => {
  const { docId } = value(engine.open(corpusFile(TAGGED.file)));
  const at = { docId, pageIndex: TAGGED.pageIndex };
  try {
    const before = value(engine.getTextObjects(at));
    const line = before.find(({ text }) => text.startsWith("North ridge"))!;
    const runs = [...line.runs!];
    runs[0] = { ...runs[0]!, text: "S" };
    value(await engine.editPageText(at, line.id, "tagged", runs));
    const after = value(engine.getTextObjects(at));
    expect(after.filter(({ id }) => id !== line.id)).toEqual(before.filter(({ id }) => id !== line.id));
    value(engine.togglePageTextEdit(at, "tagged", false));
    expect(read(at)).toEqual(before);
    checkSaved(at, texts(before));
    value(engine.togglePageTextEdit(at, "tagged", true));
    expect(read(at)).toEqual(after);
    checkSaved(at, texts(after));
  } finally {
    engine.close(docId);
  }
});

const FILES = [
  samples.plain,
  samples.latex,
  samples.standard,
  samples.embedded,
  samples.cid,
  samples.subset,
  samples.trueType,
  samples.type3,
  samples.xobject,
  samples.transforms,
  samples.arabic,
  samples.kerning,
  samples.paper,
  samples.bullets,
  samples.wordList,
  TAGGED,
];

const MODES = ["move", "append", "grow", "delete", "append and move", "single-line"] as const;
type Mode = (typeof MODES)[number];
/** Enough words to wrap and to reach the text below. */
const GROWTH = " and then some more plain words that carry on for quite a while so that it has to wrap";
type Address = { docId: string; pageIndex: number };
const DELTA = { x: 10, y: 0 };
const PAGE_SIZE = { width: 306, height: 396 };

// These remain in the move sweep. The paragraph writer cannot wrap transformed or right-to-left glyphs.
const MOVE_ONLY = new Set<(typeof FILES)[number]>([samples.type3, samples.arabic]);

/** Every upright unit is also resized; `back` resizes and returns, which must change nothing. */
const RESIZES = ["narrower", "wider", "back"] as const;
type Resize = (typeof RESIZES)[number];

const SYMBOL_FACE = /"name":"(ZapfDingbats|Symbol)"/;

/** @param block A block. @param mode The resize. @returns The block at its new width. */
function resized(block: EditableBlock, mode: Resize): EditableBlock {
  const starts = block.items.map(({ marker, firstLeft, restLeft }) => marker?.x ?? Math.min(firstLeft, restLeft));
  const left = Math.min(...starts);
  const width = block.right - left;
  const narrower = resizeBlock(block, { left, right: left + width * 0.6 });
  if (mode === "narrower") return narrower;
  if (mode === "wider") return resizeBlock(block, { left, right: block.right + 40 });
  return resizeBlock(narrower, { left, right: block.right });
}

/** @param at A page. @param ids Lines of one box. @returns The box as the detector gives it back. */
function columnOf(at: Address, ids: readonly string[]): number[] {
  const objects = read(at);
  const group = detectTextBlocks(objects).find(({ lineIds }) => lineIds.includes(ids[0]!))!;
  const block = editableBlock(group, objects);
  return [block.right, block.fixedWidth ? 1 : 0];
}

/** @param line A line. @returns What it says and where it starts, which a reopened file keeps. */
function inkOf({ text, bounds }: PageTextObject): string {
  return `${text.replace(/[\s\u200b]+/g, "")}@${Math.round(bounds.x)},${Math.round(bounds.y)}`;
}

/** @param objects A page's text. @param choices The user's grouping. @returns Each block as its lines' ink. */
function blocksOf(objects: readonly PageTextObject[], choices?: BlockChoices): string[][] {
  const ink = new Map(objects.map((object) => [object.id, inkOf(object)]));
  return detectTextBlocks(objects, choices).map(({ lineIds }) => lineIds.map((id) => ink.get(id)!).sort());
}

/**
 * @param box The edited box and the other text as read before.
 * @param at The edited page.
 * @param saved Whether to reopen too. A move writes nothing, so a moved box has only the session to go by.
 * @returns Nothing.
 */
function checkGroups(box: { before: PageTextObject[]; own: readonly string[] }, at: Address, saved = true): void {
  const old = new Set(box.before.map(({ id }) => id));
  const after = read(at);
  const mine = after.filter(({ id }) => box.own.includes(id) || !old.has(id));
  const written = new Set(mine.map(inkOf));
  const rest = detectTextBlocks(box.before).filter(({ lineIds }) => !lineIds.some((id) => box.own.includes(id)));
  const wanted = blocksOf(box.before.filter(({ id }) => rest.some(({ lineIds }) => lineIds.includes(id))));
  /** @param blocks Blocks as ink. @returns Nothing. */
  const same = (blocks: string[][]) => {
    const holding = blocks.filter((block) => block.some((ink) => written.has(ink)));
    expect(holding).toEqual([[...written].sort()]);
    expect(blocks.filter((block) => !holding.includes(block)).sort()).toEqual(wanted.sort());
  };
  const multiple = rest.filter(({ lines, lineIds }) => lines.length > 1 || (lineIds.length > 1 && lines[0]!.marker));
  const alone = rest.filter((block) => !multiple.includes(block));
  same(
    blocksOf(after, {
      apart: new Set(alone.flatMap(({ lineIds }) => lineIds)),
      joined: [...multiple.map(({ lineIds }) => lineIds), mine.map(({ id }) => id)],
    }),
  );
  if (!saved) return;
  const docId = value(engine.open(value(engine.assemble([{ ...at, rotation: 0 }])))).docId;
  try {
    same(blocksOf(read({ docId, pageIndex: 0 })));
  } finally {
    engine.close(docId);
  }
}

/** @param at The page. @param group One of its blocks. @param mode The resize. @returns Completion. */
async function checkResize(at: Address, group: TextBlock, mode: Resize): Promise<void> {
  const before = read(at);
  const untouched = before.filter(({ id }) => !group.lineIds.includes(id));
  const block = resized(editableBlock(group, before), mode);
  const rewritten = await engine.rewritePageBlock(at, block, mode);
  if (mode !== "back" && SYMBOL_FACE.test(JSON.stringify(block.items.map(({ runs }) => runs)))) {
    // The block writer cannot encode symbol faces; the page must stay as it was.
    expect(rewritten.ok).toBe(false);
    expect(read(at)).toEqual(before);
    return;
  }
  const { added, hidden } = value(rewritten);
  const after = read(at);
  const ids = new Set(untouched.map(({ id }) => id));
  expect(after.filter(({ id }) => ids.has(id))).toEqual(untouched);
  // Resized back, or clamped to the width it had: nothing to write.
  if (!block.resizedFrom) {
    expect(mode === "wider").toBe(false);
    expect({ added, hidden }).toEqual({ added: [], hidden: [] });
    return;
  }
  expect(added.length).toBeGreaterThan(0);
  checkGroups({ before, own: group.lineIds }, at);
  value(engine.togglePageTextEdit(at, mode, false));
  expect(read(at)).toEqual(closeNumbers(before));
  value(engine.togglePageTextEdit(at, mode, true));
  expect(read(at)).toEqual(closeNumbers(after));
  checkSaved(at, texts(after));
  const docId = value(engine.open(value(engine.assemble([{ ...at, rotation: 0 }])))).docId;
  try {
    const reopened = { docId, pageIndex: 0 };
    const written = after.filter(({ id }) => added.includes(id));
    const again = read(reopened).find(({ text }) => text.trim() === written[0]!.text.trim())!;
    const [right, fixed] = columnOf(reopened, [again.id]);
    expect([right, fixed]).toEqual([expect.closeTo(block.right, 1), 1]);
  } finally {
    engine.close(docId);
  }
}

/** @param source The expected state. @returns A matcher that tolerates 0.0005 pt float rounding. */
function closeNumbers<T>(source: T): T;
/** @param source The value to traverse. @returns Numeric matchers at its leaves. */
function closeNumbers(source: unknown): unknown {
  if (Array.isArray(source)) return source.map(closeNumbers);
  if (source && typeof source === "object") {
    return Object.fromEntries(Object.entries(source).map(([key, value]) => [key, closeNumbers(value)]));
  }
  return typeof source === "number" ? expect.closeTo(source, 3) : source;
}

/** @param at The held page. @returns The current text objects. */
function read(at: Address): PageTextObject[] {
  return value(engine.getTextObjects(at));
}

/** @param at The held page. @param ids Its logical lines. @param sign The direction of travel. @returns Nothing. */
function shift(at: Address, ids: readonly string[], sign: number): void {
  for (const id of ids) value(engine.movePageText(at, id, sign * DELTA.x, sign * DELTA.y));
}

/** @param runs Original runs. @param mode The edit to make. @returns The edited runs. */
function change(runs: readonly TextRun[], mode: Mode): readonly TextRun[] {
  if (mode === "delete") {
    const length = runs.reduce((sum, { text }) => sum + text.length, 0);
    let left = Math.ceil(length / 2);
    return runs.flatMap((run) => {
      const text = run.text.slice(0, Math.max(0, left));
      left -= run.text.length;
      return text ? [{ ...run, text }] : [];
    });
  }
  const last = runs.at(-1)!;
  const added = mode === "grow" ? GROWTH : " more words";
  return [...runs.slice(0, -1), { ...last, text: last.text.trimEnd() + added }];
}

/** @param block The source block. @param mode The edit to make. @returns The changed block. */
function changeBlock(block: EditableBlock, mode: Mode): EditableBlock {
  const item = block.items.at(-1)!;
  return { ...block, items: [...block.items.slice(0, -1), { ...item, runs: change(item.runs, mode) }] };
}

/** @param at A corpus page. @param group Its selected block. @param mode The operation. @returns Its undo and redo. */
async function apply(at: Address, group: TextBlock, mode: Mode): Promise<(redo: boolean) => void> {
  const before = read(at);
  if (mode === "single-line") {
    const line = before.find(({ id }) => id === group.lineIds.at(-1))!;
    // Use the line's own characters so embedded subsets do not need font registration.
    const runs = [...line.runs!];
    const index = runs.findLastIndex(({ text }) => text.trim());
    const last = runs[index]!;
    const ink = last.text.trimEnd();
    runs[index] = { ...last, text: ink + [...ink].at(-1)! + last.text.slice(ink.length) };
    value(await engine.editPageText(at, line.id, mode, runs));
    expect(read(at).find(({ id }) => id === line.id)?.text).not.toBe(line.text);
    return (redo) => value(engine.togglePageTextEdit(at, mode, redo));
  }
  if (mode === "move") {
    shift(at, group.lineIds, 1);
    return (redo) => shift(at, group.lineIds, redo ? 1 : -1);
  }
  const moved = mode === "append and move";
  const block = changeBlock(editableBlock(group, before), mode);
  if (moved) shift(at, group.lineIds, 1);
  const { added } = value(await engine.rewritePageBlock(at, moved ? moveBlock(block, DELTA) : block, mode));
  expect(added.length).toBeGreaterThan(0);
  return (redo) => {
    if (redo && moved) shift(at, group.lineIds, 1);
    value(engine.togglePageTextEdit(at, mode, redo));
    if (!redo && moved) shift(at, group.lineIds, -1);
  };
}

/** @param line The original line. @returns Its expected state after translation. */
function shifted(line: PageTextObject): PageTextObject {
  /** @param point A point on the original line. @returns Its new position. */
  const moved = <T extends { x: number; y: number }>(point: T): T => ({
    ...point,
    x: point.x + DELTA.x,
    y: point.y + DELTA.y,
  });
  return {
    ...line,
    bounds: moved(line.bounds),
    runs: line.runs?.map((run) => ({
      ...run,
      ...(run.baseline && { baseline: moved(run.baseline) }),
      ...(run.textStart && { textStart: moved(run.textStart) }),
    })),
  };
}

/** @param before The original crop. @param after The shifted crop. @returns Nothing. */
function sameInk(before: BitmapPixels, after: BitmapPixels): void {
  // A crop's ceil can round up by one pixel on the right or bottom. Compare with transparent padding.
  expect(Math.abs(before.width - after.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(before.height - after.height)).toBeLessThanOrEqual(1);
  const width = Math.max(before.width, after.width);
  const height = Math.max(before.height, after.height);
  let changed = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = x < before.width && y < before.height ? 4 * (y * before.width + x) : -1;
      const b = x < after.width && y < after.height ? 4 * (y * after.width + x) : -1;
      const alphaA = a < 0 ? 0 : before.pixels[a + 3]!;
      const alphaB = b < 0 ? 0 : after.pixels[b + 3]!;
      if (alphaA !== alphaB || (alphaA && [0, 1, 2].some((c) => before.pixels[a + c] !== after.pixels[b + c]))) {
        changed++;
      }
    }
  }
  expect(changed).toBe(0);
}

/** @param at The page. @param group Its selected block. @param mode The operation. @returns Completion. */
async function check(at: Address, group: TextBlock, mode: Mode): Promise<void> {
  const before = read(at);
  const touched = mode === "single-line" ? group.lineIds.slice(-1) : group.lineIds;
  const own = before.filter(({ id }) => touched.includes(id));
  const untouched = before.filter(({ id }) => !touched.includes(id));
  const crops = mode === "move" ? own.map(({ id }) => value(engine.renderTextObject(at, id, 2))) : [];
  const toggle = await apply(at, group, mode);
  const after = read(at);
  const ids = new Set(untouched.map(({ id }) => id));
  expect(after.filter(({ id }) => ids.has(id))).toEqual(untouched);
  if (mode === "move") {
    expect(after).toEqual(closeNumbers(before.map((line) => (touched.includes(line.id) ? shifted(line) : line))));
    for (const [index, { id }] of own.entries()) sameInk(crops[index]!, value(engine.renderTextObject(at, id, 2)));
  }
  checkGroups({ before, own: group.lineIds }, at, !mode.includes("move"));
  toggle(false);
  expect(read(at)).toEqual(closeNumbers(before));
  toggle(true);
  expect(read(at)).toEqual(closeNumbers(after));
  checkSaved(at, texts(after));
}

/** @param at The original page. @param expected Its saved text. @returns Nothing. */
function checkSaved(at: Address, expected: readonly string[]): void {
  const docId = value(engine.open(value(engine.assemble([{ ...at, rotation: 0 }])))).docId;
  try {
    const reopened = { docId, pageIndex: 0 };
    expect(comparable(texts(read(reopened)))).toEqual(comparable(expected));
    expect(value(engine.renderPage(reopened, PAGE_SIZE)).pixels).toEqual(
      value(engine.renderPage(at, PAGE_SIZE)).pixels,
    );
  } finally {
    engine.close(docId);
  }
}

for (const sample of FILES) {
  const name = sample === samples.plain ? sample.file : `${sample.file} page ${sample.pageIndex + 1}`;
  it(`keeps text edits independent through save in ${name}`, async () => {
    const { docId } = value(engine.open(corpusFile(sample.file)));
    try {
      if (sample === samples.xobject) {
        expect(read({ docId, pageIndex: sample.pageIndex })).toEqual([]);
        return;
      }
      const cases = sample === samples.paper ? [samples.paper, samples.tables, samples.invoice] : [sample];
      for (const { pageIndex } of cases) {
        const at = { docId, pageIndex };
        const groups = detectTextBlocks(read(at));
        expect(groups.length).toBeGreaterThan(0);
        // Take the first line and a paragraph (or a second line) on dense pages.
        const selected =
          groups.length <= 6
            ? groups
            : [groups[0]!, groups.slice(1).find(({ lines }) => lines.length > 1) ?? groups[1]!];
        for (const [index, group] of selected.entries()) {
          for (const mode of MODES) {
            if (MOVE_ONLY.has(sample) && mode !== "move") continue;
            if (sample === samples.transforms && mode !== "move" && mode !== "single-line") continue;
            // Each operation starts from fresh native objects, with no prior history or save state.
            const fresh = value(engine.open(corpusFile(sample.file))).docId;
            const input = { ...at, docId: fresh };
            try {
              const unit = detectTextBlocks(read(input))[groups.indexOf(group)];
              expect(unit).toBeDefined();
              await check(input, unit!, mode);
            } catch (cause) {
              throw new Error(`${name} page ${pageIndex + 1}, unit ${index + 1}, ${mode}`, { cause });
            } finally {
              engine.close(fresh);
            }
          }
        }
        if (MOVE_ONLY.has(sample) || sample === samples.transforms) continue;
        const upright = groups.filter(({ lineIds }) => {
          return read(at).every((object) => !lineIds.includes(object.id) || !isRotated(object));
        });
        for (const group of upright) {
          for (const mode of RESIZES) {
            const fresh = value(engine.open(corpusFile(sample.file))).docId;
            const input = { ...at, docId: fresh };
            const number = groups.indexOf(group);
            try {
              await checkResize(input, detectTextBlocks(read(input))[number]!, mode);
            } catch (cause) {
              throw new Error(`${name} page ${pageIndex + 1}, unit ${number + 1}, ${mode}`, { cause });
            } finally {
              engine.close(fresh);
            }
          }
        }
      }
    } finally {
      engine.close(docId);
    }
  }, 120_000);
}
