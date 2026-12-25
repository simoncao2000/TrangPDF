/** Reads and changes a file PDFium saved in full, without touching the bytes that stay. */

/** A piece of an object, one character per byte. */
export interface Part {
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

/** Bytes to write something else for. */
interface Edit extends ByteRange {
  readonly text: string;
}

const TOKEN =
  /\s*(<<|>>|\[|\]|<[^<>]*>|\([^()\\]*(?:\\[\s\S][^()\\]*)*\)|\/[^\s()[\]<>/%]*|\d+\s+\d+\s+R\b|[^\s()[\]<>/%]+)/y;
/** Where a dictionary ends and the data of its stream starts. */
const STREAM = />>stream\r\n/;
/** Bytes that hold the dictionary of nearly every stream, so its data is not read as text. */
const HEAD = 2048;
const TRAILER_KEYS = ["/Root", "/Encrypt", "/ID"];

/**
 * Splits a dictionary or an array at its top level.
 * @param part Text that starts with the dictionary or array.
 * @returns Its keys and values, or its elements. Nothing for a single value.
 * @throws If the text is not what PDFium writes.
 */
export function itemsOf(part: Part): Part[] {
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
      items.push({
        ...part,
        at: part.at + start,
        text: part.text.slice(start, token.lastIndex),
      });
  } while (closing.length);
  return items;
}

/**
 * Reads what an item refers to.
 * @param item A value or an element.
 * @returns The object number, or null for a direct value.
 */
export function referenceOf(item: Part | null | undefined): number | null {
  const number = /^(\d+)\s+\d+\s+R$/.exec(item?.text ?? "")?.[1];
  return number === undefined ? null : Number(number);
}

/** Collects the bytes of a file, and where its objects start. */
class Output {
  private readonly encoder = new TextEncoder();
  private readonly parts: Uint8Array<ArrayBuffer>[] = [];
  private length = 0;
  private rows = "";

  /** @returns Whether any object was written. */
  get changed(): boolean {
    return this.rows !== "";
  }

  /**
   * Appends bytes.
   * @param part The bytes, or text to encode.
   */
  add(part: Uint8Array<ArrayBuffer> | string): void {
    const bytes = typeof part === "string" ? this.encoder.encode(part) : part;
    this.parts.push(bytes);
    this.length += bytes.length;
  }

  /**
   * Notes that an object starts here.
   * @param number Its number.
   */
  startObject(number: number): void {
    this.rows += `${number} 1\r\n${String(this.length).padStart(10, "0")} 00000 n\r\n`;
  }

  /**
   * Writes the cross-reference table and the trailer.
   * @param entries The entries of the trailer.
   * @returns The whole file.
   */
  finish(entries: readonly (Uint8Array<ArrayBuffer> | string)[]): ArrayBuffer {
    const table = this.length;
    this.add(`xref\r\n${this.rows}trailer\r\n<<`);
    for (const entry of entries) this.add(entry);
    this.add(`>>\r\nstartxref\r\n${table}\r\n%%EOF\r\n`);
    const output = new Uint8Array(this.length);
    let at = 0;
    for (const part of this.parts) {
      output.set(part, at);
      at += part.length;
    }
    return output.buffer;
  }
}

/**
 * A file PDFium saved in full. Changed objects are appended, so that every other byte stays as it is
 * and the strings of an encrypted file stay valid.
 */
export class SavedFile {
  private readonly decoder = new TextDecoder("latin1");
  private readonly objects = new Map<number, ByteRange>();
  private readonly edits = new Map<number, Edit[]>();
  private readonly replaced = new Map<number, string>();
  /** Pieces to write as objects of their own, by where they start. */
  private readonly shared = new Map<number, { readonly number: number; readonly part: Part }>();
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
    this.trailer = {
      owner: 0,
      at: this.table + start,
      text: section.slice(start),
    };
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
      this.objects.set(owner, {
        start,
        end: found[index + 1]?.start ?? this.table,
      });
  }

  /**
   * Reads an object.
   * @param owner Its number.
   * @returns Its content, for a stream only the dictionary, or null if the file has no such object.
   */
  object(owner: number): Part | null {
    const range = this.objects.get(owner);
    if (!range) return null;
    const head = this.decoder.decode(this.data.subarray(range.start, Math.min(range.end, range.start + HEAD)));
    const whole = STREAM.test(head) || range.end - range.start <= HEAD;
    const text = whole ? head : this.decoder.decode(this.data.subarray(range.start, range.end));
    const header = /^(\d+)\s+\d+\s+obj\s*/.exec(text);
    if (Number(header?.[1]) !== owner) throw new Error("unexpected object");
    const start = header![0].length;
    const stream = STREAM.exec(text);
    const end = stream ? stream.index + 2 : /\s*endobj\s*$/.exec(text)?.index;
    return { owner, at: range.start + start, text: text.slice(start, end) };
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
   * Follows a reference.
   * @param value A value or an element.
   * @returns The object it refers to, null if there is no such object, or the value itself.
   */
  resolve(value: Part): Part | null {
    const number = referenceOf(value);
    return number === null ? value : this.object(number);
  }

  /**
   * Lists the entries of a dictionary.
   * @param dictionary Text that starts with the dictionary.
   * @returns The values as written, by key.
   */
  entries(dictionary: Part): Map<string, Part> {
    const items = itemsOf(dictionary);
    return new Map(items.flatMap((item, at) => (at % 2 ? [[items[at - 1]!.text, item] as const] : [])));
  }

  /**
   * Reads a value of a dictionary as written.
   * @param dictionary Text that starts with the dictionary.
   * @param key The key, with its slash.
   * @returns The value, or null if there is none.
   */
  value(dictionary: Part, key: string): Part | null {
    return this.find(dictionary, key)?.value ?? null;
  }

  /**
   * Reads a value of a dictionary, following a reference to another object.
   * @param dictionary Text that starts with the dictionary.
   * @param key The key, with its slash.
   * @returns The value, or null if there is none.
   */
  entry(dictionary: Part, key: string): Part | null {
    const value = this.value(dictionary, key);
    return value && this.resolve(value);
  }

  /**
   * Reads which object a dictionary names.
   * @param dictionary Text that starts with the dictionary.
   * @param key The key, with its slash.
   * @returns The object number, or null if there is none.
   */
  reference(dictionary: Part, key: string): number | null {
    return referenceOf(this.value(dictionary, key));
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
    if (entry) this.edit(entry.whole);
  }

  /**
   * Gives a dictionary an entry, in place of the one it has with that key.
   * @param dictionary Text that starts with the dictionary.
   * @param key The key, with its slash.
   * @param value The value to write. Must hold no text strings, which an encrypted file ties to their object.
   */
  setEntry(dictionary: Part, key: string, value: string): void {
    this.removeEntry(dictionary, key);
    this.edit({ ...dictionary, at: dictionary.at + 2, text: "" }, `${key} ${value} `);
  }

  /**
   * Makes a value usable in several places.
   * @param value A value as written.
   * @returns What to write there: a reference, or the value itself if it is no dictionary.
   */
  share(value: Part): string {
    if (!value.text.startsWith("<<")) return value.text;
    // shortcut: a text string in it is garbled in an encrypted file, which ties strings to their
    // object. Decrypt them if a file turns up whose page tree holds more than numbers and references.
    const known = this.shared.get(value.at) ?? { number: this.size + this.shared.size, part: value };
    this.shared.set(value.at, known);
    return `${known.number} 0 R`;
  }

  /**
   * Takes references out of an array in a dictionary.
   * @param dictionary Text that starts with the dictionary.
   * @param key The key of the array, with its slash.
   * @param gone The object numbers to take out.
   */
  removeReferences(dictionary: Part, key: string, gone: ReadonlySet<number>): void {
    const list = this.entry(dictionary, key);
    for (const item of list ? itemsOf(list) : []) if (gone.has(referenceOf(item) ?? -1)) this.edit(item);
  }

  /**
   * Writes something else for a piece of an object. An edit around another one wins.
   * @param part The piece.
   * @param text What to write, or nothing to leave the piece out.
   */
  edit({ owner, at, text: { length } }: Part, text = ""): void {
    const edits = this.edits.get(owner) ?? [];
    edits.push({ start: at, end: at + length, text });
    this.edits.set(owner, edits);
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
    const output = new Output();
    output.add(this.data);
    for (const owner of new Set([...this.edits.keys(), ...this.replaced.keys()])) {
      const range = this.objects.get(owner);
      if (!range) continue;
      output.startObject(owner);
      const text = this.replaced.get(owner);
      if (text !== undefined) {
        output.add(`${owner} 0 obj\r\n${text}\r\nendobj\r\n`);
        continue;
      }
      this.copy(output, owner, range);
    }
    for (const { number, part } of this.shared.values()) {
      output.startObject(number);
      output.add(`${number} 0 obj\r\n`);
      this.copy(output, part.owner, { start: part.at, end: part.at + part.text.length });
      output.add("\r\nendobj\r\n");
    }
    return output.changed ? output.finish([`/Prev ${this.table}`, ...this.trailerEntries()]) : this.data.buffer;
  }

  /**
   * Writes a piece of an object with the edits made in it.
   * @param output Where to write.
   * @param owner Number of the object.
   * @param range The piece.
   */
  private copy(output: Output, owner: number, range: ByteRange): void {
    let from = range.start;
    const edits = this.edits.get(owner)?.sort((a, b) => a.start - b.start || a.end - b.end) ?? [];
    for (const { start, end, text } of edits) {
      if (start < from || end > range.end) continue;
      output.add(this.data.subarray(from, start));
      output.add(text);
      from = end;
    }
    output.add(this.data.subarray(from, range.end));
  }

  /**
   * Builds a small file with streams of this one as attachments. PDFium hands attachments out
   * decoded and decrypted, which it does not do for other streams.
   * @param numbers Object numbers of the streams.
   * @returns The file. Its attachments are in the order of the numbers.
   */
  attach(numbers: readonly number[]): ArrayBuffer {
    const output = new Output();
    output.add("%PDF-1.7\r\n");
    const needed = new Set([this.catalog.owner, ...numbers, this.reference(this.trailer, "/Encrypt")]);
    // A stream dictionary may name its filter or length in another object.
    for (const number of numbers)
      for (const [found] of this.object(number)?.text.matchAll(/\d+(?=\s+\d+\s+R\b)/g) ?? []) needed.add(Number(found));
    for (const owner of needed) {
      const range = owner === null ? null : this.objects.get(owner);
      if (!range) continue;
      output.startObject(owner!);
      if (owner !== this.catalog.owner) output.add(this.data.subarray(range.start, range.end));
      else {
        // PDFium wants a file name. A stream passes for one, and needs no string to be encrypted.
        const files = numbers.map((number) => `()<</F ${number} 0 R/EF<</F ${number} 0 R>>>>`).join("");
        const names = `/Names<</EmbeddedFiles<</Names[${files}]>>>>`;
        output.add(`${owner} 0 obj\r\n<</Type/Catalog/Pages<</Type/Pages/Count 0/Kids[]>>${names}>>\r\nendobj\r\n`);
      }
    }
    return output.finish(this.trailerEntries());
  }

  /** @returns The entries every trailer of this file needs. */
  private trailerEntries(): (Uint8Array<ArrayBuffer> | string)[] {
    const kept = TRAILER_KEYS.flatMap((key) => {
      const entry = this.find(this.trailer, key)?.whole;
      return entry ? [this.data.subarray(entry.at, entry.at + entry.text.length)] : [];
    });
    return [`/Size ${this.size + this.shared.size}`, ...kept];
  }

  /** @returns The number after that of the last object. */
  private get size(): number {
    return Number(this.value(this.trailer, "/Size")?.text);
  }
}
