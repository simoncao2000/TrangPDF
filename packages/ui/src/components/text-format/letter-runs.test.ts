import type { TextRun } from "@pdf-editor/core";
import { describe, expect, it } from "bun:test";
import { letterRuns } from "./letter-runs";

/** @param text The run's text. @returns A run in a plain style. */
function run(text: string): TextRun {
  return {
    text,
    fontFamily: "Helvetica",
    fontSize: 12,
    color: { r: 0, g: 0, b: 0 },
    bold: false,
    italic: false,
    underline: false,
  };
}

/** @param runs Runs. @returns Their texts. */
function texts(runs: readonly TextRun[]): string[] {
  return runs.map(({ text }) => text);
}

describe("letterRuns", () => {
  const source = [run("  "), run(" one "), run("two "), run(" ")];

  it("offers the text from the first letter to the last", () => {
    const { runs } = letterRuns(source);
    expect(texts(runs)).toEqual(["one ", "two"]);
  });

  it("puts the file's blanks back around an edit", () => {
    const { restore } = letterRuns(source);
    expect(texts(restore([run("ones "), run("two!")]))).toEqual(["  ", " ones ", "two! ", " "]);
  });

  it("keeps no blanks when every letter is gone", () => {
    expect(letterRuns(source).restore([])).toEqual([]);
  });
});
