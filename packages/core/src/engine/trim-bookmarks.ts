import type { Part, SavedFile } from "./saved-file";

/** Where a bookmark leads. */
export type BookmarkTarget = "kept" | "left" | "nowhere";

interface Bookmark {
  readonly number: number;
  readonly part: Part;
  readonly target: BookmarkTarget | undefined;
  readonly below: readonly Bookmark[];
}

/** A bookmark that stays, and how many show below it. */
interface Kept extends Bookmark {
  readonly shown: number;
}

/**
 * Takes out the bookmarks of left-out pages. One that has others below it that stay remains.
 * @param file The file.
 * @param targets Where every bookmark leads, in reading order.
 * @param gone Objects taken out. Gets the bookmarks that go.
 */
export function trimBookmarks(file: SavedFile, targets: readonly BookmarkTarget[], gone: Set<number>): void {
  const visited = new Set<number>();
  /**
   * Reads the bookmarks below another one, in the order PDFium does.
   * @param parent The bookmark, or the root.
   * @returns The bookmarks.
   */
  const read = (parent: Part): Bookmark[] => {
    const marks: Bookmark[] = [];
    let number = file.reference(parent, "/First");
    while (number !== null && !visited.has(number)) {
      const part = file.object(number);
      if (!part?.text.startsWith("<<")) break;
      const target = targets[visited.size];
      visited.add(number);
      marks.push({ number, part, target, below: read(part) });
      number = file.reference(part, "/Next");
    }
    return marks;
  };

  /**
   * Trims the bookmarks below another one.
   * @param parent The bookmark, or the root.
   * @param marks The bookmarks below it.
   * @returns How many stay, how many of all below show, and whether any went at any depth.
   */
  const trim = (parent: Part, marks: readonly Bookmark[]): { stay: number; shown: number; changed: boolean } => {
    const stay: Kept[] = [];
    let changed = false;
    for (const mark of marks) {
      const inside = trim(mark.part, mark.below);
      const goes = !inside.stay && (mark.target === "left" || (mark.target === "nowhere" && mark.below.length > 0));
      if (goes) gone.add(mark.number);
      else stay.push({ ...mark, shown: inside.shown });
      changed ||= goes || inside.changed;
    }
    if (stay.length < marks.length) relink(parent, stay);
    // Negative for a closed bookmark, and missing where there is nothing to count.
    const count = Number(file.entry(parent, "/Count")?.text ?? 0);
    const inside = stay.reduce((sum, { shown }) => sum + 1 + shown, 0);
    if (changed && count && inside) file.setEntry(parent, "/Count", String(count < 0 ? -inside : inside));
    if (changed && !inside) file.removeEntry(parent, "/Count");
    return { stay: stay.length, shown: count > 0 ? inside : 0, changed };
  };

  /**
   * Chains the bookmarks that stay.
   * @param parent The bookmark above them, or the root.
   * @param stay The bookmarks.
   */
  const relink = (parent: Part, stay: readonly Bookmark[]): void => {
    /**
     * Points an entry at a bookmark, or takes it out.
     * @param from The dictionary.
     * @param key The entry.
     * @param to The bookmark.
     */
    const point = (from: Part, key: string, to: Bookmark | undefined): void => {
      if (to) file.setEntry(from, key, `${to.number} 0 R`);
      else file.removeEntry(from, key);
    };
    point(parent, "/First", stay[0]);
    point(parent, "/Last", stay.at(-1));
    for (const [index, { part }] of stay.entries()) {
      point(part, "/Prev", stay[index - 1]);
      point(part, "/Next", stay[index + 1]);
    }
  };

  const root = targets.includes("left") ? file.entry(file.catalog, "/Outlines") : null;
  const marks = root ? read(root) : [];
  // In a damaged list PDFium can find others, and then the targets belong to other bookmarks.
  if (root && (visited.size !== targets.length || !trim(root, marks).stay)) file.removeEntry(file.catalog, "/Outlines");
}
