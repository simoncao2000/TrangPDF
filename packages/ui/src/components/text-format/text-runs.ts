import {
  missingFontCharacter,
  sameRunStyle,
  textRunFont,
  type Rgb,
  type TextRun,
  type TextRunFamily,
} from "@pdf-editor/core";
import {
  $addUpdateTag,
  $caretRangeFromSelection,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getTextPointCaretSliceForNode,
  $isElementNode,
  $isTextNode,
  $splitTextPointCaretSlice,
  getStyleObjectFromCSS,
  SKIP_SCROLL_INTO_VIEW_TAG,
  type EditorState,
  type ElementNode,
  type RangeSelection,
  type TextNode,
} from "lexical";

import { bundledFontBytes, chosenFont, embeddedRunFont } from "./font-model";

/** Visual grouping survives a font replacement that clears the original PDF font identity. */
export const FIT_RUN = "--pdf-fit-run";
export const SOURCE_RUN = "--pdf-source-run";
/** A run's letter spacing in ems. The browser is told how to show it once its own letters are measured. */
export const LETTER_SPACING = "--pdf-letter-spacing";

export const FAMILIES: Record<TextRunFamily, { name: string; css: string }> = {
  Helvetica: { name: "Sans", css: "Helvetica, Arial, sans-serif" },
  Times: { name: "Serif", css: "Times, 'Times New Roman', serif" },
  Courier: { name: "Mono", css: "Courier, 'Courier New', monospace" },
};

export type RunStyle = Omit<TextRun, "text" | "font" | "fontFamily"> & {
  readonly fontFamily: TextRunFamily;
  readonly fontChoice?: string;
  readonly fontFallback?: string;
};

/**
 * Resolves the CSS face for the draft and toolbar.
 * @param style The current family fields.
 * @returns The display name and CSS family, if uniform.
 */
export function displayFont(style: { fontChoice?: string | null; fontFamily: TextRunFamily | null }) {
  return chosenFont(style.fontChoice) ?? (style.fontFamily ? FAMILIES[style.fontFamily] : null);
}

/**
 * Converts an RGB value to a CSS hex colour.
 * @param color The RGB channels.
 * @returns A six-digit hex colour.
 */
export function colorHex({ r, g, b }: Rgb): string {
  return "#" + [r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("");
}

/**
 * Parses a six-digit hex colour.
 * @param value The field or style value.
 * @returns RGB channels or null.
 */
export function parseHex(value: string): Rgb | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(value.trim());
  if (!match) return null;
  const packed = Number.parseInt(match[1]!, 16);
  return { r: packed >> 16, g: (packed >> 8) & 255, b: packed & 255 };
}

/**
 * Resolves a node or typing style to PDF run attributes.
 * @param css The Lexical CSS style.
 * @param formats The node or range providing built-in formats.
 * @param defaults The draft's base style.
 * @returns A run style in PDF points.
 */
export function readRunStyle(css: string, formats: Pick<RangeSelection, "hasFormat">, defaults: RunStyle): RunStyle {
  const style = getStyleObjectFromCSS(css);
  const [name, fallback] = style["font-family"]?.split(",").map((value) => value.trim()) ?? [];
  const standard = name?.startsWith("pdf-face-") ? fallback : name;
  const family =
    standard === "Times" || standard === "Courier" || standard === "Helvetica" ? standard : defaults.fontFamily;
  // A CSS custom property scales the authored point size with the page.
  const letterSpacing = Number(style[LETTER_SPACING] ?? 0);
  const size = Number(/var\(--pdf-text-scale\) \* ([\d.e+-]+)\)/i.exec(style["font-size"] ?? "")?.[1]);
  return {
    fontFamily: family,
    ...(name?.startsWith("pdf-face-") && { fontChoice: name.slice(9) }),
    ...(fallback?.startsWith("pdf-face-") && { fontFallback: fallback.slice(9) }),
    fontSize: Number.isFinite(size) ? size : defaults.fontSize,
    ...(letterSpacing && { letterSpacing }),
    color: parseHex(style.color ?? "") ?? defaults.color,
    bold: formats.hasFormat("bold"),
    italic: formats.hasFormat("italic"),
    underline: formats.hasFormat("underline"),
  };
}

/**
 * Resolves the browser faces that show a page run.
 * @param run The run.
 * @param faceId Resolves a PDF font id to its browser preview family id.
 * @returns The CSS font family list.
 */
export function runFamily(run: TextRun, faceId: (id: string) => string): string {
  const font = textRunFont(run);
  const family = FAMILIES[font.kind === "standard" ? font.family : (run.fontFamily ?? "Helvetica")].css;
  const preview = font.kind === "embedded" && font.documentFontId ? `pdf-face-${faceId(font.documentFontId)}, ` : "";
  return preview + family;
}

/**
 * Makes the editor node of one page run.
 * @param run The run.
 * @param index Its place among the source runs.
 * @param faceId Resolves a PDF font id to its browser preview family id.
 * @returns The styled node.
 */
export function $createRunNode(run: TextRun, index: number, faceId: (id: string) => string): TextNode {
  const css = [
    `font-family: ${runFamily(run, faceId)};`,
    `font-size: calc(var(--pdf-text-scale) * ${run.fontSize});`,
    `color: ${colorHex(run.color)};`,
    `${SOURCE_RUN}: ${index};`,
    `${FIT_RUN}: ${index};`,
    ...(run.letterSpacing ? [`${LETTER_SPACING}: ${run.letterSpacing};`] : []),
  ].join(" ");
  const node = $createTextNode(run.text).setStyle(css);
  if (run.bold) node.toggleFormat("bold");
  if (run.italic) node.toggleFormat("italic");
  if (run.underline) node.toggleFormat("underline");
  return node;
}

/**
 * Seeds a page line with its original run boundaries and named browser faces.
 * @param runs The source line.
 * @param faceId Resolves a PDF font id to its browser preview family id.
 * @returns Nothing.
 */
export function $loadPageTextRuns(runs: readonly TextRun[], faceId: (id: string) => string): void {
  // The caret goes where the text was pressed, so the end of the text is nothing to scroll to.
  $addUpdateTag(SKIP_SCROLL_INTO_VIEW_TAG);
  const paragraph = $createParagraphNode();
  $getRoot().append(paragraph);
  paragraph.append(...runs.map((run, index) => $createRunNode(run, index, faceId)));
  const last = paragraph.getLastChild();
  if ($isTextNode(last)) {
    const selection = last.selectEnd();
    selection.setStyle(last.getStyle());
    selection.setFormat(last.getFormat());
  } else paragraph.selectEnd();
}

/**
 * Reads a PDF line without merging original object boundaries or trimming original whitespace.
 * @param state The editor snapshot.
 * @param source The line used to initialise the editor.
 * @param defaults The style for text without declarations.
 * @returns A single line of edit runs.
 */
export function editedPageTextRuns(state: EditorState, source: readonly TextRun[], defaults: RunStyle): TextRun[] {
  return state.read(() => $readPageTextRuns($getRoot(), source, defaults));
}

/**
 * Reads the text inside a node, keeping the font identity of the original runs.
 * @param parent The root or one paragraph.
 * @param source The runs used to initialise the editor.
 * @param defaults The style for text without declarations.
 * @returns The node's runs.
 */
export function $readPageTextRuns(parent: ElementNode, source: readonly TextRun[], defaults: RunStyle): TextRun[] {
  return parent.getAllTextNodes().flatMap((node) => $nodeRuns(node, source, defaults));
}

/**
 * Reads one text node, keeping the font identity of an original run.
 * @param node The node.
 * @param source The runs used to initialise the editor.
 * @param defaults The style for text without declarations.
 * @returns Its runs: more than one where a letter needs another font, none without text.
 */
export function $nodeRuns(node: TextNode, source: readonly TextRun[], defaults: RunStyle): TextRun[] {
  const text = node.getTextContent();
  if (!text) return [];
  const css = node.getStyle();
  const style = readRunStyle(css, node, defaults);
  const original = source[Number(getStyleObjectFromCSS(css)[SOURCE_RUN])];
  if (!original) return runsForText(style, text);
  const { bold, italic, underline, fontSize, color } = style;
  return [{ ...original, bold, italic, underline, fontSize, color, text }];
}

/**
 * Checks whether the edit would change the current line.
 * @param source The runs from the page.
 * @param edited The runs from Lexical.
 * @returns Whether each original span is still present in order with its original style.
 */
export function samePageTextRuns(source: readonly TextRun[], edited: readonly TextRun[]): boolean {
  return (
    source.length === edited.length &&
    source.every((run, index) => run.text === edited[index]!.text && sameRunStyle(run, edited[index]!))
  );
}

/**
 * Uses the configured document fallback for characters absent from a bundled face.
 * @param style The node's format and face choices.
 * @param text The node's text.
 * @returns Consecutive spans using the effective font for each character.
 */
export function runsForText(style: RunStyle, text: string): TextRun[] {
  const { fontChoice, fontFallback, ...attributes } = style;
  const font = embeddedRunFont(fontChoice, style.bold, style.italic);
  const run = { ...attributes, ...(font && { font }), text };
  if (!fontFallback || font?.kind !== "embedded" || font.documentFontId) return [run];
  const face = bundledFontBytes(font.fontId);
  const fallback = embeddedRunFont(fontFallback, style.bold, style.italic, true);
  if (!face || !fallback || !missingFontCharacter(face, text)) return [run];
  const glyphs = new Map<string, boolean>();
  const spans: TextRun[] = [];
  for (const char of text.normalize("NFC")) {
    const missing = glyphs.get(char) ?? Boolean(missingFontCharacter(face, char));
    glyphs.set(char, missing);
    const chosen = missing ? fallback : font;
    const previous = spans.at(-1);
    if (previous?.font === chosen) spans[spans.length - 1] = { ...previous, text: previous.text + char };
    else spans.push({ ...attributes, font: chosen, text: char });
  }
  return spans;
}

/**
 * Applies a CSS property to the selected text or the next characters typed.
 * @param selection The active range.
 * @param property The CSS property.
 * @param value Its new value.
 * @returns Nothing.
 */
export function $patchStyleText(selection: RangeSelection, property: string, value: string): void {
  /** @param css The current style. @returns The patched CSS declarations. */
  const patch = (css: string) => {
    const declarations = { ...getStyleObjectFromCSS(css), [property]: value };
    if (property === "font-family") delete declarations[SOURCE_RUN];
    return Object.entries(declarations)
      .map(([key, entry]) => `${key}: ${entry};`)
      .join(" ");
  };
  if (selection.isCollapsed()) {
    selection.setStyle(patch(selection.style));
    const node = selection.anchor.getNode();
    if ($isElementNode(node) && node.isEmpty()) node.setTextStyle(patch(node.getTextStyle()));
    return;
  }
  const slices = $caretRangeFromSelection(selection).getTextSlices();
  for (const node of selection.getNodes()) {
    if (!$isTextNode(node) || !node.getTextContentSize()) continue;
    const slice = $getTextPointCaretSliceForNode(slices, node);
    if (slice?.distance === 0) continue;
    const target = slice ? $splitTextPointCaretSlice(slice, selection) : node;
    if (target) target.setStyle(patch(target.getStyle()));
  }
}
