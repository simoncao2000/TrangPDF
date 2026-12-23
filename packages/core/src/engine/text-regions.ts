/** Geometry in a text object's writing direction, measured in PDF points. */
export interface TextFragment {
  readonly angle: number;
  readonly baseline: number;
  readonly start: number;
  readonly end: number;
  readonly em: number;
  readonly stretch: number;
  readonly text: string;
}

const BASELINE_SLOP = 0.75;
/** A wider gap than this many ems separates two texts. */
export const MAX_GAP_EM = 0.85;
const SPACE_GAP_EM = 0.2;

/**
 * Orders whole PDF objects by baseline and separates neighboring text regions.
 * @param fragments Projected object geometry and source Unicode.
 * @param separates Optional separator lookup for fragments that otherwise belong together.
 * @returns Regions in baseline order, with each region in reading order.
 */
export function detectTextRegions<T extends TextFragment>(
  fragments: readonly T[],
  separates?: (left: TextFragment, right: TextFragment) => boolean,
): T[][] {
  const sorted = [...fragments].sort((a, b) => a.angle - b.angle || a.baseline - b.baseline || a.start - b.start);
  const regions: T[][] = [];
  for (let first = 0; first < sorted.length;) {
    const seed = sorted[first]!;
    let end = first + 1;
    while (
      end < sorted.length &&
      sorted[end]!.angle === seed.angle &&
      sorted[end]!.baseline - seed.baseline <= BASELINE_SLOP
    )
      end++;

    const band = sorted.slice(first, end).sort((a, b) => a.start - b.start);
    let region: T[] = [];
    for (const fragment of band) {
      const previous = region.at(-1);
      if (!previous || !areNeighbors(previous, fragment) || separates?.(previous, fragment)) {
        region = [];
        regions.push(region);
      }
      region.push(fragment);
    }
    first = end;
  }
  return regions;
}

/**
 * Checks visual adjacency without joining overlapping objects or distant columns.
 * @param left The preceding object.
 * @param right The following object.
 * @returns Whether the objects belong to the same editable region.
 */
function areNeighbors(left: TextFragment, right: TextFragment): boolean {
  const em = Math.min(left.em, right.em);
  const gap = right.start - left.end;
  if (em <= 0 || Math.max(left.em, right.em) > 2 * em || right.start <= left.start + 0.01) return false;
  if (Math.max(left.stretch, right.stretch) > 1.12 * Math.min(left.stretch, right.stretch)) return false;
  if (gap < -0.18 * em || gap > MAX_GAP_EM * em) return false;
  return !(gap > SPACE_GAP_EM * em && /\p{L}\s*$/u.test(left.text) && /^\s*\p{Sc}/u.test(right.text));
}

/**
 * Supplies a space when the source objects encode a word break only through their placement.
 * @param left The preceding object.
 * @param right The following object, if any.
 * @returns Whether the logical run needs a trailing space.
 */
export function needsTextSpace(left: TextFragment, right: TextFragment | undefined): boolean {
  return Boolean(
    right &&
    left.angle === right.angle &&
    Math.abs(left.baseline - right.baseline) <= BASELINE_SLOP &&
    right.start - left.end > SPACE_GAP_EM * Math.min(left.em, right.em) &&
    !/\s$/u.test(left.text) &&
    !/^\s/u.test(right.text),
  );
}
