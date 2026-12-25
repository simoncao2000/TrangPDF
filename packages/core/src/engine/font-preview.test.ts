import { samples } from "../testing/corpus-pages";
import { beforeAll, expect, it } from "bun:test";
import { missingFontCharacter } from "../page-text/sfnt";
import { corpusFile, createTestEngine } from "../testing/fixtures";
import type { EngineClient } from "./engine-client";

let engine: EngineClient;

beforeAll(async () => {
  engine = await createTestEngine();
});

/**
 * Opens the selected font page.
 * @param sample The source file and page.
 * @returns The page address and its fonts.
 */
async function openFonts(sample: { file: string; pageIndex: number }) {
  const { docId } = await engine.call("open", { source: { bytes: corpusFile(sample.file) } }).promise;
  const at = { docId, pageIndex: sample.pageIndex };
  return { at, fonts: await engine.call("getPageFonts", at).promise };
}

it("redraws fonts whose programs have no Unicode map, leaving out letters the subset dropped", async () => {
  const { at, fonts } = await openFonts(samples.trueType);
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
  for (const sample of [samples.embedded, samples.standard]) {
    const { fonts } = await openFonts(sample);
    expect(fonts.filter(({ preview }) => preview)).toEqual([]);
  }
});
