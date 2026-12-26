# Pages

> **TL;DR:** The page list is plain data. Moving, turning, deleting and inserting pages only change that list, and the PDF is built from it when you save.

**After this page** you can write a command that changes the page list. New words are in the [Glossary](../glossary#document-and-files).

## Why this matters to you

- It is the simplest area of the app, so it is a good place for your first change.
- It shows the main idea of the design: do not touch the PDF until you must.
- Pages have ids. Index numbers change all the time, so using one by mistake edits the wrong page.

## The mental model

> **TL;DR:** A document is a list of cards. Each card says "page 3 of file A, turned by 90 degrees".

```mermaid
flowchart TB
  a["Source: report.pdf"] -->|gives pages| list["Page list"]
  b["Source: photos.pdf"] -->|gives pages| list
  list -->|is changed by| commands["Page commands"]
  commands -->|give a new list| list
  list -->|one part per page| save["assemble at save"]
  class list focus
```

```ts packages/core/src/document/document-state.ts
export interface PageRef {
  readonly id: string;
  readonly source: SourceId;
  readonly sourceIndex: number;
  // …
  readonly rotation: Rotation;
```

- `id` is the page's name for as long as the document is open.
- `source` and `sourceIndex` say where its content comes from. They never change.
- `rotation` is only the turn that the user added.

## The page commands

> **TL;DR:** Four commands change the list. None of them calls the engine.

| Command                                                                      | What it does                                 | How undo works              |
| ---------------------------------------------------------------------------- | -------------------------------------------- | --------------------------- |
| [`rotatePages`](../../../packages/core/src/document/commands.ts#rotatePages) | Adds 90, -90 or 180 degrees                  | Turns them back             |
| [`movePages`](../../../packages/core/src/document/commands.ts#movePages)     | Takes pages out and puts them in at an index | Sorts by the order before   |
| [`deletePages`](../../../packages/core/src/document/commands.ts#deletePages) | Leaves pages out of the list                 | Puts each back where it was |
| [`insertPages`](../../../packages/core/src/document/commands.ts#insertPages) | Adds all pages of another file               | Leaves those pages out      |

```ts packages/core/src/document/commands.ts
    apply: (current) => {
      const moving = current.pages.filter((page) => ids.has(page.id));
      const rest = current.pages.filter((page) => !ids.has(page.id));
      const at = Math.max(0, Math.min(toIndex, rest.length));
      return { ...current, pages: [...rest.slice(0, at), ...moving, ...rest.slice(at)] };
    },
```

> [!NOTE]
> `toIndex` counts only the pages that are **not** moving. If you move page 1 behind page 3, `toIndex` is 2, not 3. The helper [`moveTarget`](../../../packages/ui/src/components/organize/move-target.ts#moveTarget) does this sum for the "Move to" sheet.

## Inserting another file

> **TL;DR:** The other PDF is opened in the same worker as a new source. Its pages then join the list.

1. [`pickPagesToInsert`](../../../packages/ui/src/editor/use-document-actions.ts#pickPagesToInsert) shows the file picker.
2. `session.importSource(file)` opens it in the worker and returns a [`SourceDoc`](../../../packages/core/src/document/document-state.ts#SourceDoc). A file with a password is refused with a message.
3. [`InsertPagesFlow`](../../../packages/ui/src/components/organize/InsertPagesFlow.tsx#InsertPagesFlow) asks where the pages go.
4. `insertPages(source, atIndex)` is dispatched. If the user cancels, `releaseSource` closes the file again.

A **blank page** is not special. [`blankPagePdf`](../../../packages/core/src/document/blank-page.ts#blankPagePdf) builds a tiny PDF with one empty page, and that is imported in the same way.

## Walkthrough: move two pages to the end

> **TL;DR:** The list changes at once, and the file is only built at the save.

1. The user opens Organize and clicks pages 1 and 2 of 5. The session keeps their ids in `selection`.
2. The user drags page 1 onto page 5. `dropIndex` works out where they land: index 3 among the 3 pages that stay.
3. [`move`](../../../packages/ui/src/editor/use-document-actions.ts#move) dispatches `movePages(content, ids, 3)`.
4. The page list becomes 3, 4, 5, 1, 2. The thumbnails keep their pictures, because the ids and revisions did not change.
5. The user presses Ctrl+Z or ⌘Z. The old order is back.
6. At a save, `assemble` gets the list and builds the new PDF.

## Check yourself

<Quiz />

Now say these in your own words, and then open the answer.

1. Why can a moved page keep its thumbnail?

   ::: details Answer

   The picture is stored by the page's source, revision and size. None of these change when the page moves.

   :::

2. Why does code use `page.id` and not the page number?

   ::: details Answer

   The number changes when a page before it moves or goes away. The id stays.

   :::

To practise, do [exercise 3](../exercises#exercise-3).

## Where to look next

- **Primary source:** [PDF specification, 7.7.3 Page Tree](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf#page=83), for how a PDF itself keeps its pages.
- [Document and undo](./document) for how commands are stored.
- [Saving and files](./saving) for how the list becomes a PDF.
- Tests: [commands.test.ts](../../../packages/core/src/document/commands.test.ts) and [page-menu.spec.ts](../../../e2e/page-menu.spec.ts).

## Reference

> **TL;DR:** Skip this on a first read. Come back when you need it.

### The Organize screen

> **TL;DR:** A grid of thumbnails with selection and drag and drop. It uses the same actions as the menus.

- [`OrganizeView`](../../../packages/ui/src/components/organize/OrganizeView.tsx#OrganizeView) holds the grid, the drag and the page menu. Dragging uses the `@dnd-kit` library.
- [`PageTile`](../../../packages/ui/src/components/organize/PageTile.tsx#PageTile) is one page. It is wrapped in `memo`, so give it functions that do not change, or all tiles draw again.
- On a phone, a long press opens the page's menu. If the finger then moves, the menu closes and a drag starts.
- The page list on the left of the reading screen can also move pages. See [use-rail-drag.ts](../../../packages/ui/src/components/viewer/use-rail-drag.ts).
- You cannot delete every page. The action is off when all pages are selected.
