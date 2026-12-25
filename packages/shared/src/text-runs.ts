import type { PdfPoint, Rgb } from "./pdf";

/** Standard PDF families used for added text. */
export type TextRunFamily = "Helvetica" | "Times" | "Courier";

/** A face used by page text. Embedded identifiers are independent of asset locations. */
export type TextRunFont =
  | { readonly kind: "standard"; readonly family: TextRunFamily }
  | {
      readonly kind: "embedded";
      readonly fontId: string;
      readonly name: string;
      readonly weight: 400 | 700;
      readonly italic: boolean;
      readonly documentFontId?: string;
    };

/** One span with a uniform style, in PDF points and RGB channels. */
export interface TextRun {
  readonly text: string;
  /** Original run width along its baseline, in PDF points. */
  readonly originalWidth?: number;
  /** Original run baseline origin, in PDF points. */
  readonly baseline?: PdfPoint;
  /** Where the first letter starts, in PDF points, when blanks come before it. */
  readonly textStart?: PdfPoint;
  readonly fontFamily?: TextRunFamily;
  readonly font?: TextRunFont;
  readonly fontSize: number;
  /** How much further apart its letters are set than its font sets them, in ems; negative when closer. */
  readonly letterSpacing?: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  readonly color: Rgb;
}

/** Glyph coverage reported for a requested document face. */
export interface TextRunFontCheck {
  readonly missingCharacter?: string;
}
