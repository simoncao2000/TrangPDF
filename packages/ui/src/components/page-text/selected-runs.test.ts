import { expect, test } from "bun:test";
import type { PageTextObject, TextRun } from "@pdf-editor/core";
import { selectedRuns } from "./selected-runs";
import { textUnits } from "./text-units";

const STYLE = { fontSize: 10, color: { r: 0, g: 0, b: 0 }, bold: false, italic: false, underline: false };

/**
 * @param id The line's id.
 * @param y Its bottom edge.
 * @param words Its text; a list has a bold word in the middle.
 * @returns A line of the page, each letter half as wide as it is high.
 */
function line(id: string, y: number, words: string | [string, string, string]): PageTextObject {
  const texts = typeof words === "string" ? [words] : words;
  const runs = texts.map((text, index): TextRun => ({ ...STYLE, text, bold: index === 1 }));
  const text = texts.join("");
  const { fontSize, color } = STYLE;
  return {
    id,
    text,
    bounds: { x: 40, y, width: text.length * 5, height: 10 },
    fontSize,
    color,
    style: { family: "sans", bold: false, italic: false },
    runs,
  };
}

const PAGE = [
  line("title", 400, "Tides"),
  line("one", 300, ["We walked ", "slowly", " along the shore for a very long exam-"]),
  line("two", 288, "ple of a tide that went out and came back into"),
  line("three", 276, "harbours of the north."),
];

/** @param text The selected text. @param ids The lines it is on. @returns Each paragraph's text and its bold part. */
function selected(text: string, ids: readonly string[]) {
  const rects = PAGE.filter(({ id }) => ids.includes(id)).map(({ bounds }) => bounds);
  const found = selectedRuns({ rects, text }, PAGE, textUnits(PAGE, { apart: new Set(), joined: [] }));
  return found?.map((runs) => [
    runs.map((run) => run.text).join(""),
    runs.flatMap((run) => (run.bold ? run.text : [])).join(),
  ]);
}

test("selected text keeps the look of its letters, and the lines of a paragraph become one", () => {
  const text =
    "slowly along the shore for a very long exam-\nple of a tide that went out and came back into\nharbours of";
  expect(selected(text, ["one", "two", "three"])).toEqual([
    [
      "slowly along the shore for a very long exam-ple of a tide that went out and came back into harbours of",
      "slowly",
    ],
  ]);
});

test("lines that are no paragraph stay apart", () => {
  expect(selected("Tides\nWe walked slow", ["title", "one"])).toEqual([
    ["Tides", ""],
    ["We walked slow", "slow"],
  ]);
});

test("text that is not among the page's own has no look", () => {
  expect(selected("scanned words", ["one"])).toBeUndefined();
});
