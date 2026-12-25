import { itemsOf, referenceOf, type Part, type SavedFile } from "./saved-file";

/** The kinds of resources that can hold a drawing, and so the content of a page. */
const KINDS = ["/XObject", "/Pattern", "/ExtGState", "/Font"];
const LATIN = new TextDecoder("latin1");

/** Something that content can use by name. */
interface Resource {
  readonly name: Part;
  readonly value: Part;
  /** Whether it is a drawing or a picture: not a plain font, line width or opacity. */
  readonly draws: boolean;
  /** Object numbers of the streams that draw it. None for a picture. */
  readonly streams: readonly number[];
}

/** A dictionary of resources. Pages and drawings can share it. */
interface Resources {
  readonly id: string;
  /** What it holds, by kind and name. */
  readonly items: ReadonlyMap<string, Resource>;
}

/**
 * Takes drawings that only left-out pages use out of the resources of the pages that stay. Many
 * files give every page the same list of all pictures.
 * @param file The file.
 * @param pages Object numbers of the pages that stay and of those that are left out.
 * @param decode Reads streams by object number.
 */
export function trimResources(
  file: SavedFile,
  pages: { readonly kept: readonly number[]; readonly left: readonly number[] },
  decode: (numbers: readonly number[]) => readonly string[],
): void {
  const known = new Map<string, Resources>();
  const drawnBy = new Map<string, readonly number[]>();
  /**
   * Finds the resources of a page or a drawing.
   * @param holder Its dictionary.
   * @returns The resources, or null if it has none of its own.
   */
  const resourcesIn = (holder: Part): Resources | null => {
    const value = file.value(holder, "/Resources");
    const part = value && file.resolve(value);
    if (!part) return null;
    const id = identity(value);
    const resources = known.get(id) ?? { id, items: readResources(file, part, drawnBy) };
    known.set(id, resources);
    return resources;
  };
  const inherited = new Map<number, Resources>();
  /**
   * Finds the resources of a page or a branch of the page tree, its own or those above it.
   * @param number Its object number.
   * @returns The resources.
   */
  const resourcesOf = (number: number): Resources => {
    const found = inherited.get(number) ?? { id: "", items: new Map() };
    if (inherited.has(number)) return found;
    inherited.set(number, found);
    const holder = file.object(number);
    const parent = holder && file.reference(holder, "/Parent");
    // Looks above in any case, as the list there needs trimming too.
    const above = parent === null ? found : resourcesOf(parent);
    const resources = (holder && resourcesIn(holder)) ?? above;
    inherited.set(number, resources);
    return resources;
  };

  const elsewhere = new Set<string>();
  const searched = new Set<Resources>();
  /**
   * Notes every drawing that a left-out page can use, also inside other drawings.
   * @param resources The resources of the page or the drawing.
   */
  const search = (resources: Resources | null): void => {
    if (!resources || searched.has(resources)) return;
    searched.add(resources);
    for (const { draws, value, streams } of resources.items.values()) {
      if (!draws) continue;
      elsewhere.add(identity(value));
      for (const holder of [file.resolve(value), ...streams.map((stream) => file.object(stream))])
        if (holder?.text.startsWith("<<")) search(resourcesIn(holder));
    }
  };
  for (const page of pages.left) search(resourcesOf(page));
  if (!elsewhere.size) return;

  const names = new Map<number, ReadonlySet<string>>();
  const unread = new Set<number>();
  // By the place of the entry, as two dictionaries can share one list of drawings.
  const used = new Set<string>();
  const visited = new Set<string>();
  /**
   * Notes what a stream uses, and what that uses in turn.
   * @param stream Object number of the stream.
   * @param around The resources it uses if it has none of its own.
   * @param page The resources of the page, where viewers look for what is missing elsewhere.
   */
  const follow = (stream: number, around: Resources, page: Resources): void => {
    const dictionary = file.object(stream);
    const resources = (dictionary?.text.startsWith("<<") && resourcesIn(dictionary)) || around;
    const visit = [stream, resources.id, page.id].join();
    if (visited.has(visit)) return;
    visited.add(visit);
    if (!names.has(stream)) unread.add(stream);
    for (const name of names.get(stream) ?? [])
      for (const kind of KINDS) {
        const resource = resources.items.get(kind + name) ?? page.items.get(kind + name);
        if (!resource) continue;
        used.add(identity(resource.name));
        const font = kind === "/Font" && resource.draws ? file.resolve(resource.value) : null;
        const inside = (font && resourcesIn(font)) ?? resources;
        for (const inner of resource.streams) {
          follow(inner, inside, page);
          // PDFium takes what a mask lacks from the page, other viewers from the drawing around it.
          if (kind === "/ExtGState") follow(inner, page, page);
        }
      }
  };
  // Only what is drawn tells what else is needed, so this goes on until nothing new turns up.
  do {
    const numbers = [...unread];
    const contents = numbers.length ? decode(numbers) : [];
    if (contents.length !== numbers.length) throw new Error("streams could not be read");
    for (const [index, number] of numbers.entries()) names.set(number, namesIn(contents[index]!));
    unread.clear();
    visited.clear();
    for (const number of pages.kept) {
      const page = file.object(number);
      const resources = resourcesOf(number);
      for (const stream of page ? [...contentOf(file, page), ...appearancesOn(file, page)] : [])
        follow(stream, resources, resources);
    }
  } while (unread.size);

  for (const { items } of known.values())
    for (const resource of items.values()) {
      if (!resource.draws || used.has(identity(resource.name)) || !elsewhere.has(identity(resource.value))) continue;
      file.edit(resource.name);
      file.edit(resource.value);
    }
}

/**
 * Tells what a value stands for.
 * @param value A value as written.
 * @returns A key that is the same for the same object, or the same place in the file.
 */
function identity(value: Part): string {
  return String(referenceOf(value) ?? `${value.owner}:${value.at}`);
}

/**
 * Reads a dictionary of resources.
 * @param file The file.
 * @param part The dictionary.
 * @param drawnBy The streams of resources read before, as many pages list the same ones. Gets more.
 * @returns What it holds, by kind and name.
 */
function readResources(file: SavedFile, part: Part, drawnBy: Map<string, readonly number[]>): Map<string, Resource> {
  const resources = new Map<string, Resource>();
  for (const kind of KINDS) {
    const list = file.entry(part, kind);
    const items = list ? itemsOf(list) : [];
    for (let index = 0; index + 1 < items.length; index += 2) {
      const [name, value] = [items[index]!, items[index + 1]!];
      const id = kind + identity(value);
      const streams = drawnBy.get(id) ?? streamsOf(file, kind, value);
      drawnBy.set(id, streams);
      const draws = kind === "/XObject" || kind === "/Pattern" || streams.length > 0;
      resources.set(kind + plain(name.text), { name, value, draws, streams });
    }
  }
  return resources;
}

/**
 * Lists the streams that draw a resource.
 * @param file The file.
 * @param kind The kind of the resource.
 * @param value The resource as written.
 * @returns Their object numbers.
 */
function streamsOf(file: SavedFile, kind: string, value: Part): number[] {
  const target = file.resolve(value);
  if (!target?.text.startsWith("<<")) return [];
  if (kind === "/Font") {
    const glyphs = file.entry(target, "/CharProcs");
    return glyphs ? Array.from(file.entries(glyphs).values()).flatMap((glyph) => referenceOf(glyph) ?? []) : [];
  }
  const mask = kind === "/ExtGState" ? file.entry(target, "/SMask") : null;
  const group = mask?.text.startsWith("<<") ? file.reference(mask, "/G") : null;
  const isPicture = file.entry(target, "/Subtype")?.text === "/Image";
  const stream = kind === "/ExtGState" ? group : isPicture ? null : referenceOf(value);
  return stream === null ? [] : [stream];
}

/**
 * Lists the content streams of a page.
 * @param file The file.
 * @param page The page.
 * @returns Their object numbers.
 */
function contentOf(file: SavedFile, page: Part): number[] {
  const value = file.value(page, "/Contents");
  const list = value && file.resolve(value);
  if (!list) return [];
  return (list.text.startsWith("[") ? itemsOf(list) : [value]).flatMap((item) => referenceOf(item) ?? []);
}

/**
 * Lists the streams that draw the annotations on a page.
 * @param file The file.
 * @param page The page.
 * @returns Their object numbers.
 */
function appearancesOn(file: SavedFile, page: Part): number[] {
  const list = file.entry(page, "/Annots");
  return (list ? itemsOf(list) : []).flatMap((item) => {
    const annotation = file.resolve(item);
    const looks = annotation && file.entry(annotation, "/AP");
    return Array.from(looks ? file.entries(looks).values() : []).flatMap((look) => {
      const target = file.resolve(look);
      // Either a stream, or a dictionary with one for every state.
      const states = target && !file.value(target, "/Length") ? file.entries(target).values() : [look];
      return Array.from(states).flatMap((state) => referenceOf(state) ?? []);
    });
  });
}

/**
 * Lists the names in some content. Those in text and picture data count too, which is harmless.
 * @param content Decoded content.
 * @returns The names, with their slashes.
 */
function namesIn(content: string): Set<string> {
  return new Set(Array.from(content.matchAll(/\/[^\0\t\n\f\r ()<>[\]{}/%]*/g), ([name]) => plain(name)));
}

/**
 * Resolves the escapes in a name.
 * @param name The name as written.
 * @returns The name itself, decoded the way content is.
 */
function plain(name: string): string {
  return name.replace(/#([\dA-Fa-f]{2})/g, (_, code: string) => LATIN.decode(Uint8Array.of(parseInt(code, 16))));
}
