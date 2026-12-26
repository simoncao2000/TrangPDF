/** What Edit text frames, selects and opens as one: a block of several lines, a bulleted line, or a single line. */
import {
  detectTextBlocks,
  editableBlock,
  idsOfItems,
  isRotated,
  joinBlocks,
  objectRuns,
  runsSignature,
  type BlockChoices,
  type EditableBlock,
  type PageTextObject,
  type TextBlock,
  type TextRun,
} from "@pdf-editor/core";
import type { PdfRect } from "@pdf-editor/shared";
import { paragraphsHtml, type ClipboardText } from "../text-format/copied-text";
import { unionBounds } from "./line-range";

export interface TextUnit {
  /** The first fragment's id. */
  readonly id: string;
  readonly members: readonly [PageTextObject, ...PageTextObject[]];
  readonly bounds: PdfRect;
  readonly text: string;
  /** Set when the unit is edited as a paragraph. */
  readonly block?: TextBlock;
  /** Set when the unit is several others edited as one text. */
  readonly joined?: JoinedUnits | undefined;
}

interface JoinedUnits {
  readonly text: EditableBlock;
  readonly parts: readonly TextUnit[];
}

/**
 * @param unit A paragraph or line.
 * @returns The ids of its fragments.
 */
export function idsOf(unit: TextUnit): string[] {
  return unit.members.map(({ id }) => id);
}

/**
 * @param unit A paragraph or line.
 * @returns It as a block, or undefined for a line that only the line writer can write.
 */
export function unitBlock({ block, members: [line] }: TextUnit): TextBlock | undefined {
  if (block || line.lineWriterOnly || isRotated(line)) return block;
  const { id, bounds } = line;
  const lines = [{ lineIds: [id], bounds, hardBreakAfter: true }];
  return { id, bounds, lineIds: [id], lines, right: bounds.x + bounds.width };
}

/**
 * Makes one unit of several, so that they are edited as one text.
 * @param units The units, at least one.
 * @param objects The page's text.
 * @param page The visible page box.
 * @returns The unit, or undefined when they cannot be read as one text from top to bottom.
 */
export function joinUnits(
  units: readonly [TextUnit, ...TextUnit[]],
  objects: readonly PageTextObject[],
  page: PdfRect,
): TextUnit | undefined {
  const blocks = units.flatMap((unit) => unitBlock(unit) ?? []);
  const joined = blocks.length === units.length ? joinBlocks(blocks, objects, page) : undefined;
  if (!joined) return undefined;
  const [first, ...rest] = units;
  const members: TextUnit["members"] = [...first.members, ...rest.flatMap((unit) => unit.members)];
  const id = `joined:${first.id}`;
  const bounds = unionBounds(members);
  const lineIds = members.map((line) => line.id);
  const block = { id, bounds, lineIds, lines: blocks.flatMap(({ lines }) => lines), right: joined.right };
  const text = units.map((unit) => unit.text).join(" ");
  return { id, members, bounds, text, block, joined: { text: joined, parts: units } };
}

/**
 * @param joined Units that were edited as one text.
 * @param edited That text now.
 * @returns The ids of the units that changed.
 */
export function changedIds({ text, parts }: JoinedUnits, edited: EditableBlock): string[] {
  const same = edited.items.filter((item) =>
    text.items.some(({ source, runs }) => source === item.source && runsSignature(runs) === runsSignature(item.runs)),
  );
  const untouched = new Set(idsOfItems(same));
  return parts.flatMap((unit) => (idsOf(unit).every((id) => untouched.has(id)) ? [] : idsOf(unit)));
}

/**
 * @param units Paragraphs and lines.
 * @param objects The page's text.
 * @returns Them as text for the clipboard, with list markers and the look of every letter.
 */
export function unitsForClipboard(units: readonly TextUnit[], objects: readonly PageTextObject[]): ClipboardText {
  const paragraphs = units.flatMap(({ block, members }): (readonly TextRun[])[] =>
    block
      ? editableBlock(block, objects).items.map(({ marker, runs }) =>
          marker ? [{ ...marker.run, text: `${marker.run.text} ` }, ...runs] : runs,
        )
      : members.map(objectRuns),
  );
  const text = paragraphs.map((runs) =>
    runs
      .map((run) => run.text)
      .join("")
      .trim(),
  );
  return { text: text.join("\n"), html: paragraphsHtml(paragraphs) };
}

/**
 * Groups a page's text. Only lines that clearly belong together, or that the user merged, become one unit.
 * @param objects The page's text.
 * @param choices The user's own grouping.
 * @returns The units in reading order.
 */
export function textUnits(objects: readonly PageTextObject[], choices: BlockChoices): TextUnit[] {
  const byId = new Map(objects.map((object) => [object.id, object]));
  return detectTextBlocks(objects, choices).flatMap((block): TextUnit[] => {
    const members = block.lineIds.flatMap((id) => byId.get(id) ?? []);
    const [first, ...rest] = members;
    if (!first) return [];
    // A bullet drawn apart from its one line of text still belongs to it.
    const bulleted = block.lines[0]?.marker !== undefined;
    if (block.lines.length < 2 && !bulleted) {
      return members.map((object) => ({
        id: object.id,
        members: [object],
        bounds: object.bounds,
        text: object.text.trim(),
      }));
    }
    const text = members.reduce(
      (value, object, index) => value + (index && !members[index - 1]!.continuesWord ? " " : "") + object.text.trim(),
      "",
    );
    return [{ id: first.id, members: [first, ...rest], bounds: block.bounds, text, block }];
  });
}

/**
 * Completes a selection, so a paragraph is never selected in part.
 * @param units The page's units.
 * @param ids Selected fragments.
 * @returns The ids of every fragment of the touched units.
 */
export function wholeUnits(units: readonly TextUnit[], ids: readonly string[]): string[] {
  const chosen = new Set(ids);
  return units.flatMap(({ members }) =>
    members.some(({ id }) => chosen.has(id)) ? members.map((member) => member.id) : [],
  );
}

/**
 * Tells whether a block that grew now lies on top of something.
 * @param block The block as it was.
 * @param growth How much further down it reaches, in points.
 * @param objects The page's text.
 * @returns Whether other text, a rule, an image or the page's edge is in the way.
 */
export function growsOver(block: TextBlock, growth: number, objects: readonly PageTextObject[]): boolean {
  if (growth <= 0) return false;
  const { x, y } = block.bounds;
  const bottom = y - growth;
  const own = new Set(block.lineIds);
  return (
    objects.some(({ id, bounds, walls }) => {
      if (own.has(id)) return walls?.below !== undefined && walls.below < y && walls.below > bottom;
      const beside = bounds.x >= block.right || bounds.x + bounds.width <= x;
      return !beside && bounds.y < y && bounds.y + bounds.height > bottom;
    }) || bottom < 0
  );
}
