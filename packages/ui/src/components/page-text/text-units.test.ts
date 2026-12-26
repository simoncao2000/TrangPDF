import { expect, it } from "bun:test";
import type { PageTextObject } from "@pdf-editor/core";
import { changedIds, joinUnits, type TextUnit } from "./text-units";

const PAGE = { x: 0, y: 0, width: 612, height: 792 };

/** @param id The line's id. @param text What it says. @param y Its bottom edge. @returns A line on its own. */
function unit(id: string, text: string, y: number): TextUnit {
  const color = { r: 0, g: 0, b: 0 };
  const run = { text, fontSize: 10, bold: false, italic: false, underline: false, color };
  const line: PageTextObject = {
    id,
    text,
    bounds: { x: 72, y, width: text.length * 5, height: 10 },
    fontSize: 10,
    color,
    style: { family: "sans", bold: false, italic: false },
    runs: [run],
  };
  return { id, members: [line], bounds: line.bounds, text };
}

const [one, two] = [unit("a", "One", 700), unit("b", "Two", 660)];
const objects = [...one.members, ...two.members];

it("joins lines from top to bottom, and tells which of them an edit changed", () => {
  const { joined, members } = joinUnits([two, one], objects, PAGE)!;
  expect(members.map(({ id }) => id)).toEqual(["b", "a"]);
  const [first, second] = joined!.text.items;
  expect([first, second].map((item) => item!.runs[0]!.text)).toEqual(["One", "Two"]);
  expect(changedIds(joined!, joined!.text)).toEqual([]);
  const edited = { ...second!, runs: [{ ...second!.runs[0]!, text: "Two more" }] };
  expect(changedIds(joined!, { ...joined!.text, items: [first!, edited] })).toEqual(["b"]);
  expect(changedIds(joined!, { ...joined!.text, items: [second!] })).toEqual(["a"]);
});

it("does not join a line that only the line writer can write", () => {
  const [line] = two.members;
  expect(joinUnits([one, { ...two, members: [{ ...line, lineWriterOnly: true }] }], objects, PAGE)).toBeUndefined();
});
