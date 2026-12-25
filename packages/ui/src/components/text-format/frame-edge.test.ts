import { expect, test } from "bun:test";
import { onFrameEdge } from "./frame-edge";

test("the frame edge accepts only its line and the outward mouse or pen band", () => {
  const box = { left: 20, right: 120, top: 20, bottom: 80 };
  for (const device of ["mouse", "pen"]) {
    expect(onFrameEdge(box, { x: 40, y: 19 }, device)).toBe(true);
    expect(onFrameEdge(box, { x: 40, y: 20 }, device)).toBe(true);
    expect(onFrameEdge(box, { x: 40, y: 21 }, device)).toBe(true);
    expect(onFrameEdge(box, { x: 40, y: 22 }, device)).toBe(false);
    expect(onFrameEdge(box, { x: 40, y: 20 - 8 }, device)).toBe(true);
    expect(onFrameEdge(box, { x: 40, y: 20 - 9 }, device)).toBe(false);
    expect(onFrameEdge(box, { x: 120 + 8, y: 40 }, device)).toBe(true);
    expect(onFrameEdge(box, { x: 120 + 9, y: 40 }, device)).toBe(false);
  }
});

test("the touch frame edge extends ten pixels outward without covering the text", () => {
  const box = { left: 20, right: 120, top: 20, bottom: 80 };
  expect(onFrameEdge(box, { x: 40, y: 21 }, "touch")).toBe(true);
  expect(onFrameEdge(box, { x: 40, y: 22 }, "touch")).toBe(false);
  expect(onFrameEdge(box, { x: 40, y: 7 }, "touch")).toBe(false);
  expect(onFrameEdge(box, { x: 40, y: 8 }, "touch")).toBe(true);
  expect(onFrameEdge(box, { x: 120 + 12, y: 40 }, "touch")).toBe(true);
  expect(onFrameEdge(box, { x: 120 + 13, y: 40 }, "touch")).toBe(false);
});
