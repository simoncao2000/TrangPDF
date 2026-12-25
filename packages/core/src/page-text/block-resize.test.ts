import { expect, it } from "bun:test";
import { BlockFaces } from "../engine/block-faces";
import { editableBlock } from "./block-items";
import { layoutBlock, moveBlock, resizeBlock, type BlockRewrite, type EditableBlock } from "./block-layout";
import type { PageTextObject, TextRun } from "./page-text";
import { detectTextBlocks } from "./text-blocks";
import { fitLongWords, textOf, wordsOf, type TextMetrics } from "./wrap-text";

const EM = 10;
const ADVANCE = 5;
/** Every letter and blank is as wide as any other. */
const METRICS: TextMetrics = {
  split: (run) => [run],
  width: ({ text }) => text.length * ADVANCE,
  space: () => ADVANCE,
  face: (run) => run,
};
const PLAIN = { fontSize: EM, bold: false, italic: false, underline: false, color: { r: 0, g: 0, b: 0 } };
const PAGE = { x: 0, y: 0, width: 300, height: 200 };

/**
 * @param id The id.
 * @param text The text.
 * @param at Where its baseline starts.
 * @returns One line of the page.
 */
function object(id: string, text: string, at: { x: number; y: number }): PageTextObject {
  const width = text.trimEnd().length * ADVANCE;
  return {
    id,
    text,
    bounds: { x: at.x, y: at.y - 2, width, height: EM },
    fontSize: EM,
    color: PLAIN.color,
    style: { family: "sans", bold: false, italic: false },
    runs: [{ ...PLAIN, text, baseline: at }],
  };
}

/**
 * @param objects The page's lines.
 * @returns The first block on the page, read back.
 */
function read(objects: readonly PageTextObject[]): EditableBlock {
  return editableBlock(detectTextBlocks(objects)[0]!, objects);
}

const PARAGRAPH = [
  object("0", "the tide went", { x: 20, y: 100 }),
  object("1", "out and we", { x: 20, y: 88 }),
  object("2", "walked home", { x: 20, y: 76 }),
];

/** @returns A three line paragraph in a column 65 wide. */
function paragraph(): EditableBlock {
  return { ...read(PARAGRAPH), right: 85 };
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

/**
 * Turns what a layout writes into the page's text, as the engine reads it back after writing.
 * @param rewrite What a layout writes.
 * @returns One object per written line.
 */
function onPage(rewrite: BlockRewrite | null): PageTextObject[] {
  return rewrite!.write.map(({ pieces, baseline, flow, continuesWord, wrap }, index) => {
    const text = pieces.map((piece) => piece.run.text + (piece.spaceAfter ? " " : "")).join("");
    return {
      ...object(`w${index}`, text, { x: pieces[0]!.x, y: baseline }),
      ...(flow !== undefined && { flow: String(flow) }),
      ...(continuesWord && { continuesWord }),
      ...(wrap && { wrap }),
    };
  });
}

/**
 * @param block A block.
 * @param text The first item's new text.
 * @returns The block with that text.
 */
function retyped(block: EditableBlock, text: string): EditableBlock {
  const [item, ...rest] = block.items;
  return { ...block, items: [{ ...item!, runs: [{ ...PLAIN, text }] }, ...rest] };
}

it("wraps the whole box again when it is narrowed or widened, ignoring the old breaks", () => {
  const block = paragraph();
  const narrow = layoutBlock(resizeBlock(block, { left: 20, right: 70 }), METRICS);
  expect(narrow?.hide).toEqual(["0", "1", "2"]);
  expect(written(narrow)).toEqual([
    ["the tide", 20, 100],
    ["went out", 20, 88],
    ["and we", 20, 76],
    ["walked", 20, 64],
    ["home", 20, 52],
  ]);
  expect(written(layoutBlock(resizeBlock(block, { left: 10, right: 200 }), METRICS))).toEqual([
    ["the tide went out and we walked home", 10, 100],
  ]);
});

it("lines up centred, right aligned and justified text in the new column", () => {
  const block = paragraph();
  /** @param align The alignment. @returns What a wider box writes with it. */
  const aligned = (align: "center" | "right" | "justify") => {
    const items = block.items.map((item) => ({ ...item, align }));
    return written(layoutBlock(resizeBlock({ ...block, items }, { left: 20, right: 100 }), METRICS))!;
  };
  expect(aligned("center")[0]).toEqual(["the tide went", 27.5, 100]);
  expect(aligned("right")[0]).toEqual(["the tide went", 35, 100]);
  const justified = layoutBlock(
    resizeBlock({ ...block, items: [{ ...block.items[0]!, align: "justify" }] }, { left: 20, right: 100 }),
    METRICS,
  )!;
  const [first] = justified.write;
  const last = first!.pieces.at(-1)!;
  expect(last.x + last.run.text.trimEnd().length * ADVANCE).toBeCloseTo(100);
});

it("keeps the marker and hanging indent of two items and clamps to one em beside them", () => {
  const [first, second] = [100, 80].map((y, index) =>
    read([object(`m${index}`, "• ", { x: 0, y }), object(`t${index}`, "count the stems", { x: 15, y })]),
  );
  const block = { ...first!, items: [first!.items[0]!, { ...second!.items[0]!, spacing: 20 }] };
  const resized = resizeBlock({ ...block, right: 90 }, { left: 30, right: 85 });
  expect(resized.items.map(({ marker, firstLeft, restLeft }) => [marker?.x, firstLeft, restLeft])).toEqual([
    [30, 45, 45],
    [30, 45, 45],
  ]);
  expect(written(layoutBlock(resized, METRICS))).toEqual([
    ["• count", 30, 100],
    ["the", 45, 88.5],
    ["stems", 45, 77],
    ["• count", 30, 57],
    ["the", 45, 45.5],
    ["stems", 45, 34],
  ]);
  expect(resizeBlock({ ...block, right: 90 }, { left: 0, right: 1 }).right).toBe(25);
  expect(resizeBlock({ ...block, right: 90 }, { left: 80, right: 90 }).items[0]!.marker!.x).toBe(65);
});

it("breaks a word wider than a sized box, and only there", () => {
  const block = retyped(paragraph(), "extraordinary");
  expect(written(layoutBlock(block, METRICS))).toEqual([["extraordinary", 20, 100]]);
  const narrow = layoutBlock(resizeBlock(block, { left: 20, right: 60 }), METRICS)!;
  expect(written(narrow)).toEqual([
    ["extraord", 20, 100],
    ["inary", 20, 88],
  ]);
  expect(narrow.write.map(({ continuesWord }) => continuesWord)).toEqual([true, undefined]);
  expect(textOf(read(onPage(narrow)).items[0]!.runs)).toBe("extraordinary");
});

it("composes with a move in either order", () => {
  const block = paragraph();
  const delta = { x: 7, y: -3 };
  const edges = { left: 30, right: 75 };
  expect(moveBlock(resizeBlock(block, edges), delta)).toEqual(
    resizeBlock(moveBlock(block, delta), { left: edges.left + delta.x, right: edges.right + delta.x }),
  );
});

it("changes nothing when it is resized back to where it was", () => {
  const block = paragraph();
  const back = resizeBlock(resizeBlock(block, { left: 0, right: 60 }), { left: 20, right: 85 });
  expect(back).toEqual(block);
  expect(layoutBlock(back, METRICS)).toEqual({ write: [], hide: [] });
});

it("records the width on every line and reads the same column back, wherever it was moved", () => {
  const resized = layoutBlock(resizeBlock(paragraph(), { left: 20, right: 70 }), METRICS);
  expect(new Set(resized!.write.map(({ wrap }) => wrap?.width))).toEqual(new Set([50]));
  const again = read(onPage(resized));
  expect(again).toMatchObject({ right: 70, fixedWidth: true });
  expect(layoutBlock(again, METRICS)).toEqual({ write: [], hide: [] });
  const moved = onPage(resized).map((line) => ({
    ...line,
    bounds: { ...line.bounds, x: line.bounds.x + 9 },
    runs: line.runs!.map((run) => ({ ...run, baseline: { x: run.baseline!.x + 9, y: run.baseline!.y } })),
  }));
  expect(read(moved)).toMatchObject({ right: 79, fixedWidth: true });
});

it("keeps a centred and a right aligned box of one line where it was sized", () => {
  for (const align of ["center", "right"] as const) {
    const block = retyped(paragraph(), "tide");
    const items = [{ ...block.items[0]!, align }];
    const sized = layoutBlock(resizeBlock({ ...block, items }, { left: 20, right: 120 }), METRICS);
    const again = read(onPage(sized));
    expect(again).toMatchObject({ right: 120, items: [{ align, firstLeft: 20 }] });
  }
});

it("keeps a sized box fixed and its upper lines in place when its text is edited", () => {
  const sized = read(onPage(layoutBlock(resizeBlock(paragraph(), { left: 20, right: 70 }), METRICS)));
  const text = textOf(sized.items[0]!.runs).replace("home", "house");
  const edited = layoutBlock(retyped(sized, text), METRICS)!;
  expect(edited.hide).toEqual(["w4"]);
  expect(written(edited)).toEqual([["house", 20, 52]]);
  expect(edited.write[0]!.wrap?.width).toBe(50);
});

it("goes back to one line with the original text after typing wraps it and deleting unwraps it", () => {
  const page = [object("0", "count the stems", { x: 20, y: 100 }), object("1", "by the gate", { x: 20, y: 40 })];
  const open = (objects: PageTextObject[]) => editableBlock(detectTextBlocks(objects)[0]!, objects, PAGE);
  const longer = "count the stems beside the gate and note the leaf color of every young sprout";
  const wrapped = onPage(layoutBlock(retyped(open(page), longer), METRICS));
  expect(wrapped.length).toBeGreaterThan(1);
  const again = open(wrapped);
  expect(textOf(again.items[0]!.runs)).toBe(longer);
  const short = layoutBlock(retyped(again, "count the stems"), METRICS);
  expect(written(short)).toEqual([["count the stems", 20, 100]]);
});

/**
 * @param standIns The letters its face lacks.
 * @returns The faces of the lower-case letters and the hyphen in one style.
 */
function facesLacking(standIns: string): BlockFaces {
  const faces = new BlockFaces();
  for (const text of "abcdefghijklmnopqrstuvwxyz-") {
    const letter: TextRun = { ...PLAIN, text };
    const standIn = standIns.includes(text);
    faces.add(letter, { ...letter, fontFamily: standIn ? "Times" : "Courier" }, { spaced: true, standIn });
  }
  return faces;
}

it("writes only the letters a face lacks in the stand-in face", () => {
  const faces = facesLacking("qz");
  const word: TextRun = { ...PLAIN, text: "quizzes" };
  const pieces = faces.split(word).map((piece) => faces.resolve(piece));
  expect(pieces.map((piece) => [piece?.text, piece?.fontFamily])).toEqual([
    ["q", "Times"],
    ["ui", "Courier"],
    ["zz", "Times"],
    ["es", "Courier"],
  ]);
  expect(faces.resolve({ ...word, text: " " })?.fontFamily).toBe("Courier");
  expect(faces.split({ ...word, text: "aß" }).map((piece) => faces.resolve(piece)?.text)).toEqual(["a", undefined]);
});

it("wraps a word with stand-in letters as one word, and still breaks it after its hyphen", () => {
  const faces = facesLacking("z-");
  const metrics: TextMetrics = { ...METRICS, split: (run) => faces.split(run), face: (run) => faces.resolve(run)! };
  /** @param width The room. @returns The words' parts once they fit it. */
  const parts = (width: number) =>
    fitLongWords(wordsOf([{ ...PLAIN, text: "lazy far-off" }], metrics, metrics.space)!, width, metrics)!.map((word) =>
      word.parts.map(({ run }) => run.text),
    );
  expect(parts(100)).toEqual([["la", "z", "y"], ["far", "-"], ["off"]]);
  expect(parts(3 * ADVANCE)).toEqual([["la", "z"], ["y"], ["far"], ["-"], ["off"]]);
});

it("keeps two wrapped paragraphs apart even when the upper one ends on a full line", () => {
  const lines = ["the tide went", "out and we went", "walked home now", "and back again"].map((text, index) => ({
    ...object(`f${index}`, text, { x: 20, y: 100 - 12 * index }),
    flow: index < 2 ? "a" : "b",
  }));
  expect(read(lines).items.map(({ runs }) => textOf(runs))).toEqual([
    "the tide went out and we went",
    "walked home now and back again",
  ]);
});

it("lets a box read narrower than one em return to its own width", () => {
  const block = read([object("0", "1", { x: 20, y: 100 })]);
  const back = resizeBlock(resizeBlock(block, { left: 20, right: 60 }), { left: 20, right: block.right });
  expect(back).toEqual(block);
});

it("wraps between characters without splitting a surrogate pair", () => {
  const glyphs = "\u{20000}\u{1F600}\u{20000}\u{1F600}";
  const narrow = layoutBlock(resizeBlock(retyped(paragraph(), glyphs), { left: 20, right: 35 }), METRICS)!;
  expect(narrow.write.length).toBeGreaterThan(1);
  expect(JSON.stringify(written(narrow))).not.toMatch(/\\ud[89a-f]/i);
});
