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
 * Merges one paragraph's fragments on one baseline into lines, left to right.
 * @param row The fragments, all of one wrapped paragraph or all as the file drew them.
 * @param options The tolerances.
 * @returns The fragments of each resulting line.
 */
function chainRow(row: readonly PageTextObject[], options: LineMergeOptions): PageTextObject[][] {
  const lines: PageTextObject[][] = [];
  let right = -Infinity;
  for (const fragment of [...row].sort((a, b) => a.bounds.x - b.bounds.x)) {
    const current = lines.at(-1);
    if (current && reaches(current, right, fragment, options)) {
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
 * @param line The fragments of a line, left to right.
 * @param right Where the line ends.
 * @param next A fragment starting at or after the line's start.
 * @param options The tolerances.
 * @returns Whether the fragment belongs to the line: close enough to it, with no wall between them.
 */
function reaches(
  line: readonly PageTextObject[],
  right: number,
  next: PageTextObject,
  options: LineMergeOptions,
): boolean {
  const last = line.at(-1)!;
  const loneMarker = line.length === 1 && LONE_MARKER.test(last.text);
  const reach = (loneMarker ? options.markerGap : options.mergeGap) * Math.max(next.fontSize, last.fontSize);
  const wall = last.walls?.right;
  return !(wall !== undefined && wall <= next.bounds.x) && next.bounds.x - right <= reach;
}

/**
 * Reads one baseline's lines. Each wrapped paragraph is read by itself, so it never runs into the text beside it or
 * gets between the parts of another line. A bullet the file drew, which no other original text claims, may still be
 * the one of a paragraph that starts on this row.
 * @param row The fragments sharing a baseline.
 * @param options The tolerances.
 * @param begun The paragraphs that started on a higher row; this row's are added.
 * @returns The fragments of each line, left to right.
 */
function readRow(row: readonly PageTextObject[], options: LineMergeOptions, begun: Set<string>): PageTextObject[][] {
  const paragraphs = new Map<string | undefined, PageTextObject[]>();
  for (const fragment of row) {
    const paragraph = paragraphs.get(fragment.flow);
    if (paragraph) paragraph.push(fragment);
    else paragraphs.set(fragment.flow, [fragment]);
  }
  const originals = chainRow(paragraphs.get(undefined) ?? [], options);
  paragraphs.delete(undefined);
  const wrapped = [...paragraphs.values()].flatMap((members) => chainRow(members, options));
  const starts = wrapped.filter((line) => !begun.has(line[0]!.flow!)).sort((a, b) => a[0]!.bounds.x - b[0]!.bounds.x);
  for (const flow of paragraphs.keys()) begun.add(flow!);
  const rest = originals.filter((line) => {
    const [marker] = line;
    if (line.length > 1 || !LONE_MARKER.test(marker!.text)) return true;
    const owner = starts.find((start) => start[0]!.bounds.x >= marker!.bounds.x);
    if (!owner || !reaches(line, marker!.bounds.x + marker!.bounds.width, owner[0]!, options)) return true;
    owner.unshift(marker!);
    return false;
  });
  return [...rest, ...wrapped].sort((a, b) => a[0]!.bounds.x - b[0]!.bounds.x);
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
  const begun = new Set<string>();
  return rowsOf(objects, DEFAULT_LINE_MERGE_OPTIONS).flatMap((row) => readRow(row, DEFAULT_LINE_MERGE_OPTIONS, begun));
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
