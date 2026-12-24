import { expect, test } from "bun:test";
import { lineClearance } from "./line-clearance";
import type { PageTextObject } from "./page-text";

const page = { x: 10, y: 0, width: 300, height: 200 };

/**
 * @param id The text's id.
 * @param x The left edge.
 * @param width The ink width.
 * @param y The bottom of the ink.
 * @returns One line in PDF space.
 */
function line(id: string, x: number, width: number, y = 100): PageTextObject {
  return {
    id,
    text: id,
    bounds: { x, y, width, height: 10 },
    fontSize: 12,
    color: { r: 0, g: 0, b: 0 },
    style: { family: "sans", bold: false, italic: false },
  };
}

/**
 * @param own The line being edited.
 * @param other The other text on the page.
 * @returns The line's column.
 */
function clearance(own: PageTextObject, ...other: PageTextObject[]) {
  return lineClearance(
    { id: own.id, lineIds: [own.id], bounds: own.bounds, lines: [], right: own.bounds.x + own.bounds.width },
    [own, ...other],
    page,
  );
}

test("extends to the mirrored or rightmost margin, with a visible page inset", () => {
  const label = line("label", 40, 50);
  expect(clearance(label, line("below", 40, 100, 75)).right).toBe(280);
  expect(clearance(label, line("below", 40, 250, 75)).right).toBe(290);
  expect(clearance(label, line("below", 40, 270, 75)).right).toBe(298);
});

test("stops before text overlapping any portion of the row and preserves touching text", () => {
  const label = line("Diploma", 40, 60);
  expect(clearance(label, line("Vancouver", 135, 75, 109)).right).toBe(133);
  expect(clearance(label, line("Vancouver", 100, 75)).right).toBe(100);
  expect(clearance(label, line("Vancouver", 135, 75, 110)).right).toBe(280);
});

test("stops at a distant picture or rule reported by the engine", () => {
  expect(clearance({ ...line("label", 40, 50), walls: { rowRight: 220 } }).right).toBe(218);
});

test("a title alone at the midpoint grows equally either way", () => {
  expect(clearance(line("title", 130, 60))).toEqual({ left: 22, right: 298, align: "center" });
});

test("a right-aligned date grows left up to its neighbour", () => {
  const body = line("body", 40, 240, 60);
  const date = line("date", 240, 40);
  expect(clearance(date, body, line("label", 40, 120))).toEqual({ left: 162, right: 280, align: "right" });
  expect(clearance(date, body, line("another date", 240, 40, 30)).align).toBe("left");
});

test("an indented left-aligned line that is the widest on the page grows to the right", () => {
  const indented = line("indented", 70, 210);
  expect(clearance(indented, line("short", 40, 100, 130), line("other", 40, 80, 60)).align).toBe("left");
});
