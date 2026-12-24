/**
 * Finds the blocks a reader sees: a wrapped paragraph, a list item, a heading, or a line on its own. Fragments are
 * merged into visual lines, then each line is weighed against the nearest line above it. Lines join only when the
 * evidence is clear: a wrong join can damage the layout, while a missed one only leaves two boxes.
 */
import type { PdfRect } from "@pdf-editor/shared";
import type { PageTextObject, TextRun } from "./page-text";
import { baselineOf, markerIdOf, mergeFragments } from "./text-lines-merge";

/** One visual line of a block. */
export interface TextBlockLine {
  /** The line's fragment ids, left to right. */
  readonly lineIds: readonly string[];
  readonly bounds: PdfRect;
  /** The fragment holding this line's list marker, when it starts a list item. */
  readonly marker?: { readonly lineId: string };
  /** True when the text ends here for good; false when it wraps into the next line. */
  readonly hardBreakAfter: boolean;
}

/** Consecutive lines that are framed and edited as one text. */
export interface TextBlock {
  /** Stable while the first fragment keeps its id. */
  readonly id: string;
  /** Every fragment, in reading order. */
  readonly lineIds: readonly string[];
  readonly bounds: PdfRect;
  readonly lines: readonly TextBlockLine[];
  /** The right edge of the text column, which may lie beyond the block's own lines. */
  readonly right: number;
}

/** The user's own grouping, which wins over the detector. Every entry names fragments by id. */
export interface BlockChoices {
  /** Fragments whose lines stand alone. */
  readonly apart: ReadonlySet<string>;
  /** Sets of fragments that form one block. */
  readonly joined: readonly (readonly string[])[];
}

/** Sizes further apart than this ratio never share a block. */
const SIZE_RATIO = 1.15;
/** Baselines closer than this many ems are one row; further than the second, unrelated. */
const MIN_PITCH_EM = 0.6;
const MAX_PITCH_EM = 2.4;
/** Two pitches this close (in ems) are the same. */
const PITCH_TOLERANCE_EM = 0.1;
/** Single to one-and-a-half line spacing, in ems. */
const USUAL_PITCH_EM = [0.9, 1.5] as const;
/** Edges this close (in ems) line up. */
const EDGE_TOLERANCE_EM = 0.35;
/** How far a paragraph's first line or a list item's text may be indented, in ems. */
const INDENT_EM = [0.35, 4] as const;
/** Cells hold fewer characters than this; a line of prose holds more. */
const CELL_LENGTH = 28;
/** Lines of a paragraph end this close (in ems) to its right edge, except the last. */
const RAGGED_EM = 1.5;
/** Text keeps this far (in points) from an edge it wraps before. */
const WALL_PADDING = 2;
/** Lines join from this score on. */
const JOIN_SCORE = 2;
/** Smaller text this close above or below a line is its superscript or subscript. */
const SCRIPT_RATIO = 0.85;

/** A visual line with what the weighing needs. */
interface Line {
  readonly fragments: readonly PageTextObject[];
  readonly text: string;
  readonly bounds: PdfRect;
  readonly left: number;
  readonly right: number;
  readonly baseline: number;
  readonly em: number;
  readonly markerId?: string;
  /** The face most of the line is set in. */
  readonly face: string;
  readonly bold: boolean;
  readonly color: string;
  /** The line opens with a bold label and goes on in regular type. */
  readonly labelled: boolean;
  /** Lines in other columns on the same baseline. */
  readonly mates: Line[];
  /** It carries superscripts or subscripts drawn off its baseline, which rewrapping would leave behind. */
  scripted: boolean;
  readonly rotated: boolean;
  /** The paragraph the editor wrapped this line from. */
  readonly flow?: string;
  /** The box this line is already known to belong to: the user's own group, or the paragraph it was wrapped from. */
  box?: string;
}

/** A block being built. */
interface Open {
  readonly lines: Line[];
  right: number;
  /** Whether more than one line reaches the right edge. */
  readonly shared: boolean;
  /** How far (in points) its first line sits below the line above it; Infinity when nothing is near. */
  readonly gapAbove: number;
  /** Whether lines joined it as a labelled entry, whose column is only known to be as wide as its own lines. */
  entry: boolean;
}

/**
 * @param boxes At least one box.
 * @returns The smallest box around them.
 */
function around(boxes: readonly PdfRect[]): PdfRect {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return {
    x,
    y,
    width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
  };
}

/**
 * @param fragment A fragment.
 * @returns Its runs, or a stand-in made from its overall style.
 */
function runsOf(fragment: PageTextObject): readonly Pick<TextRun, "text" | "bold" | "color" | "font" | "fontFamily">[] {
  if (fragment.runs?.length) return fragment.runs;
  return [{ text: fragment.text, bold: fragment.style.bold, color: fragment.color }];
}

/**
 * Finds the value most of the characters share.
 * @param runs The line's runs.
 * @param read Reads the value from a run.
 * @returns The commonest value.
 */
function commonest(runs: ReturnType<typeof runsOf>, read: (run: ReturnType<typeof runsOf>[number]) => string): string {
  const weights = new Map<string, number>();
  for (const run of runs) weights.set(read(run), (weights.get(read(run)) ?? 0) + run.text.trim().length);
  return [...weights].reduce((best, entry) => (entry[1] > best[1] ? entry : best), ["", -1] as const)[0];
}

/**
 * Whether a text is drawn at an angle: its runs' baselines climb, or its box is a tall sliver.
 * @param fragment A fragment.
 * @returns True for turned text.
 */
export function isRotated(fragment: PageTextObject): boolean {
  const { bounds, fontSize, runs = [], text } = fragment;
  const largest = Math.max(fontSize, ...runs.map((run) => run.fontSize));
  return text.trim().length > 2 && bounds.height > 1.8 * largest;
}

/**
 * Describes one visual line.
 * @param fragments Its fragments, left to right.
 * @returns The line.
 */
function toLine(fragments: readonly PageTextObject[]): Line {
  const bounds = around(fragments.map((fragment) => fragment.bounds));
  const runs = fragments.flatMap(runsOf);
  const markerId = markerIdOf(fragments);
  const inked = runs.filter(({ text }) => text.trim());
  const labelled = !!inked[0]?.bold && inked.some(({ bold }) => !bold);
  return {
    fragments,
    text: fragments.map(({ text }) => text.trim()).join(" "),
    bounds,
    left: bounds.x,
    right: bounds.x + bounds.width,
    baseline: baselineOf(fragments.reduce((a, b) => (b.text.length > a.text.length ? b : a))),
    em: Math.max(...fragments.map(({ fontSize }) => fontSize)),
    ...(markerId !== undefined && { markerId }),
    face: commonest(runs, fontName),
    bold: commonest(runs, (run) => String(run.bold)) === "true",
    color: commonest(runs, ({ color }) => `${color.r},${color.g},${color.b}`),
    labelled,
    mates: [],
    scripted: false,
    rotated: fragments.some(isRotated),
    flow: fragments.find(({ flow }) => flow)?.flow,
  };
}

/**
 * @param run A run.
 * @returns The name of its face without its slant, so an italic phrase does not look like another font.
 */
function fontName(run: Pick<TextRun, "font" | "fontFamily">): string {
  return run.font?.kind === "embedded"
    ? run.font.name.replace(/[-,]?(italic|oblique|it)\b/i, "")
    : (run.fontFamily ?? "");
}

/**
 * @param a A line.
 * @param b Another line.
 * @returns How much of the narrower line's width they share, from 0 to 1.
 */
function sharedWidth(a: Line, b: Line): number {
  const shared = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  return shared / Math.max(0.01, Math.min(a.right - a.left, b.right - b.left));
}

/**
 * Finds the known boxes that lie over other text: a line outside the box has its baseline between the box's first and
 * last, and they share width. Such a box was grown or dragged there, so it says nothing about how that text reads.
 * @param lines The lines, highest first.
 * @returns The lines of each such box, highest first.
 */
function boxesOverText(lines: readonly Line[]): Line[][] {
  const boxes = new Map<string, Line[]>();
  for (const line of lines) {
    if (line.box === undefined) continue;
    const members = boxes.get(line.box);
    if (members) members.push(line);
    else boxes.set(line.box, [line]);
  }
  return [...boxes.values()].filter((members) => {
    const bounds = around(members.map((line) => line.bounds));
    return lines.some((line) => {
      const slack = PITCH_TOLERANCE_EM * line.em;
      if (
        line.box === members[0]!.box ||
        Math.min(line.right, bounds.x + bounds.width) <= Math.max(line.left, bounds.x)
      )
        return false;
      return line.baseline <= members[0]!.baseline + slack && line.baseline >= members.at(-1)!.baseline - slack;
    });
  });
}

/**
 * Notes which lines sit side by side, and which carry scripts drawn off their baseline. A line whose box is known is
 * neither a script nor carries one: it may only sit close because a box grew.
 * @param lines The lines, highest first.
 * @returns The lines that are not themselves scripts.
 */
function relate(lines: readonly Line[]): Line[] {
  const scripts = new Set<Line>();
  for (const [index, a] of lines.entries()) {
    for (let next = index + 1; next < lines.length; next++) {
      const b = lines[next]!;
      const em = Math.max(a.em, b.em);
      const drop = a.baseline - b.baseline;
      if (drop > MIN_PITCH_EM * em) break;
      const [small, large] = a.em < b.em ? [a, b] : [b, a];
      const touching = small.left < large.right + em && small.right > large.left - em;
      const free = a.box === undefined && b.box === undefined;
      if (free && touching && small.em <= SCRIPT_RATIO * large.em) {
        scripts.add(small);
        large.scripted = true;
      } else if (drop <= PITCH_TOLERANCE_EM * em && a.flow === b.flow) {
        a.mates.push(b);
        b.mates.push(a);
      }
    }
  }
  return lines.filter((line) => !scripts.has(line));
}

/**
 * Whether two lines are rows of a table rather than prose: both have neighbours in matching columns, and short text.
 * @param a The upper line.
 * @param b The lower line.
 * @returns True for table cells.
 */
function areCells(a: Line, b: Line): boolean {
  if (Math.min(a.text.length, b.text.length) >= CELL_LENGTH) return false;
  const near = EDGE_TOLERANCE_EM * Math.max(a.em, b.em);
  return a.mates.some((left) =>
    b.mates.some((right) => Math.abs(left.left - right.left) <= near || Math.abs(left.right - right.right) <= near),
  );
}

/**
 * Whether the upper line was filled before the text went on: the lower line's first word would not have fitted.
 * @param a The upper line.
 * @param b The lower line.
 * @param right The right edge of the text column.
 * @returns True when the break was forced by the width.
 */
function wasFull(a: Line, b: Line, right: number): boolean {
  const word = b.text.split(/\s+/)[0]?.length ?? 0;
  const perCharacter = (b.right - b.left) / Math.max(1, b.text.length);
  return right - a.right < (word + 1) * perCharacter + 0.1 * a.em;
}

/**
 * @param a A line.
 * @param b Another line.
 * @returns Whether both are centred on the same axis.
 */
function sameCentre(a: Line, b: Line): boolean {
  return Math.abs(a.left + a.right - b.left - b.right) / 2 <= EDGE_TOLERANCE_EM * Math.max(a.em, b.em);
}

/** What is known around a pair of lines. */
interface Setting {
  /** The right edge of the text column. */
  readonly right: number;
  /** Whether more than one line reaches that edge. */
  readonly shared: boolean;
  /** The commonest line spacing on the page, in ems. */
  readonly pagePitch: number | undefined;
}

/**
 * Scores how the lower line's left edge fits the block.
 * @param lines The block so far.
 * @param b The candidate next line.
 * @returns A positive score when it lines up or hangs as expected.
 */
function edgeScore(lines: readonly Line[], b: Line): number {
  const a = lines.at(-1)!;
  const em = Math.max(a.em, b.em);
  const offset = b.left - a.left;
  if (a.markerId !== undefined) {
    if (offset > INDENT_EM[0] * em && offset <= INDENT_EM[1] * em) return 2;
    return Math.abs(offset) <= EDGE_TOLERANCE_EM * em ? 0 : -4;
  }
  if (Math.abs(offset) <= EDGE_TOLERANCE_EM * em) return 1;
  if (sameCentre(a, b)) return 1;
  const outdented = lines.length === 1 && -offset > INDENT_EM[0] * em && -offset <= INDENT_EM[1] * em;
  return outdented ? 0.5 : -4;
}

/**
 * Scores the distance between two lines against the block's own spacing, or the page's when it has none yet.
 * @param lines The block so far.
 * @param b The candidate next line.
 * @param pagePitch The page's usual spacing, in ems.
 * @returns A positive score for the expected spacing.
 */
function pitchScore(lines: readonly Line[], b: Line, pagePitch: number | undefined): number {
  const a = lines.at(-1)!;
  const em = Math.max(a.em, b.em);
  const pitch = (a.baseline - b.baseline) / em;
  if (pitch < MIN_PITCH_EM || pitch > MAX_PITCH_EM) return -Infinity;
  if (lines.length > 1) {
    const own = (lines[0]!.baseline - a.baseline) / (lines.length - 1) / em;
    if (Math.abs(pitch - own) <= PITCH_TOLERANCE_EM) return 1.5;
    return pitch > own ? -4 : -2;
  }
  if (pagePitch !== undefined && Math.abs(pitch - pagePitch) <= PITCH_TOLERANCE_EM) return 1;
  if (pagePitch !== undefined && pitch > pagePitch + PITCH_TOLERANCE_EM) return pitch > USUAL_PITCH_EM[1] ? -3 : -1;
  return pitch >= USUAL_PITCH_EM[0] && pitch <= USUAL_PITCH_EM[1] ? 0.5 : -1;
}

/**
 * Whether nothing rules out that two lines are one text: neither is turned or carries scripts, the lower one starts
 * nothing new, their sizes match and no rule separates them.
 * @param a The upper line.
 * @param b The lower line.
 * @returns True when they may be weighed.
 */
function mayJoin(a: Line, b: Line): boolean {
  if (a.rotated || b.rotated || a.scripted || b.scripted) return false;
  // Text the editor wrapped is a whole paragraph: what was never tied to it stays outside.
  if (!a.flow !== !b.flow) return false;
  if (b.markerId !== undefined || b.labelled) return false;
  if (Math.max(a.em, b.em) / Math.min(a.em, b.em) > SIZE_RATIO) return false;
  return Math.max(...a.fragments.map(({ walls }) => walls?.below ?? -Infinity)) <= b.baseline;
}

/**
 * Whether a line continues an entry that opens with a bold label ("Languages: English, ..."). Beside another column
 * such an entry looks like table cells, so the text itself must run on, and the line must sit closer to its entry than
 * the entry sits to the text above, which evenly spaced rows do not.
 * @param open The block so far.
 * @param b The candidate next line.
 * @returns True for the wrapped rest of a long labelled entry.
 */
function continuesEntry({ lines, gapAbove }: Open, b: Line): boolean {
  const first = lines[0]!;
  const a = lines.at(-1)!;
  const pitch = a.baseline - b.baseline;
  if (!first.labelled || first.text.length < CELL_LENGTH || !mayJoin(a, b)) return false;
  if (pitch > USUAL_PITCH_EM[1] * b.em || gapAbove - pitch <= PITCH_TOLERANCE_EM * b.em) return false;
  if (Math.abs(a.left - b.left) > EDGE_TOLERANCE_EM * b.em) return false;
  // A long label can outweigh the text after it, so the line is matched with the entry's regular text.
  const regular = a.fragments.flatMap(runsOf).some((run) => !run.bold && fontName(run) === b.face);
  if (!regular || b.bold || a.color !== b.color) return false;
  return /,$/.test(a.text) || /^[\p{Ll}(]/u.test(b.text);
}

/**
 * Weighs whether a line continues a block.
 * @param lines The block so far.
 * @param b The candidate next line.
 * @param setting What surrounds them.
 * @returns The score; {@link JOIN_SCORE} and above joins.
 */
function continuation(lines: readonly Line[], b: Line, setting: Setting): number {
  const a = lines.at(-1)!;
  if (!mayJoin(a, b) || areCells(a, b)) return -Infinity;
  let score = pitchScore(lines, b, setting.pagePitch) + edgeScore(lines, b);
  score += a.face === b.face ? 0.5 : -1.5;
  // A bold label is the start of its own regular text, so only the line's main weight counts.
  if (a.bold !== b.bold) score -= 3;
  if (a.color !== b.color) score -= 1.5;
  if (/\p{L}[-­]$/u.test(a.text)) score += 2;
  if (/^\p{Ll}/u.test(b.text)) score += 1;
  score += wasFull(a, b, setting.right) ? 1 : -3;
  // The longer of two separate lines looks full too, so an edge only it reaches proves nothing.
  if (!setting.shared && !/^\p{Ll}/u.test(b.text)) score -= 2;
  if (/[.!?:]$/.test(a.text) && !wasFull(a, b, a.right + a.em)) score -= 0.5;
  // Stacked short lines (an address, a menu, a list without bullets) line up like a paragraph but read as items.
  if (Math.max(a.text.length, b.text.length) < CELL_LENGTH && !/^\p{Ll}/u.test(b.text)) score -= 2.5;
  return score;
}

/**
 * Finds the page's usual line spacing from lines that share a left edge.
 * @param lines The lines, highest first.
 * @returns The commonest pitch in ems, or undefined for too little text.
 */
function usualPitch(lines: readonly Line[]): number | undefined {
  const counts = new Map<number, number>();
  for (const [index, b] of lines.entries()) {
    const a = nearestAbove(lines, index);
    // A wrapped box repeats its own spacing, which says nothing about the page's.
    if (!a || a.flow || b.flow || Math.abs(a.left - b.left) > EDGE_TOLERANCE_EM * b.em || a.em !== b.em) continue;
    const pitch = Math.round((20 * (a.baseline - b.baseline)) / b.em) / 20;
    if (pitch >= USUAL_PITCH_EM[0] && pitch <= MAX_PITCH_EM) counts.set(pitch, (counts.get(pitch) ?? 0) + 1);
  }
  const [best] = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  return best && best[1] > 1 ? best[0] : undefined;
}

/**
 * Finds the line right above another in its column.
 * @param lines The lines, highest first.
 * @param index The lower line's place.
 * @returns The nearest higher line that overlaps it sideways, within reach of a paragraph.
 */
function nearestAbove(lines: readonly Line[], index: number): Line | undefined {
  const b = lines[index]!;
  for (let above = index - 1; above >= 0; above--) {
    const a = lines[above]!;
    const drop = a.baseline - b.baseline;
    if (drop > MAX_PITCH_EM * Math.max(a.em, b.em)) return undefined;
    if (drop >= MIN_PITCH_EM * b.em && sharedWidth(a, b) > 0.1) return a;
  }
  return undefined;
}

/**
 * Finds how far right the text around a line reaches: the furthest right edge of nearby lines that start with it.
 * @param lines The lines, highest first.
 * @param index The line's place.
 * @returns The column's right edge, and whether more than one line shows it.
 */
function columnEdge(lines: readonly Line[], index: number): { readonly right: number; readonly shared: boolean } {
  const line = lines[index]!;
  const reach = 12 * line.em;
  const near = [line];
  for (const step of [-1, 1]) {
    for (let at = index + step; at >= 0 && at < lines.length; at += step) {
      const other = lines[at]!;
      if (Math.abs(other.baseline - line.baseline) > reach) break;
      // Only the very next line may start elsewhere, for an indent: a text further off says nothing about this one.
      const next = Math.abs(other.baseline - line.baseline) <= USUAL_PITCH_EM[1] * line.em;
      const starts = Math.abs(other.left - line.left) <= (next ? INDENT_EM[1] : EDGE_TOLERANCE_EM) * line.em;
      // Nor does a box the editor wrote: how far it reaches is the user's doing.
      const written = other.flow !== undefined && other.flow !== line.flow;
      if (starts && !written && Math.abs(other.em - line.em) < 0.15 * line.em) near.push(other);
    }
  }
  const widest = near.reduce((a, b) => (b.right > a.right ? b : a));
  const full = near.filter((other) => {
    // Centred lines fall short on both sides.
    const sides = sameCentre(other, widest) ? 2 : 1;
    return sides * (widest.right - other.right) <= RAGGED_EM * line.em;
  });
  return { right: widest.right, shared: full.length > 1 };
}

/**
 * @param line A line of a block.
 * @param next The next one, if any.
 * @param right The right edge of the column.
 * @returns Whether the text ends for good at the line's end rather than wrapping.
 */
function breaksAfter(line: Line, next: Line | undefined, right: number): boolean {
  if (!next || next.markerId !== undefined) return true;
  // Lines the editor wrapped say themselves whether they are one paragraph.
  if (line.flow || next.flow) return line.flow !== next.flow;
  return !wasFull(line, next, right);
}

/**
 * Builds the public record of a block.
 * @param open Its lines, top to bottom, and column edge.
 * @returns The block.
 */
function toBlock({ lines, right }: Open): TextBlock {
  const walls = lines.flatMap(({ fragments }) => fragments.at(-1)!.walls?.right ?? []);
  const bounds = around(lines.map((line) => line.bounds));
  return {
    id: `block:${lines[0]!.fragments[0]!.id}`,
    lineIds: lines.flatMap(({ fragments }) => fragments.map(({ id }) => id)),
    bounds,
    right: Math.max(bounds.x + bounds.width, Math.min(right, ...walls.map((wall) => wall - WALL_PADDING))),
    lines: lines.map((line, index) => ({
      lineIds: line.fragments.map(({ id }) => id),
      bounds: line.bounds,
      hardBreakAfter: breaksAfter(line, lines[index + 1], right),
      ...(line.markerId !== undefined && !line.scripted && !line.rotated && { marker: { lineId: line.markerId } }),
    })),
  };
}

/**
 * Groups a page's text into blocks. Every fragment ends up in exactly one.
 * @param objects The page's text fragments.
 * @param choices The user's own joins and splits.
 * @returns The blocks, highest first.
 */
export function detectTextBlocks(objects: readonly PageTextObject[], choices?: BlockChoices): TextBlock[] {
  const groups = new Map<string, number>();
  for (const [index, ids] of (choices?.joined ?? []).entries()) for (const id of ids) groups.set(id, index);
  // A block dragged over another keeps its own lines, so rows are only looked for within a group.
  const parts = new Map<number | undefined, PageTextObject[]>();
  for (const object of objects) {
    const group = groups.get(object.id);
    const part = parts.get(group);
    if (part) part.push(object);
    else parts.set(group, [object]);
  }
  const lines = [...parts.values()]
    .flatMap((members) => mergeFragments(members).map(toLine))
    .sort((a, b) => b.baseline - a.baseline);
  for (const line of lines) {
    const ids = line.fragments.map(({ id }) => id);
    const group = ids.map((id) => groups.get(id)).find((value) => value !== undefined);
    const alone = ids.find((id) => choices?.apart.has(id));
    line.box = group !== undefined ? `group:${group}` : alone !== undefined ? `apart:${alone}` : line.flow;
  }
  const over = boxesOverText(lines);
  const settled = new Set(over.flat());
  const body = relate(lines.filter((line) => !settled.has(line)));
  const pagePitch = usualPitch(body);
  const joined = new Map<number, Open>();
  const openOf = new Map<Line, Open>();
  const all: Open[] = [];
  const flows = new Map<string, Open>();
  for (const [index, line] of body.entries()) {
    const edge = columnEdge(body, index);
    const nearest = nearestAbove(body, index);
    const gapAbove = nearest ? nearest.baseline - line.baseline : Infinity;
    /** @returns A new block that starts with this line. */
    const start = () => {
      const open: Open = { lines: [line], ...edge, gapAbove, entry: false };
      all.push(open);
      return open;
    };
    const group = line.fragments.map(({ id }) => groups.get(id)).find((value) => value !== undefined);
    const above = group === undefined ? nearest : undefined;
    const candidate = above && openOf.get(above);
    const apart = [line, above].some((side) => side?.fragments.some(({ id }) => choices?.apart.has(id)));
    const near = candidate?.lines.at(-1) === above && !apart ? candidate : undefined;
    const target = group === undefined ? near : joined.get(group);
    // A line of a flow already placed goes with it, however short the lines are.
    const chosen = group !== undefined || line.fragments.some(({ id }) => choices?.apart.has(id));
    const flowing = chosen || !line.flow ? undefined : flows.get(line.flow);
    const prose =
      !!target &&
      continuation(target.lines, line, { right: target.right, shared: target.shared, pagePitch }) >= JOIN_SCORE;
    const entry = !!target && !prose && continuesEntry(target, line);
    const existing = flowing ?? (group !== undefined || prose || entry ? target : undefined);
    const open = existing ?? start();
    if (existing) {
      existing.lines.push(line);
      existing.entry ||= entry;
      existing.right = existing.entry
        ? Math.max(...existing.lines.map(({ right }) => right))
        : Math.max(existing.right, edge.right);
    }
    if (line.flow && !chosen) flows.set(line.flow, open);
    if (group === undefined) openOf.set(line, open);
    else joined.set(group, open);
  }
  const read = new Set(body);
  const scripts = lines.filter((line) => !read.has(line) && !settled.has(line)).map((line) => [line]);
  const unread = [...over, ...scripts].map((members): Open => ({
    lines: members,
    right: Math.max(...members.map(({ right }) => right)),
    shared: false,
    gapAbove: Infinity,
    entry: false,
  }));
  return [...all, ...unread]
    .map(toBlock)
    .sort((a, b) => b.bounds.y + b.bounds.height - a.bounds.y - a.bounds.height || a.bounds.x - b.bounds.x);
}
