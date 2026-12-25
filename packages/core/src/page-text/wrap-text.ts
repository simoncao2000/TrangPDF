/**
 * Greedy wrapping of styled runs. Widths come from callbacks, so wrapping is testable without PDFium; the engine
 * supplies the real font metrics.
 */
import { sameRunStyle, textRunFont, type TextRun } from "./page-text";

/** Measures text in a run's face, in PDF points along the baseline. */
export interface TextMetrics {
  /** @param run A run without spaces. @returns The run, cut wherever its letters are written in another face. */
  split(run: TextRun): readonly TextRun[];
  /** @param run A run without spaces, in one face. @returns Its advance, or null when no face can write it. */
  width(run: TextRun): number | null;
  /** @param run Blanks. @returns One space's advance; 0 when the face draws none. */
  space(run: TextRun): number;
  /** @param run A word or its blanks. @returns The run in the face it will be written in. */
  face(run: TextRun): TextRun;
}

/** Pieces of one or more styles with no blank between them, and the blanks after them. */
export interface Word {
  /** Each part is written in one face. */
  readonly parts: readonly { readonly run: TextRun; readonly width: number }[];
  readonly width: number;
  /** The advance of the blanks after the word. */
  readonly gap: number;
  /** The blanks themselves, in the style they were typed in; none when a line may only break here, at a hyphen. */
  readonly blanks: readonly TextRun[];
  /** The word goes on in the next one: it was cut to fit its box. */
  readonly continuesWord?: true;
}

const HYPHENATED_END = /\p{L}[-\u00ad]$/u;
/** Cuts text into words and blanks, and words after their hyphens. */
const WORD_CUTS = /(\s+)|(?<=\p{L}[-\u00ad])(?=\p{L})/u;

/**
 * Drops the geometry a run had on its original line, which no longer describes it once rewrapped.
 * @param run A run.
 * @returns The run without its original width, baseline and text start.
 */
export function withoutOrigin(run: TextRun): TextRun {
  const copy: { -readonly [K in keyof TextRun]: TextRun[K] } = { ...run };
  delete copy.originalWidth;
  delete copy.baseline;
  delete copy.textStart;
  return copy;
}

/**
 * @param runs Any runs.
 * @returns Their text.
 */
export function textOf(runs: readonly TextRun[]): string {
  return runs.map(({ text }) => text).join("");
}

/**
 * @param runs Any runs.
 * @returns A string equal for runs with the same text and look, however the text is split into runs.
 */
export function runsSignature(runs: readonly TextRun[]): string {
  const pieces: [string, string][] = [];
  for (const run of runs.filter(({ text }) => text)) {
    const { fontSize, letterSpacing = 0, bold, italic, underline, color } = run;
    const size = Math.round(fontSize * 20);
    const key = JSON.stringify([textRunFont(run), size, letterSpacing, bold, italic, underline, color]);
    const last = pieces.at(-1);
    if (last?.[1] === key) last[0] += run.text;
    else pieces.push([run.text, key]);
  }
  return JSON.stringify(pieces);
}

/**
 * Joins the runs of wrapped lines into one flow: a line break becomes a space, except after a hyphen that ends a
 * word, which joins the halves without one.
 * @param lines The runs of each line.
 * @param continued Whether each line ends midway through a word.
 * @returns The flow, and the character offset at which each line starts in it.
 */
export function joinLines(
  lines: readonly (readonly TextRun[])[],
  continued: readonly (true | undefined)[] = [],
): { runs: TextRun[]; starts: number[] } {
  const runs: TextRun[] = [];
  const starts: number[] = [];
  let length = 0;
  for (const [index, line] of lines.entries()) {
    const last = runs.at(-1);
    if (last && !continued[index - 1] && !/\s$/.test(last.text) && !HYPHENATED_END.test(last.text)) {
      runs[runs.length - 1] = { ...last, text: `${last.text} ` };
      length += 1;
    }
    starts.push(length);
    const filled = line.filter(({ text }) => text);
    runs.push(...filled);
    length += textOf(filled).length;
  }
  return { runs, starts };
}

/**
 * Cuts runs at a character offset.
 * @param runs The flow.
 * @param offset Where to cut.
 * @returns The runs before and after it.
 */
export function cutRuns(runs: readonly TextRun[], offset: number): [TextRun[], TextRun[]] {
  const before: TextRun[] = [];
  const after: TextRun[] = [];
  let at = 0;
  for (const run of runs) {
    const cut = Math.max(0, Math.min(run.text.length, offset - at));
    if (cut) before.push({ ...run, text: run.text.slice(0, cut) });
    if (cut < run.text.length) after.push({ ...run, text: run.text.slice(cut) });
    at += run.text.length;
  }
  return [before, after];
}

/**
 * Finds how much of two flows is the same, character by character including its look.
 * @param a One flow.
 * @param b The other.
 * @returns The number of leading characters they share.
 */
export function sharedStart(a: readonly TextRun[], b: readonly TextRun[]): number {
  let shared = 0;
  let [i, j, x, y] = [0, 0, 0, 0];
  while (i < a.length && j < b.length) {
    const left = a[i]!;
    const right = b[j]!;
    if (x >= left.text.length) [i, x] = [i + 1, 0];
    else if (y >= right.text.length) [j, y] = [j + 1, 0];
    else {
      if (left.text[x] !== right.text[y] || !looksAlike(left, right)) return shared;
      [x, y, shared] = [x + 1, y + 1, shared + 1];
    }
  }
  return shared;
}

/**
 * @param a A run.
 * @param b Another run.
 * @returns Whether both are drawn alike.
 */
function looksAlike(a: TextRun, b: TextRun): boolean {
  return a === b || runsSignature([{ ...a, text: "x" }]) === runsSignature([{ ...b, text: "x" }]);
}

/**
 * @param text Any text.
 * @returns Its words, cut where `wordsOf` cuts them.
 */
export function blockWords(text: string): string[] {
  return text.split(WORD_CUTS).filter((part) => part?.trim());
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * @param text Any text.
 * @returns Its letters, each with the marks that belong to it.
 */
export function lettersOf(text: string): string[] {
  return Array.from(segmenter.segment(text), ({ segment }) => segment);
}

/**
 * Splits runs into measured words, keeping the style of every piece.
 * @param runs The flow.
 * @param metrics The faces' widths.
 * @param blankWidth Tells how wide one blank of a run is.
 * @returns The words, or null when a face cannot write one of them. Blanks before the first word are dropped.
 */
export function wordsOf(
  runs: readonly TextRun[],
  metrics: TextMetrics,
  blankWidth: (blanks: TextRun) => number,
): Word[] | null {
  const words: { parts: { run: TextRun; width: number }[]; width: number; gap: number; blanks: TextRun[] }[] = [];
  for (const run of runs) {
    for (const text of run.text.split(WORD_CUTS).filter(Boolean)) {
      const piece = { ...withoutOrigin(run), text };
      const current = words.at(-1);
      if (/^\s/.test(text)) {
        if (!current) continue;
        current.gap += text.length * blankWidth(piece);
        current.blanks.push(piece);
        continue;
      }
      const parts: { run: TextRun; width: number }[] = [];
      for (const part of metrics.split(piece)) {
        const width = metrics.width(part);
        if (width === null) return null;
        parts.push({ run: part, width });
      }
      const width = parts.reduce((sum, part) => sum + part.width, 0);
      const before = current ? textOf(current.parts.map(({ run }) => run)) : "";
      const breaks = HYPHENATED_END.test(before) && /^\p{L}/u.test(text);
      if (current && !current.blanks.length && !breaks) {
        current.parts.push(...parts);
        current.width += width;
      } else words.push({ parts, width, gap: 0, blanks: [] });
    }
  }
  return words;
}

/**
 * Breaks words that cannot fit on an empty line at grapheme boundaries.
 * @param words The measured words.
 * @param width The available width.
 * @param metrics The faces' widths.
 * @returns Words and their continuations, or null if even one grapheme cannot fit.
 */
export function fitLongWords(words: readonly Word[], width: number, metrics: TextMetrics): Word[] | null {
  const fitted: Word[] = [];
  for (const word of words) {
    if (word.width <= width) {
      fitted.push(word);
      continue;
    }
    let parts: Word["parts"][number][] = [];
    let used = 0;
    for (const { run } of word.parts) {
      let started = false;
      for (const letter of lettersOf(run.text)) {
        const last = started ? parts.at(-1) : undefined;
        const piece = { ...run, text: (last?.run.text ?? "") + letter };
        const length = metrics.width(piece);
        if (length === null) return null;
        const total = used + length - (last?.width ?? 0);
        started = true;
        if (total <= width) {
          if (last) parts.pop();
          parts.push({ run: piece, width: length });
          used = total;
          continue;
        }
        if (parts.length) fitted.push({ parts, width: used, gap: 0, blanks: [], continuesWord: true });
        const next = { ...run, text: letter };
        const advance = last ? metrics.width(next) : length;
        if (advance === null || advance > width) return null;
        parts = [{ run: next, width: advance }];
        used = advance;
      }
    }
    fitted.push({ ...word, parts, width: used });
  }
  return fitted;
}

/**
 * Breaks words into lines at blanks. A word wider than a line sits alone and overflows: see `fitLongWords`.
 * @param words The words.
 * @param firstWidth The width of the first line.
 * @param restWidth The width of every later line.
 * @param squeeze How much narrower each blank may get.
 * @returns The words of each line.
 */
export function wrapWords(words: readonly Word[], firstWidth: number, restWidth: number, squeeze = 0): Word[][] {
  const lines: Word[][] = [];
  let used = 0;
  for (const word of words) {
    const current = lines.at(-1);
    const last = current?.at(-1);
    const limit = lines.length === 1 ? firstWidth : restWidth;
    const next = last ? used + last.gap - squeeze * textOf(last.blanks).length + word.width : 0;
    if (current && !last!.continuesWord && next <= limit) {
      used = next;
      current.push(word);
    } else {
      lines.push([word]);
      used = word.width;
    }
  }
  return lines;
}

/**
 * @param runs Neighbouring runs.
 * @returns The same text with same-style neighbours merged.
 */
export function mergeRuns(runs: readonly TextRun[]): TextRun[] {
  const merged: TextRun[] = [];
  for (const run of runs) {
    const last = merged.at(-1);
    if (last && sameRunStyle(last, run)) merged[merged.length - 1] = { ...last, text: last.text + run.text };
    else merged.push(run);
  }
  return merged;
}
