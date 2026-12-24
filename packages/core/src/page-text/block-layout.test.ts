import { expect, it } from "bun:test";
import { editableBlock, itemsForKeys } from "./block-items";
import { layoutBlock, moveBlock, type BlockRewrite, type EditableBlock } from "./block-layout";
import type { PageTextObject, TextRun } from "./page-text";
import type { TextBlock } from "./text-blocks";
import type { TextMetrics } from "./wrap-text";

const EM = 10;
const ADVANCE = 5;
/** Every letter and blank is as wide as any other. */
const METRICS: TextMetrics = {
  width: ({ text }) => text.length * ADVANCE,
  space: () => ADVANCE,
  face: (run) => run,
};

/**
 * @param text The text.
 * @param x Where it starts.
 * @param y Its baseline.
 * @returns One regular run.
 */
function run(text: string, x: number, y: number): TextRun {
  const plain = { fontSize: EM, bold: false, italic: false, underline: false, color: { r: 0, g: 0, b: 0 } };
  return { ...plain, text, baseline: { x, y } };
}

/** @param text Text. @returns The width of its letters without blanks around them. */
const inkWidth = (text: string) => text.replace(/\u200b/g, "").trim().length * ADVANCE;

/**
 * Builds a block from pieces of text; pieces that share a baseline are one line.
 * @param pieces Each piece's text, start and baseline, top to bottom.
 * @param columns The column's width in letters.
 * @returns The editable block, with the first piece as its marker when it is a bullet.
 */
function blockOf(pieces: readonly (readonly [text: string, x: number, y: number])[], columns: number): EditableBlock {
  const objects = pieces.map(([text, x, y], index): PageTextObject => ({
    id: String(index),
    text,
    // The page's box is ink, so blanks and invisible characters at the start lie outside it.
    bounds: { x: x + ADVANCE * text.replace(/\u200b/g, "").search(/\S/), y: y - 2, width: inkWidth(text), height: EM },
    fontSize: EM,
    color: { r: 0, g: 0, b: 0 },
    style: { family: "sans", bold: false, italic: false },
    runs: [run(text, x, y)],
  }));
  const lines = [...Map.groupBy(objects, ({ bounds }) => bounds.y).values()].map((row, index, rows) => ({
    lineIds: row.map(({ id }) => id),
    bounds: row.at(-1)!.bounds,
    hardBreakAfter: index === rows.length - 1,
    ...(/^•/.test(row[0]!.text) && { marker: { lineId: row[0]!.id } }),
  }));
  const bounds = { x: 0, y: objects.at(-1)!.bounds.y, width: columns * ADVANCE, height: 100 };
  const block: TextBlock = {
    id: "block",
    lineIds: objects.map(({ id }) => id),
    bounds,
    lines,
    right: columns * ADVANCE,
  };
  return editableBlock(block, objects);
}

/**
 * @param block A block.
 * @param change Rewrites the text of its first item.
 * @returns The block with that text, in the first run's style.
 */
function retyped(block: EditableBlock, change: (text: string) => string): EditableBlock {
  const [item, ...rest] = block.items;
  const text = item!.runs.map((piece) => piece.text).join("");
  return { ...block, items: [{ ...item!, runs: [{ ...item!.runs[0]!, text: change(text) }] }, ...rest] };
}

/**
 * @param rewrite What a layout writes.
 * @returns The text and place of each written line.
 */
function written(rewrite: BlockRewrite | null) {
  return rewrite?.write.map(({ pieces, baseline }) => {
    const text = pieces.map((piece) => piece.run.text + (piece.spaceAfter ? " " : "")).join("");
    return [text.trim(), pieces[0]!.x, baseline];
  });
}

const PARAGRAPH = [
  ["the tide went", 0, 100],
  ["out and we", 0, 88],
  ["walked home", 0, 76],
] as const;

it("writes nothing for an unchanged paragraph", () => {
  expect(layoutBlock(blockOf(PARAGRAPH, 13), METRICS)).toEqual({ write: [], hide: [], lastBaseline: 76 });
});

it("rewraps from the edited line down and keeps the lines above it", () => {
  const edited = retyped(blockOf(PARAGRAPH, 13), (text) => text.replace("and we", "and then we"));
  const rewrite = layoutBlock(edited, METRICS);
  expect(rewrite?.hide).toEqual(["1", "2"]);
  expect(written(rewrite)).toEqual([
    ["out and then", 0, 88],
    ["we walked", 0, 76],
    ["home", 0, 64],
  ]);
});

it("may break a word after its hyphen", () => {
  const edited = retyped(blockOf(PARAGRAPH, 13), () => "the tide went out well-known");
  expect(written(layoutBlock(edited, METRICS))).toEqual([
    ["out well-", 0, 88],
    ["known", 0, 76],
  ]);
});

it("leaves the block alone when a word cannot be written", () => {
  const edited = retyped(blockOf(PARAGRAPH, 13), (text) => `${text} now`);
  expect(layoutBlock(edited, { ...METRICS, width: () => null })).toBeNull();
});

it("moves every line by the same distance", () => {
  const moved = layoutBlock(moveBlock(blockOf(PARAGRAPH, 13), { x: 7, y: -3 }), METRICS);
  expect(moved?.hide).toEqual(["0", "1", "2"]);
  expect(written(moved)).toEqual(PARAGRAPH.map(([text, x, y]) => [text, x + 7, y - 3]));
});

it("starts a bullet's text at its first letter, past invisible characters", () => {
  const block = blockOf(
    [
      ["•​ ", 0, 100],
      ["​ the tide", 15, 100],
      ["went out", 20, 88],
    ],
    14,
  );
  const [item] = block.items;
  expect(item!.runs.map(({ text }) => text).join("")).toBe("the tide went out");
  expect(item!.marker).toMatchObject({ id: "0", run: { text: "•" } });
  expect(
    written(
      layoutBlock(
        retyped(block, (text) => text.replace("went", "all went")),
        METRICS,
      ),
    ),
  ).toEqual([
    ["all went", 20, 88],
    ["out", 20, 76],
  ]);
});

it("gives a split-off paragraph the next number and the same column", () => {
  const block = blockOf(PARAGRAPH, 13);
  const numbered = { ...block.items[0]!, marker: { run: run("4.", 0, 100), x: 0, id: "9" } };
  const items = [...itemsForKeys(new Map([["a", numbered]]), ["a", "b"]).values()];
  expect(items[0]).toBe(numbered);
  expect(items[1]).toMatchObject({ marker: { run: { text: "5." }, x: 0 }, restLeft: numbered.restLeft, source: [] });
});

it("fits a long word inside a bounded line without inserting spaces between its pieces", () => {
  const original = blockOf([["label", 0, 100]], 8);
  const edited = retyped(
    { ...original, items: original.items.map((item) => ({ ...item, fitWidth: true })) },
    () => "extraordinary",
  );
  const result = layoutBlock(edited, METRICS);
  expect(written(result)).toEqual([
    ["extraord", 0, 100],
    ["inary", 0, 88.5],
  ]);
  expect(result?.write.map(({ continuesWord }) => continuesWord)).toEqual([true, undefined]);
  expect(result?.lastBaseline).toBe(88.5);
});

it("wraps a line between characters without splitting a surrogate pair", () => {
  const block = blockOf([["ab", 0, 100]], 4);
  const glyphs = "\u{20000}\u{1F600}\u{20000}\u{1F600}";
  const typed = retyped(block, () => glyphs);
  const items = typed.items.map((item) => ({ ...item, fitWidth: true as const }));
  const lines = written(layoutBlock({ ...typed, items }, METRICS));
  expect(lines!.length).toBeGreaterThan(1);
  expect(JSON.stringify(lines)).not.toMatch(/\\ud[89a-f]/i);
});
