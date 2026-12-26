import { expect, test } from "bun:test";
import { deletePages, rotatePages } from "../../packages/core/src/document/commands";
import { execute, markSaved, redo, undo, type Step } from "../../packages/core/src/document/history";
import { detectTextBlocks } from "../../packages/core/src/page-text/text-blocks";
import { joinGoals, paragraph, PLAIN, placeGoals, START_PLACE, START_STEP, undoGoals, type LastLine } from "./labs";

test("the goals of the coordinates lab start open and can be reached", () => {
  const places = [
    { ...START_PLACE, x: 0, y: 0 },
    { ...START_PLACE, rotation: 90 as const },
    { ...START_PLACE, zoom: 1.5 },
  ];
  expect(placeGoals.map((goal) => goal.done(START_PLACE))).toEqual([false, false, false]);
  expect(placeGoals.map((goal, index) => goal.done(places[index]!))).toEqual([true, true, true]);
});

test("the goals of the undo lab start open, and each has a way to it", () => {
  const save = (step: Step): Step => ({ ...step, history: markSaved(step.history) });
  const edited = execute(START_STEP, rotatePages(["1"], 90));
  const undone = undo(edited);
  const other = execute(undone, deletePages(undone.content, ["4"]));
  const done = (before: Step, after: Step) => undoGoals.map((goal) => goal.done(before, after));
  expect(done(START_STEP, START_STEP)).toEqual([false, false, false]);
  expect(done(START_STEP, edited)).toEqual([false, false, false]);
  expect(done(undone, redo(undone))).toEqual([false, false, false]);
  expect(done(save(edited), undo(save(edited)))).toEqual([true, false, false]);
  expect(done(undone, other)).toEqual([false, true, false]);
  const lost = undo(save(edited));
  expect(done(lost, execute(lost, rotatePages(["2"], 90)))).toEqual([false, true, true]);
});

test("the last line of the sample behaves as the page says", () => {
  /** @param look What to change. @returns How many boxes the app finds. */
  const boxes = (look: Partial<LastLine>) => detectTextBlocks(paragraph({ ...PLAIN, ...look })).length;
  for (const look of [{}, { font: true }, { bold: true }, { color: true }, { sentence: true }])
    expect(boxes(look)).toBe(1);
  expect(boxes({ font: true, sentence: true })).toBe(1);
  expect(boxes({ color: true, sentence: true })).toBe(1);
  for (const look of [
    { font: true, bold: true },
    { font: true, color: true },
    { bold: true, sentence: true },
  ]) {
    expect(boxes(look)).toBe(2);
  }
  expect(joinGoals.map((goal) => goal.done(PLAIN))).toEqual([false, false, false]);
  for (const look of [{ distance: 1.6 }, { edge: 1 }, { size: 1.3 }]) {
    expect(joinGoals[0]!.done({ ...PLAIN, ...look })).toBe(true);
  }
  expect(joinGoals[1]!.done({ ...PLAIN, bold: true, color: true })).toBe(true);
  expect(joinGoals[2]!.done({ ...PLAIN, font: true, sentence: true })).toBe(true);
});
