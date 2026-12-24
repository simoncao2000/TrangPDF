import { expect, test } from "bun:test";
import { planPushDown, type PushItem } from "./push-down";

const page = { x: 0, y: 0, width: 500, height: 600 };
const old = { x: 25, y: 430, width: 180, height: 50 };
const next = { ...old, y: 380, height: 100 };

/**
 * @param key The item's key.
 * @param x The left edge.
 * @param y The bottom edge.
 * @param width The item width.
 * @returns An item 10 points tall.
 */
function item(key: string, x: number, y: number, width = 100): PushItem {
  return { key, kind: "object", bounds: { x, y, width, height: 10 } };
}

test("pushes all content below a full-width block", () => {
  const items = [item("left", 30, 400), item("right", 350, 370)];
  expect(planPushDown({ old, next, growth: 50 }, items, page)).toEqual({
    keys: ["left", "right"],
    distance: 50,
    covered: false,
  });
});

test("widens the column only from the first overlapping wider item down", () => {
  const items = [
    item("beside", 275, 450),
    item("other-column", 275, 413),
    item("own-column", 30, 413),
    item("wide", 30, 350, 370),
    item("after-wide", 275, 300),
  ];
  expect(planPushDown({ old, next, growth: 50 }, items, page).keys).toEqual(["own-column", "wide", "after-wide"]);
});

test("leaves the frame and footer and stops the rest above the footer", () => {
  const items = [
    item("left", 30, 400),
    item("ends", 30, 65),
    item("footer", 30, 20),
    { ...item("frame", 5, 5, 485), bounds: { x: 5, y: 5, width: 485, height: 550 } },
  ];
  expect(planPushDown({ old, next, growth: 50 }, items, page)).toEqual({
    keys: ["left", "ends"],
    distance: 35,
    covered: false,
  });
});

test("reports coverage when the visible crop edge leaves no room", () => {
  const crop = { ...page, y: 350, height: 250 };
  const items = [item("upper", 30, 388), item("middle", 30, 380), item("bottom", 30, 360)];
  expect(planPushDown({ old, next, growth: 50 }, items, crop)).toEqual({ keys: [], distance: 0, covered: true });
});

test("leaves content alone when the block gets shorter or stays the same height", () => {
  const items = [item("below", 30, 400)];
  for (const y of [430, 450]) {
    expect(planPushDown({ old, next: { ...next, y }, growth: old.y - y }, items, page)).toEqual({
      keys: [],
      distance: 0,
      covered: false,
    });
  }
});

test("checks covering at the destination of a drag without pushing", () => {
  const items = [item("below", 30, 400)];
  expect(planPushDown({ old, next, growth: 0, moved: true }, items, page)).toEqual({
    keys: [],
    distance: 0,
    covered: true,
  });
});
