/** Text the user adds: an ordinary block with no lines on the page yet. */
import { beforeAll, describe, expect, it } from "bun:test";
import { createDocumentSession } from "../document/document-session";
import { rotatePages } from "../document/commands";
import type { EngineClient } from "../engine/engine-client";
import type { Rotation } from "../engine/protocol";
import { pageFrame, pdfRectToScreen, uprightFrame } from "../geometry/coordinates";
import { addedText } from "../testing/added-text";
import { corpusFile, createTestEngine } from "../testing/fixtures";
import { layoutBlock, newTextBlock, type EditableBlock } from "./block-layout";
import { editPageBlock } from "./page-text-commands";
import { detectTextBlocks } from "./text-blocks";
import type { TextMetrics } from "./wrap-text";

const EM = 10;
/** Every letter and blank is half an em wide. */
const METRICS: TextMetrics = {
  split: (run) => [run],
  width: ({ text, fontSize }) => (text.length * fontSize) / 2,
  space: ({ fontSize }) => fontSize / 2,
  face: (run) => run,
};

/**
 * @param block A block.
 * @returns Its lines as they would be written: text, start, baseline and marks.
 */
function linesOf(block: EditableBlock) {
  return layoutBlock(block, METRICS)!.write.map(({ pieces, baseline, flow, wrap }) => ({
    text: pieces.map(({ run }) => run.text).join("|"),
    x: pieces[0]!.x,
    baseline: Math.round(baseline * 100) / 100,
    tied: flow !== undefined,
    sized: wrap !== undefined,
  }));
}

describe("new text on paper", () => {
  it("starts under the corner it was put at", () => {
    const { baseline, right, items } = newTextBlock({ x: 50, y: 700 }, 300, EM, 0);
    expect([baseline, right, items[0]!.firstLeft]).toEqual([700 - 0.9215 * EM, 300, 50]);
  });

  it("keeps its top when its letters become larger, and the lines below make room", () => {
    const block = addedText(["one", "two"], { x: 50, y: 700 }, { fontSize: EM });
    expect(linesOf(block).map(({ baseline }) => baseline)).toEqual([700, 688.5]);
    const items = block.items.map((item, index) =>
      index ? item : { ...item, runs: item.runs.map((run) => ({ ...run, fontSize: 2 * EM })) },
    );
    const [first, second] = linesOf({ ...block, items });
    expect(first!.baseline).toBeCloseTo(700 - 0.9215 * EM, 1);
    expect(first!.baseline - second!.baseline).toBeCloseTo(1.5 * 11.5, 1);
  });

  it("wraps at its right edge into lines tied together, and leaves short lines to the detector", () => {
    const block = addedText(["one two three", "four", "", "six"], { x: 50, y: 700 }, { fontSize: EM, right: 90 });
    expect(linesOf(block)).toEqual([
      { text: "one two", x: 50, baseline: 700, tied: true, sized: false },
      { text: "three", x: 50, baseline: 688.5, tied: true, sized: false },
      { text: "four", x: 50, baseline: 677, tied: false, sized: false },
      { text: "six", x: 50, baseline: 654, tied: false, sized: false },
    ]);
  });

  it("keeps blanks typed before the first letter", () => {
    expect(linesOf(addedText(["  one"], { x: 50, y: 700 }, { fontSize: EM }))[0]).toMatchObject({ text: "one", x: 60 });
  });

  it("carries no paragraph marks on a turned page, where lines are read one by one", () => {
    const block = { ...addedText(["one two three"], { x: 50, y: 700 }, { fontSize: EM, right: 90, angle: 90 }) };
    expect(linesOf({ ...block, fixedWidth: true }).map(({ tied, sized }) => [tied, sized])).toEqual([
      [false, false],
      [false, false],
    ]);
  });
});

let engine: EngineClient;

beforeAll(async () => {
  engine = await createTestEngine();
});

/**
 * @param turn How far the page is turned in the editor.
 * @returns A session on a two-line page, and that page's id.
 */
async function open(turn: Rotation = 0) {
  const session = createDocumentSession(engine);
  await session.load({ name: "Tide.pdf", bytes: corpusFile("text.pdf") });
  const pageId = session.store.getState().pages[0]!.id;
  if (turn) session.dispatch(rotatePages([pageId], turn === 270 ? -90 : turn));
  return { session, pageId };
}

/**
 * @param session A session.
 * @returns The first page's text after saving and opening the file again.
 */
async function reopened(session: Awaited<ReturnType<typeof open>>["session"]) {
  let bytes: ArrayBuffer | undefined;
  await session.save(async (written) => {
    bytes = written;
    return { name: "Tide.pdf" };
  });
  const { docId } = await engine.call("open", { source: { bytes: bytes! } }).promise;
  return engine.call("getTextObjects", { docId, pageIndex: 0 }).promise;
}

describe("new text in a file", () => {
  it("is one undo step on top of the page, and the same objects come back with redo", async () => {
    const { session, pageId } = await open();
    const before = await session.readTextObjects(pageId);
    const block = addedText(["Low tide", "at noon"], { x: 72, y: 500 });
    expect(await session.dispatch((content) => editPageBlock(content, pageId, block))).toBe(true);
    expect(session.store.getState().undoLabel).toBe("Add text");
    const after = await session.readTextObjects(pageId);
    expect(after.slice(0, -2)).toEqual([...before]);
    expect(after.slice(-2).map(({ text }) => text)).toEqual(["Low tide", "at noon"]);
    session.undo();
    expect(await session.readTextObjects(pageId)).toEqual(before);
    session.redo();
    expect(await session.readTextObjects(pageId)).toEqual(after);
    expect((await reopened(session)).slice(-2).map(({ text }) => text)).toEqual(["Low tide", "at noon"]);
  });

  it("is one paragraph again when a wrapped one is opened later", async () => {
    const { session, pageId } = await open();
    const text = "Low tide is at noon and the path is dry";
    const block = addedText([text], { x: 72, y: 500 }, { right: 180 });
    session.dispatch((content) => editPageBlock(content, pageId, block));
    const paragraph = detectTextBlocks(await reopened(session)).at(-1)!;
    expect(paragraph.lines.length).toBeGreaterThan(1);
    expect(paragraph.lines.slice(0, -1).some(({ hardBreakAfter }) => hardBreakAfter)).toBe(false);
    expect(paragraph.bounds.x + paragraph.bounds.width).toBeLessThanOrEqual(180.5);
  });

  it("leaves room for an empty paragraph of the size chosen for it", async () => {
    const { session, pageId } = await open();
    const block = addedText(["one", "", "two"], { x: 72, y: 500 }, { fontSize: 10 });
    const [first, , last] = block.items;
    const empty = { ...first!, runs: [{ ...first!.runs[0]!, text: "", fontSize: 30 }] };
    session.dispatch((content) => editPageBlock(content, pageId, { ...block, items: [first!, empty, last!] }));
    const [one, two] = (await session.readTextObjects(pageId)).slice(-2);
    expect(one!.runs![0]!.baseline!.y - two!.runs![0]!.baseline!.y).toBeCloseTo(11.5 + 34.5, 3);
  });

  it("writes a letter and the accent typed after it as one letter", async () => {
    const { session, pageId } = await open();
    const block = addedText(["cafe\u0301"], { x: 72, y: 500 });
    session.dispatch((content) => editPageBlock(content, pageId, block));
    expect((await session.readTextObjects(pageId)).at(-1)!.text).toBe("caf\u00e9");
  });

  it.each<[Rotation]>([[90], [180], [270]])("reads upright on a page turned by %i degrees", async (turn) => {
    const { session, pageId } = await open(turn);
    const { pages, sources } = session.store.getState();
    const { source, sourceIndex, rotation } = pages[0]!;
    const frame = pageFrame(sources[source]!.pages[sourceIndex]!, rotation, 1);
    const upright = uprightFrame(frame);
    const start = { x: upright.cropBox.x + 100, y: upright.cropBox.y + 200 };
    const block = addedText(["Low tide", "at noon"], start, { angle: frame.rotation, underline: true });
    expect(await session.dispatch((content) => editPageBlock(content, pageId, block))).toBe(true);
    const [first, second] = (await session.readTextObjects(pageId)).slice(-2);
    const onScreen = pdfRectToScreen(first!.bounds, frame);
    const expected = pdfRectToScreen({ ...start, width: 0, height: 0 }, upright);
    expect(first!.text).toBe("Low tide");
    expect(onScreen.width).toBeGreaterThan(2 * onScreen.height);
    expect(Math.abs(onScreen.left - expected.left)).toBeLessThan(3);
    expect(Math.abs(onScreen.top + onScreen.height - expected.top)).toBeLessThan(3);
    const next = pdfRectToScreen(second!.bounds, frame);
    expect(Math.abs(next.left - onScreen.left)).toBeLessThan(2);
    expect(next.top).toBeGreaterThan(onScreen.top + 10);
  });
});
