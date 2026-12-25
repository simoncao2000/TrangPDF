import { expect, it } from "bun:test";
import { lineSpacing, type SetLetter } from "./letter-spacing";

const EM = 10;
const WIDTH = 5;
const BLANK = 3;

/**
 * Sets a line letter by letter.
 * @param text The line.
 * @param extra How much further than its font each letter moves the pen, by index, in points.
 * @param gap How wide a blank is, in points.
 * @returns Its letters.
 */
function setLine(text: string, extra: (index: number) => number, gap = BLANK): SetLetter[] {
  const letters: SetLetter[] = [];
  let pen = 0;
  for (const [index, letter] of [...text].entries()) {
    const last = letters.at(-1);
    if (letter !== " ") letters.push({ style: "a", em: EM, at: pen, width: WIDTH, blanks: 0, blankWidth: BLANK });
    else if (last) letters[letters.length - 1] = { ...last, blanks: last.blanks + 1 };
    pen += (letter === " " ? gap : WIDTH) + extra(index);
  }
  return letters;
}

it("reports nothing for a line its font sets", () => {
  expect(lineSpacing(setLine("count the stems", () => 0))).toEqual({ letters: new Map() });
});

it("reads letter spacing, which widens the blanks by itself", () => {
  const { letters, space } = lineSpacing(setLine("count the stems", () => 2));
  expect(letters.get("a")).toBeCloseTo(0.2, 3);
  expect(space).toBeUndefined();
});

it("reads blanks that are wider or narrower than the font's", () => {
  expect(lineSpacing(setLine("count the stems", () => 0, 6)).space).toBeCloseTo(0.6, 6);
  expect(lineSpacing(setLine("count the stems", () => 0, 2)).space).toBeCloseTo(0.2, 6);
});

it("goes by the usual blank when one of them is wider, as after a bullet", () => {
  const line = setLine("a count the stems", (index) => (index === 1 ? 9 : 0));
  expect(lineSpacing(line).space).toBeUndefined();
});

it("does not take kerning for spacing, and lets the blanks make up for it", () => {
  const kerned = new Set([1, 6, 10]);
  const { letters, space } = lineSpacing(setLine("count the stems", (index) => (kerned.has(index) ? -0.8 : 0)));
  expect(letters.size).toBe(0);
  // Three letters moved in by 0.8 points are spread over two blanks.
  expect(space).toBeCloseTo((BLANK - (3 * 0.8) / 2) / EM, 6);
});

it("tells two letters from spacing only when a line has enough of them", () => {
  expect(lineSpacing(setLine("AV", () => -1)).letters.size).toBe(0);
});

it("skips letters whose place or width is not known", () => {
  const line = setLine("count the stems", () => 2).map((letter, index) =>
    index === 3 ? { ...letter, at: NaN } : letter,
  );
  expect(lineSpacing(line).letters.get("a")).toBeCloseTo(0.2, 3);
});
