/** Text selection geometry through the engine, on a page with two lines of Helvetica. */
import { beforeAll, describe, expect, it } from "bun:test";
import { samples } from "../testing/corpus-pages";
import { corpusFile, createTestEngine } from "../testing/fixtures";
import type { EngineClient } from "./engine-client";

let engine: EngineClient;
let docId: string;

beforeAll(async () => {
  engine = await createTestEngine();
  docId = (await engine.call("open", { source: { bytes: corpusFile("text.pdf") } }).promise).docId;
});

describe("getTextRects", () => {
  it("gives one rectangle per line between two points", async () => {
    // Line 1 starts at (72, 700), line 2 at (72, 670); both 24 pt Helvetica.
    const lines = await engine.call("getTextRects", {
      docId,
      pageIndex: 0,
      from: { x: 73, y: 708 },
      to: { x: 150, y: 678 },
    }).promise;
    expect(lines).toHaveLength(2);
    expect(lines[0]!.x).toBeCloseTo(72, 0);
    expect(lines[0]!.y).toBeGreaterThan(lines[1]!.y);
    expect(lines[1]!.x + lines[1]!.width).toBeLessThan(160); // stops at the end point
  });

  it("works when dragged backwards", async () => {
    const forwards = await engine.call("getTextRects", {
      docId,
      pageIndex: 0,
      from: { x: 73, y: 708 },
      to: { x: 150, y: 678 },
    }).promise;
    const backwards = await engine.call("getTextRects", {
      docId,
      pageIndex: 0,
      from: { x: 150, y: 678 },
      to: { x: 73, y: 708 },
    }).promise;
    expect(backwards).toEqual(forwards);
  });

  it("finds nothing away from the text", async () => {
    expect(
      await engine.call("getTextRects", { docId, pageIndex: 0, from: { x: 300, y: 300 }, to: { x: 400, y: 200 } })
        .promise,
    ).toEqual([]);
  });

  it("finds nothing at one point beside a line", async () => {
    const at = { x: 60, y: 708 };
    expect(await engine.call("getTextRects", { docId, pageIndex: 0, from: at, to: at }).promise).toEqual([]);
  });
});

describe("getTextSelection", () => {
  it("gives the selected characters with their line rectangles, lines ending in a line break", async () => {
    const engine = await createTestEngine();
    const docId = (await engine.call("open", { source: { bytes: corpusFile("text.pdf") } }).promise).docId;
    const selection = await engine.call("getTextSelection", {
      docId,
      pageIndex: 0,
      from: { x: 74, y: 708 },
      to: { x: 140, y: 678 },
    }).promise;
    expect(selection.rects).toHaveLength(2);
    expect(selection.text.startsWith("Tide tables for the headland\n")).toBe(true);
    expect(selection.text.split("\n")[1]?.startsWith("Che")).toBe(true);
  });

  const FIRST = "Tide tables for the headland";
  const SECOND = "Check before you walk";
  it.each([
    ["from the margin to past the end", { x: 50, y: 708 }, { x: 420, y: 708 }, FIRST],
    ["from the margin to past the end, backwards", { x: 420, y: 708 }, { x: 50, y: 708 }, FIRST],
    ["to past the end of a shorter line", { x: 74, y: 708 }, { x: 500, y: 678 }, `${FIRST}\n${SECOND}`],
    ["to under the last line", { x: 74, y: 678 }, { x: 420, y: 640 }, SECOND],
    ["from above the first line", { x: 60, y: 760 }, { x: 420, y: 708 }, FIRST],
    ["from a gap between large words", { x: 122.9, y: 707.7 }, { x: 420, y: 708 }, "tables for the headland"],
  ])("takes in the text up to an end beside it: %s", async (_, from, to, text) => {
    const selection = await engine.call("getTextSelection", { docId, pageIndex: 0, from, to }).promise;
    expect(selection.text.trim()).toBe(text);
  });

  it("stays in a column when the drag ends in the gap beside it", async () => {
    const { file, pageIndex } = samples.paper;
    const page = {
      docId: (await engine.call("open", { source: { bytes: corpusFile(file) } }).promise).docId,
      pageIndex,
    };
    const lines = await engine.call("getTextObjects", page).promise;
    const { x, y, width, height } = lines.find(({ text }) => text.startsWith("The survey crew"))!.bounds;
    const row = y + height / 2;
    const ends = { from: { x: x + 1, y: row }, to: { x: x + width + 14, y: row } };
    const { text } = await engine.call("getTextSelection", { ...page, ...ends }).promise;
    expect(text).toBe("The survey crew walked the northern transect twice each");
  });
});
