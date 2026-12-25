/** Font names as PDF files, CSS and other apps write them. */
import { fontStyleOf, withoutSubsetTag, type FontFamilyKind } from "@pdf-editor/core";
import { FAMILIES } from "./text-runs";

const STANDARD = { serif: "Times", mono: "Courier", sans: "Helvetica" } as const;
/** Common fonts whose names do not tell how they look. */
const SERIFS = /charter|cochin|constantia|didot|hoefler|lora|merriweather|new ?york|playfair|rockwell/i;
const MONOS = /\bcode\b|monaco/i;
/** What the names that end a CSS font list look like. */
const GENERIC = /^(ui-)?(sans-)?serif$|monospace$/i;

/**
 * Finds the family other apps know a PDF font by, so "ABCDEF+TimesNewRomanPS-BoldMT" is "Times New Roman".
 * @param name A font's name in a PDF file, or a family name.
 * @returns The family name, safe to quote in CSS.
 */
export function familyName(name: string): string {
  const family = withoutSubsetTag(name)
    .split(/[-,]/)[0]!
    .replace(/(PS)?(MT)?$/, "")
    .replace(/[^\p{L}\p{N} ]/gu, "")
    .trim();
  if (family.includes(" ")) return family;
  return family.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2");
}

/** @param name A font or family name. @returns A key that is equal for the same family. */
export function familyKey(name: string): string {
  return familyName(name).replaceAll(" ", "").toLowerCase();
}

/** @param kind How a font looks. @returns The CSS font list of the standard family that looks the same. */
export function familyCss(kind: FontFamilyKind): string {
  return FAMILIES[STANDARD[kind]].css;
}

/**
 * @param names The fonts a text asks for, best first.
 * @returns The CSS font list of the standard family closest to them.
 */
export function standardFamily(names: readonly string[]): string {
  const name = names.find((entry) => GENERIC.test(entry)) ?? names[0] ?? "";
  return familyCss(SERIFS.test(name) ? "serif" : MONOS.test(name) ? "mono" : fontStyleOf(name, 0).family);
}
