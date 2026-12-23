import { expect, it } from "bun:test";
import { outlineFont, type OutlineGlyph } from "./outline-font";
import { fontTable, missingFontCharacter, validFontBytes } from "./sfnt";

const bar = (code: number, width: number): OutlineGlyph => ({
  code,
  width,
  steps: [
    { type: "M", points: [50, 0] },
    { type: "L", points: [50, 700] },
    { type: "C", points: [60, 710, 70, 710, 80, 700] },
    { type: "L", points: [80, -20] },
  ],
});

it("builds a font with a Unicode map, advances and extents", () => {
  const font = outlineFont([bar(0x1ec7, 480), bar(0x41, 750), bar(0x1f600, 900)], { ascent: 694, descent: 194 })!;
  expect(validFontBytes(font)).toBe(true);
  expect(missingFontCharacter(font, "Aệ😀", true)).toBeUndefined();
  expect(missingFontCharacter(font, "B")).toBe("B");
  const widths = fontTable(font, "hmtx")!;
  expect([4, 8, 12].map((at) => widths.getUint16(at))).toEqual([750, 480, 900]);
  const metrics = fontTable(font, "hhea")!;
  expect([metrics.getInt16(4), metrics.getInt16(6)]).toEqual([694, -194]);
});

it("returns nothing without glyphs", () => {
  expect(outlineFont([], { ascent: 700, descent: 200 })).toBeUndefined();
});
