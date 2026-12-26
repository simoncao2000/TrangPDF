# Saving and files

> **TL;DR:** A save builds a new PDF in the worker, opens it again to check it, and only then writes it to disk.

**After this page** you can follow a save from the click to the disk, and say where it can stop. New words are in the [Glossary](../glossary#document-and-files).

## Why this matters to you

- Losing someone's file is the worst bug this app can have.
- Saving, exporting, extracting pages and flattening share one path, so a change there reaches all four.
- Browsers differ a lot here. Code that works in Chrome may do nothing in Safari.

## The mental model

> **TL;DR:** Ask where first, build second, check third, write last.

```mermaid
flowchart TB
  button["Save"] -->|asks for a place| target["Save target"]
  target -->|then asks for bytes| session["Session"]
  session -->|sends the page list| assemble["assemble in the worker"]
  assemble -->|opens the result again| check["Page count check"]
  check -->|passes the bytes on| write["Write to disk"]
  write -->|marks the saved point| session
  class check focus
```

Why ask for the place first? Browsers only show a file picker or a permission question right after a click. Building the file takes time, and by then the browser would refuse.

## Two ways to write a file

> **TL;DR:** Chromium browsers write back to the same file, and other browsers download a copy.

|                  | Chrome, Edge            | Safari, Firefox       |
| ---------------- | ----------------------- | --------------------- |
| Open             | File System Access API  | A file input          |
| Save             | Writes to the same file | Downloads a copy      |
| Recent files     | Can be opened again     | Only the name is kept |
| `canSaveInPlace` | `true`                  | `false`               |

The UI never checks the browser's name. It reads `canSaveInPlace` from the [`FileAdapter`](../../../packages/shared/src/file-adapter.ts#FileAdapter). The browser version is [`createWebFileAdapter`](../../../packages/platform/src/web/web-file-adapter.ts#createWebFileAdapter). Recent files are kept in IndexedDB, the browser's own database, at most 12 of them ([`RECENT_LIMIT`](../../../packages/platform/src/web/recent-store.ts#RECENT_LIMIT)).

## Building the file

> **TL;DR:** `assemble` copies the first page's document, brings in pages from other files, puts them in order and checks the result.

[`assemble`](../../../packages/core/src/engine/pdfium-engine.ts#assemble) takes one part per page: which document, which page, how much extra rotation. It then does this:

1. Writes edited pages back into their documents ([`writeHeldPages`](../../../packages/core/src/engine/pdfium-engine.ts#writeHeldPages)).
2. Copies the document the first page comes from. This keeps its bookmarks, metadata and form.
3. Trims the copy: takes out what belongs only to pages that are left out. See [trimming](#trimming-why-extracting-one-page-gives-a-small-file).
4. Imports pages from other open documents.
5. Moves the pages into order and deletes the rest.
6. Turns pages, drops removed annotations, and flattens if asked.
7. Opens the new bytes and counts the pages. A wrong count means failure, and nothing is written.

```ts packages/core/src/engine/pdfium-engine.ts
const bytes = this.saveCopy(dest.handle);
// An encrypted file stays encrypted when saved, so it is checked with the same password.
if (!bytes || this.countPages(bytes, base.password, options.flatten) !== parts.length) return failed;
return ok(bytes);
```

## What the session does

> **TL;DR:** During a save the status is `saving`, edits are refused, and only a successful write moves the saved point.

```ts packages/core/src/document/document-session.ts
if (!file) {
  store.setState({ status: changeStatus() });
  return { saved: false, reason: "cancelled" };
}
commit(contentOf(store.getState()), markSaved(history), { fileName: file.name, fileId: file.fileId ?? null });
return { saved: true, file };
```

- The result says why a save did not happen: `cancelled`, `build-failed` or `write-failed`. The UI has a different message for each.
- After any failure the document is still open and still marked as changed.
- `savedTop` remembers the command that was newest at the save. Undo past it and the document is dirty again.

## Open text is finished first

> **TL;DR:** Every action that leaves or writes the document first closes the open text editor and keeps its text.

[`finishOpenDrafts`](../../../packages/ui/src/state/open-draft.ts#finishOpenDrafts) commits what is being typed. Save, Extract and Close all call it first. If you add an action that writes or leaves the document, call it too.

## Walkthrough: Save in Chrome

> **TL;DR:** The place comes first, then the bytes, then the saved mark.

1. The user presses Ctrl+S or ⌘S. The File action calls [`save`](../../../packages/ui/src/editor/use-document-actions.ts#save).
2. `files.saveTarget(fileId)` finds the file handle and asks for write permission if needed.
3. `finishOpenDrafts()` commits any open text.
4. `session.save(write)` waits for prepared edits and sets the status to `saving`.
5. The worker assembles and checks the file. Its bytes are transferred, not copied.
6. The target writes them. The user sees "Saved" and the file name.
7. The unsaved mark disappears from the tab.

## Check yourself

<Quiz />

Now say these in your own words, and then open the answer.

1. Why does the app ask for the save place before it builds the file?

   ::: details Answer

   Browsers show a file picker or a permission question only right after a click. Building the file may take too long for that.

   :::

2. What does `canSaveInPlace` tell the UI?

   ::: details Answer

   Whether this browser can write back to the same file ([`FileAdapter`](../../../packages/shared/src/file-adapter.ts#FileAdapter)). If not, the UI says "Download".

   :::

To practise, do [exercise 7](../exercises#exercise-7).

## Where to look next

- **Primary source:** [showSaveFilePicker](https://developer.mozilla.org/en-US/docs/Web/API/Window/showSaveFilePicker) and [User activation](https://developer.mozilla.org/en-US/docs/Web/Security/User_activation) on MDN. For the bytes, [PDF specification, 7.5.6 Incremental Updates](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf#page=52).
- [Pages](./pages) for where the page list comes from.
- Browser tests: [save-in-place.spec.ts](../../../e2e/save-in-place.spec.ts).
- [Debugging and maintenance](../maintenance) for what to check when a saved file looks wrong.

## Reference

> **TL;DR:** Skip this on a first read. Come back when you need it.

### Trimming: why extracting one page gives a small file

> **TL;DR:** PDFium keeps data of deleted pages, so the app edits the saved bytes itself to remove it.

If you extract 1 page of 100, you expect a small file without the other 99 pages' pictures and form fields. PDFium does not clean those up. [`trimCopy`](../../../packages/core/src/engine/trim-copy.ts#trimCopy) does it, with one helper file per subject:

| File                                                                     | What it removes                                                 |
| ------------------------------------------------------------------------ | --------------------------------------------------------------- |
| [trim-tree.ts](../../../packages/core/src/engine/trim-tree.ts)           | Nothing. It first gives each page the settings it inherits      |
| [trim-form.ts](../../../packages/core/src/engine/trim-form.ts)           | Fields that only left-out pages show                            |
| [trim-bookmarks.ts](../../../packages/core/src/engine/trim-bookmarks.ts) | Bookmarks to left-out pages                                     |
| [trim-structure.ts](../../../packages/core/src/engine/trim-structure.ts) | Text of left-out pages from the tree that screen readers follow |
| [trim-resources.ts](../../../packages/core/src/engine/trim-resources.ts) | Drawings that only left-out pages use                           |

[`SavedFile`](../../../packages/core/src/engine/saved-file.ts#SavedFile) reads and changes the bytes without PDFium. It only appends changed objects. Every other byte stays the same, which also keeps encrypted files valid.

> [!CAUTION]
> This is the only place that edits PDF bytes by hand. Read [trim-copy.test.ts](../../../packages/core/src/engine/trim-copy.test.ts) before you touch it.

### Export and extract

> **TL;DR:** They use `buildPdf` with a list of pages, and never move the saved point.

- **Extract** and **Export** both end in [`extract`](../../../packages/ui/src/editor/use-document-actions.ts#extract), which calls `session.buildPdf(pageIds, { flatten })`.
- **Flatten** draws annotations and form values into the page, so they can no longer be changed. If a form is still there afterwards, the export fails instead of pretending.
- Before an export, [`useExport`](../../../packages/ui/src/editor/use-export.ts#useExport) looks for required fields that are still empty and warns the user.
