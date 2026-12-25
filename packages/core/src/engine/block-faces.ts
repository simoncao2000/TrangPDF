/** The faces chosen for the letters of a block that is about to be written. */
import { textRunFont, type TextRun } from "../page-text/page-text";
import { lettersOf } from "../page-text/wrap-text";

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

/** Remembers the face of each style's letters, and the face that draws its blanks. */
export class BlockFaces {
  /** One object per face, so that faces compare by identity. */
  private readonly known = new Map<string, Face>();
  private readonly letters = new Map<string, Face>();
  private readonly blanks = new Map<string, { face: Face; letter: string; spaced: boolean; standIn: boolean }>();

  /**
   * @param letter One letter.
   * @returns Whether its face is known.
   */
  has(letter: TextRun): boolean {
    return this.letters.has(faceKey(letter) + letter.text);
  }

  /**
   * Remembers a letter's face. Blanks take the style's first face that is not a stand-in.
   * @param letter The letter, as requested.
   * @param chosen A run in the face that can write it.
   * @param traits Whether that face draws spaces, and whether it stands in for one that lacks the letter.
   */
  add(letter: TextRun, chosen: TextRun, traits: { readonly spaced: boolean; readonly standIn: boolean }): void {
    const id = JSON.stringify([chosen.font, chosen.fontFamily]);
    const face = this.known.get(id) ?? { font: chosen.font, fontFamily: chosen.fontFamily };
    this.known.set(id, face);
    const key = faceKey(letter);
    this.letters.set(key + letter.text, face);
    const blank = this.blanks.get(key);
    if (!blank || (blank.standIn && !traits.standIn)) this.blanks.set(key, { face, letter: letter.text, ...traits });
  }

  /**
   * @param run A run.
   * @returns It, cut wherever its letters are written in another face.
   */
  split(run: TextRun): TextRun[] {
    const key = faceKey(run);
    const pieces: { text: string; face: Face | undefined }[] = [];
    for (const letter of lettersOf(run.text)) {
      const face = this.letters.get(key + letter);
      const last = pieces.at(-1);
      if (last && last.face === face) last.text += letter;
      else pieces.push({ text: letter, face });
    }
    return pieces.map(({ text }) => ({ ...run, text }));
  }

  /**
   * @param run Letters of one face, or blanks.
   * @returns The run in its face, or null when no face can write it.
   */
  resolve(run: TextRun): TextRun | null {
    const key = faceKey(run);
    const letter = this.letters.get(key + lettersOf(run.text)[0]);
    const face = letter ?? (run.text.trim() ? undefined : this.blanks.get(key)?.face);
    return face ? { ...run, ...face } : null;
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
