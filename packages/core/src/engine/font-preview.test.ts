import { beforeAll, expect, it } from "bun:test";
import { missingFontCharacter } from "../page-text/sfnt";
import { corpusFile, createTestEngine } from "../testing/fixtures";
import type { EngineClient } from "./engine-client";

let engine: EngineClient;

beforeAll(async () => {
  engine = await createTestEngine();
});

/**
 * Opens a corpus file's first page.
 * @param name The file name.
 * @returns The page address and its fonts.
 */
async function openFonts(name: string) {
  const { docId } = await engine.call("open", { source: { bytes: corpusFile(name) } }).promise;
  const at = { docId, pageIndex: 0 };
  return { at, fonts: await engine.call("getPageFonts", at).promise };
}

it("redraws fonts whose programs have no Unicode map, leaving out letters the subset dropped", async () => {
  const { at, fonts } = await openFonts("fonts-truetype-subset.pdf");
  expect(fonts).toHaveLength(6);
  for (const { preview } of fonts) {
    expect(missingFontCharacter(preview!, "Harbour ", true)).toBeUndefined();
    expect(missingFontCharacter(preview!, "é")).toBe("é");
  }
  const run = (await engine.call("getTextObjects", at).promise)[0]!.runs![0]!;
  const check = await engine.call("checkPageTextFont", { ...at, run: { ...run, text: "é" } }).promise;
  expect(check.missingCharacter).toBe("é");
});

it("uses a program that already maps its characters, and leaves out fonts the file does not embed", async () => {
  for (const name of ["fonts-embedded-tj.pdf", "fonts-standard14.pdf"]) {
    const { fonts } = await openFonts(name);
    expect(fonts.filter(({ preview }) => preview)).toEqual([]);
  }
});
