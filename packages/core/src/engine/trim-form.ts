import type { SavedFile } from "./saved-file";

/**
 * Takes fields that are only on left-out pages out of the form. Fields on no page at all stay.
 * @param file The file.
 * @param gone The annotations taken out. Gets the fields that go with them.
 */
export function trimForm(file: SavedFile, gone: Set<number>): void {
  const form = file.entry(file.catalog, "/AcroForm");
  if (!form) return;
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
    // The export values in /Opt match the buttons by position, so an empty one takes the place.
    for (const kid of kids)
      if (gone.delete(kid))
        file.replace(kid, `<</Type/Annot/Subtype/Widget/Rect[0 0 0 0]/AS/Off/Parent ${number} 0 R>>`);
  };

  file.references(form, "/Fields").forEach(trimField);
  for (const key of ["/Fields", "/CO"]) file.removeReferences(form, key, gone);
  // A second copy of every value, which the editor does not keep up to date either.
  file.removeEntry(form, "/XFA");
}
