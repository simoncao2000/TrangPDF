/** A line's text without the blanks the file draws before and after it, which are not offered for editing. */
import type { TextRun } from "@pdf-editor/core";

export interface LetterRuns {
  /** The runs from the first letter to the last. */
  readonly runs: readonly TextRun[];
  /**
   * @param edited What became of the letters.
   * @returns The line with its blanks around them again, or `edited` when no letter is left.
   */
  restore(edited: readonly TextRun[]): readonly TextRun[];
}

/**
 * @param source The line's runs.
 * @returns Its letters, and how to put the blanks back around an edit of them.
 */
export function letterRuns(source: readonly TextRun[]): LetterRuns {
  const from = source.findIndex(({ text }) => text.trim());
  const to = source.findLastIndex(({ text }) => text.trim());
  if (from < 0) return { runs: source, restore: (edited) => edited };
  const head = source[from]!.text;
  const tail = source[to]!.text;
  const before = head.slice(0, head.length - head.trimStart().length);
  const after = tail.slice(tail.trimEnd().length);
  const runs = source.slice(from, to + 1);
  runs[0] = { ...runs[0]!, text: runs[0]!.text.trimStart() };
  runs[runs.length - 1] = { ...runs.at(-1)!, text: runs.at(-1)!.text.trimEnd() };
  return {
    runs,
    restore: (edited) => {
      if (!edited.some(({ text }) => text.trim())) return edited;
      const whole = [...edited];
      whole[0] = { ...whole[0]!, text: before + whole[0]!.text };
      whole[whole.length - 1] = { ...whole.at(-1)!, text: whole.at(-1)!.text + after };
      return [...source.slice(0, from), ...whole, ...source.slice(to + 1)];
    },
  };
}
