import { expect, it } from "bun:test";
import type { TextRun } from "../page-text/page-text";
import { BlockFaces } from "./block-faces";

const run = (text: string): TextRun => ({
  text,
  fontFamily: "Courier",
  fontSize: 12,
  color: { r: 0, g: 0, b: 0 },
  bold: false,
  italic: false,
  underline: false,
});

it("a piece of a known word is written in that word's face", () => {
  const faces = new BlockFaces();
  faces.add(
    run("Extraordinarily"),
    { ...run("Extraordinarily"), fontFamily: "Times" },
    { spaced: true, fallback: false },
  );
  expect(faces.resolve(run("Extra"))?.fontFamily).toBe("Times");
  expect(faces.resolve(run("Zebra"))).toBeNull();
});
