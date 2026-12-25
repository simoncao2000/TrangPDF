import { samples } from "../testing/corpus-pages";
import { beforeAll, expect, it } from "bun:test";
import labels from "../../../../test-corpus/text-blocks.json";
import { corpusFile, pdfiumWasm } from "../testing/fixtures";
import { PdfiumEngine } from "../engine/pdfium-engine";
import type { PageTextObject } from "./page-text";
import { detectTextBlocks, type BlockChoices } from "./text-blocks";

const PAGES = ["paper", "tables", "invoice", "slide", "letter"] as const;
let engine: PdfiumEngine;
let docId: string;

beforeAll(async () => {
  engine = await PdfiumEngine.create(pdfiumWasm());
  const opened = engine.open(corpusFile(samples.paper.file));
  if (!opened.ok) throw new Error(opened.error);
  docId = opened.value.docId;
});

/**
 * @param pageIndex The page.
 * @returns Its text.
 */
function objectsOf(pageIndex: number): PageTextObject[] {
  const listed = engine.getTextObjects({ docId, pageIndex });
  if (!listed.ok) throw new Error(listed.error);
  return listed.value;
}

/**
 * @param objects The page's text.
 * @param choices The user's own grouping.
 * @returns Each block as the text of its lines, in a fixed order.
 */
function blocksOf(objects: readonly PageTextObject[], choices?: BlockChoices): string[] {
  const texts = new Map(objects.map(({ id, text }) => [id, text.trim()]));
  return detectTextBlocks(objects, choices)
    .map(({ lines }) => lines.map(({ lineIds }) => lineIds.map((id) => texts.get(id)).join(" ")).join("\n"))
    .sort();
}

for (const name of PAGES) {
  const index = samples[name].pageIndex;
  it(`finds the labelled blocks of the ${name}`, () => {
    expect(blocksOf(objectsOf(index))).toEqual(labels[index]!.map((lines) => lines.join("\n")).sort());
  });
}

it("follows the user's own joins and splits", () => {
  const objects = objectsOf(samples.paper.pageIndex);
  const blocks = detectTextBlocks(objects);
  const paragraph = blocks.find(({ lines }) => lines.length > 3)!;
  const [first, second] = blocks.filter(({ lines }) => lines.length === 1);
  const joined = [...first!.lineIds, ...second!.lineIds];
  const changed = detectTextBlocks(objects, { apart: new Set(paragraph.lineIds), joined: [joined] });
  const holding = (id: string) => changed.find(({ lineIds }) => lineIds.includes(id))!;
  for (const id of paragraph.lineIds) expect(holding(id).lines).toHaveLength(1);
  expect(holding(joined[0]!).lineIds.toSorted()).toEqual(joined.toSorted());
  expect(changed.flatMap(({ lineIds }) => lineIds).toSorted()).toEqual(objects.map(({ id }) => id).toSorted());
});

it("keeps separate lines apart whether they are aligned left or centred", () => {
  const widths = { "Tide tables for the headland": 307, "Check before you walk": 245, "Low tide at noon": 176 };
  for (const share of [0, 0.5]) {
    const objects = Object.entries(widths).map(([text, width], index): PageTextObject => ({
      id: text,
      text,
      bounds: { x: 72 + (307 - width) * share, y: 700 - index * 40, width, height: 22 },
      fontSize: 24,
      color: { r: 0, g: 0, b: 0 },
      style: { family: "sans", bold: false, italic: false },
    }));
    expect(detectTextBlocks(objects)).toHaveLength(3);
  }
});

/**
 * Sets one line of text at 10 pt.
 * @param text The text; a leading `Label:` is bold.
 * @param x Its left edge.
 * @param y Its bottom edge.
 * @param width Its width.
 * @returns The fragment.
 */
function setLine(text: string, x: number, y: number, width: number): PageTextObject {
  const label = /^[^:]+:/.exec(text)?.[0] ?? "";
  const base = { fontSize: 10, color: { r: 0, g: 0, b: 0 }, italic: false, underline: false };
  const runs = [
    { ...base, text: label, bold: true },
    { ...base, text: text.slice(label.length), bold: false },
  ].filter((run) => run.text);
  const style = { family: "serif" as const, bold: !!label, italic: false };
  return { id: text, text, bounds: { x, y, width, height: 10 }, fontSize: 10, color: base.color, style, runs };
}

it("keeps wrapped entries with a bold label whole in side-by-side columns", () => {
  const objects = [
    setLine("An older section, narrower than the page", 40, 745, 270),
    setLine("A summary that runs across the whole page, over both of the columns below", 40, 730, 370),
    setLine("Boats: dinghy, cutter, ketch, yawl, sloop, lugger,", 40, 700, 215),
    setLine("Schooner, brig", 40, 688, 60),
    setLine("Knots and hitches: bowline, reef, sheet bend,", 40, 670, 190),
    setLine("Fisherman, prusik", 40, 658, 75),
    setLine("Weather and tides: forecasts read from the harbour board", 320, 700, 247),
    setLine("(daily), pressure charts, tide tables, swell", 320, 688, 180),
    setLine("Languages: English (spoken every day), Portuguese", 320, 670, 238),
    setLine("(Basic)", 320, 658, 30),
  ];
  expect(blocksOf(objects)).toEqual(
    [
      objects[0]!.text,
      objects[1]!.text,
      ...[2, 4, 6, 8].map((index) => `${objects[index]!.text}\n${objects[index + 1]!.text}`),
    ].sort(),
  );
});

it("keeps table rows apart, with or without a bold label", () => {
  const rows = [
    ["Mooring by the outer harbour wall", "Paid"],
    ["Berth: twelve metres, with water", "Open"],
    ["fuel dock", "Paid"],
    ["Slipway: launch and recovery included", "Open"],
    ["winter storage", "Paid"],
  ];
  const objects = rows.flatMap(([item, state], index) => [
    setLine(item!, 40, 700 - index * 12, item!.length * 4.4),
    { ...setLine(state!, 320, 700 - index * 12, 20), id: `state-${index}` },
  ]);
  expect(detectTextBlocks(objects)).toHaveLength(objects.length);
});

it("joins an entry whose bold label is longer than the text after it", () => {
  const objects = [
    setLine("Weather, tides and harbour lights: charts,", 40, 700, 190),
    setLine("Forecasts, swell", 40, 688, 70),
    setLine("Languages: English (spoken every day), Portuguese", 320, 700, 238),
  ];
  expect(detectTextBlocks(objects)).toHaveLength(2);
});

it("keeps separate items under a bold label apart", () => {
  const pairs = [
    ["Office: 12 Harbour Road, Halong Bay", "Open 9 to 5"],
    ["Name: Tran Thi Lan of Halong Bay", "Signature"],
    ["Mooring: outer harbour wall, monthly", "Fuel dock"],
  ];
  for (const [upper, lower] of pairs) {
    const objects = [
      setLine(upper!, 40, 700, upper!.length * 4.4),
      setLine("Weekdays", 320, 700, 40),
      setLine(lower!, 40, 688, lower!.length * 4.4),
      setLine("Weekends", 320, 688, 40),
    ];
    expect(detectTextBlocks(objects)).toHaveLength(4);
  }
});

it("keeps table rows apart under a wide line", () => {
  const rows = [
    "Boat hire for two days in the bay",
    "Fuel and cleaning for both boats",
    "Life jackets for a group of ten",
  ];
  const objects = [
    setLine("Thank you for your order, the items below were delivered to the harbour office", 40, 724, 400),
    ...rows.flatMap((row, index) => [
      setLine(row, 40, 700 - index * 12, 145),
      { ...setLine("120.00", 400, 700 - index * 12, 30), id: `price-${index}` },
    ]),
  ];
  expect(detectTextBlocks(objects)).toHaveLength(objects.length);
});

it("wraps a labelled entry within its own lines, not under the next column", () => {
  const entry = [
    setLine("A summary that runs across the whole page, over both of the columns below", 40, 730, 370),
    setLine("Boats: dinghy, cutter, ketch, yawl, sloop, lugger,", 40, 700, 215),
    setLine("Schooner, brig", 40, 688, 60),
    setLine("Weather and tides: forecasts from the harbour board", 320, 700, 247),
  ];
  const block = detectTextBlocks(entry).find(({ lines }) => lines.length > 1)!;
  expect(block.right).toBe(255);
  expect(block.lines[0]!.hardBreakAfter).toBe(false);
  // Opening a block records its lines as a group, which must not change how it wraps.
  expect(detectTextBlocks(entry, { apart: new Set(), joined: [block.lineIds] })).toContainEqual(block);
});

it("keeps recorded groups while one of them is dragged over another", () => {
  const objects = objectsOf(samples.letter.pageIndex);
  const blocks = detectTextBlocks(objects);
  const choices = {
    apart: new Set(blocks.filter(({ lines }) => lines.length < 2).flatMap(({ lineIds }) => lineIds)),
    joined: blocks.filter(({ lines }) => lines.length > 1).map(({ lineIds }) => lineIds),
  };
  const groupsOf = (found: typeof blocks) => found.map(({ lineIds }) => lineIds.toSorted().join()).toSorted();
  expect(detectTextBlocks(objects, choices)).toEqual(blocks);

  const [upper, lower] = blocks.filter(({ lines }) => lines.length > 1);
  const dy = upper!.bounds.y - lower!.bounds.y;
  const moved = objects.map((object) =>
    lower!.lineIds.includes(object.id)
      ? { ...object, bounds: { ...object.bounds, x: object.bounds.x + 30, y: object.bounds.y + dy } }
      : object,
  );
  expect(groupsOf(detectTextBlocks(moved, choices))).toEqual(groupsOf(blocks));
});

/**
 * A line the editor wrapped.
 * @param flow The paragraph it belongs to.
 * @param lines Each line's text, baseline area and width, all from one left edge.
 * @returns The fragments.
 */
function wrapped(flow: string, lines: readonly (readonly [string, number, number, number])[]): PageTextObject[] {
  return lines.map(([text, x, y, width]) => ({ ...setLine(text, x, y, width), flow }));
}

/**
 * @param object A fragment.
 * @param size Its new font size.
 * @returns The fragment set in that size.
 */
function sized(object: PageTextObject, size: number): PageTextObject {
  const bounds = { ...object.bounds, height: size };
  return { ...object, bounds, fontSize: size, runs: object.runs!.map((run) => ({ ...run, fontSize: size })) };
}

/**
 * @param groups Each expected block's lines.
 * @returns The blocks as {@link blocksOf} gives them.
 */
function asBlocks(...groups: readonly (readonly PageTextObject[])[]): string[] {
  return groups.map((lines) => lines.map(({ text }) => text).join("\n")).sort();
}

const PARAGRAPH = [
  setLine("The survey crew walked the northern transect twice", 72, 680, 240),
  setLine("each season and logged every specimen they found in", 72, 668, 240),
  setLine("the sand before the evening tide came in again.", 72, 656, 225),
];

it("reads a paragraph the same under a heading that wrapped over it", () => {
  const heading = wrapped("head", [
    ["Shifting shores, ten long", 72, 700, 200],
    ["seasons of tide counts", 72, 674, 190],
  ]).map((line) => sized(line, 16));
  expect(blocksOf([...heading, ...PARAGRAPH])).toEqual(asBlocks(heading, PARAGRAPH));
});

it("reads a list the same under a box narrowed until it covers it", () => {
  const item = [
    setLine("• Count the stems beside the gate before noon and", 80, 650, 240),
    setLine("write the number in the field book", 90, 638, 165),
  ];
  const box = wrapped("box", [
    ["Volunteers kept", 72, 662, 90],
    ["the work going", 72, 644, 90],
    ["all winter.", 72, 626, 60],
  ]);
  expect(blocksOf([...item, ...box])).toEqual(asBlocks(item, box));
});

it("does not take a wrapped line beside a bigger one for its superscript", () => {
  const title = sized(setLine("Tide tables", 72, 690, 90), 18);
  const box = wrapped("box", [
    ["for the headland and the bay, read at", 166, 692, 180],
    ["the harbour board each morning.", 166, 680, 150],
  ]);
  expect(blocksOf([title, ...box])).toEqual(asBlocks([title], box));
});

it("keeps a list whose middle item was wrapped, with the bullet it already had", () => {
  const first = setLine("• Count the stems beside the gate today", 72, 700, 190);
  const bullet = setLine("•", 72, 676, 4);
  const middle = wrapped("item", [
    ["Note the colour of every leaf that you find along", 84, 676, 236],
    ["the whole length of the northern ridge and", 84, 664, 232],
  ]);
  const last = setLine("then close the gate behind you on the way out", 84, 652, 225);
  expect(blocksOf([first, bullet, ...middle, last])).toEqual(
    [first.text, `• ${middle[0]!.text}\n${middle[1]!.text}`, last.text].sort(),
  );
});

it("keeps two wrapped boxes that cross as two boxes", () => {
  const upright = wrapped("a", [
    ["The morning count was", 72, 700, 130],
    ["taken at low water by", 72, 688, 128],
    ["two of the volunteers.", 72, 676, 131],
  ]);
  const across = wrapped("b", [
    ["The evening count was taken", 208, 688, 160],
    ["at high water by one of them.", 140, 682, 162],
  ]);
  expect(blocksOf([...upright, ...across])).toEqual(asBlocks(upright, across));
});

/**
 * @param y The row.
 * @param x Where it is drawn.
 * @returns A bullet drawn as its own object, as many files write it.
 */
function looseBullet(y: number, x = 42): PageTextObject {
  return setLine("●\u200b", x, y, 6);
}

/**
 * @param objects A page's text fragments.
 * @returns The text of each block, its lines' fragments run together.
 */
function textsOf(objects: readonly PageTextObject[]): string[] {
  const text = new Map(objects.map((object) => [object.id, object.text]));
  return detectTextBlocks(objects)
    .map((block) => block.lines.map((line) => line.lineIds.map((id) => text.get(id)).join(" ")).join("\n"))
    .sort();
}

it("leaves the next item's bullet alone on a wrapped item's later line", () => {
  const item = wrapped("first", [
    ["Count the stems beside the gate before noon and", 60, 700, 240],
    ["write the number in the field book", 60, 688, 165],
  ]);
  const bullet = looseBullet(688);
  expect(textsOf([looseBullet(700), ...item, bullet])).toEqual(
    [`●\u200b ${item[0]!.text}\n${item[1]!.text}`, bullet.text].sort(),
  );
});

it("gives an original bullet to the original text under a wrapped line", () => {
  const item = wrapped("first", [
    ["Count the stems beside the gate before noon and", 60, 700, 240],
    ["write the number in the field book", 50, 688, 165],
  ]);
  const next = setLine("Close the gate on the way out", 60, 688, 150);
  expect(textsOf([looseBullet(700), ...item, looseBullet(688), next])).toEqual(
    expect.arrayContaining([`●\u200b ${next.text}`, `●\u200b ${item[0]!.text}\n${item[1]!.text}`]),
  );
});

it("gives the bullet to the item that starts in a row, not to the one running through it", () => {
  const item = wrapped("first", [
    ["Count the stems beside the gate before noon and", 60, 700, 240],
    ["write the number in the field book", 60, 688, 165],
  ]);
  const next = wrapped("next", [["Close the gate on the way out", 60, 688, 150]]);
  expect(textsOf([looseBullet(700), ...item, looseBullet(688), ...next])).toContain(`●\u200b ${next[0]!.text}`);
});

it("keeps two wrapped items side by side, each with its own bullet", () => {
  const left = wrapped("left", [["Count the stems", 60, 700, 90]]);
  const right = wrapped("right", [["Close the gate", 318, 700, 90]]);
  expect(textsOf([looseBullet(700), ...left, looseBullet(700, 300), ...right])).toEqual(
    [`●\u200b ${left[0]!.text}`, `●\u200b ${right[0]!.text}`].sort(),
  );
});

/**
 * @param id The fragment's id and font size defaults aside, what and where it draws.
 * @param text Its text.
 * @param box Its left edge, baseline and width.
 * @param font The face it is set in.
 * @returns A fragment of an 11 point page.
 */
function fragment(
  id: string,
  text: string,
  [x, y, width]: readonly [number, number, number],
  font: "Helvetica" | "Courier" = "Helvetica",
): PageTextObject {
  const color = { r: 0, g: 0, b: 0 };
  const run = { text, fontFamily: font, fontSize: 11, bold: false, italic: false, underline: false, color };
  return {
    id,
    text,
    bounds: { x, y: y - 2, width, height: 11 },
    fontSize: 11,
    style: { family: "sans", bold: false, italic: false },
    color,
    runs: [{ ...run, baseline: { x, y } }],
  } as PageTextObject;
}

/**
 * @param marker What stands left of each item.
 * @param font The marker's face.
 * @returns Each block's line ids of a two item list.
 */
function listOf(marker: string, font: "Helvetica" | "Courier" = "Helvetica"): string[] {
  const page = [
    fragment("m1", marker, [42, 700, 5], font),
    fragment("a", "Count the young trees along the south wall and then the", [60, 700, 270]),
    fragment("a2", "two old ones by the gate", [60, 686, 120]),
    fragment("m2", marker, [42, 672, 5], font),
    fragment("c", "Water the seedlings", [60, 672, 100]),
  ];
  return detectTextBlocks(page).map(({ lineIds }) => lineIds.join("+"));
}

it("reads Word's symbol bullets as part of their items", () => {
  for (const marker of ["", "", "", "", "", " "]) {
    expect(listOf(marker)).toEqual(["m1+a+a2", "m2+c"]);
  }
  expect(listOf("o", "Courier")).toEqual(["m1+a+a2", "m2+c"]);
});

it("reads a symbol bullet that starts a longer fragment as a list marker", () => {
  const page = [fragment("a", "Count the young trees", [42, 700, 120])];
  expect(detectTextBlocks(page)[0]!.lines[0]!.marker).toBeDefined();
});

it("never turns a word drawn letter by letter into a list item", () => {
  /** @param font The first letter's face. @param gap The space after it. @returns Whether "o" starts a list item. */
  const marked = (font: "Helvetica" | "Courier", gap: number) => {
    const page = [fragment("o", "o", [42, 700, 6], font), fragment("n", "ne of them", [48 + gap, 700, 50])];
    return detectTextBlocks(page)[0]!.lines[0]!.marker !== undefined;
  };
  expect(marked("Helvetica", 0)).toBe(false);
  expect(marked("Courier", 0)).toBe(false);
  expect(marked("Courier", 3)).toBe(false);
  expect(marked("Helvetica", 9)).toBe(false);
});
