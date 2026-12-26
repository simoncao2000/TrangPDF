# Answers

> **TL;DR:** Answers to the questions of every page and to the exercises. Each one names the place in the code that proves it.

Try the questions first. You learn more from a wrong guess than from reading the answer.

## Technologies

1. A PDF has no paragraphs. It has pieces of text at places on the page. The app must work out which belong together ([`detectTextBlocks`](../../packages/core/src/page-text/text-blocks.ts#detectTextBlocks)).
2. Near the top. In a PDF, y goes up, so 700 of 792 is high on the page.
3. Drawing a page can take long. In a worker it does not stop scrolling and typing.
4. Most PDFs embed only the letters they use. A new letter may be missing ([`chooseFace`](../../packages/core/src/engine/pdfium-engine.ts#chooseFace)).

## Architecture

1. Only the apps, such as `apps/web`. The UI gets its platform through React context, so another app can pass a different one. The rule is in [eslint.config.js](../../eslint.config.js).
2. In PDFium, in the worker. The session only knows the page's revision number.
3. The worker is started first and works by itself. [`startEditor`](../../apps/web/src/bootstrap.ts#startEditor) then loads the editor. Calls made too early wait in the queue.
4. One. [`createWebServices`](../../apps/web/src/services.ts#createWebServices) passes the same engine to every session.
5. Lint fails at once. Without the rule, the core could no longer be tested or used without React.

## The engine {#engine}

1. The host. Its `handlers` object must have every method of [`EngineMethods`](../../packages/core/src/engine/protocol.ts#EngineMethods). The client compiles, because it is generic.
2. So that a "cancel" message that is already waiting is read before the work starts. A worker reads new messages only between tasks. See [`createEngineHost`](../../packages/core/src/engine/engine-host.ts#createEngineHost).
3. Undo needs the old text objects. They exist only in the loaded page, and PDFium drops inactive objects when it closes the page ([`withHeldPage`](../../packages/core/src/engine/pdfium-engine.ts#withHeldPage)).
4. They are all rejected, and so is every later call. The UI can then say that the engine stopped ([`failAll`](../../packages/core/src/engine/engine-client.ts#failAll)).
5. The pixels are in PDFium's memory. After the bitmap is destroyed, that memory may be used for something else ([`renderPage`](../../packages/core/src/engine/pdfium-engine.ts#renderPage)).

## Document and undo {#document}

1. Only the page list changes. No PDF bytes are touched until a save ([`movePages`](../../packages/core/src/document/commands.ts#movePages)).
2. Nothing special. The command raises the page's revision, and everything that shows the page reads by revision ([`pageEditCommand`](../../packages/core/src/document/page-edit-command.ts#pageEditCommand)).
3. Dirty. The newest command is no longer the one that was newest at the save ([`isDirty`](../../packages/core/src/document/history.ts#isDirty)).
4. `apply` changes the page list and revisions on the main thread, at once. `applyInEngine` changes the PDF in the worker, a little later.
5. It must remember which pages it removes and where they were, so that undo can put them back ([`deletePages`](../../packages/core/src/document/commands.ts#deletePages)).
6. From saving a file without their last edit, while that edit still waits for a font ([`prepareEdit`](../../packages/core/src/document/document-session.ts#prepareEdit)).

## Drawing pages {#rendering}

1. On the main page, a layer on top draws the marks that can be edited, so they can move without a new picture. A thumbnail has no such layer.
2. The page's revision. Every edit gives the page a new one.
3. It is cancelled and never reaches the worker, unless another component waits for the same picture ([`PageRenderer`](../../packages/core/src/render/page-renderer.ts#PageRenderer)).
4. That y goes up in a PDF and down on a screen. They should use the functions in [coordinates.ts](../../packages/core/src/geometry/coordinates.ts).
5. While you zoom, the size changes many times each second. Only the last size is worth drawing ([`scheduleBitmapResize`](../../packages/ui/src/components/viewer/use-page-bitmap-size.ts#scheduleBitmapResize)).

## Finding text {#text-reading}

1. So that one rule works for small and large text. An em is the font size.
2. Text object, line, block, unit. A unit is what gets a frame.
3. The gap between them is wider than 0.85 em, or a drawn line stands between them ([`detectTextRegions`](../../packages/core/src/engine/text-regions.ts#detectTextRegions)).
4. A wrong join can damage the layout of the page. A missed join only leaves two boxes, and the user can merge them.
5. The groups were remembered when the page was first read ([`keepGroups`](../../packages/ui/src/state/text-group-store.ts#keepGroups)).

## Editing text {#text-editing}

1. When it cannot be wrapped again: turned, skewed, mirrored, squeezed or right-to-left text. The worker marks such lines `lineWriterOnly`, and [`unitBlock`](../../packages/ui/src/components/page-text/text-units.ts#unitBlock) then gives no block.
2. To write only what changed. Lines that are the same keep their original objects ([`layoutBlock`](../../packages/core/src/page-text/block-layout.ts#layoutBlock)).
3. PDFium's text reader still sees inactive objects. New text in the same place would be dropped as a copy.
4. Nothing. Only the "Q" gets another font.
5. The worker measures the paragraph with the page's real fonts and sends the widths ([`ItemFit`](../../packages/core/src/page-text/block-layout.ts#ItemFit)).
6. None. If the draft is the same as at the start, no command is made.

## Annotations

1. So that undo can bring back the very same mark, even one that another app made with features this app does not know ([`remove`](../../packages/core/src/engine/pdfium-annotations.ts#remove)).
2. It says what the page should have, not what to do. A new id creates the mark, a known id updates it ([`put`](../../packages/core/src/engine/pdfium-annotations.ts#put)).
3. [`AnnotationShape`](../../packages/ui/src/components/annotations/AnnotationShape.tsx#AnnotationShape) for the screen and [`write`](../../packages/core/src/engine/pdfium-annotations.ts#write) for the file.
4. Select it and delete it. It has the kind `other`, because the app cannot build it again.
5. In its own note annotation, which is not drawn. Its `/IRT` entry points to the mark ([`createReply`](../../packages/core/src/engine/pdfium-comments.ts#createReply)).

## Forms and signatures {#forms-signatures}

1. A field is a name with a value. A widget is a box on a page that shows it. One field can have many widgets.
2. The stored word is the widget's export value, and each form chooses its own ([`exportValue`](../../packages/core/src/forms/form-field.ts#exportValue)).
3. The field may refuse the text, for example because it is too long. Then the call fails, instead of showing something that is not in the file ([`writeText`](../../packages/core/src/engine/pdfium-forms.ts#writeText)).
4. A picture: an `image` annotation with `signature: true`. Text would need the handwriting font in every reader.
5. No. It is a visible mark without a certificate. It does not prove who made it.

## Saving

1. Browsers show a file picker or a permission question only right after a click. Building the file may take too long for that.
2. The worker opens the new bytes again and counts the pages ([`countPages`](../../packages/core/src/engine/pdfium-engine.ts#countPages)).
3. Whether this browser can write back to the same file ([`FileAdapter`](../../packages/shared/src/file-adapter.ts#FileAdapter)). If not, the UI says "Download".
4. The same as before: dirty if there were changes. Nothing was written.
5. PDFium keeps data of pages that were deleted. Editing the bytes takes it out ([`trimCopy`](../../packages/core/src/engine/trim-copy.ts#trimCopy)).

## Pages

1. None. It only changes the page list.
2. The place among the pages that are **not** moving.
3. The picture is stored by the page's source, revision and size. None of these change when the page moves.
4. It builds a small PDF with one empty page and inserts it like any other file ([`blankPagePdf`](../../packages/core/src/document/blank-page.ts#blankPagePdf)).
5. The number changes when a page before it moves or goes away. The id stays.

## The interface {#ui}

1. One row in `packages/ui/src/actions`. All of them read the same list ([`registry`](../../packages/ui/src/actions/registry.ts#registry)).
2. It draws again only when the selected part changes.
3. The page is white paper in every theme. A theme colour could be unreadable on it.
4. Opening a panel adds a step to the browser's history ([`openViewPanel`](../../packages/ui/src/routing/view-history.ts#openViewPanel)).
5. The user sees the page turn. Only screen readers get the message ([`Toast`](../../packages/ui/src/state/toast-store.ts#Toast)).

## Daily work {#workflow}

1. `bun run trang doctor`.
2. The Storybook check and the browser tests.
3. The screen and the file are made in different ways. One can be right while the other is wrong.

## Add a feature

1. View only. Hiding marks on the screen changes nothing in the document, so it needs an action and a store, and no command.
2. Then there would be no undo, no unsaved mark and no new revision, so the screen would show old data.
3. The host's handlers.
4. No. The test compares the menus with a list, so that nobody changes them by accident. Update the list if you meant it.

## Testing

1. Most bugs are in how PDFium behaves. A fake one would only behave the way we think it does.
2. The title needs one of the words that the phone projects look for, such as `phone gestures` ([playwright.config.ts](../../playwright.config.ts)).
3. A mistake that this app makes when it writes could be hidden when the same code reads it.
4. It is too short on a slow machine and wastes time on a fast one. Wait for what you need to see.

## Build, checks and release {#delivery}

1. Yes. Cloudflare does not wait for GitHub.
2. The security headers. Run `bun run preview:prod` and read the browser's console.
3. The security policy allows fonts only from the site itself. A request to another site would also break the privacy promise.

## Debugging and maintenance {#maintenance}

1. The file is wrong, so read the engine: `write` in [pdfium-annotations.ts](../../packages/core/src/engine/pdfium-annotations.ts).
2. The slow machine may show a real bug that people with slow phones have too. First find out what was late.
3. An old value from an earlier visit may have another shape. The version tells the app that it must be changed first.
4. Fix the link or the quote in the page it names, and read the sentences around it.

## One document {#walkthroughs}

1. Steps 2, 3 and 4. Each changes something inside the PDF.
2. Steps 1, 3 and 4 give a picture that looks different. Step 2 also asks for a new one, because the revision is part of the key. It looks the same, because the highlight is on the layer above.
3. Undo stack: the highlight. Redo stack: the text edit.
4. Step 6. That is why tests open the saved file again.

## Exercises

### 1. Break a rule of the architecture

```text
1:1  error  'react' import is restricted from being used by a pattern. This package must not depend on React  no-restricted-imports
```

The rule and its message are in [eslint.config.js](../../eslint.config.js).

### 2. Count the workers

One, both times. A tab in the app is a session, and all sessions share the engine.

### 3. Write a command that reverses the pages

```ts
function reversePages(): Command {
  const reverse = (content: DocumentContent): DocumentContent => ({ ...content, pages: content.pages.toReversed() });
  return { label: "Reverse pages", apply: reverse, undo: reverse };
}
```

Reversing twice gives the first order back, so `apply` and `undo` are the same function. It does not need to remember anything.

### 4. Watch the unsaved mark

`clean`, `dirty`, `clean`, `dirty`, `clean`.

After the save and one undo, the document is different from the file, so it is **dirty**. After the redo it is the same as the file again, so it is **clean**. The history remembers the saved command and not a yes or no ([`markSaved`](../../packages/core/src/document/history.ts#markSaved)).

### 5. Convert a point by hand

x = 72 × 96 / 72 = **96**. From the top, the letter is 792 − 720 = 72 points down, so y is also **96**.

Turned by 90 degrees, the result is x = 960, y = 96. The bottom of the page is now on the left. So the height in the PDF, 720 points, becomes the distance from the left: 720 × 96 / 72 = 960.

### 6. Add an engine method

Step 2 reports one error, in `engine-host.ts`: the `handlers` object has no `countPageObjects`. The parts to add:

```ts
// protocol.ts, in EngineMethods
countPageObjects: { params: PageAddress; result: number };

// pdfium-engine.ts, in PdfiumEngine
countPageObjects(at: PageAddress): Result<number, "unknown-document"> {
  return this.withPage(at, (page) => ok(this.pdfium.FPDFPage_CountObjects(page)));
}

// engine-host.ts, a name in EngineApi and a handler
async countPageObjects(at) {
  return [unwrap(requireEngine().countPageObjects(at))];
},
```

### 7. Extract one page of 1,000

About 17 kB from a file of 1.7 MB. [`trimmedCopy`](../../packages/core/src/engine/pdfium-engine.ts#trimmedCopy) gives `trimCopy` two lists: the page objects that are kept and those that are left out. What only the second list uses is removed.

### 8. Group lines into paragraphs

16 lines, 8 blocks. The four-line paragraph becomes three blocks: the first line, the line you set apart, and the last two together. That makes 10. **Split lines** in the app does the same thing: it writes such a choice into the group record.

### 9. Forget to hide the old text

The user sees the old text and the new text on top of each other. Among the tests that fail are "rewraps from the edited line down and keeps the lines above it" and "keeps neighbor bounds through block edit, undo and redo". The first looks at the data, the second at the real page.

### 10. Half a delete

The list of annotations looks at the marker, not at the hidden flag. So the mark would still be in the list. The test "saves new annotations and drops removed ones" shows the worse half: the saved file would keep a hidden mark that the user believes is gone.

### 11. Fill in a form and flatten it

The number goes from "10 of 13 done" to "11 of 13 done". In the flattened file, the name is part of the page. There is nothing to click, and the Fields tab is empty.

### 12. Add a menu command

```ts
{
  id: "first-page",
  title: "First page",
  menu: "Pages",
  group: 2,
  icon: ChevronUp,
  enabled: open && viewer.currentPage > 0,
  run: () => viewer.goToPage(0),
},
```

The test "all menu titles retain their original order" fails until "First page" is at the end of the `Pages` list in [menu-titles.json](../../packages/ui/src/actions/__fixtures__/menu-titles.json).

### 13. Break this guide

`bun test apps/docs` names this page and the walkthrough, because `history.ts does not declare markSaved`. It also names the page about saving, which quotes a line with the old name. You would fix all three and read the sentences around them.
