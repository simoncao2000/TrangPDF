/** Tells how a line on the page is set: how far apart its letters are, and how wide its blanks. */
import { median } from "./median";

/** One letter of a line. A place or width that is not known is `NaN`, and then nothing beside it counts. */
export interface SetLetter {
  /** Equal for letters in the same face and size. */
  readonly style: string;
  /** The font size, in points. */
  readonly em: number;
  /** Where the pen stood along the line, in points. */
  readonly at: number;
  /** How far its font moves the pen, in points. */
  readonly width: number;
  /** How many blanks come after it, and how wide their font draws one, in points. */
  readonly blanks: number;
  readonly blankWidth: number;
}

/** How a line is set, where that is not how its fonts set it. */
export interface LineSpacing {
  /** By style, how much further apart its letters are, in ems. */
  readonly letters: ReadonlyMap<string, number>;
  /** How wide a blank between its words is, in ems. */
  readonly space?: number;
}

/** Letters this much (in ems) further apart or closer than their font sets them were spaced; less is rounding. */
const LEAST_SPACING_EM = 0.02;
/** The same for the blanks of a line, whose words must not drift over its whole length. */
export const SAME_SPACE_EM = 0.005;
/** Letters further apart than this many ems are not one word. */
const MOST_SPACING_EM = 1;
/** Spacing is the same between all letters; pairs that differ by more than this many ems were moved one by one. */
const EVEN_EM = 0.01;
/** This share of the pairs must be even; the rest may be kerned. */
const EVEN_SHARE = 0.6;
/** Fewer pairs than this do not tell spacing from kerning. */
const LEAST_PAIRS = 3;
/** Spacing is rounded to this fraction of an em, so that lines set alike read alike; few sizes end up halfway. */
const STEPS_PER_EM = 1024;
/** A blank is between these many ems wide; any other distance is not one. */
const [LEAST_SPACE_EM, MOST_SPACE_EM] = [0.05, 1.5];

/**
 * @param pairs How much further apart each two neighbouring letters are than their font sets them, in ems.
 * @returns The spacing they share, or 0.
 */
function sharedSpacing(pairs: readonly number[]): number {
  const usual = median(pairs) ?? 0;
  if (pairs.length < LEAST_PAIRS || Math.abs(usual) < LEAST_SPACING_EM) return 0;
  const even = pairs.filter((pair) => Math.abs(pair - usual) < EVEN_EM).length;
  return even >= EVEN_SHARE * pairs.length ? Math.round(usual * STEPS_PER_EM) / STEPS_PER_EM : 0;
}

/**
 * Compares where a line's letters are with where their fonts would put them.
 * @param line Its letters in reading order.
 * @returns How it is set.
 */
export function lineSpacing(line: readonly SetLetter[]): LineSpacing {
  const steps = line.slice(1).flatMap((next, index) => {
    const letter = line[index]!;
    const extra = (next.at - letter.at - letter.width) / letter.em;
    return Number.isFinite(extra) ? [{ letter, next, extra }] : [];
  });
  const pairs = steps.filter(({ letter, extra }) => !letter.blanks && Math.abs(extra) < MOST_SPACING_EM);
  const letters = new Map<string, number>();
  for (const style of new Set(pairs.map(({ letter }) => letter.style))) {
    const own = pairs.filter(({ letter, next }) => letter.style === style && next.style === style);
    const spacing = sharedSpacing(own.map(({ extra }) => extra));
    if (spacing) letters.set(style, spacing);
  }
  /** @param letter A letter. @returns How much further its style sets it from the next one, in ems. */
  const spacingOf = (letter: SetLetter) => letters.get(letter.style) ?? 0;
  const gaps = steps.flatMap(({ letter, extra }) => {
    const { em, blanks, blankWidth } = letter;
    if (!blanks) return [];
    const wide = (extra - spacingOf(letter)) / blanks;
    return [{ wide, off: wide - blankWidth / em - spacingOf(letter), blanks }];
  });
  if (!gaps.length) return { letters };
  // Letters that were moved one by one are written without that, and the blanks make up for it.
  const kerned = pairs.reduce((sum, { letter, extra }) => sum + extra - spacingOf(letter), 0);
  const each = kerned / gaps.reduce((sum, { blanks }) => sum + blanks, 0);
  const space = median(gaps.map(({ wide }) => wide))! + each;
  const usual = Math.abs(median(gaps.map(({ off }) => off))! + each) < SAME_SPACE_EM;
  return { letters, ...(!usual && space > LEAST_SPACE_EM && space < MOST_SPACE_EM && { space }) };
}
