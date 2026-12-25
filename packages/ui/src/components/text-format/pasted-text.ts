/** Reads the formatted text other apps, and this one, put on the clipboard. */
import type { Rgb } from "@pdf-editor/core";
import { parseHex } from "./text-runs";

/** How pasted text looked where it came from. What its source left unsaid is missing. */
export interface PastedLook {
  /** The fonts it asked for, best first. */
  readonly families?: readonly string[];
  /** In points. */
  readonly fontSize?: number;
  /** In ems. */
  readonly letterSpacing?: number;
  readonly color?: Rgb;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
}

/** A stretch of pasted text in one look. */
export interface PastedRun {
  readonly text: string;
  readonly look: PastedLook;
}

/** What an element hands down to the text inside it. */
interface Inherited {
  readonly look: PastedLook;
  /** Blanks and line breaks count as written. */
  readonly pre: boolean;
  /** The text stands on a dark background of its own. */
  readonly onDark: boolean;
  /** Blocks do not start a line of their own, as in a table cell with one line of text. */
  readonly flat: boolean;
}

const BLOCKS = new Set(
  (
    "ADDRESS ARTICLE ASIDE BLOCKQUOTE DD DIV DL DT FIGCAPTION FIGURE FOOTER H1 H2 H3 H4 H5 H6 HEADER HR LI MAIN NAV " +
    "OL P PRE SECTION TABLE TR UL"
  ).split(" "),
);
/** What a browser does not show, such as the source of a formula. */
const UNSEEN = new Set("ANNOTATION ANNOTATION-XML DESC METADATA NOSCRIPT SCRIPT STYLE TEMPLATE TITLE".split(" "));
/** How large a browser shows headings, in ems of the text around them. */
const HEADINGS: Record<string, number> = { H1: 2, H2: 1.5, H3: 1.17, H4: 1, H5: 0.83, H6: 0.67 };
/** CSS names of sizes, in pixels. */
const NAMED_SIZES: Record<string, number> = {
  "xx-small": 9,
  "x-small": 10,
  small: 13,
  medium: 16,
  large: 18,
  "x-large": 24,
  "xx-large": 32,
};
const POINTS_PER_PIXEL = 0.75;
/** The size of text that names none, where another size is relative to it. */
const BASE_SIZE = 12;
const MAX_SIZE = 400;
const BLACK: Rgb = { r: 0, g: 0, b: 0 };
const SYMBOL_FONT = /^(symbol|wingdings)/i;

/**
 * Finds what the style sheets on the clipboard say about each element. Word and TextEdit put most of the look there.
 * @param doc The parsed clipboard.
 * @returns The matching declarations by element, in document order.
 */
function sheetStyles(doc: Document): Map<Element, CSSStyleDeclaration[]> {
  const found = new Map<Element, CSSStyleDeclaration[]>();
  for (const { sheet } of doc.querySelectorAll("style")) {
    for (const rule of sheet?.cssRules ?? []) {
      if (!(rule instanceof CSSStyleRule)) continue;
      let elements: Iterable<Element> = [];
      try {
        elements = doc.querySelectorAll(rule.selectorText);
      } catch {
        // A style sheet may use selectors that a search cannot, such as "o|p".
      }
      for (const element of elements) found.set(element, [...(found.get(element) ?? []), rule.style]);
    }
  }
  return found;
}

/**
 * Makes a reader of CSS colours that knows every notation the browser does.
 * @returns Resolves a colour over white paper, or undefined when the text would not show or nothing is named.
 */
function colorReader(): (value: string) => Rgb | undefined {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const known = new Map<string, Rgb | undefined>();
  /** @param value A CSS colour. @returns The colour on paper. */
  const read = (value: string): Rgb | undefined => {
    if (!context || !CSS.supports("color", value)) return undefined;
    context.fillStyle = "#010203";
    context.fillStyle = value;
    const color = String(context.fillStyle);
    // Keywords such as "inherit" name no colour of their own.
    if (color === "#010203") return undefined;
    const solid = parseHex(color);
    if (solid) return solid;
    context.clearRect(0, 0, 1, 1);
    context.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0, alpha = 0] = context.getImageData(0, 0, 1, 1).data;
    if (!alpha) return undefined;
    /** @param channel A channel of the ink. @returns It mixed with white. */
    const onPaper = (channel: number) => Math.round(255 + ((channel - 255) * alpha) / 255);
    return { r: onPaper(r), g: onPaper(g), b: onPaper(b) };
  };
  return (value) => {
    if (!known.has(value)) known.set(value, value ? read(value) : undefined);
    return known.get(value);
  };
}

/** @param color A colour. @returns How bright it looks, from 0 to 1. */
function brightness({ r, g, b }: Rgb): number {
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

/**
 * Reads a CSS length.
 * @param value The declared value.
 * @param em The size "em" and "%" refer to, in points.
 * @param pixel How many points a pixel is.
 * @returns The length in points, or undefined when it is no length.
 */
function toPoints(value: string, em: number, pixel: number): number | undefined {
  const [, amount, unit = ""] = /^(-?[\d.]+)(pt|px|em|rem|%)$/.exec(value) ?? [];
  const each: Record<string, number> = { pt: 1, px: pixel, em, rem: 16 * pixel, "%": em / 100 };
  const length = Math.round(Number(amount) * (each[unit] ?? NaN) * 1e4) / 1e4;
  return Number.isFinite(length) ? length : undefined;
}

/** @param value A CSS font list. @returns The names in it. */
function familyNames(value: string): string[] {
  return value
    .split(",")
    .map((name) => name.trim().replace(/^["']|["']$/g, ""))
    .filter((name) => name && !/^(inherit|initial|unset|revert)$/.test(name));
}

/** @param tag An element's name. @param look The look around it. @returns The look the tag itself gives its text. */
function tagLook(tag: string, look: PastedLook): PastedLook {
  if (tag in HEADINGS) return { ...look, bold: true, fontSize: (look.fontSize ?? BASE_SIZE) * HEADINGS[tag]! };
  if (tag === "B" || tag === "STRONG" || tag === "TH") return { ...look, bold: true };
  if (tag === "I" || tag === "EM") return { ...look, italic: true };
  if (tag === "U" || tag === "INS") return { ...look, underline: true };
  if (/^(CODE|KBD|PRE|SAMP|TT)$/.test(tag)) return { ...look, families: ["monospace"] };
  return look;
}

/** Collects text into lines the way a page shows it. */
class Lines {
  readonly done: PastedRun[][] = [];
  private line: PastedRun[] = [];
  /** Whether a blank at the end of the line is only there to part it from more text. */
  private loose = false;

  /**
   * @param text The text as the clipboard has it.
   * @param look Its look.
   * @param pre Whether its blanks and line breaks count.
   * @returns Nothing.
   */
  add(text: string, look: PastedLook, pre: boolean): void {
    if (!text) return;
    this.loose = !pre;
    if (pre) {
      for (const [index, part] of text.split(/\r\n?|\n/).entries()) {
        if (index) this.end();
        this.append(part, look);
      }
      return;
    }
    const flowed = text.replace(/[\t\n\f\r ]+/g, " ");
    const open = !this.line.length || this.line.at(-1)!.text.endsWith(" ");
    this.append(open ? flowed.replace(/^ /, "") : flowed, look);
  }

  /** @returns Nothing; the line ends, with or without text. */
  end(): void {
    const last = this.line.at(-1);
    if (last && this.loose) this.line[this.line.length - 1] = { ...last, text: last.text.replace(/ $/, "") };
    this.done.push(this.line);
    this.line = [];
  }

  /** @returns Nothing; a line with text ends. */
  close(): void {
    if (this.line.length) this.end();
  }

  /** @param text Text to show. @param look Its look. @returns Nothing. */
  private append(text: string, look: PastedLook): void {
    if (!text) return;
    const last = this.line.at(-1);
    if (last && JSON.stringify(last.look) === JSON.stringify(look)) {
      this.line[this.line.length - 1] = { look, text: last.text + text };
    } else this.line.push({ look, text });
  }
}

/** Walks one parsed clipboard. */
class ClipboardReader {
  readonly lines = new Lines();
  private readonly sheets: Map<Element, CSSStyleDeclaration[]>;
  private readonly colorOf = colorReader();
  /** TextEdit and Notes write points as pixels. */
  private readonly pixel: number;

  /** @param doc The parsed clipboard. */
  constructor(doc: Document) {
    this.sheets = sheetStyles(doc);
    this.pixel = doc.querySelector('meta[name="Generator" i][content^="Cocoa"]') ? 1 : POINTS_PER_PIXEL;
  }

  /**
   * @param node A node of the clipboard.
   * @param from What its parent hands down.
   * @returns Nothing.
   */
  read(node: Node, from: Inherited): void {
    if (node instanceof Text) {
      this.lines.add(node.data, from.look, from.pre);
      return;
    }
    if (!(node instanceof Element) || UNSEEN.has(node.tagName.toUpperCase())) return;
    if (!(node instanceof HTMLElement)) {
      // Formulas and drawings.
      for (const child of node.childNodes) this.read(child, from);
      return;
    }
    if (node.hidden) return;
    const { tagName, className } = node;
    if (tagName === "BR") {
      if (className !== "Apple-interchange-newline") this.lines.end();
      return;
    }
    const inherited = this.inherit(node, from);
    if (!inherited) return;
    if (/mso-list:\s*ignore/i.test(node.getAttribute("style") ?? "")) {
      const symbol = SYMBOL_FONT.test(from.look.families?.[0] ?? "");
      const { families, ...look } = from.look;
      const marker = node.textContent.trim();
      this.lines.add(`${symbol ? "•" : marker} `, symbol ? look : { ...look, ...(families && { families }) }, true);
      return;
    }
    const cell = tagName === "TD" || tagName === "TH";
    const flat = cell ? node.querySelectorAll("br, p, div, li, table").length < 2 : from.flat;
    if (cell && flat && node.previousElementSibling) this.lines.add(" ", inherited.look, false);
    const block = cell ? !flat : BLOCKS.has(tagName) && !flat;
    if (block) this.lines.close();
    for (const child of node.childNodes) this.read(child, { ...inherited, flat });
    if (block) this.lines.close();
  }

  /**
   * @param element An element of the clipboard.
   * @param from What its parent hands down.
   * @returns What it hands down itself, or null when it is not shown.
   */
  private inherit(element: HTMLElement, from: Inherited): Inherited | null {
    const styles = [element.style, ...(this.sheets.get(element)?.toReversed() ?? [])];
    /** @param name A CSS property. @returns Its value, or "" when nothing sets it. */
    const css = (name: string) => {
      for (const style of styles) {
        const value = style.getPropertyValue(name);
        if (value) return value;
      }
      return "";
    };
    if (css("display") === "none") return null;
    const look = tagLook(element.tagName, from.look);
    const around = from.look.fontSize ?? BASE_SIZE;
    const named = NAMED_SIZES[css("font-size")];
    const ownSize = named ? named * this.pixel : toPoints(css("font-size"), around, this.pixel);
    const fontSize = ownSize ?? look.fontSize;
    if (fontSize !== undefined && fontSize < 1) return null;
    const families = familyNames(css("font-family") || (element.getAttribute("face") ?? ""));
    const weight = css("font-weight");
    const slant = css("font-style");
    const lines = css("text-decoration-line") || css("text-decoration");
    const tracking = toPoints(css("letter-spacing"), fontSize ?? BASE_SIZE, this.pixel);
    const spacing = css("letter-spacing") === "normal" ? 0 : tracking && tracking / (fontSize ?? BASE_SIZE);
    const letterSpacing = spacing === undefined ? look.letterSpacing : Math.max(-1, Math.min(1, spacing));
    const background = this.colorOf(css("background-color"));
    const onDark = background ? brightness(background) < 0.4 : from.onDark;
    const ink = this.colorOf(css("color") || (element.getAttribute("color") ?? "")) ?? look.color;
    // Light text made for a dark background would vanish on paper.
    const shows = ink && !(onDark && brightness(ink) > 0.6);
    // Text with a font or size of its own but no colour is black where it comes from.
    const color = shows ? ink : ownSize || css("font-family") ? BLACK : undefined;
    const white = css("white-space-collapse") || css("white-space");
    return {
      look: {
        ...(families.length ? { families } : look.families && { families: look.families }),
        ...(fontSize !== undefined && { fontSize: Math.min(MAX_SIZE, fontSize) }),
        ...(letterSpacing && { letterSpacing }),
        ...(color && { color }),
        bold: weight ? /^bold/.test(weight) || Number(weight) >= 600 : look.bold,
        italic: slant ? /^(italic|oblique)/.test(slant) : look.italic,
        underline: from.look.underline || (lines ? lines.includes("underline") : look.underline),
      },
      pre: white ? /^(pre|break-spaces)/.test(white) : from.pre || element.tagName === "PRE",
      onDark,
      flat: from.flat,
    };
  }
}

/** @param line A line's runs. @returns The line's text. */
function textOf(line: readonly PastedRun[]): string {
  return line.map(({ text }) => text).join("");
}

/**
 * Cleans a line's text of what a page cannot show.
 * @param line The line as collected.
 * @returns It, or an empty line when only blanks were in it.
 */
function cleaned(line: readonly PastedRun[]): PastedRun[] {
  const runs = line
    .map(({ text, look }) => ({
      look,
      text: text
        .replace(/[\u200b\ufeff]|[^\P{Cc}\t]/gu, "")
        .replaceAll("\u00a0", " ")
        // The bullet of symbol fonts, under a number no other font knows.
        .replace(/[\uf0a7\uf0b7]/g, "•"),
    }))
    .filter(({ text }) => text);
  return textOf(runs).trim() ? runs : [];
}

/** @param lines Lines of text. @returns Them without the empty ones at the end. */
function withoutTail<T extends { readonly length: number }>(lines: readonly T[]): T[] {
  return lines.slice(0, lines.findLastIndex(({ length }) => length > 0) + 1);
}

/**
 * Reads formatted clipboard text.
 * @param html The clipboard's HTML. It is parsed without running or loading anything.
 * @param plain The clipboard's plain text, which knows where the source shows empty lines.
 * @returns One list of runs per line, or null when the clipboard has no format to keep.
 */
export function readPastedText(html: string, plain: string): PastedRun[][] | null {
  if (!html) return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const reader = new ClipboardReader(doc);
  const look = { bold: false, italic: false, underline: false };
  reader.read(doc.body, { look, pre: false, onDark: false, flat: false });
  reader.lines.close();
  const lines = withoutTail(reader.lines.done.map(cleaned));
  const styled = lines.some((line) => line.some((run) => Object.values(run.look).some(Boolean)));
  if (!lines.length || (!styled && plain.trim())) return null;
  const shown = withoutTail(plain.split(/\r\n?|\n/).map((line) => line.trim()));
  const filled = lines.filter(({ length }) => length);
  if (shown.filter(Boolean).length !== filled.length) return lines;
  return shown.map((line) => (line ? filled.shift()! : []));
}
