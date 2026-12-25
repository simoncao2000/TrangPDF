import { referenceOf, type Part, type SavedFile } from "./saved-file";

/** What a page takes from the page tree above it when it has none of its own. */
const INHERITED = ["/Resources", "/MediaBox", "/CropBox", "/Rotate"];

/** A page or a branch of the page tree. */
interface Node {
  readonly part: Part;
  readonly entries: ReadonlyMap<string, Part>;
}

/**
 * Gives pages the settings they inherit. PDFium moves pages to other branches of the page tree, and
 * draws annotations into them, as if they had no such settings.
 * @param file The file.
 * @param pages Object numbers of all pages.
 * @param flatten Whether annotations will be drawn into the pages.
 */
export function settlePages(file: SavedFile, pages: readonly number[], flatten: boolean): void {
  const chains = new Map<number, readonly Node[]>();
  /**
   * Lists a page or a branch of the page tree and what is above it.
   * @param number Its object number.
   * @returns The nodes, up to the root of the tree.
   */
  const chainOf = (number: number): readonly Node[] => {
    const known = chains.get(number);
    if (known) return known;
    chains.set(number, []);
    const part = file.object(number);
    if (!part) return [];
    const node = { part, entries: file.entries(part) };
    const parent = referenceOf(node.entries.get("/Parent"));
    const chain = [node, ...(parent === null ? [] : chainOf(parent))];
    chains.set(number, chain);
    return chain;
  };

  const branches = new Set<Node>();
  for (const number of pages) {
    const [page, ...above] = chainOf(number);
    const root = above.at(-1);
    for (const node of above) if (node !== root) branches.add(node);
    for (const key of INHERITED) {
      const holder = page?.entries.has(key) ? null : above.find(({ entries }) => entries.has(key));
      if (holder && (flatten || holder !== root)) file.setEntry(page!.part, key, file.share(holder.entries.get(key)!));
    }
  }
  // A page that is moved here must not get them.
  for (const { part } of branches) for (const key of INHERITED) file.removeEntry(part, key);
}
