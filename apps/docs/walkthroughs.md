# From open to save

> **TL;DR:** Open a file, mark a line, fix a word, save. This page follows each step through the code, so you can see how the areas work together.

## Why this matters to you

- The area pages each show one part. Real bugs are often **between** two parts.
- With this page open you can set a breakpoint at any step and see where you are.

## The whole way

> **TL;DR:** Every step is the same loop: the UI sends a command, the worker changes the PDF, the revision goes up, the screen reads again.

```mermaid
flowchart TB
  open["1. Open"] -->|a session with a page list| mark["2. Highlight"]
  mark -->|revision goes up| edit["3. Edit a word"]
  edit -->|revision goes up| undo["4. Undo once"]
  undo -->|the highlight stays| save["5. Save"]
  save -->|a checked file| done["6. Open again"]
  class edit focus
```

## Step 1: open a file

> **TL;DR:** The bytes go to the worker, and page sizes come back.

1. The user drops a file on the window. [`useFileOpener`](../../packages/ui/src/editor/use-file-opener.ts#useFileOpener) reads it through the file adapter.
2. `workspace.open(file)` makes a tab with a new session. If the same file is already open, its tab comes to the front.
3. The session's `load` looks at the bytes first with [`inspectPdfBytes`](../../packages/core/src/validate.ts#inspectPdfBytes): empty, too large, or not a PDF. Such a file never reaches PDFium.
4. The bytes are transferred to the worker. PDFium opens the document and returns the number of pages and their sizes.
5. The status goes from `loading` to `clean`. `EditorApp` shows the viewer, and the visible pages ask for their pictures.

If the file has a password, the worker answers `password-required` and keeps the bytes. The dialog sends only the password.

Read more: [Document and undo](./areas/document), [Drawing pages](./areas/rendering).

## Step 2: highlight a line

> **TL;DR:** The page picture does not change. Only the SVG layer on top does.

1. The user presses H and drags across a line.
2. [`DrawingSurface`](../../packages/ui/src/components/annotations/DrawingSurface.tsx#DrawingSurface) asks the worker for the text between two points. `getTextRects` gives one rectangle per line, which is what a highlight stores.
3. On release, [`addAnnotation`](../../packages/core/src/annotations/annotation-commands.ts#addAnnotation) is dispatched.
4. The worker creates the annotation in the PDF. The page gets revision 1.
5. The annotation layer reads the page's annotations for revision 1 and draws the highlight.

Read more: [Annotations and comments](./areas/annotations).

## Step 3: fix a word in a paragraph

> **TL;DR:** An editor opens over the page. When it closes, one command rewrites only the changed lines.

1. The user presses E and clicks a word. [`PageTextLayer`](../../packages/ui/src/components/page-text/PageTextLayer.tsx#PageTextLayer) knows the paragraphs and opens the right one.
2. The Lexical editor stands exactly on the page's text. The page does not scroll.
3. The user types. The page's own text is hidden from the changed line down.
4. The user clicks outside. The draft becomes [`editPageBlock`](../../packages/core/src/page-text/page-text-commands.ts#editPageBlock).
5. The worker switches the old lines off and adds new ones. The page gets revision 2.
6. A copy of the draft stays on screen until the picture for revision 2 is drawn, so there is no flash.

Read more: [Finding text](./areas/text-reading), [Editing text](./areas/text-editing).

## Step 4: undo once

> **TL;DR:** Only the newest command is undone. The highlight stays.

1. Ctrl+Z or ⌘Z runs the `undo` action.
2. The session takes the top command from the undo stack and calls its `undoInEngine`.
3. The worker switches the old lines on and the new ones off. No text is built again.
4. The page gets another revision and is read again.

## Step 5: save

> **TL;DR:** A new file is built, opened again, checked, and only then written.

1. Ctrl+S or ⌘S. The place to write is decided first.
2. `session.save` sends the page list to `assemble`.
3. The worker writes changed pages back, copies the document, removes hidden annotations and counts the pages of the result.
4. The bytes come back and are written. [`markSaved`](../../packages/core/src/document/history.ts#markSaved) remembers the newest command. The dot in the tab goes away.

Read more: [Saving and files](./areas/saving).

## Step 6: open it again

> **TL;DR:** The file has a real highlight and real text, so any PDF reader can use them.

Open the saved file in this app. The highlight can be selected and moved, because it is a normal PDF annotation. The paragraph is found again as one paragraph, because the editor marked the lines it wrote.

## Follow it yourself

> **TL;DR:** Four breakpoints show you the whole loop.

Start `bun run dev`, open the DevTools and set breakpoints here:

1. [`execute`](../../packages/core/src/document/history.ts#execute): every new command passes here.
2. [`pageEditCommand`](../../packages/core/src/document/page-edit-command.ts#pageEditCommand): every change inside the PDF is made here.
3. [`call`](../../packages/core/src/engine/engine-client.ts#call): every message to the worker.
4. [`receive`](../../packages/core/src/engine/engine-host.ts#receive): the same message on the other side, in the worker.

## Check yourself

<Quiz />

Now say these in your own words, and then open the answer.

1. Which steps make a new revision for the page?

   ::: details Answer

   Steps 2, 3 and 4. Each changes something inside the PDF.

   :::

2. Which steps make a new picture of the page?

   ::: details Answer

   Steps 1, 3 and 4 give a picture that looks different. Step 2 also asks for a new one, because the revision is part of the key. It looks the same, because the highlight is on the layer above.

   :::

## Where to look next

- [Daily work](./workflow) to start changing things.
- [Exercises](./exercises) to practise with the real code.
