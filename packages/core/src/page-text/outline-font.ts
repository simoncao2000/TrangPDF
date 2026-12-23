/**
 * Builds an OpenType font from glyph outlines, so a browser can show text in a document font whose
 * own program it refuses: Type 1, bare CFF, or TrueType without a Unicode character map.
 */

/** One drawing step in font units, with absolute coordinates: move, line, or cubic curve. */
export interface OutlineStep {
  readonly type: "M" | "L" | "C";
  readonly points: readonly number[];
}

/** One character's glyph, in font units. */
export interface OutlineGlyph {
  readonly code: number;
  readonly width: number;
  readonly steps: readonly OutlineStep[];
}

/** The font's vertical extents above and below the baseline, both positive, in font units. */
export interface OutlineExtents {
  readonly ascent: number;
  readonly descent: number;
}

/** Font units per em. */
export const OUTLINE_EM = 1000;
const FAMILY = "DocumentFont";
/** CFF string ids below this one name the standard strings. */
const FIRST_CUSTOM_STRING = 391;
/** Type 2 charstring operators. */
const OPERATORS = { M: 21, L: 5, C: 8 } as const;
const END_CHAR = 14;

/** @param value A number. @returns It as a big-endian 16-bit integer. */
const u16 = (value: number): number[] => [(value >> 8) & 255, value & 255];
/** @param value A number. @returns It as a big-endian 32-bit integer. */
const u32 = (value: number): number[] => [...u16(value >>> 16), ...u16(value)];
/** @param values Numbers. @returns They as big-endian 16-bit integers. */
const u16s = (...values: number[]): number[] => values.flatMap(u16);
/** @param text ASCII text. @returns Its bytes. */
const ascii = (text: string): number[] => Array.from(text, (char) => char.charCodeAt(0));
/** @param value An integer. @returns It as a 16-bit charstring operand. */
const operand = (value: number): number[] => [28, ...u16(value)];
/** @param value An integer. @returns It as a dictionary operand of a fixed size. */
const dictOffset = (value: number): number[] => [29, ...u32(value)];

/**
 * Writes a CFF INDEX.
 * @param items The items' bytes.
 * @returns The index bytes.
 */
function cffIndex(items: readonly (readonly number[])[]): number[] {
  let offset = 1;
  const offsets = [offset, ...items.map((item) => (offset += item.length))];
  return [...u16(items.length), 4, ...offsets.flatMap(u32), ...items.flat()];
}

/**
 * Writes a glyph's outline as a Type 2 charstring.
 * @param glyph The glyph.
 * @returns The charstring bytes.
 */
function charstring(glyph: Omit<OutlineGlyph, "code">): number[] {
  const bytes = operand(Math.round(glyph.width));
  let [x, y] = [0, 0];
  for (const { type, points } of glyph.steps) {
    for (let at = 0; at < points.length; at += 2) {
      const [nextX, nextY] = [Math.round(points[at]!), Math.round(points[at + 1]!)];
      bytes.push(...operand(nextX - x), ...operand(nextY - y));
      [x, y] = [nextX, nextY];
    }
    bytes.push(OPERATORS[type]);
  }
  return [...bytes, END_CHAR];
}

/**
 * Writes the CFF table.
 * @param glyphs Every glyph, starting with the one for missing characters.
 * @returns The table bytes.
 */
function cffTable(glyphs: readonly Omit<OutlineGlyph, "code">[]): number[] {
  const start = [1, 0, 4, 4, ...cffIndex([ascii(FAMILY)])];
  const names = [...cffIndex(glyphs.slice(1).map((_, index) => ascii(`g${index + 1}`))), ...cffIndex([])];
  const charset = [2, ...u16s(FIRST_CUSTOM_STRING, glyphs.length - 2)];
  const charstrings = cffIndex(glyphs.map(charstring));
  const privateDict = [...operand(0), 20];
  /** @param at Where the data after the names starts. @returns The top dictionary's index. */
  const topDict = (at: number): number[] => {
    const outlines = at + charset.length;
    const hints = [...dictOffset(privateDict.length), ...dictOffset(outlines + charstrings.length), 18];
    return cffIndex([[...dictOffset(at), 15, ...dictOffset(outlines), 17, ...hints]]);
  };
  const at = start.length + topDict(0).length + names.length;
  return [...start, ...topDict(at), ...names, ...charset, ...charstrings, ...privateDict];
}

/**
 * Writes the character map.
 * @param codes The Unicode codepoints of glyphs 1 and up, ascending.
 * @returns The table bytes.
 */
function cmapTable(codes: readonly number[]): number[] {
  const groups = codes.flatMap((code, index) => [...u32(code), ...u32(code), ...u32(index + 1)]);
  const map = [...u16s(12, 0), ...u32(16 + groups.length), ...u32(0), ...u32(codes.length), ...groups];
  return [...u16s(0, 1, 3, 10), ...u32(12), ...map];
}

/**
 * Writes the family, style, full and PostScript names.
 * @returns The table bytes.
 */
function nameTable(): number[] {
  const text = Array.from(FAMILY).flatMap((char) => u16(char.charCodeAt(0)));
  const ids = [1, 2, 4, 6];
  return [
    ...u16s(0, ids.length, 6 + 12 * ids.length),
    ...ids.flatMap((id) => u16s(3, 1, 0x409, id, text.length, 0)),
    ...text,
  ];
}

/**
 * Builds a font a browser can load from the outlines of a document font.
 * @param glyphs The characters the font draws, each once.
 * @param extents The font's ascent and descent.
 * @returns The OpenType font, or undefined when there is nothing to draw.
 */
export function outlineFont(glyphs: readonly OutlineGlyph[], extents: OutlineExtents): ArrayBuffer | undefined {
  if (!glyphs.length) return;
  const sorted = [...glyphs].sort((a, b) => a.code - b.code);
  const all = [{ width: OUTLINE_EM / 2, steps: [] }, ...sorted];
  const [ascent, descent] = [Math.round(extents.ascent), Math.round(extents.descent)];
  const widest = Math.round(Math.max(...all.map(({ width }) => width)));
  const xs = all.flatMap(({ steps }) => steps.flatMap(({ points }) => points.filter((_, at) => at % 2 === 0)));
  const [left, right] = xs.reduce(([min, max], x) => [Math.min(min!, x), Math.max(max!, x)], [0, 0]).map(Math.round);
  const box = [left!, -descent, right!, ascent];
  const [first, last] = [sorted[0]!, sorted.at(-1)!].map(({ code }) => Math.min(code, 0xffff));
  const tables: [string, number[]][] = [
    ["CFF ", cffTable(all)],
    [
      "OS/2",
      [
        ...u16s(4, OUTLINE_EM / 2, 400, 5, 0, 650, 600, 0, 75, 650, 600, 0, 350, 50, 250, 0),
        ...new Array<number>(10 + 16).fill(0),
        ...ascii("NONE"),
        ...u16s(0x40, first!, last!, ascent, -descent, 0, ascent, descent),
        ...u32(0),
        ...u32(0),
        ...u16s(500, 700, 0, 32, 1),
      ],
    ],
    ["cmap", cmapTable(sorted.map(({ code }) => code))],
    [
      "head",
      [
        ...[...u32(0x10000), ...u32(0x10000), ...u32(0), ...u32(0x5f0f3cf5), ...u16s(3, OUTLINE_EM)],
        ...[...new Array<number>(16).fill(0), ...u16s(...box, 0, 8, 2, 0, 0)],
      ],
    ],
    ["hhea", [...u32(0x10000), ...u16s(ascent, -descent, 0, widest, 0, 0, right!, 1, 0, 0, 0, 0, 0, 0, 0, all.length)]],
    ["hmtx", all.flatMap(({ width }) => u16s(Math.round(width), 0))],
    ["maxp", [...u32(0x5000), ...u16(all.length)]],
    ["name", nameTable()],
    ["post", [...u32(0x30000), ...new Array<number>(28).fill(0)]],
  ];
  const directory = [...ascii("OTTO"), ...u16s(tables.length, 128, 3, tables.length * 16 - 128)];
  let offset = 12 + tables.length * 16;
  const body: number[] = [];
  for (const [tag, bytes] of tables) {
    directory.push(...ascii(tag), ...u32(0), ...u32(offset), ...u32(bytes.length));
    const padded = Math.ceil(bytes.length / 4) * 4;
    for (let at = 0; at < padded; at++) body.push(bytes[at] ?? 0);
    offset += padded;
  }
  return Uint8Array.from([...directory, ...body]).buffer;
}
