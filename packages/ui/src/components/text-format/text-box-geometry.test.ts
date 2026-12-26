import { describe, expect, it } from "bun:test";
import { flushBelow, NO_GROWTH, pageSides, sameEdges, textBoxRect, textGrowth } from "./text-box-geometry";

const OPENED = { width: 100, height: 20 };
const PAGE = { left: -40, top: -40, right: 300, bottom: 200 };
const FIRST = { left: 2, top: 2, right: 90, bottom: 18 };

it("flushBelow drops the padding on the side that is at the bottom on screen", () => {
  const box = { left: 10, top: 20, width: 100, height: 40 };
  expect(flushBelow(box, 0, 4)).toEqual({ ...box, height: 36 });
  expect(flushBelow(box, 90, 4)).toEqual({ ...box, width: 96 });
  expect(flushBelow(box, 180, 4)).toEqual({ ...box, top: 24, height: 36 });
  expect(flushBelow(box, 270, 4)).toEqual({ ...box, left: 14, width: 96 });
});

describe("textBoxRect", () => {
  it("is the opened box while the text is unchanged", () => {
    expect(textBoxRect(OPENED, NO_GROWTH, { page: PAGE })).toEqual({ left: 0, top: 0, width: 100, height: 20 });
  });

  it("follows longer and taller text", () => {
    const growth = textGrowth(FIRST, { ...FIRST, left: -8, right: 190, bottom: 34 });
    expect(textBoxRect(OPENED, growth, { page: PAGE })).toEqual({ left: -10, top: 0, width: 210, height: 36 });
  });

  it("gets narrower and lower with shorter text and smaller letters", () => {
    const shorter = { ...FIRST, right: 30 };
    expect(textBoxRect(OPENED, textGrowth(FIRST, shorter), { page: PAGE }).width).toBe(40);
    const smaller = { ...shorter, top: 6, bottom: 14 };
    expect(textBoxRect(OPENED, textGrowth(FIRST, smaller), { page: PAGE })).toEqual({
      left: 0,
      top: 4,
      width: 40,
      height: 12,
    });
  });

  it("starts at the first letter and keeps room for a caret when empty", () => {
    const pushed = textGrowth(FIRST, { ...FIRST, left: 14 });
    expect(textBoxRect(OPENED, pushed, { page: PAGE })).toEqual({ left: 12, top: 0, width: 88, height: 20 });
    const gone = textGrowth(FIRST, { ...FIRST, right: -10 });
    expect(textBoxRect(OPENED, gone, { page: PAGE }).width).toBe(1);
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

describe("pageSides", () => {
  const page = { cropBox: { x: 0, y: 0, width: 100, height: 200 } };
  const bounds = { x: 10, y: 20, width: 30, height: 5 };

  it("measures the page from the text's corner", () => {
    expect(pageSides(bounds, page, 1, 0)).toEqual({ left: -10, top: -175, right: 90, bottom: 25 });
  });

  it("measures along text that reads upwards", () => {
    const upward = { x: 10, y: 20, width: 5, height: 30 };
    expect(pageSides(upward, { ...page, turn: 90 }, 1, 0)).toEqual({ left: -20, top: -10, right: 180, bottom: 90 });
  });
});
