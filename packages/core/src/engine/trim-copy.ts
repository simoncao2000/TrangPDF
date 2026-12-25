import { SavedFile } from "./saved-file";
import { trimBookmarks, type BookmarkTarget } from "./trim-bookmarks";
import { trimForm } from "./trim-form";
import { trimResources } from "./trim-resources";
import { trimStructure } from "./trim-structure";
import { settlePages } from "./trim-tree";

/** What a file being built keeps. Pages are given by their object numbers. */
export interface CopyScope {
  readonly kept: readonly number[];
  readonly left: readonly number[];
  /** Whether the fields will be drawn into the pages, so that no form remains. */
  readonly flatten: boolean;
  /** Where every bookmark leads, in reading order. */
  readonly bookmarks: readonly BookmarkTarget[];
  /**
   * Reads the attachments of a file that is encrypted like this one.
   * @param file The file.
   * @returns Their bytes, one character per byte.
   */
  readonly readAttachments: (file: ArrayBuffer) => string[];
}

/**
 * Prepares a file for PDFium to build a new one from: gives the pages the settings they inherit,
 * empties the left-out ones, which stay in place, and takes out what is only on them.
 * PDFium drops the content of a page it deletes, but the form, the structure tree, the bookmarks
 * and shared resources still hold pieces of it. The form goes if the copy will be flattened.
 * @param bytes A file PDFium saved in full.
 * @param scope What to keep.
 * @returns The changed file. Save it again to drop the old objects.
 * @throws If the file has a structure PDFium does not write.
 */
export function trimCopy(bytes: ArrayBuffer, scope: CopyScope): ArrayBuffer {
  const file = new SavedFile(new Uint8Array(bytes));
  const kept = new Set(scope.kept);
  const left = new Set(scope.left.filter((number) => !kept.has(number)));
  settlePages(file, [...kept, ...left], scope.flatten);
  if (left.size) {
    /**
     * Lists the annotations of pages.
     * @param pages Object numbers of the pages.
     * @returns Object numbers of the annotations.
     */
    const annotationsOn = (pages: Iterable<number>): number[] =>
      Array.from(pages).flatMap((number) => {
        const page = file.object(number);
        return page ? file.references(page, "/Annots") : [];
      });
    const shown = new Set(annotationsOn(kept));
    const gone = new Set(annotationsOn(left).filter((number) => !shown.has(number)));
    trimStructure(file, left, gone);
    trimForm(file, gone);
    trimBookmarks(file, scope.bookmarks, gone);
    trimResources(file, { kept: [...kept], left: [...left] }, (numbers) => scope.readAttachments(file.attach(numbers)));
    for (const number of left) {
      const page = file.object(number);
      const parent = page && file.reference(page, "/Parent");
      if (parent !== null) file.replace(number, `<</Type/Page/MediaBox[0 0 9 9]/Parent ${parent} 0 R>>`);
    }
    // Null, so that a button, a script or a list that names one of them no longer keeps it.
    for (const number of gone) file.replace(number, "null");
  }
  if (scope.flatten) file.removeEntry(file.catalog, "/AcroForm");
  return file.write();
}
