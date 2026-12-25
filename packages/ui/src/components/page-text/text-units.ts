/** What Edit text frames, selects and opens as one: a block of several lines, a bulleted line, or a single line. */
import { detectTextBlocks, type BlockChoices, type PageTextObject, type TextBlock } from "@pdf-editor/core";
import type { PdfRect } from "@pdf-editor/shared";

export interface TextUnit {
  /** The first fragment's id. */
  readonly id: string;
  readonly members: readonly [PageTextObject, ...PageTextObject[]];
  readonly bounds: PdfRect;
  readonly text: string;
  /** Set when the unit is edited as a paragraph. */
  readonly block?: TextBlock;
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
