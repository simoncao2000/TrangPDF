/**
 * A line of a font whose space has no width, as pdfTeX writes them. Earlier versions of the app wrote such a line one
 * marked object per word, and files saved that way must still open, move and be edited as one line.
 */
import { samples } from "../testing/corpus-pages";
import { beforeEach, expect, it } from "bun:test";
import { editableBlock } from "../page-text/block-items";
import type { PageTextObject } from "../page-text/page-text";
import { detectTextBlocks } from "../page-text/text-blocks";
import { corpusFile, createTestEngine } from "../testing/fixtures";
import type { EngineClient } from "./engine-client";

const TEXT = "Dean List7 times recipient";
/** The gap between the words, in points: 0.6 em of the 24 pt text. */
const GAP = 0.6 * 24;

let engine: EngineClient;
let at: { docId: string; pageIndex: number };
let line: PageTextObject;

/** @param docId An open document. @returns The lines of its selected page. */
const lines = (docId = at.docId): Promise<PageTextObject[]> =>
  engine.call("getTextObjects", { docId, pageIndex: docId === at.docId ? at.pageIndex : 0 }).promise;

beforeEach(async () => {
  engine = await createTestEngine();
  const { docId } = await engine.call("open", { source: { bytes: corpusFile(samples.marks.file) } }).promise;
  at = { docId, pageIndex: samples.marks.pageIndex };
  [line] = (await lines()) as [PageTextObject];
});

it("reads the words as one line, from any of them", async () => {
  expect(await lines()).toHaveLength(1);
  expect(line).toMatchObject({ text: TEXT, fontSize: 24 });
  expect(line.runs?.map((run) => run.text)).toEqual(["Dean ", "List7 ", "times ", "recipient"]);
  const lastWord = { x: line.bounds.x + line.bounds.width - 5, y: line.bounds.y + line.bounds.height / 2 };
  expect((await engine.call("getTextObjectAt", { ...at, point: lastWord }).promise)?.id).toBe(line.id);
});

it("moves the words together, and saves them as one line", async () => {
  await engine.call("movePageText", { ...at, id: line.id, dx: 10, dy: -40 }).promise;
  const { bytes } = await engine.call("assemble", { parts: [{ ...at, rotation: 0 }] }).promise;
  const reopened = await lines((await engine.call("open", { source: { bytes } }).promise).docId);
  expect(reopened.map(({ text }) => text)).toEqual([TEXT]);
  expect(reopened[0]!.bounds.x).toBeCloseTo(line.bounds.x + 10, 2);
  expect(reopened[0]!.bounds.y).toBeCloseTo(line.bounds.y - 40, 2);
  expect(reopened[0]!.bounds.width).toBeCloseTo(line.bounds.width, 2);
});

it("keeps the gaps of a line that is edited, and undo puts the words back", async () => {
  const block = editableBlock(detectTextBlocks([line])[0]!, [line], { x: 0, y: 0, width: 612, height: 792 });
  const items = block.items.map((item) => ({
    ...item,
    runs: item.runs.map((run) => ({ ...run, text: run.text.replace("recipient", "times times") })),
  }));
  await engine.call("rewritePageBlock", { ...at, block: { ...block, items }, idBase: "edit" }).promise;
  const [edited] = await lines();
  expect(edited!.text).toBe("Dean List7 times times times");
  // The word that was there and its gap measure what the two new ones must take up.
  const word = line.runs![3]!.baseline!.x - line.runs![2]!.baseline!.x;
  const added = edited!.bounds.x + edited!.bounds.width - line.runs![3]!.baseline!.x;
  expect(Math.abs(added - (2 * word - GAP))).toBeLessThan(1.5);
  expect(edited!.bounds.x).toBeCloseTo(line.bounds.x, 2);
  await engine.call("togglePageTextEdit", { ...at, editId: "edit", applied: false }).promise;
  expect(await lines()).toEqual([line]);
});
