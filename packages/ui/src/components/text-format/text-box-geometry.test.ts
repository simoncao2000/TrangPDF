import { describe, expect, it } from "bun:test";
import { NO_GROWTH, sameEdges, textBoxRect, textGrowth } from "./text-box-geometry";

const OPENED = { width: 100, height: 20 };
const PAGE = { left: -40, top: -40, right: 300, bottom: 200 };
const FIRST = { left: 2, top: 2, right: 90, bottom: 18, size: 12 };

describe("textBoxRect", () => {
  it("is the opened box while the text is unchanged", () => {
    expect(textBoxRect(OPENED, NO_GROWTH, { page: PAGE })).toEqual({ left: 0, top: 0, width: 100, height: 20 });
  });

  it("follows longer and taller text", () => {
    const growth = textGrowth(FIRST, { ...FIRST, left: -8, right: 190, bottom: 34 });
    expect(textBoxRect(OPENED, growth, { page: PAGE })).toEqual({ left: -10, top: 0, width: 210, height: 36 });
  });

  it("keeps its opened width when text is deleted, but follows smaller letters", () => {
    const shorter = { ...FIRST, right: 30 };
    expect(textBoxRect(OPENED, textGrowth(FIRST, shorter), { page: PAGE }).width).toBe(100);
    const smaller = { ...shorter, top: 6, bottom: 14, size: 6 };
    expect(textBoxRect(OPENED, textGrowth(FIRST, smaller), { page: PAGE })).toEqual({
      left: 0,
      top: 4,
      width: 50,
      height: 12,
    });
  });

  it("stops at the page's edges", () => {
    const growth = textGrowth(FIRST, { ...FIRST, left: -500, right: 900, bottom: 900 });
    expect(textBoxRect(OPENED, growth, { page: PAGE })).toEqual({ left: -40, top: 0, width: 340, height: 200 });
  });

  it("shows the column of a sized box and still follows the text's height", () => {
    const growth = textGrowth(FIRST, { ...FIRST, right: 500, bottom: 50 });
    expect(textBoxRect(OPENED, growth, { page: PAGE, column: { left: 10, right: 60 } })).toEqual({
      left: 10,
      top: 0,
      width: 50,
      height: 52,
    });
  });
});

describe("sameEdges", () => {
  it("ignores rounding", () => {
    expect(sameEdges({ left: 1, right: 5 }, { left: 1.01, right: 4.99 })).toBe(true);
    expect(sameEdges({ left: 1, right: 5 }, { left: 1, right: 6 })).toBe(false);
  });
});
