/** Formatting and arranging a paragraph through a real session and engine. */
import { beforeAll, describe, expect, it } from "bun:test";
import type { Command } from "../document/commands";
import { createDocumentSession } from "../document/document-session";
import type { EngineClient } from "../engine/engine-client";
import { corpusFile, createTestEngine } from "../testing/fixtures";
import type { TextRun } from "./page-text";
import { addPageText } from "./page-text-commands";
import { composeCommands, formatPageTextGroup, movePageTextLines } from "./paragraph-format";
import { detectSpacing, layoutLines, planAlignment, planSpacing } from "./paragraph-layout";
import { buildVisualLines } from "./text-lines-merge";

let engine: EngineClient;

beforeAll(async () => {
  engine = await createTestEngine();
});

const BLACK = { r: 0, g: 0, b: 0 };
const RED = { r: 200, g: 0, b: 0 };
const SIZE = 12;

/**
 * @param text The run text.
 * @param patch Style overrides.
 * @returns A run.
 */
function run(text: string, patch: Partial<TextRun> = {}): TextRun {
  return {
    text,
    fontFamily: "Helvetica",
    fontSize: SIZE,
    bold: false,
    italic: false,
    underline: false,
    color: BLACK,
    ...patch,
  };
}

/**
 * @param name The corpus file.
 * @returns A session with the file open, its first page id.
 */
async function open(name: string) {
  const session = createDocumentSession(engine);
  await session.load({ name, bytes: corpusFile(name) });
  return { session, pageId: session.store.getState().pages[0]!.id };
}

describe("formatPageTextGroup", () => {
  for (const name of ["text.pdf", "latex-spaces.pdf"]) {
    it(`formats every line of ${name} in one undo step`, async () => {
      const { session, pageId } = await open(name);
      const before = await session.readTextObjects(pageId);
      expect(before.length).toBeGreaterThan(0);
      session.dispatch((content) =>
        formatPageTextGroup(content, pageId, before, { bold: true, color: RED, fontSize: 20 }),
      );
      expect(session.store.getState().undoLabel).toBe("Format paragraph");
      const after = await session.readTextObjects(pageId);
      expect(after).toHaveLength(before.length);
      for (const object of after) {
        expect(object.style.bold).toBe(true);
        expect(object.color).toEqual(RED);
        expect(Math.round(object.fontSize)).toBe(20);
      }
      session.undo();
      expect(session.store.getState()).toMatchObject({ undoLabel: null, status: "clean" });
      expect(await session.readTextObjects(pageId)).toEqual(before);
      session.redo();
      expect((await session.readTextObjects(pageId)).map((object) => object.color)).toEqual(after.map(() => RED));
      await session.close();
    });
  }
});

describe("arranging a bullet block", () => {
  /** @returns A session with three bullets and their layout lines. */
  async function bullets() {
    const { session, pageId } = await open("text.pdf");
    const lines = ["alpha item here", "beta", "gamma gamma gamma gamma"].map((text) => [
      run("• ", { fontFamily: "Times" }),
      run(text),
    ]);
    const originalIds = new Set((await session.readTextObjects(pageId)).map(({ id }) => id));
    session.dispatch((content) =>
      addPageText(content, pageId, lines, { origin: { x: 72, y: 500 }, angle: 0, fontSize: SIZE }),
    );
    const first = await session.readTextObjects(pageId);
    const rows = buildVisualLines(first.filter(({ id }) => !originalIds.has(id)));
    const read = async () => layoutLines(rows, await session.readTextObjects(pageId));
    return { session, pageId, read };
  }

  it("right-aligns each item keeping its marker offset, in one undo step", async () => {
    const { session, pageId, read } = await bullets();
    const before = await read();
    expect(before).toHaveLength(3);
    const gapBefore = before.map((l) => l.right - l.left);
    session.dispatch((content) => movePageTextLines(content, pageId, planAlignment(before, "right")));
    const after = await read();
    const edge = Math.max(...before.map((l) => l.right));
    for (const l of after) expect(Math.abs(l.right - edge)).toBeLessThan(0.5);
    expect(after.map((l) => l.right - l.left)).toEqual(gapBefore.map((w) => expect.closeTo(w, 3)));
    session.undo();
    expect(session.store.getState().undoLabel).not.toBe("Arrange paragraph");
    expect((await read()).map((l) => l.left)).toEqual(before.map((l) => l.left));
    await session.close();
  });

  it("changes spacing with the first baseline fixed, and composes with a format", async () => {
    const { session, pageId, read } = await bullets();
    const before = await read();
    const current = detectSpacing(before);
    const moves = planSpacing(before, { lineSpacing: 2, before: 0, after: 0 }, current);
    const objects = await session.readTextObjects(pageId);
    const markerIds = before.flatMap((l) => (l.marker ? [l.ids[0]!] : []));
    session.dispatch((content) =>
      composeCommands("Format paragraph", [
        movePageTextLines(content, pageId, moves),
        formatPageTextGroup(content, pageId, objects, { color: RED, bold: true, markerIds }),
      ]),
    );
    const after = await read();
    expect(after[0]!.baseline).toBeCloseTo(before[0]!.baseline, 2);
    expect(detectSpacing(after).lineSpacing).toBeCloseTo(2, 1);
    const marker = (await session.readTextObjects(pageId)).find((o) => o.id === markerIds[0]);
    expect(marker?.color).toEqual(RED);
    expect(marker?.text.trim()).toBe("•");
    session.undo();
    expect(detectSpacing(await read()).lineSpacing).toBeCloseTo(current.lineSpacing!, 1);
    await session.close();
  });
});

it("takes back the applied parts, last first, when one part fails in the engine", async () => {
  const calls: string[] = [];
  /**
   * @param name The command's name.
   * @param error What its engine work throws, if anything.
   * @returns A command that records its engine work.
   */
  const part = (name: string, error?: Error): Command => ({
    label: name,
    apply: (content) => content,
    undo: (content) => content,
    /** @returns Completion, or the given error. */
    async applyInEngine() {
      calls.push(`apply ${name}`);
      if (error) throw error;
    },
    /** @returns Completion. */
    async undoInEngine() {
      calls.push(`undo ${name}`);
    },
  });
  const first = new Error("first");
  const command = composeCommands("Both", [
    part("a"),
    part("b"),
    part("c", first),
    part("d", new Error("second")),
    part("e"),
  ]);
  expect(command.discardOnApplyFailure).toBe(true);
  await expect(command.applyInEngine!(undefined as never)).rejects.toBe(first);
  expect(calls.slice(5)).toEqual(["undo e", "undo b", "undo a"]);
});
