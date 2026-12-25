/**
 * Takes fields and annotations out of a saved file. PDFium drops the content of a deleted page, but
 * the document-wide form and structure tree still hold its fields and notes, typed values included.
 */

/** What a file being built keeps. Pages are given by their object numbers. */
export interface FormScope {
  readonly kept: readonly number[];
  readonly left: readonly number[];
  /** Whether the fields will be drawn into the pages, so that no form remains. */
  readonly flatten: boolean;
}

/** A piece of an object, one character per byte. */
interface Part {
  /** Number of the object. */
  readonly owner: number;
  /** Where the piece starts in the file. */
  readonly at: number;
  readonly text: string;
}

interface ByteRange {
  readonly start: number;
  readonly end: number;
}

const TOKEN = /\s*(<<|>>|\[|\]|<[^<>]*>|\((?:\\[\s\S]|[^()\\])*\)|\/[^\s()[\]<>/%]*|\d+\s+\d+\s+R\b|[^\s()[\]<>/%]+)/y;
const TRAILER_KEYS = ["/Size", "/Root", "/Encrypt", "/ID"];

/**
 * Splits a dictionary or an array at its top level.
 * @param part Text that starts with the dictionary or array.
 * @returns Its keys and values, or its elements. Nothing for a single value.
 * @throws If the text is not what PDFium writes.
 */
function itemsOf(part: Part): Part[] {
  const token = new RegExp(TOKEN);
  const items: Part[] = [];
  const closing: string[] = [];
  let start = 0;
  do {
    const item = token.exec(part.text)?.[1];
    if (!item) throw new Error("unexpected syntax");
    const depth = closing.length;
    if (depth === 1) start = token.lastIndex - item.length;
    if (item === "<<" || item === "[") closing.push(item === "[" ? "]" : ">>");
    else if ((item === ">>" || item === "]") && closing.pop() !== item) throw new Error("unexpected syntax");
    if (depth && closing.length === 1)
      items.push({ ...part, at: part.at + start, text: part.text.slice(start, token.lastIndex) });
  } while (closing.length);
  return items;
}

/**
 * Reads what an item refers to.
 * @param item A value or an element.
 * @returns The object number, or null for a direct value.
 */
function referenceOf(item: Part): number | null {
  const number = /^(\d+)\s+\d+\s+R$/.exec(item.text)?.[1];
  return number === undefined ? null : Number(number);
}

/**
 * A file PDFium saved in full. Changed objects are appended, so that every other byte stays as it is
 * and the strings of an encrypted file stay valid.
 */
class SavedFile {
  private readonly decoder = new TextDecoder("latin1");
  private readonly objects = new Map<number, ByteRange>();
  private readonly cuts = new Map<number, ByteRange[]>();
  private readonly replaced = new Map<number, string>();
  private readonly table: number;
  private readonly trailer: Part;
  readonly catalog: Part;

  /**
   * @param data The bytes of the file.
   * @throws If the file is not one that PDFium saved in full.
   */
  constructor(private readonly data: Uint8Array<ArrayBuffer>) {
    this.table = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(this.decoder.decode(data.subarray(-128)))?.[1]);
    const section = this.decoder.decode(data.subarray(this.table));
    const trailer = /trailer\s*/.exec(section);
    if (!section.startsWith("xref") || !trailer) throw new Error("unexpected cross-reference table");
    const start = trailer.index + trailer[0].length;
    this.trailer = { owner: 0, at: this.table + start, text: section.slice(start) };
    this.readTable(section.slice(0, trailer.index));
    const catalog = this.entry(this.trailer, "/Root");
    if (!catalog) throw new Error("no catalog");
    this.catalog = catalog;
  }

  /**
   * Notes where every object starts and ends.
   * @param rows The cross-reference table.
   */
  private readTable(rows: string): void {
    const found: { number: number; start: number }[] = [];
    let number = 0;
    for (const [, first, , state] of rows.matchAll(/^(\d+) (\d+)(?: ([fn]))?/gm)) {
      if (state === "n") found.push({ number, start: Number(first) });
      number = state ? number + 1 : Number(first);
    }
    found.sort((a, b) => a.start - b.start);
    for (const [index, { number: owner, start }] of found.entries())
      this.objects.set(owner, { start, end: found[index + 1]?.start ?? this.table });
  }

  /**
   * Reads an object.
   * @param owner Its number.
   * @returns Its content, or null if the file has no such object.
   */
  object(owner: number): Part | null {
    const range = this.objects.get(owner);
    if (!range) return null;
    const text = this.decoder.decode(this.data.subarray(range.start, range.end));
    const header = /^(\d+)\s+\d+\s+obj\s*/.exec(text);
    if (Number(header?.[1]) !== owner) throw new Error("unexpected object");
    const start = header![0].length;
    return { owner, at: range.start + start, text: text.slice(start).replace(/\s*endobj\s*$/, "") };
  }

  /**
   * Finds an entry of a dictionary.
   * @param dictionary Text that starts with the dictionary.
   * @param key The key, with its slash.
   * @returns The whole entry and its value as written, or null if there is no such key.
   */
  private find(dictionary: Part, key: string): { whole: Part; value: Part } | null {
    const items = itemsOf(dictionary);
    const index = items.findIndex((item, at) => at % 2 === 0 && item.text === key);
    const [name, value] = items.slice(index, index + 2);
    if (index < 0 || !name || !value) return null;
    const text = dictionary.text.slice(name.at - dictionary.at, value.at - dictionary.at + value.text.length);
    return { whole: { ...name, text }, value };
  }

  /**
   * Reads a value of a dictionary, following a reference to another object.
   * @param dictionary Text that starts with the dictionary.
   * @param key The key, with its slash.
   * @returns The value, or null if there is none.
   */
  entry(dictionary: Part, key: string): Part | null {
    const value = this.find(dictionary, key)?.value;
    const number = value ? referenceOf(value) : null;
    return number === null ? (value ?? null) : this.object(number);
  }

  /**
   * Reads which object a dictionary names.
   * @param dictionary Text that starts with the dictionary.
   * @param key The key, with its slash.
   * @returns The object number, or null if there is none.
   */
  reference(dictionary: Part, key: string): number | null {
    const value = this.find(dictionary, key)?.value;
    return value ? referenceOf(value) : null;
  }

  /**
   * Lists the objects that an array in a dictionary refers to.
   * @param dictionary Text that starts with the dictionary.
   * @param key The key of the array, with its slash.
   * @returns The object numbers.
   */
  references(dictionary: Part, key: string): number[] {
    const list = this.entry(dictionary, key);
    return list ? itemsOf(list).flatMap((item) => referenceOf(item) ?? []) : [];
  }

  /**
   * Takes an entry out of a dictionary.
   * @param dictionary Text that starts with the dictionary.
   * @param key The key, with its slash.
   */
  removeEntry(dictionary: Part, key: string): void {
    const entry = this.find(dictionary, key);
    if (entry) this.cut(entry.whole);
  }

  /**
   * Takes references out of an array in a dictionary.
   * @param dictionary Text that starts with the dictionary.
   * @param key The key of the array, with its slash.
   * @param gone The object numbers to take out.
   */
  removeReferences(dictionary: Part, key: string, gone: ReadonlySet<number>): void {
    const list = this.entry(dictionary, key);
    for (const item of list ? itemsOf(list) : []) if (gone.has(referenceOf(item) ?? -1)) this.cut(item);
  }

  /**
   * Leaves a piece out of the object it belongs to.
   * @param part The piece.
   */
  private cut({ owner, at, text }: Part): void {
    const cuts = this.cuts.get(owner) ?? [];
    cuts.push({ start: at, end: at + text.length });
    this.cuts.set(owner, cuts);
  }

  /**
   * Gives an object other content, whatever else was taken out of it.
   * @param owner Number of the object.
   * @param text The new content.
   */
  replace(owner: number, text: string): void {
    this.replaced.set(owner, text);
  }

  /**
   * Writes the changes after the file.
   * @returns The new bytes, or the same ones if nothing changed.
   */
  write(): ArrayBuffer {
    const encoder = new TextEncoder();
    const parts = [this.data];
    let length = this.data.length;
    let rows = "";
    /**
     * Appends bytes.
     * @param part The bytes, or text to encode.
     */
    const add = (part: Uint8Array<ArrayBuffer> | string): void => {
      const bytes = typeof part === "string" ? encoder.encode(part) : part;
      parts.push(bytes);
      length += bytes.length;
    };
    for (const owner of new Set([...this.cuts.keys(), ...this.replaced.keys()])) {
      const range = this.objects.get(owner);
      if (!range) continue;
      rows += `${owner} 1\r\n${String(length).padStart(10, "0")} 00000 n\r\n`;
      const text = this.replaced.get(owner);
      if (text !== undefined) {
        add(`${owner} 0 obj\r\n${text}\r\nendobj\r\n`);
        continue;
      }
      let from = range.start;
      for (const { start, end } of this.cuts.get(owner)!.sort((a, b) => a.start - b.start)) {
        if (start > from) add(this.data.subarray(from, start));
        from = Math.max(from, end);
      }
      add(this.data.subarray(from, range.end));
    }
    if (!rows) return this.data.buffer;
    const table = length;
    add(`xref\r\n${rows}trailer\r\n<</Prev ${this.table}`);
    for (const key of TRAILER_KEYS) {
      const entry = this.find(this.trailer, key)?.whole;
      if (entry) add(this.data.subarray(entry.at, entry.at + entry.text.length));
    }
    add(`>>\r\nstartxref\r\n${table}\r\n%%EOF\r\n`);
    const output = new Uint8Array(length);
    let at = 0;
    for (const part of parts) {
      output.set(part, at);
      at += part.length;
    }
    return output.buffer;
  }
}

/**
 * Empties the left-out pages of a file, which stay in place, and takes out the fields and
 * annotations that are only on them. The whole form goes if the copy will be flattened. Fields that
 * are on no page at all stay.
 * @param bytes A file PDFium saved in full.
 * @param scope What to keep.
 * @returns The changed file. Save it again to drop the old objects.
 * @throws If the file has a structure PDFium does not write.
 */
export function trimForm(bytes: ArrayBuffer, scope: FormScope): ArrayBuffer {
  const file = new SavedFile(new Uint8Array(bytes));
  /**
   * Lists the annotations of pages.
   * @param pages Object numbers of the pages.
   * @returns Object numbers of the annotations.
   */
  const annotationsOn = (pages: readonly number[]): number[] =>
    pages.flatMap((number) => {
      const page = file.object(number);
      return page ? file.references(page, "/Annots") : [];
    });
  const kept = new Set(scope.kept);
  const left = scope.left.filter((number) => !kept.has(number));
  const shown = new Set(annotationsOn(scope.kept));
  const gone = new Set(annotationsOn(left).filter((number) => !shown.has(number)));
  for (const number of left) {
    const page = file.object(number);
    const parent = page && file.reference(page, "/Parent");
    if (parent !== null) file.replace(number, `<</Type/Page/MediaBox[0 0 9 9]/Parent ${parent} 0 R>>`);
  }

  /**
   * Tells whether a part of a field shows the value of the field: not one with a value of its own,
   * and not a button that is off.
   * @param number Object number of the part.
   * @returns Whether it does.
   */
  const showsValue = (number: number): boolean => {
    const part = file.object(number);
    return !!part && !file.entry(part, "/V") && file.entry(part, "/AS")?.text !== "/Off";
  };

  const visited = new Set<number>();
  /**
   * Decides whether a field stays, after its parts.
   * @param number Object number of a field, a group of fields or a widget.
   */
  const trimField = (number: number): void => {
    const field = visited.has(number) ? null : file.object(number);
    visited.add(number);
    const kids = field ? file.references(field, "/Kids") : [];
    if (!field || !kids.length) return;
    kids.forEach(trimField);
    const stay = kids.filter((kid) => !gone.has(kid));
    if (stay.length === kids.length) return;
    if (!stay.length) {
      gone.add(number);
      return;
    }
    if (!stay.some(showsValue)) file.removeEntry(field, "/V");
    if (!file.entry(field, "/Opt")) {
      file.removeReferences(field, "/Kids", gone);
      return;
    }
    // The export values in /Opt match the widgets by position, so an empty widget takes the place.
    for (const kid of kids) {
      if (gone.delete(kid))
        file.replace(kid, `<</Type/Annot/Subtype/Widget/Rect[0 0 0 0]/AS/Off/Parent ${number} 0 R>>`);
    }
  };

  const form = file.entry(file.catalog, "/AcroForm");
  if (form) {
    file.references(form, "/Fields").forEach(trimField);
    for (const key of ["/Fields", "/CO"]) file.removeReferences(form, key, gone);
    // A second copy of every value, which the editor does not keep up to date either.
    if (left.length) file.removeEntry(form, "/XFA");
    if (scope.flatten) file.removeEntry(file.catalog, "/AcroForm");
  }
  // Null, so that a button, a script or the structure tree that names one of them no longer keeps it.
  for (const number of gone) file.replace(number, "null");
  return file.write();
}
