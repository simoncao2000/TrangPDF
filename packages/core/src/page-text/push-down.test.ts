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
  const paragraph = { x: 275, y: 395, width: 100, height: 65 };
  const { keys } = planPushDown({ old, next, growth: 50 }, items, page, [paragraph]);
  expect(keys).toEqual(["own-column", "wide", "after-wide"]);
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

/**
 * @param key The item's key.
 * @param bounds Its left, bottom, width and height.
 * @returns A picture, box or rule.
 */
function solid(key: string, [x, y, width, height]: readonly [number, number, number, number]): PushItem {
  return { key, kind: "object", solid: true, bounds: { x, y, width, height } };
}

const column = { x: 25, y: 430, width: 180, height: 50 };
const grown = { old: column, next: { ...column, y: 380, height: 100 }, growth: 50 };

test("keeps rows together when nothing beside the block reaches across its bottom", () => {
  const cells = [400, 385, 370].flatMap((y, row) => [item(`left${row}`, 25, y, 60), item(`right${row}`, 300, y)]);
  expect(planPushDown(grown, cells, page).keys.toSorted()).toEqual(cells.map(({ key }) => key).sort());
});

test("moves only its own column beside a paragraph, until a wider section", () => {
  const items = [item("own", 25, 400), item("other", 300, 400), item("wide", 25, 300, 400), item("after", 300, 200)];
  const paragraph = { x: 300, y: 395, width: 150, height: 90 };
  expect(planPushDown(grown, items, page, [paragraph]).keys).toEqual(["own", "wide", "after"]);
});

test("moves only its own column beside a tall picture", () => {
  const items = [item("own", 25, 400), item("other", 300, 300), solid("picture", [300, 350, 150, 140])];
  expect(planPushDown(grown, items, page).keys).toEqual(["own"]);
});

test("never moves a ruled table's rows out of its grid", () => {
  const items = [
    solid("left rule", [20, 300, 0.5, 190]),
    solid("middle rule", [280, 300, 0.5, 190]),
    solid("row rule", [20, 420, 450, 0.5]),
    item("own", 25, 400),
  ];
  expect(planPushDown(grown, items, page)).toEqual({ keys: [], distance: 0, covered: true });
});

test("does not count what already overlapped the block as newly covered", () => {
  const highlight = { key: "h", kind: "annotation" as const, bounds: { x: 25, y: 428, width: 100, height: 14 } };
  expect(planPushDown(grown, [highlight], page)).toEqual({ keys: [], distance: 0, covered: false });
});
