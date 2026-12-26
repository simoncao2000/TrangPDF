# Annotations and comments

> **TL;DR:** An annotation is a mark that sits on top of the page. PDFium stores it, the UI draws it, and a delete only hides it until the file is saved.

**After this page** you can change how a mark looks or behaves, on the screen and in the file. New words are in the [Glossary](../glossary#marks-and-forms).

## Why this matters to you

- Highlights, drawings, shapes, notes, pictures and drawn signatures all go through this one path.
- A new kind of mark means changes in three places: the record, the engine and the drawing on screen.
- Files from other apps contain marks this app did not make. Your change must leave them alone.

## The mental model

> **TL;DR:** The engine turns PDF data into plain records. The UI draws the records, and commands send changed records back.

```mermaid
flowchart TB
  pdf["Annotation in the PDF"] -->|is read as| record["Annotation record"]
  record -->|is drawn by| layer["AnnotationLayer"]
  layer -->|a drag or a key makes| command["Command"]
  command -->|putAnnotation| pdf
  command -->|raises| revision["Page revision"]
  revision -->|asks to read again| record
  class record focus
```

A **record** is a small read-only object. It has an id, a kind, a place and a colour. No PDFium handle ever reaches the UI.

A mark that the app does not know gets the kind `other`. PDFium draws it, and the user can select it and delete it, but not change it. The other kinds are in the [reference](#the-kinds).

## Who draws what

> **TL;DR:** The page picture leaves editable marks out, and `AnnotationLayer` draws them as SVG on top.

This is why a highlight can follow your mouse at 60 frames per second: only the SVG moves. The page picture is not drawn again.

- [`AnnotationLayer`](../../../packages/ui/src/components/annotations/AnnotationLayer.tsx#AnnotationLayer) shows the marks of one page, selects them and moves them.
- [`AnnotationShape`](../../../packages/ui/src/components/annotations/AnnotationShape.tsx#AnnotationShape) draws one mark, the way PDFium will draw it in the saved file.
- [`DrawingSurface`](../../../packages/ui/src/components/annotations/DrawingSurface.tsx#DrawingSurface) catches the pointer while a drawing tool is active and makes a new record.
- [`hideEditable`](../../../packages/core/src/engine/pdfium-annotations.ts#hideEditable) hides those marks in PDFium while the page picture is made.

> [!WARNING]
> If you change how a mark looks, change it in both places: `AnnotationShape` for the screen and [`write`](../../../packages/core/src/engine/pdfium-annotations.ts#write) in the engine for the file. If they differ, the mark changes its look after saving.

## Changing a mark

> **TL;DR:** Every change is a command with an `apply` and an `undo`, and both are engine calls.

```ts packages/core/src/annotations/annotation-commands.ts
return pageEditCommand(content, pageId, `Edit ${commandName(after)}`, {
  apply: (engine, at) => engine("putAnnotation", { ...at, annotation: after }),
  undo: (engine, at) => engine("putAnnotation", { ...at, annotation: before }),
});
```

`putAnnotation` means "make the page have this record". If the id is new, the mark is created. If the id exists, it is updated. So the same call works for add, edit, undo and redo.

A drag makes **one** command, when the pointer is released. During the drag, the layer shows a preview. That keeps the undo list useful: one drag, one step.

## Deleting is hiding

> **TL;DR:** Delete sets a hidden flag and a private marker. The mark is really removed only in the copy that is saved.

```ts packages/core/src/engine/pdfium-annotations.ts
  remove(page: number, id: string): boolean {
    return this.withAnnot(page, id, (annot) => {
      this.pdfium.FPDFAnnot_SetFlags(annot, this.pdfium.FPDFAnnot_GetFlags(annot) | FLAG_HIDDEN);
      this.strings.set(annot, REMOVED_KEY, "1");
    });
  }
```

Why? A file from another app can hold a mark with features this app does not know, such as a cloud border. If delete threw it away, undo could only build a simpler copy. Hiding keeps the original, so undo brings back exactly the same mark.

When a file is saved, [`stripRemoved`](../../../packages/core/src/engine/pdfium-annotations.ts#stripRemoved) deletes the marked ones from the new copy. Your open document still has them, so undo also works after a save.

## Comments and replies

> **TL;DR:** The first comment is part of the mark. Each reply is its own hidden annotation that points to the mark.

This is how Acrobat stores comments too, so both apps can read each other's threads.

| What                    | Where in the PDF                                                 | Command                                                                               |
| ----------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Comment on a mark       | `/Contents` for the text, `/T` for the author, `/M` for the time | [`setComment`](../../../packages/core/src/annotations/comment-commands.ts#setComment) |
| Reply                   | Its own note, linked with `/IRT` ("in reply to")                 | [`replyTo`](../../../packages/core/src/annotations/comment-commands.ts#replyTo)       |
| Bold, italic and colour | `/RC`, a small piece of XHTML                                    | [`encodeComment`](../../../packages/core/src/engine/comment-xhtml.ts#encodeComment)   |

- Rich text from a file is **untrusted input**. [`decodeComment`](../../../packages/core/src/engine/comment-xhtml.ts#decodeComment) reads a fixed list of tags with its own small reader, and falls back to the plain text. Never put this text into the page as HTML.
- The author's name is asked once and kept on the device in [`profile-store.ts`](../../../packages/ui/src/state/profile-store.ts). It leaves the device only inside a saved PDF.
- The Comments panel reads all pages in small groups with [`usePanelScan`](../../../packages/ui/src/editor/use-panel-scan.ts#usePanelScan), and reads a page again only when its revision changed.

## Walkthrough: draw a rectangle, then delete it and undo

> **TL;DR:** One gesture, one command, one engine call each way.

1. The user presses R. The Tools action sets the tool to the rectangle in [annotation-store.ts](../../../packages/ui/src/state/annotation-store.ts).
2. `DrawingSurface` follows the pointer and draws a preview. A very short drag is ignored ([`shouldDiscardGesture`](../../../packages/ui/src/components/annotations/drawing-geometry.ts#shouldDiscardGesture)).
3. On release it makes a record with a new id. The layer dispatches [`addAnnotation`](../../../packages/core/src/annotations/annotation-commands.ts#addAnnotation).
4. The session calls `putAnnotation`. The page's revision goes up, and the layer reads the page's marks again.
5. The user presses Delete. [`deleteAnnotations`](../../../packages/core/src/annotations/annotation-commands.ts#deleteAnnotations) calls `removeAnnotation`, which hides the mark.
6. The user presses Ctrl+Z or ⌘Z. The command's `undo` calls `restoreAnnotation`. The same mark is back.

## Check yourself

<Quiz />

Now say these in your own words, and then open the answer.

1. Why does a deleted mark stay in the open document?

   ::: details Answer

   So that undo can bring back the very same mark, even one that another app made with features this app does not know ([`remove`](../../../packages/core/src/engine/pdfium-annotations.ts#remove)).

   :::

2. Why does `putAnnotation` work for both add and edit?

   ::: details Answer

   It says what the page should have, not what to do. A new id creates the mark, a known id updates it ([`put`](../../../packages/core/src/engine/pdfium-annotations.ts#put)).

   :::

3. Where is a reply stored, and how does the app know which mark it belongs to?

   ::: details Answer

   In its own note annotation, which is not drawn. Its `/IRT` entry points to the mark ([`createReply`](../../../packages/core/src/engine/pdfium-comments.ts#createReply)).

   :::

To practise, do [exercise 10](../exercises#exercise-10).

## Where to look next

- **Primary source:** [PDF specification, 12.5 Annotations](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf#page=389). The functions are in [fpdf_annot.h](https://pdfium.googlesource.com/pdfium/+/refs/heads/main/public/fpdf_annot.h).
- [Document and undo](./document) explains `pageEditCommand`.
- [Forms and signatures](./forms-signatures) uses the same path for signatures.
- Tests: [annotations.test.ts](../../../packages/core/src/engine/annotations.test.ts) and [annotation-commands.test.ts](../../../packages/core/src/annotations/annotation-commands.test.ts).

## Reference

> **TL;DR:** Skip this on a first read. Come back when you need it.

### The kinds

> **TL;DR:** The app can edit twelve kinds. Everything else is `other`: you can select it and delete it, and PDFium draws it.

| Group       | Kinds                                             | What the record holds                                                                    |
| ----------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Text markup | `highlight`, `underline`, `strikeout`, `squiggly` | One rectangle per line of text, and the text it covers                                   |
| Drawing     | `ink`                                             | Strokes. `signature: true` marks a drawn signature                                       |
| Shapes      | `square`, `circle`, `line`, `arrow`               | A rectangle, or two points                                                               |
| Picture     | `image`                                           | A rectangle. The picture itself is only sent the first time                              |
| Note        | `note`                                            | A place on the page                                                                      |
| Text box    | `textBox`                                         | Text from another app's text box. **Add text** in this app writes real page text instead |
| Other       | `other`                                           | A rectangle only                                                                         |

All records are in [annotation.ts](../../../packages/core/src/annotations/annotation.ts). Use [`isEditable`](../../../packages/core/src/annotations/annotation.ts#isEditable) before you change one: it is false for `other`.

Positions are in **PDF space**: points, with y going up. The UI converts them with a [`PageFrame`](../../../packages/core/src/geometry/coordinates.ts#PageFrame). See [Drawing pages](./rendering).

### Pictures

> **TL;DR:** A picture is a stamp annotation with one image in it, and its bytes cross to the worker once.

- The record has `image` bytes only when it is first written. Later moves and resizes send the rectangle alone.
- The app marks its own stamps with a private key (`TrangPDFImage`). A stamp without the key stays `other`, because the app cannot rebuild it.
- [`pdfium-images.ts`](../../../packages/core/src/engine/pdfium-images.ts) writes the picture, and copies it when the mark moves to another page.
