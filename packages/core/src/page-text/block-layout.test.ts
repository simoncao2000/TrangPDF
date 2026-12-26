import { expect, it } from "bun:test";
import { editableBlock, itemsForKeys } from "./block-items";
import {
  blockFit,
  layoutBlock,
  moveBlock,
  pitchOf,
  type BlockItem,
  type BlockRewrite,
  type EditableBlock,
} from "./block-layout";
import { TEXT_RUN_LINE_HEIGHT, type PageTextObject, type TextRun } from "./page-text";
import type { TextBlock } from "./text-blocks";
import type { TextMetrics } from "./wrap-text";

const EM = 10;
const ADVANCE = 5;
/** Every letter and blank is as wide as any other. */
const METRICS: TextMetrics = {
  split: (run) => [run],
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
  expect(layoutBlock(blockOf(PARAGRAPH, 13), METRICS)).toEqual({ write: [], hide: [] });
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

it("keeps shifted source lines as they were", () => {
  const moved = layoutBlock(moveBlock(blockOf(PARAGRAPH, 13), { x: 7, y: -3 }), METRICS);
  expect(moved).toEqual({ hide: [], write: [] });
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

it("puts what is typed in place of all the text where the first paragraph was, marker included", () => {
  const block = blockOf(PARAGRAPH, 13);
  const numbered = { ...block.items[0]!, marker: { run: run("4.", 0, 100), x: 0, id: "9" } };
  const known = new Map<string, BlockItem>([
    ["a", numbered],
    ["b", { ...block.items[0]!, source: [] }],
  ]);
  expect([...itemsForKeys(known, ["new"])]).toEqual([["new", numbered]]);
  expect([...itemsForKeys(known, ["new", "next"]).values()]).toMatchObject([
    { marker: { run: { text: "4." } } },
    { marker: { run: { text: "5." } }, source: [] },
  ]);
});

it("sets a line in by the blanks typed before its first letter", () => {
  const block = blockOf([["one two", 10, 100]], 40);
  const { write } = layoutBlock(
    retyped(block, (text) => `  ${text}`),
    METRICS,
  )!;
  expect(write.map(({ pieces }) => pieces[0]!.x)).toEqual([10 + 2 * ADVANCE]);
});

it("tells a draft how wide the page writer sets an item", () => {
  const [fit] = blockFit(blockOf(PARAGRAPH, 13), METRICS);
  const letters = "thetidewentoutandwewalkedhome".length;
  expect(Object.values(fit!.styles)).toEqual([{ letters: (letters * ADVANCE) / EM, space: ADVANCE / EM }]);
  expect(fit).toMatchObject({ slack: 1.5, squeeze: 0 });
  expect(fit!.space).toBeUndefined();
});

it("tells a draft how wide blanks are in a line set with wide ones", () => {
  const block = blockOf(PARAGRAPH, 13);
  const items = block.items.map((item) => ({ ...item, source: item.source.map((line) => ({ ...line, space: 0.9 })) }));
  expect(blockFit({ ...block, items }, METRICS)[0]!.space).toBe(0.9);
});

// Both new lines are a point wider than the column. Only the first has blanks enough to make up for it.
const TIGHT = 12.8;
const TOO_WIDE = "sea ran there longer shores";

/** @param align How its lines are set. @returns The paragraph in a slightly narrower column. */
function tightBlock(align: "left" | "justify"): EditableBlock {
  const block = blockOf(PARAGRAPH, TIGHT);
  return { ...block, items: block.items.map((item) => ({ ...item, align })) };
}

it("takes the room of a justified line out of its blanks", () => {
  const typed = (align: "left" | "justify") =>
    written(
      layoutBlock(
        retyped(tightBlock(align), () => `the tide went ${TOO_WIDE}`),
        METRICS,
      ),
    )?.map(([text]) => text);
  expect(typed("left")).toEqual(["sea ran there", "longer shores"]);
  expect(typed("justify")).toEqual(["sea ran there", "longer", "shores"]);
});

it("sets a split-off paragraph like the one it came from", () => {
  const block = tightBlock("justify");
  const [first, second] = [...itemsForKeys(new Map([["a", block.items[0]!]]), ["a", "b"]).values()];
  const split = { ...second!, runs: [{ ...first!.runs[0]!, text: TOO_WIDE }] };
  const rewrite = layoutBlock({ ...block, items: [first!, split] }, METRICS);
  expect(written(rewrite)?.map(([text]) => text)).toEqual(["sea ran there", "longer", "shores"]);
});

/** @param fontSize The size of its text. @returns The first paragraph with all of its text in that size. */
function sized(fontSize: number): EditableBlock {
  const block = blockOf(PARAGRAPH, 13);
  const [item] = block.items;
  return { ...block, items: [{ ...item!, runs: item!.runs.map((piece) => ({ ...piece, fontSize })) }] };
}

it("spreads lines with larger letters and closes them with smaller ones", () => {
  const baselines = (fontSize: number) => layoutBlock(sized(fontSize), METRICS)?.write.map((line) => line.baseline);
  expect(baselines(2 * EM)).toEqual([100, 76, 52]);
  expect(baselines(EM / 2)).toEqual([100, 94, 88]);
});

it("keeps lines apart after a large initial is deleted", () => {
  const [item] = sized(EM).items;
  expect(pitchOf({ ...item!, fontSize: 3 * EM })).toBeCloseTo(TEXT_RUN_LINE_HEIGHT * EM);
});

it("leaves an empty line where a paragraph has no text", () => {
  const block = blockOf(PARAGRAPH, 13);
  const [first, empty, last] = [...itemsForKeys(new Map([["a", block.items[0]!]]), ["a", "b", "c"]).values()];
  const end = { ...last!, runs: [{ ...first!.runs[0]!, text: "at dusk" }] };
  const rewrite = layoutBlock({ ...block, items: [first!, empty!, end] }, METRICS);
  expect(written(rewrite)).toEqual([["at dusk", 0, 76 - 2 * 12]]);
});
