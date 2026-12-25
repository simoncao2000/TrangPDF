/** Selected page text with its look, for copying. */
import { objectRuns, sameRunStyle, type PageTextObject, type TextRun } from "@pdf-editor/core";
import type { PdfRect } from "@pdf-editor/shared";
import type { PageTextSelection } from "../../state/text-selection-store";
import type { TextUnit } from "./text-units";

/** A letter of the page: the run it is written in, the one of the blank after it, and the fragment that holds it. */
interface Letter {
  readonly run: TextRun;
  blank: TextRun;
  readonly object: PageTextObject;
}

/** @param text Any text. @returns It without blanks. */
function lettersOf(text: string): string {
  return text.replace(/\s+/gu, "");
}

/** @param rect Part of the selection. @param bounds A fragment's box. @returns Whether the fragment is on that line. */
function touches(rect: PdfRect, bounds: PdfRect): boolean {
  const across = Math.min(rect.x + rect.width, bounds.x + bounds.width) - Math.max(rect.x, bounds.x);
  const along = Math.min(rect.y + rect.height, bounds.y + bounds.height) - Math.max(rect.y, bounds.y);
  return across > 0 && along > Math.min(rect.height, bounds.height) / 2;
}

/** @param text Where to search. @param part What to find. @param from Where it should be. @returns The nearest one. */
function closest(text: string, part: string, from: number): number {
  const before = text.lastIndexOf(part, from);
  const after = text.indexOf(part, from);
  if (before < 0 || after < 0) return Math.max(before, after);
  return from - before < after - from ? before : after;
}

/** @param runs A paragraph so far. @param run The look of what is next. @param text That text. @returns Nothing. */
function add(runs: { run: TextRun; text: string }[], run: TextRun, text: string): void {
  const last = runs.at(-1);
  if (last && sameRunStyle(last.run, run)) last.text += text;
  else runs.push({ run, text });
}

/**
 * Finds the look of selected text. A selection knows only its letters, so they are looked up in the page's runs.
 * @param selection The selection.
 * @param objects The page's text.
 * @param units The same as paragraphs and lone lines.
 * @returns The runs of each paragraph or lone line, or null when some of the text is not found.
 */
export function selectedRuns(
  { rects, text }: Pick<PageTextSelection, "rects" | "text">,
  objects: readonly PageTextObject[],
  units: readonly TextUnit[],
): TextRun[][] | null {
  const letters: Letter[] = [];
  let page = "";
  let place = 0;
  for (const object of objects) {
    const { bounds } = object;
    if (!rects.some((rect) => touches(rect, bounds))) continue;
    const start = page.length;
    for (const run of objectRuns(object)) {
      for (const unit of run.text.split("")) {
        const last = letters.at(-1);
        if (lettersOf(unit)) {
          page += unit;
          letters.push({ run, blank: run, object });
        } else if (last?.object === object) last.blank = run;
      }
    }
    if (rects[0] && touches(rects[0], bounds)) {
      const share = Math.max(0, rects[0].x - bounds.x) / bounds.width;
      place = start + Math.round(share * (page.length - start));
    }
  }
  /** The line that carries on after each fragment's own. */
  const next = new Map(
    units.flatMap(({ block }) =>
      (block?.lines ?? []).flatMap(({ lineIds, hardBreakAfter }, index, lines) =>
        hardBreakAfter ? [] : lineIds.map((id) => [id, lines[index + 1]?.lineIds ?? []] as const),
      ),
    ),
  );
  const paragraphs: { run: TextRun; text: string }[][] = [];
  let last: Letter | undefined;
  for (const line of text.split("\n")) {
    const own = lettersOf(line);
    if (!own) continue;
    place = closest(page, own, place);
    const first = letters[place];
    if (!first) return null;
    const joins = last && next.get(last.object.id)?.includes(first.object.id);
    const paragraph = (joins && paragraphs.at(-1)) || [];
    if (!joins) paragraphs.push(paragraph);
    else if (!last!.object.continuesWord && page[place - 1] !== "-") add(paragraph, last!.blank, " ");
    for (const unit of line.trim().split("")) {
      if (lettersOf(unit)) {
        last = letters[place++]!;
        add(paragraph, last.run, unit);
      } else add(paragraph, last!.blank, unit);
    }
  }
  return paragraphs.map((runs) => runs.map(({ run, text }) => ({ ...run, text })));
}
