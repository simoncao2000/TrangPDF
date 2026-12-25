/** Lines whose letters or words are set apart keep that when they are edited, restyled and saved. */
import { samples } from "../testing/corpus-pages";
import { beforeEach, describe, expect, it } from "bun:test";
import type { TextRun } from "@pdf-editor/shared";
import { editableBlock } from "../page-text/block-items";
import type { PageTextObject } from "../page-text/page-text";
import { detectTextBlocks } from "../page-text/text-blocks";
import { corpusFile, createTestEngine } from "../testing/fixtures";
import type { EngineClient } from "./engine-client";

const PAGE = { x: 0, y: 0, width: 612, height: 792 };
/** Words stay within this many points of their place. */
const SAME_PLACE = 0.6;

let engine: EngineClient;
let edits = 0;
let at: { docId: string; pageIndex: number };

/** @param docId An open document. @returns The lines of its page. */
const lines = (docId = at.docId): Promise<PageTextObject[]> =>
  engine.call("getTextObjects", { docId, pageIndex: docId === at.docId ? at.pageIndex : 0 }).promise;

/**
 * @param word A word.
 * @param docId An open document.
 * @returns Where the word starts and ends, wherever it is on the page.
 */
async function find(word: string, docId = at.docId): Promise<{ left: number; right: number }[]> {
  const found = await engine.call("findText", {
    docId,
    pageIndexes: [docId === at.docId ? at.pageIndex : 0],
    query: word,
    limit: 9,
  }).promise;
  return found.map(({ rects: [rect] }) => ({ left: rect!.x, right: rect!.x + rect!.width }));
}

/**
 * Rewrites the paragraph of one line.
 * @param line The line.
 * @param change Rewrites each of its runs.
 * @returns Nothing.
 */
async function rewrite(line: PageTextObject, change: (run: TextRun) => TextRun): Promise<void> {
  const block = editableBlock(detectTextBlocks([line])[0]!, [line], PAGE);
  const items = block.items.map((item) => ({ ...item, runs: item.runs.map(change) }));
  await engine.call("rewritePageBlock", { ...at, block: { ...block, items }, idBase: `edit-${++edits}` }).promise;
}

/** @returns The page's document, saved and opened again. */
async function reopened(): Promise<string> {
  const { bytes } = await engine.call("assemble", { parts: [{ ...at, rotation: 0 }] }).promise;
  return (await engine.call("open", { source: { bytes } }).promise).docId;
}

beforeEach(async () => {
  edits = 0;
  engine = await createTestEngine();
  const { docId } = await engine.call("open", { source: { bytes: corpusFile(samples.spacing.file) } }).promise;
  at = { docId, pageIndex: samples.spacing.pageIndex };
});

describe.each([
  ["letter spacing", 0, ["HARBOUR", "OPENING"]],
  ["word spacing", 1, ["Boats", "wait", "beside", "outer"]],
  ["slightly loose letters", 2, ["Loose", "along", "this"]],
  ["slightly tight letters", 3, ["Tight", "along", "this"]],
  ["kerning", 4, ["Waves", "break", "over", "low"]],
] as const)("a line with %s", (_, index, words) => {
  it("keeps its other words where they are when its last word grows, also once it is saved", async () => {
    const line = (await lines())[index]!;
    const before = await Promise.all(words.map((word) => find(word)));
    await rewrite(line, (run) => ({ ...run, text: `${run.text}s` }));
    const own = (await lines()).findIndex(({ text }) => text === `${line.text}s`);
    expect(own).toBeGreaterThanOrEqual(0);
    for (const docId of [at.docId, await reopened()]) {
      const after = await Promise.all(words.map((word) => find(word, docId)));
      for (const [word, places] of before.entries()) {
        for (const [place, { left }] of places.entries()) {
          expect(Math.abs(after[word]![place]!.left - left), words[word]).toBeLessThan(SAME_PLACE);
        }
      }
    }
  });
});

it("writes spaced letters as one object, so that the words can still be found, edit after edit", async () => {
  const [heading] = await lines();
  const [before] = await find("OPENING");
  await rewrite(heading!, (run) => ({ ...run, text: run.text.replace("HOURS", "TIMES") }));
  const [edited] = await lines();
  expect(edited!.runs).toHaveLength(1);
  await rewrite(edited!, (run) => ({ ...run, text: run.text.replace("TIMES", "DAYS") }));
  const [again] = await lines(await reopened());
  expect(again!.text).toBe("HARBOUR OPENING DAYS");
  expect(again!.runs).toHaveLength(1);
  expect(again!.runs![0]!.letterSpacing).toBeCloseTo(3 / 14, 3);
  expect((await find("OPENING"))[0]!.left).toBeCloseTo(before!.left, 1);
});

it("spaces the letters of another size alike", async () => {
  const [heading] = await lines();
  await rewrite(heading!, (run) => ({ ...run, fontSize: 18 }));
  const [larger] = await lines();
  expect(larger!.runs![0]!.fontSize).toBeCloseTo(18, 4);
  expect(larger!.runs![0]!.letterSpacing).toBeCloseTo(3 / 14, 3);
  expect(larger!.bounds.width / heading!.bounds.width).toBeCloseTo(18 / 14, 2);
});

it("places each letter in a face the page does not space, under one line", async () => {
  const [heading] = await lines();
  const font = { kind: "standard", family: "Times" } as const;
  await rewrite(heading!, (run) => ({ ...run, font, fontFamily: "Times", underline: true }));
  const [other] = await lines();
  expect(other!.text).toBe(heading!.text);
  expect(other!.runs!.every(({ underline }) => underline)).toBe(true);
  expect(other!.runs![0]!.letterSpacing).toBeCloseTo(3 / 14, 3);
  const [again] = await lines(await reopened());
  expect(again!.runs![0]!.letterSpacing).toBeCloseTo(3 / 14, 3);
});

it("keeps the letters apart when a selected line gets another colour or size", async () => {
  const [heading] = await lines();
  const [run] = heading!.runs!;
  const runs = [{ ...run!, color: { r: 200, g: 0, b: 0 } }];
  await engine.call("editPageText", { ...at, id: heading!.id, editId: "colour", runs }).promise;
  const [red] = await lines();
  expect(red!.runs![0]).toMatchObject({ color: { r: 200, g: 0, b: 0 }, letterSpacing: run!.letterSpacing });
  expect(red!.bounds.width).toBeCloseTo(heading!.bounds.width, 1);
});

it("puts the page back when the edit is undone", async () => {
  const before = await lines();
  await rewrite(before[0]!, (run) => ({ ...run, text: "HARBOUR" }));
  await engine.call("togglePageTextEdit", { ...at, editId: "edit-1", applied: false }).promise;
  expect(await lines()).toEqual(before);
});
