/**
 * Builds visual lines from the page's text fragments. A PDF text object is often only a piece of a line (LaTeX starts
 * a new one at every font switch), so fragments that share a baseline and sit close together are merged here before
 * any paragraph is looked for.
 */
import type { PageTextObject } from "./page-text";

/** Tolerances for building lines; distances are in ems (the larger font size of the fragments compared). */
interface LineMergeOptions {
  /** Fragments whose baselines differ by at most this many ems share a line. */
  readonly baselineTolerance: number;
  /** Fragments on one baseline merge when the gap between them is at most this many ems. */
  readonly mergeGap: number;
  /** A lone marker glyph merges with the text right of it across a gap of up to this many ems. */
  readonly markerGap: number;
}

const DEFAULT_LINE_MERGE_OPTIONS: LineMergeOptions = { baselineTolerance: 0.2, mergeGap: 1, markerGap: 3 };

/** Share of the font size between a baseline and the bottom of the bounds, when the baseline is unknown. */
const DESCENT_RATIO = 0.2;
/** A marker glyph, or a dash, star or number followed by a space, starts a list item. */
export const MARKER = /^\s*(?:[•◦▪‣∙·●○■□➢➤✓]|(?:[*–—-]|\d{1,3}[.)])(?=\s))/;
/** A fragment that is nothing but a marker. */
const LONE_MARKER = /^\s*(?:[•◦▪‣∙·●○■□➢➤✓*–—-]|\d{1,3}[.)])[\s\u200b]*$/;

interface VisualLine {
  readonly lineIds: readonly string[];
  readonly marker?: { readonly lineId: string };
}

/**
 * Finds the baseline of a fragment.
 * @param object The fragment.
 * @returns The baseline height in PDF space.
 */
export function baselineOf(object: PageTextObject): number {
  return object.runs?.[0]?.baseline?.y ?? object.bounds.y + DESCENT_RATIO * object.fontSize;
}

/**
 * Merges one baseline's fragments into lines, left to right.
 * @param row The fragments sharing a baseline.
 * @param options The tolerances.
 * @returns The fragments of each resulting line.
 */
function chainRow(row: readonly PageTextObject[], options: LineMergeOptions): PageTextObject[][] {
  const lines: PageTextObject[][] = [];
  let right = -Infinity;
  for (const fragment of [...row].sort((a, b) => a.bounds.x - b.bounds.x)) {
    const current = lines.at(-1);
    const em = Math.max(fragment.fontSize, current?.at(-1)?.fontSize ?? 0);
    const loneMarker = current?.length === 1 && LONE_MARKER.test(current[0]!.text);
    const reach = (loneMarker ? options.markerGap : options.mergeGap) * em;
    const wall = current?.at(-1)?.walls?.right;
    const walled = wall !== undefined && wall <= fragment.bounds.x;
    // A wrapped box that grew over other text stays apart from it, or their letters would read as one line.
    const covered = right - fragment.bounds.x > em / 2 && current?.at(-1)?.flow !== fragment.flow;
    if (current && !walled && !covered && fragment.bounds.x - right <= reach) {
      current.push(fragment);
      right = Math.max(right, fragment.bounds.x + fragment.bounds.width);
    } else {
      lines.push([fragment]);
      right = fragment.bounds.x + fragment.bounds.width;
    }
  }
  return lines;
}

/**
 * Splits upright fragments into rows that share a baseline.
 * @param fragments The upright fragments.
 * @param options The tolerances.
 * @returns The rows, highest first.
 */
function rowsOf(fragments: readonly PageTextObject[], options: LineMergeOptions): PageTextObject[][] {
  const sorted = [...fragments].sort((a, b) => baselineOf(b) - baselineOf(a));
  const rows: PageTextObject[][] = [];
  for (const fragment of sorted) {
    const row = rows.at(-1);
    const head = row?.[0];
    const em = Math.max(fragment.fontSize, head?.fontSize ?? 0);
    if (row && head && baselineOf(head) - baselineOf(fragment) <= options.baselineTolerance * em) row.push(fragment);
    else rows.push([fragment]);
  }
  return rows;
}

/**
 * Merges fragments into visual lines.
 * @param objects The page's text fragments.
 * @returns The fragments of each line, left to right; lines come highest first.
 */
export function mergeFragments(objects: readonly PageTextObject[]): PageTextObject[][] {
  return rowsOf(objects, DEFAULT_LINE_MERGE_OPTIONS).flatMap((row) => chainRow(row, DEFAULT_LINE_MERGE_OPTIONS));
}

/**
 * @param fragments One line's fragments, left to right.
 * @returns The id of the fragment holding its list marker, if it starts a list item.
 */
export function markerIdOf(fragments: readonly PageTextObject[]): string | undefined {
  const first = fragments[0];
  return first && MARKER.test(first.text) ? first.id : undefined;
}

/**
 * Builds layout rows from the selected text fragments.
 * @param objects The selected fragments.
 * @returns Rows in baseline order, each with its selected fragments and optional list marker.
 */
export function buildVisualLines(objects: readonly PageTextObject[]): VisualLine[] {
  return mergeFragments(objects).map((fragments) => {
    const marker = markerIdOf(fragments);
    return { lineIds: fragments.map(({ id }) => id), marker: marker === undefined ? undefined : { lineId: marker } };
  });
}
