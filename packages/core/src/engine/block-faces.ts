/** The faces chosen for the words of a block that is about to be written. */
import { textRunFont, type TextRun } from "../page-text/page-text";

/** What a run is written with. */
type Face = Pick<TextRun, "font" | "fontFamily">;

/**
 * Identifies the face and size a width depends on.
 * @param run A run.
 * @returns A key equal for runs that measure alike.
 */
export function faceKey(run: TextRun): string {
  return JSON.stringify([textRunFont(run), run.fontSize, run.bold, run.italic]);
}

/** Remembers each word's face, and for each style the face that draws its blanks. */
export class BlockFaces {
  private readonly words = new Map<string, Face>();
  private readonly blanks = new Map<string, { face: Face; letter: string; spaced: boolean; fallback: boolean }>();

  /**
   * @param word A word.
   * @returns Whether its face is known.
   */
  has(word: TextRun): boolean {
    return this.words.has(faceKey(word) + word.text);
  }

  /**
   * Remembers a word's face. Blanks take the face of their style's first word that is not a fallback.
   * @param word The word as requested.
   * @param chosen The same word in the face that can write it.
   * @param traits Whether that face draws spaces, and whether it stands in for one that lacks a letter.
   */
  add(word: TextRun, chosen: TextRun, traits: { readonly spaced: boolean; readonly fallback: boolean }): void {
    const face = { font: chosen.font, fontFamily: chosen.fontFamily };
    const key = faceKey(word);
    this.words.set(key + word.text, face);
    const known = this.blanks.get(key);
    if (!known || (known.fallback && !traits.fallback)) {
      this.blanks.set(key, { face, letter: [...word.text][0]!, ...traits });
    }
  }

  /**
   * @param run A word or blanks.
   * @returns The run in its face, or null when no face can write it.
   */
  resolve(run: TextRun): TextRun | null {
    const key = faceKey(run);
    const face = run.text.trim()
      ? (this.words.get(key + run.text) ?? this.within(key, run.text))
      : this.blanks.get(key)?.face;
    return face ? { ...run, ...face } : null;
  }

  /**
   * @param key The style's face key.
   * @param text A piece of a longer word, such as one cut to fit a narrow column.
   * @returns The face of a known word of that style that holds the piece.
   */
  private within(key: string, text: string): Face | undefined {
    for (const [known, face] of this.words)
      if (known.startsWith(key) && known.slice(key.length).includes(text)) return face;
    return undefined;
  }

  /**
   * @param run Blanks.
   * @returns A letter their face writes, to measure a space with; undefined when the face draws no space.
   */
  spaceProbe(run: TextRun): string | undefined {
    const blank = this.blanks.get(faceKey(run));
    return blank?.spaced ? blank.letter : undefined;
  }
}
