import { describe, expect, it } from "bun:test";
import { pageFrame, type SquareAnnotation } from "@pdf-editor/core";
import { canChangePage, keepInside, landOn } from "./annotation-pages";

const cropBox = { x: 0, y: 0, width: 600, height: 800 };
const mark: SquareAnnotation = {
  kind: "square",
  id: "mark",
  rect: { x: 100, y: -150, width: 60, height: 20 },
  color: { r: 0, g: 0, b: 0 },
  opacity: 1,
  lineWidth: 1,
};
/** 72 dots to the inch, so a CSS pixel is a point. */
const ZOOM = 0.75;

describe("dropping an annotation on another page", () => {
  it("keeps its place on screen", () => {
    const frame = pageFrame({ cropBox, rotation: 0 }, 0, ZOOM);
    const from = { pageId: "a", frame, origin: { x: 10, y: 0 } };
    const to = { pageId: "b", frame, origin: { x: 30, y: 820 } };
    // Its top was 930 px down the screen, which is 110 px down the second page.
    expect(landOn(mark, from, to).rect).toEqual({ x: 80, y: 670, width: 60, height: 20 });
  });

  it("follows the turn of a rotated page", () => {
    const from = { pageId: "a", frame: pageFrame({ cropBox, rotation: 0 }, 0, ZOOM), origin: { x: 0, y: 0 } };
    const to = { pageId: "b", frame: pageFrame({ cropBox, rotation: 90 }, 0, ZOOM), origin: { x: 0, y: 820 } };
    const { rect } = landOn(mark, from, to);
    // The middle is (130, 120) from the turned page's top-left corner.
    expect([rect.x + rect.width / 2, rect.y + rect.height / 2]).toEqual([120, 130]);
  });

  it("lets only signatures and placed images change page", () => {
    expect(canChangePage(mark)).toBe(false);
    expect(canChangePage({ ...mark, kind: "image" })).toBe(true);
    const ink = { ...mark, kind: "ink", strokes: [] } as const;
    expect(canChangePage(ink)).toBe(false);
    expect(canChangePage({ ...ink, signature: true })).toBe(true);
  });

  it("brings an annotation left off the page back to its edge", () => {
    expect(keepInside(mark, cropBox).rect).toEqual({ x: 100, y: 0, width: 60, height: 20 });
    const inside = { ...mark, rect: { x: 5, y: 5, width: 60, height: 20 } };
    expect(keepInside(inside, cropBox).rect).toEqual(inside.rect);
  });
});
