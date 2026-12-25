/** Where drawn text reaches: from ink to ink, as the page measures its own lines. */
import { localRect, type LocalRect } from "../page-text/block-geometry";
import type { TextExtent } from "./text-box-geometry";

type View = Parameters<typeof localRect>[2];

/** Letters without a blank between them, and where they are drawn on one row, in layout pixels. */
interface Piece {
  readonly text: string;
  readonly font: string;
  readonly box: LocalRect;
}

/** The part of its box that a text's ink takes up: fractions of its width from the left and its height from the top. */
type InkSpan = Record<"left" | "right" | "top" | "bottom", number>;

/** How wide a box without text is, in ems. */
const EMPTY_EM = 2;

const WHOLE_BOX: InkSpan = { left: 0, right: 1, top: 0, bottom: 1 };

let canvas: CanvasRenderingContext2D | null | undefined;

/**
 * @param font A CSS font.
 * @returns A canvas that measures letters in it as a draft draws them, or null when nothing can be measured.
 */
function measuring(font: string): CanvasRenderingContext2D | null {
  canvas ??= document.createElement("canvas").getContext("2d");
  if (!canvas) return null;
  canvas.font = font;
  canvas.fontKerning = "none";
  return canvas;
}

/**
 * @param element An element with text.
 * @returns Its CSS font. The computed `font` itself is empty once kerning is off.
 */
export function fontOf(element: Element): string {
  const { fontStyle, fontWeight, fontSize, fontFamily } = getComputedStyle(element);
  return `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
}

/** @param element An element with text. @returns Its font size in layout pixels. */
const fontSizeOf = (element: Element) => Number.parseFloat(getComputedStyle(element).fontSize);

/**
 * @param text Text on one row.
 * @param font Its CSS font.
 * @returns The part of its box its ink takes up. Blanks have none, but they are as wide as they are.
 */
function inkOf(text: string, font: string): InkSpan {
  const ink = measuring(font)?.measureText(text);
  if (!ink) return WHOLE_BOX;
  const ascent = ink.fontBoundingBoxAscent;
  const height = ascent + ink.fontBoundingBoxDescent;
  if (!height || !ink.width) return WHOLE_BOX;
  const sides = text.trim() && { left: -ink.actualBoundingBoxLeft, right: ink.actualBoundingBoxRight };
  return {
    left: sides ? sides.left / ink.width : 0,
    right: sides ? sides.right / ink.width : 1,
    top: (ascent - ink.actualBoundingBoxAscent) / height,
    bottom: (ascent + ink.actualBoundingBoxDescent) / height,
  };
}

/**
 * @param font A CSS font.
 * @returns The advance of a blank in it, or undefined when nothing can be measured.
 */
export function blankWidth(font: string): number | undefined {
  return measuring(font)?.measureText(" ").width;
}

/**
 * @param element An element with text.
 * @param from The element to measure from.
 * @param view The editor's scale and turn.
 * @returns Its words, and the blanks it ends with; a word that is broken over rows counts letter by letter.
 */
function piecesOf(element: Element, from: Element, view: View): Piece[] {
  let node: Node = element;
  while (node.firstChild) node = node.firstChild;
  const font = fontOf(element);
  // The browser puts it after the last letter too. A style without any says "normal".
  const spacing = Number.parseFloat(getComputedStyle(element).letterSpacing) || 0;
  const range = document.createRange();
  /** @param text Some letters. @param start Where they start. @returns Their pieces. */
  const measure = (text: string, start: number): Piece[] => {
    range.setStart(node, start);
    range.setEnd(node, start + text.length);
    const letters = Array.from(text);
    if (letters.length < 2 || range.getClientRects().length < 2) {
      const box = localRect(range, from, view);
      return [{ text, font, box: { ...box, width: box.width - spacing } }];
    }
    let at = start;
    return letters.flatMap((letter) => {
      at += letter.length;
      return measure(letter, at - letter.length);
    });
  };
  const words = (node.textContent ?? "").matchAll(/\S+|\s+$/gu);
  return Array.from(words).flatMap(({ 0: word, index }) => measure(word, index));
}

/**
 * Measures drawn text from its first letter to its last. Blanks count only at the very end, where the next letter goes.
 * An empty paragraph takes room for a letter or two when there is no text at all.
 * @param root The editor's root element.
 * @param from The element to measure from.
 * @param view The editor's layout pixels per point and turn.
 * @returns The text's edges in points, or null when there is none.
 */
export function drawnExtent(root: Element, from: Element, view: View & { readonly scale: number }): TextExtent | null {
  // A line break counts only where it is all its row has.
  const drawn = Array.from(root.querySelectorAll("[data-lexical-text], br:first-child, br + br"));
  const pieces = drawn.flatMap((element, at): Piece[] => {
    if (element.tagName === "BR") {
      const box = localRect(element, from, view);
      const width = drawn.some(({ textContent }) => textContent) ? 0 : EMPTY_EM * fontSizeOf(element.parentElement!);
      return [{ text: "", font: "", box: { ...box, width } }];
    }
    return piecesOf(element, from, view).filter(({ text }) => text.trim() || at === drawn.length - 1);
  });
  if (!pieces.some(({ text }) => !text || text.trim())) return null;
  const inks = pieces.map(({ text, font, box }) => {
    const ink = text ? inkOf(text, font) : WHOLE_BOX;
    return {
      left: box.x + ink.left * box.width,
      top: box.y + ink.top * box.height,
      right: box.x + ink.right * box.width,
      bottom: box.y + ink.bottom * box.height,
    };
  });
  return {
    left: Math.min(...inks.map(({ left }) => left)) / view.scale,
    top: Math.min(...inks.map(({ top }) => top)) / view.scale,
    right: Math.max(...inks.map(({ right }) => right)) / view.scale,
    bottom: Math.max(...inks.map(({ bottom }) => bottom)) / view.scale,
  };
}
