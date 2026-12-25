/** Puts text on the clipboard with a look that other apps, and this one, can read. */
import type { TextRun } from "@pdf-editor/core";
import {
  $isElementNode,
  $isTextNode,
  ParagraphNode,
  TextNode,
  type DOMExportOutputMap,
  type HTMLConfig,
} from "lexical";
import { familyName } from "./font-names";
import { $nodeRuns, colorHex, FAMILIES, type RunStyle } from "./text-runs";

/**
 * @param run A run of text.
 * @returns The run as an element that states its whole look in standard CSS.
 */
function runElement(run: TextRun): HTMLElement {
  const { text, font, fontFamily = "Helvetica", fontSize, letterSpacing, color, bold, italic, underline } = run;
  const element = document.createElement("span");
  const standard = FAMILIES[font?.kind === "standard" ? font.family : fontFamily].css;
  element.textContent = text;
  Object.assign(element.style, {
    fontFamily: font?.kind === "embedded" ? `"${familyName(font.name)}", ${standard}` : standard,
    fontSize: `${Math.round(fontSize * 1e4) / 1e4}pt`,
    letterSpacing: letterSpacing ? `${letterSpacing}em` : "",
    color: colorHex(color),
    fontWeight: bold ? "700" : "400",
    fontStyle: italic ? "italic" : "normal",
    textDecoration: underline ? "underline" : "none",
    whiteSpace: "pre-wrap",
  });
  return element;
}

/** @returns An empty line of copied text. */
function lineElement(): HTMLElement {
  const element = document.createElement("p");
  element.style.margin = "0";
  return element;
}

/**
 * @param paragraphs The runs of each paragraph.
 * @returns Them as HTML. The text of a single one continues the line it is pasted in.
 */
export function paragraphsHtml(paragraphs: readonly (readonly TextRun[])[]): string {
  const lines = paragraphs.map((runs) => {
    const line = lineElement();
    line.append(...runs.map(runElement));
    return line;
  });
  return lines.length === 1 ? lines[0]!.innerHTML : lines.map(({ outerHTML }) => outerHTML).join("");
}

/**
 * Tells an editor how to copy its text. Its own styles name fonts and sizes only this page knows.
 * @param source The runs the editor was seeded with.
 * @param defaults The style of text that names none.
 * @returns The editor's HTML settings.
 */
export function copiedHtml(source: readonly TextRun[], defaults: RunStyle): HTMLConfig {
  const look: DOMExportOutputMap = new Map();
  look.set(TextNode, (_editor, node) => {
    const [run] = $isTextNode(node) ? $nodeRuns(node, source, defaults) : [];
    return { element: run ? runElement({ ...run, text: node.getTextContent() }) : null };
  });
  look.set(ParagraphNode, (_editor, node) => {
    const element = lineElement();
    if ($isElementNode(node) && node.isEmpty()) element.append(document.createElement("br"));
    return { element };
  });
  return { export: look };
}
