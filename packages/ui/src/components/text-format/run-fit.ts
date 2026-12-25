import type { TextRun } from "@pdf-editor/core";
import { FIT_RUN, runFamily } from "./text-runs";

/**
 * Fits browser glyphs to a width from the PDF, including at fractional zoom levels.
 * @param original The target width in CSS pixels.
 * @param measured The browser width in CSS pixels.
 * @returns The horizontal scale, or one for an empty run.
 */
export function runFitRatio(original: number, measured: number): number {
  return original > 0 && measured > 0 ? original / measured : 1;
}

/** One source run measured in its browser face before editing. */
interface SourceMetrics {
  readonly ratio: number;
  readonly spacing?: { readonly face: string; readonly pixels: number };
}

/** The ink of a text measured from its origin, as canvas text metrics give it. */
type Ink = Pick<TextMetrics, "width" | "actualBoundingBoxLeft" | "actualBoundingBoxRight">;

/** Canvas pixels per CSS pixel, and the room around the glyph, when a glyph is drawn to find its edges. */
const GLYPH_ZOOM = 4;
const GLYPH_ROOM = 64;

/**
 * Draws one glyph to see how far its ink stays inside its advance.
 * @param font The CSS font.
 * @param glyph The character.
 * @returns The blank space at its left and right, in CSS pixels.
 */
function sideBearings(font: string, glyph: string): { left: number; right: number } {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!ctx) return { left: 0, right: 0 };
  ctx.font = font;
  const { width, fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = ctx.measureText(glyph);
  ctx.canvas.width = Math.ceil(width * GLYPH_ZOOM) + 2 * GLYPH_ROOM;
  ctx.canvas.height = Math.max(1, Math.ceil((ascent + descent) * GLYPH_ZOOM));
  ctx.font = font;
  ctx.setTransform(GLYPH_ZOOM, 0, 0, GLYPH_ZOOM, GLYPH_ROOM, ascent * GLYPH_ZOOM);
  ctx.fillText(glyph, 0, 0);
  const { data, width: columns } = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
  let [first, last] = [columns, -1];
  for (let at = 3; at < data.length; at += 4) {
    if (data[at]! < 128) continue;
    const column = ((at - 3) / 4) % columns;
    first = Math.min(first, column);
    last = Math.max(last, column);
  }
  if (last < 0) return { left: 0, right: 0 };
  return { left: (first - GLYPH_ROOM) / GLYPH_ZOOM, right: width - (last + 1 - GLYPH_ROOM) / GLYPH_ZOOM };
}

/**
 * Measures a text's ink. WebKit reports the advance box in place of the ink, so there the outer glyphs are drawn.
 * @param ctx Browser text measurement context with its font set.
 * @param text The text.
 * @returns Its advance and ink edges in CSS pixels.
 */
function measureInk(ctx: CanvasRenderingContext2D, text: string): Ink {
  const metrics = ctx.measureText(text);
  const { width, actualBoundingBoxLeft, actualBoundingBoxRight } = metrics;
  const letters = Array.from(text.trim());
  if (actualBoundingBoxLeft !== 0 || actualBoundingBoxRight !== width || !letters.length) return metrics;
  const before = ctx.measureText(text.slice(0, text.length - text.trimStart().length)).width;
  const after = ctx.measureText(text.slice(text.trimEnd().length)).width;
  return {
    width,
    actualBoundingBoxLeft: -before - sideBearings(ctx.font, letters[0]!).left,
    actualBoundingBoxRight: width - after - sideBearings(ctx.font, letters.at(-1)!).right,
  };
}

/**
 * Measures source ink in the browser face, accounting for the side bearings at the ends of the line.
 * @param metrics Browser glyph measurements.
 * @param first Whether this piece starts the line.
 * @param last Whether this piece ends the line.
 * @returns The distance occupied between adjacent pieces or the outside edges of the ink.
 */
function inkWidth(metrics: Ink, first: boolean, last: boolean): number {
  return (first ? metrics.actualBoundingBoxLeft : 0) + (last ? metrics.actualBoundingBoxRight : metrics.width);
}

/**
 * Counts characters that CSS word-spacing adjusts in a preformatted run.
 * @param text The run's text.
 * @returns The number of spaces.
 */
function countSpaces(text: string): number {
  return text.match(/[ \u00a0]/gu)?.length ?? 0;
}

/**
 * Excludes spaces outside the line's ink edges from the fitted width.
 * @param text The run's text.
 * @param first Whether the run starts the line.
 * @param last Whether the run ends the line.
 * @returns The number of spaces within the measured width.
 */
function fittedSpaces(text: string, first: boolean, last: boolean): number {
  if (first) text = text.replace(/^[ \u00a0]+/u, "");
  if (last) text = text.replace(/[ \u00a0]+$/u, "");
  return countSpaces(text);
}

/**
 * Measures the source line again when zoom or the loaded face changes.
 * @param ctx Browser text measurement context.
 * @param runs Source strings and their fully resolved CSS font descriptions.
 * @param targetScale Converts PDF points to CSS pixels.
 * @returns Browser metrics in CSS pixels for each original run.
 */
export function measureSource(
  ctx: CanvasRenderingContext2D,
  runs: readonly {
    text: string;
    font: string;
    originalWidth?: number;
    /** The distance from this run's start to the next one's, with any gap the page leaves between them. */
    advance?: number;
    loadedFace?: string;
  }[],
  targetScale = 1,
) {
  return runs.map(({ text, font, originalWidth, advance, loadedFace }, index): SourceMetrics => {
    ctx.font = font;
    const metrics = measureInk(ctx, text);
    const first = index === 0;
    const last = index === runs.length - 1;
    const measured = advance === undefined ? inkWidth(metrics, first, last) : metrics.width;
    const box = advance ?? originalWidth;
    const width = box === undefined ? measured : box * targetScale;
    if (loadedFace && countSpaces(text) > 0) {
      const spaces = fittedSpaces(text, first, last);
      const pixels = spaces > 0 ? (width - measured) / spaces : 0;
      return { ratio: 1, spacing: { face: loadedFace, pixels } };
    }
    return { ratio: runFitRatio(width, measured) };
  });
}

/**
 * @param ctx Browser text measurement context.
 * @param source The original PDF runs.
 * @param scale Layout pixels per point.
 * @param faceId Resolves a PDF font id to its browser family.
 * @returns The source metrics used to keep the PDF's glyph widths and word gaps.
 */
export function measurePdfRuns(
  ctx: CanvasRenderingContext2D,
  source: readonly TextRun[],
  scale: number,
  faceId: (id: string) => string,
) {
  const loaded = new Set<string>();
  document.fonts.forEach((face) => {
    if (face.status === "loaded") loaded.add(face.family);
  });
  return measureSource(
    ctx,
    source.map((run, index) => {
      const next = source[index + 1]?.baseline;
      // The first run is offered without its leading blanks, so it starts where its letters do.
      const start = (index === 0 && run.textStart) || run.baseline;
      const family = runFamily(run, faceId);
      const face = family.split(",")[0]!;
      const style = run.italic ? "italic" : "normal";
      return {
        text: run.text,
        font: `${style} ${run.bold ? 700 : 400} ${run.fontSize * scale}px ${family}`,
        originalWidth: run.originalWidth,
        advance: next && start && Math.hypot(next.x - start.x, next.y - start.y),
        loadedFace: loaded.has(face) ? face : undefined,
      };
    }),
    scale,
  );
}

/**
 * Fits the live DOM without writing presentation attributes back to the Lexical state.
 * @param root The editable line.
 * @param ctx Browser text measurement context.
 * @param source Browser metrics for the original runs.
 * @param width PDF line width at the current zoom.
 * @returns Nothing.
 */
export function fitEditorRuns(
  root: HTMLElement,
  ctx: CanvasRenderingContext2D,
  source: readonly SourceMetrics[],
  width: number,
): void {
  const elements = Array.from(root.querySelectorAll<HTMLElement>("[data-lexical-text]"));
  const pieces = elements.map((element, index) => {
    const css = getComputedStyle(element);
    ctx.font = `${css.fontStyle} ${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
    const text = element.textContent ?? "";
    const metrics = measureInk(ctx, text);
    const family = css.fontFamily.split(",")[0]?.trim().replace(/["']/gu, "");
    const first = index === 0;
    const last = index === elements.length - 1;
    const measured = inkWidth(metrics, first, last);
    const id = source.length === 1 ? 0 : Number.parseInt(element.style.getPropertyValue(FIT_RUN), 10);
    const previousId = elements
      .slice(0, index)
      .map((candidate) => Number.parseInt(candidate.style.getPropertyValue(FIT_RUN), 10))
      .filter((candidate) => Number.isInteger(candidate) && candidate >= 0)
      .at(-1);
    const nextId = elements
      .slice(index + 1)
      .map((candidate) => Number.parseInt(candidate.style.getPropertyValue(FIT_RUN), 10))
      .find((candidate) => Number.isInteger(candidate) && candidate >= 0);
    const nearest = previousId ?? nextId ?? 0;
    // Blanks typed before or after the letters take their room; only the letters' own bearings are trimmed.
    const bearing = first ? measureInk(ctx, text.trimStart()).actualBoundingBoxLeft : 0;
    return { element, id, nearest, measured, metrics, bearing, last, text, family };
  });
  for (const { element, id, nearest, measured, metrics, bearing, last, text, family } of pieces) {
    const fit = source[id] ?? source[nearest];
    const ratio = fit?.ratio ?? runFitRatio(width, measured);
    const spacing = fit?.spacing?.face === family ? (fit?.spacing?.pixels ?? 0) : 0;
    const extent = (last && text === text.trimEnd() ? metrics.actualBoundingBoxRight : metrics.width) * ratio;
    // A transform changes painting and selection rectangles, but the next run needs the fitted advance too.
    element.style.display = "inline-block";
    element.style.lineHeight = "1";
    element.style.transformOrigin = "left center";
    element.style.transform = `scaleX(${ratio})`;
    element.style.wordSpacing = spacing ? `${spacing}px` : "";
    element.style.marginLeft = `${bearing * ratio}px`;
    element.style.marginRight = `${extent - metrics.width}px`;
  }
}
