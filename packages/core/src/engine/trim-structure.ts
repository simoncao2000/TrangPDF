import { itemsOf, referenceOf, type Part, type SavedFile } from "./saved-file";

/** Whether some content is on a page that stays, and whether some is on one that is left out. */
interface Found {
  kept: boolean;
  lost: boolean;
}

/**
 * Takes the content of left-out pages out of the structure tree, which screen readers follow.
 * @param file The file.
 * @param left Object numbers of the left-out pages.
 * @param gone The annotations taken out. Gets the elements that go.
 */
export function trimStructure(file: SavedFile, left: ReadonlySet<number>, gone: Set<number>): void {
  const visited = new Set<number>();
  /**
   * Looks for content below an element, and takes out what is on left-out pages.
   * @param element An element, a reference to content, or the root.
   * @param above The page the elements around it are on.
   * @returns What was found.
   */
  const trim = (element: Part, above: number | null): Found => {
    const entries = file.entries(element);
    const page = referenceOf(entries.get("/Pg")) ?? above;
    const lost = left.has(page ?? 0) || gone.has(referenceOf(entries.get("/Obj")) ?? 0);
    const own = { kept: !lost, lost };
    const written = entries.get("/K");
    const list = written && file.resolve(written);
    const kids = list?.text.startsWith("[") ? itemsOf(list) : written ? [written] : [];
    if (!kids.length) return own;
    const found = { kept: false, lost: false };
    for (const kid of kids) {
      const number = referenceOf(kid);
      if (number !== null && visited.has(number)) continue;
      if (number !== null) visited.add(number);
      const target = file.resolve(kid);
      const below = target?.text.startsWith("<<") ? trim(target, page) : own;
      found.kept ||= below.kept;
      found.lost ||= below.lost;
      if (below.kept || !below.lost) continue;
      if (number !== null) gone.add(number);
      if (kid !== written) file.edit(kid);
    }
    // These stand for the whole content, so they would still tell what was on the left-out pages.
    if (found.kept && found.lost) for (const key of ["/ActualText", "/Alt", "/E"]) file.removeEntry(element, key);
    return found;
  };
  const root = file.entry(file.catalog, "/StructTreeRoot");
  const found = root && trim(root, null);
  if (found?.lost && !found.kept) file.removeEntry(file.catalog, "/StructTreeRoot");
}
