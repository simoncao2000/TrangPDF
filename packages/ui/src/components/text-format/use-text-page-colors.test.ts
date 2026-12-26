import { expect, test } from "bun:test";
import type { PageTextObject } from "@pdf-editor/core";
import type { Rgb } from "@pdf-editor/shared";
import { DEFAULT_STYLES } from "../../state/annotation-store";
import { pageTextColor } from "./use-text-page-colors";
import { getNextTextStyle, setTextStyle } from "./use-text-style";

const gray: Rgb = { r: 64, g: 64, b: 64 };
const blue: Rgb = { r: 40, g: 80, b: 200 };

/** @param text The words. @param color Their colour. @returns A line of them. */
function line(text: string, color: Rgb): PageTextObject {
  const style = { family: "sans", bold: false, italic: false } as const;
  return { id: text, text, color, style, fontSize: 10, bounds: { x: 0, y: 0, width: 10, height: 10 } };
}

test("new text takes the colour most letters of the page have, not most lines", () => {
  const headings = ["Education", "Skills", "Work"].map((text) => line(text, blue));
  expect(pageTextColor([...headings, line("One long paragraph that outweighs the short headings.", gray)])).toEqual(
    gray,
  );
  expect(pageTextColor(headings)).toEqual(blue);
});

test("a line of several colours counts each for its own letters", () => {
  const run = { fontFamily: "Helvetica" as const, fontSize: 10, bold: false, italic: false, underline: false };
  const runs = [
    { ...run, text: "Note: ", color: blue },
    { ...run, text: "all of this is gray", color: gray },
  ];
  expect(pageTextColor([{ ...line("Note: all of this is gray", blue), runs }])).toEqual(gray);
});

test("a page without text starts with charcoal, and a picked colour wins over the page's", () => {
  expect(pageTextColor([])).toEqual({ r: 59, g: 59, b: 56 });
  try {
    setTextStyle({ color: blue });
    expect(getNextTextStyle(undefined, undefined, gray).color).toEqual(blue);
  } finally {
    setTextStyle({ color: DEFAULT_STYLES.textBox.color });
  }
});
