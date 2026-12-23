import { expect, test } from "bun:test";
import { snapMove, type SnapBox } from "./snap-guides";

const page = { width: 400, height: 600 };
const other: SnapBox = { left: 100, top: 50, right: 200, bottom: 70, baseline: 66 };
const box: SnapBox = { left: 10, top: 300, right: 60, bottom: 320, baseline: 316 };
const base = { box, targets: [other], page, threshold: 6 };

test("snaps the left edge to another block's left within the threshold", () => {
  const result = snapMove({ ...base, delta: { x: 86, y: 0 } });
  expect(result.offset.x).toBe(90);
  expect(result.guides.x).toBe(100);
});

test("does not snap outside the threshold", () => {
  const result = snapMove({ ...base, delta: { x: 80, y: 0 } });
  expect(result.offset.x).toBe(80);
  expect(result.guides.x).toBeUndefined();
});

test("nearest candidate wins per axis", () => {
  const result = snapMove({ ...base, delta: { x: 143, y: 0 }, threshold: 8 });
  // Left lands on 153, centre on 178, right on 203; the right edge is 3 from 200.
  expect(result.guides.x).toBe(200);
  expect(result.offset.x).toBe(140);
});

test("snaps the block's centre to the page centre", () => {
  const result = snapMove({ ...base, delta: { x: 168, y: 0 } });
  expect(result.guides.x).toBe(200);
});

test("snaps the baseline to another block's baseline", () => {
  const result = snapMove({ ...base, delta: { x: 0, y: -249 } });
  expect(result.offset.y).toBe(-250);
  expect(result.guides.y).toBe(66);
});

test("disabled returns the raw offset and no guides", () => {
  const result = snapMove({ ...base, delta: { x: 86, y: -249 }, disabled: true });
  expect(result).toEqual({ offset: { x: 86, y: -249 }, guides: {} });
});

test("the snapped result is still clamped to the page", () => {
  const result = snapMove({ ...base, delta: { x: -300, y: 900 } });
  expect(result.offset).toEqual({ x: -10, y: 280 });
});

test("keeps the block inside the page on every side", () => {
  const free = { ...base, targets: [], threshold: 0 };
  expect(snapMove({ ...free, delta: { x: -80, y: -500 } }).offset).toEqual({ x: -10, y: -300 });
  expect(snapMove({ ...free, delta: { x: 900, y: 900 } }).offset).toEqual({ x: 340, y: 280 });
});

test("shifts a block already at the page edge no further", () => {
  const edge = snapMove({ ...base, targets: [], delta: { x: -10, y: 0 } });
  expect(edge.offset.x).toBe(-10);
});

test("snaps the vertical midpoint to another block's midpoint", () => {
  const result = snapMove({ ...base, box: { left: 10, top: 290, right: 60, bottom: 330 }, delta: { x: 0, y: -248 } });
  expect(result.offset.y).toBe(-250);
  expect(result.guides.y).toBe(60);
});

test("different kinds of edges never line up", () => {
  // The left edge lands on the other block's right edge, and the top on its bottom.
  const result = snapMove({ ...base, box: { ...box, right: 90 }, delta: { x: 190, y: -230 } });
  expect(result).toEqual({ offset: { x: 190, y: -230 }, guides: {} });
});

test("text with baselines ignores tops and bottoms", () => {
  const result = snapMove({ ...base, box: { ...box, baseline: 308 }, delta: { x: 0, y: -249 } });
  expect(result).toEqual({ offset: { x: 0, y: -249 }, guides: {} });
});

test("the guide sits on the text that snapped, not on a near neighbour", () => {
  const targets = [
    { ...other, left: 100.3 },
    { ...other, left: 100 },
  ];
  const result = snapMove({ ...base, targets, delta: { x: 89, y: 0 } });
  expect(result.offset.x).toBe(90);
  expect(result.guides.x).toBe(100);
});

test("a near tie prefers the left edge over the right", () => {
  const targets = [{ ...other, right: 150.8 }];
  // Left is 1 away, right is 0.8 away.
  const result = snapMove({ ...base, targets, delta: { x: 89, y: 0 } });
  expect(result.guides.x).toBe(100);
});

test("pen starts line up when both texts have one", () => {
  const targets = [{ ...other, start: 98 }];
  const result = snapMove({ ...base, box: { ...box, start: 10 }, targets, delta: { x: 87, y: 0 } });
  expect(result.offset.x).toBe(88);
  expect(result.guides.x).toBe(98);
});

test("a block stopped by the page edge shows no guide it does not touch", () => {
  const targets = [{ ...other, left: 352 }];
  const result = snapMove({ ...base, targets, delta: { x: 341, y: 0 } });
  expect(result.offset.x).toBe(340);
  expect(result.guides.x).toBeUndefined();
});

test("offers the page's edges and centre", () => {
  const free = { ...base, targets: [] };
  expect(snapMove({ ...free, delta: { x: -8, y: -298 } }).guides).toEqual({ x: 0, y: 0 });
  expect(snapMove({ ...free, delta: { x: 338, y: 278 } }).guides).toEqual({ x: 400, y: 600 });
  expect(snapMove({ ...free, delta: { x: 163, y: -9 } }).guides).toEqual({ x: 200, y: 300 });
});

test("a dense page snaps only onto baselines and draws the guide exactly there", () => {
  const targets = Array.from(
    { length: 20 },
    /** @param _ Unused. @param index The line number. @returns A line of the page. */
    (_, index) => ({
      left: 40,
      right: 300,
      top: 60 + index * 24.6,
      bottom: 78 + index * 24.6,
      baseline: 74 + index * 24.6,
    }),
  );
  let snapped = 0;
  for (let y = -240; y < 200; y += 0.7) {
    const { offset, guides } = snapMove({ ...base, targets, threshold: 4, delta: { x: 0, y } });
    if (guides.y === undefined || guides.y === 300) continue;
    snapped++;
    expect(box.baseline! + offset.y).toBeCloseTo(guides.y, 6);
    expect(targets.some(({ baseline }) => baseline === guides.y)).toBe(true);
  }
  expect(snapped).toBeGreaterThan(0);
});
