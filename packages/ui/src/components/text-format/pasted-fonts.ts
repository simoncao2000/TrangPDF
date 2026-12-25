/** Finds a font for pasted text among the ones a page can be written with. */
import { fontTable, missingFontCharacter, type DocumentSession, type PageFont } from "@pdf-editor/core";
import { activatePageFont, BUNDLED_FONTS, bundledFontBytes, loadBundledFont, localFontIds } from "./font-model";
import { familyCss, familyKey, standardFamily } from "./font-names";
import type { PastedRun } from "./pasted-text";

/** Families every PDF reader has, or has a twin of. */
const STANDARD = new Set(["arial", "couriernew", "courier", "helvetica", "times", "timesnewroman"]);

/** @param key A family's key. @returns The id of the bundled or added font of that name, whatever letters it has. */
function knownFont(key: string): string | undefined {
  return (
    BUNDLED_FONTS.find(({ name }) => familyKey(name) === key)?.id ??
    localFontIds().find(([, name]) => familyKey(name) === key)?.[0]
  );
}

/**
 * Names a font for pasted text at once, before it is looked up on the page and its letters are checked.
 * @param names The fonts the text asked for.
 * @returns The CSS font list.
 */
export function likelyFamily(names: readonly string[]): string {
  const keys = names.map(familyKey);
  const first = keys.find((key) => STANDARD.has(key) || knownFont(key)) ?? "";
  const id = knownFont(first);
  return `${id ? `pdf-face-${id}, ` : ""}${standardFamily(names)}`;
}

/**
 * Finds the first font a pasted text asked for that the page has, or that can be added to it.
 * @param run The text.
 * @param names The fonts it asked for.
 * @param target The page it goes to with its fonts, and the end of the draft.
 * @returns The CSS font list that shows it and names the font for the writer.
 */
export async function pastedFamily(
  { text, look }: PastedRun,
  names: readonly string[],
  target: { session: DocumentSession; pageId: string; fonts: readonly PageFont[]; signal: AbortSignal },
): Promise<string> {
  const { bold, italic } = look;
  const letters = text.replace(/\s/gu, "");
  /** @param bytes A font program. @param all Some text. @returns Whether it has all of it, or does not list any. */
  const covers = (bytes: ArrayBuffer | undefined, all = text) =>
    !bytes || !fontTable(bytes, "cmap") || missingFontCharacter(bytes, all) === undefined;
  /** @param font A font of the page. @returns The CSS font list that shows it. */
  const shown = async (font: PageFont) =>
    `pdf-face-${await activatePageFont(font, target)}, ${familyCss(font.style.family)}`;
  for (const key of names.map(familyKey).filter(Boolean)) {
    const own = target.fonts.filter(
      ({ name, style, preview, bytes }) =>
        familyKey(name) === key && style.bold === bold && style.italic === italic && covers(preview ?? bytes, letters),
    );
    const whole = own.find(({ preview, bytes }) => covers(preview ?? bytes));
    if (whole) return shown(whole);
    const known = knownFont(key);
    if (known && covers(bundledFontBytes(known) ?? (await loadBundledFont(known, italic)).bytes)) {
      return `pdf-face-${known}, ${standardFamily(names)}`;
    }
    // A font without a blank still writes the words, each set apart.
    if (own[0]) return shown(own[0]);
    if (STANDARD.has(key)) return standardFamily([key]);
  }
  return standardFamily(names);
}
