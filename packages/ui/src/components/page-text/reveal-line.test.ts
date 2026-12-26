import { expect, it } from "bun:test";
import { pickStripTop, type RectLike } from "./reveal-line";

/**
 * Builds a rectangle at a given top.
 * @param top The top in pixels.
 * @param size The width and height in pixels.
 * @returns A rectangle.
 */
function rect(top: number, size = 40): RectLike {
  return { top, bottom: top + size, width: size, height: size };
}

it("picks the highest strip docked at the bottom, also when it covers the line", () => {
  expect(pickStripTop([rect(660), rect(640, 60), rect(300)], 700)).toBe(640);
});

it("ignores zero-size and offscreen candidates", () => {
  const hidden: RectLike = { top: 700, bottom: 700, width: 0, height: 0 };
  expect(pickStripTop([hidden, rect(-10, 800), rect(660)], 700)).toBe(660);
});

it("leaves out a bar that floats beside the text", () => {
  expect(pickStripTop([rect(100), rect(500)], 700)).toBeUndefined();
});
