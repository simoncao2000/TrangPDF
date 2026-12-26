# Document and undo

> **TL;DR:** A document session holds one open PDF and changes it only through commands, which is what makes undo, redo and "unsaved changes" work.

**After this page** you can write a command that undoes exactly. New words are in the [Glossary](../glossary#document-and-files).

## Why this matters to you

- Almost every feature you add will be a new command, or will use an existing one.
- If you follow the pattern, undo, redo, the unsaved mark and redrawing all come for free.
- If you skip the pattern, the edit cannot be undone and the screen will not update.

## The mental model

> **TL;DR:** The document is a playlist: a list of pages that point into source files.

A playlist does not contain songs. It points at them. A `DocumentContent` works the same way:

```ts packages/core/src/document/document-state.ts
export interface PageRef {
  /** Stable id that survives reordering. */
  readonly id: string;
  readonly source: SourceId;
  /** Page index inside the source file. */
  readonly sourceIndex: number;
  /** Added to the page's own rotation. */
  readonly rotation: Rotation;
}
```

- Moving, turning, deleting and merging pages only change this list. They are instant, even for 1,000 pages, because no PDF bytes are touched.
- The real file is built when you save. See [Saving and files](./saving).
- When you insert another PDF, it becomes a second **source**. Its pages join the list.

Annotations, form values and page text are not in the list. PDFium holds those.

## The session

> **TL;DR:** `createDocumentSession` returns one object with a store to read from and methods that change the document.

```mermaid
stateDiagram-v2
  [*] --> empty
  empty --> loading: load
  loading --> needsPassword: file is encrypted
  needsPassword --> loading: submitPassword
  loading --> clean: file opened
  loading --> failed: file cannot be read
  clean --> dirty: an edit
  dirty --> saving: save
  saving --> clean: file written
```

- The states are listed in [`DocumentStatus`](../../../packages/core/src/document/document-state.ts#DocumentStatus). Edits are only accepted in `clean` and `dirty`.
- Undoing back to the saved point makes a `dirty` document `clean` again.
- The store is Zustand without React. Components read it with [`useDocument`](../../../packages/ui/src/editor/hooks.ts#useDocument).

## Commands

> **TL;DR:** A command changes the page list with `apply` and `undo`, and changes PDFium with `applyInEngine` and `undoInEngine`.

```ts packages/core/src/document/commands.ts
export interface Command {
  /** Shown in toasts and the undo tooltip, e.g. "Rotate 2 pages". */
  readonly label: string;
  apply(content: DocumentContent): DocumentContent;
  undo(content: DocumentContent): DocumentContent;
```

There are two families:

| Family        | Example                                                                                        | What it changes                                                                                               |
| ------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Page commands | [`rotatePages`](../../../packages/core/src/document/commands.ts#rotatePages)                   | Only the page list                                                                                            |
| Page edits    | [`addAnnotation`](../../../packages/core/src/annotations/annotation-commands.ts#addAnnotation) | PDFium, through [`pageEditCommand`](../../../packages/core/src/document/page-edit-command.ts#pageEditCommand) |

A page command is plain data in, plain data out:

```ts packages/core/src/document/commands.ts
return {
  label: `Rotate ${pagesLabel(ids.size)}`,
  apply: (content) => rotate(content, degrees),
  undo: (content) => rotate(content, -degrees),
};
```

A page edit is one call to `pageEditCommand`. Filling in a form field is the shortest real one:

```ts packages/core/src/forms/form-commands.ts
const before = widget.value;
return pageEditCommand(content, pageId, `Fill ${widget.name}`, {
  apply: (engine, at) => engine("setFormField", { ...at, id: widget.id, value }),
  undo: (engine, at) => engine("setFormField", { ...at, id: widget.id, value: before }),
});
```

## Revisions: how the screen knows

> **TL;DR:** A page edit gives its page a new revision number, and everything that shows that page reads it again.

PDFium changed a highlight. How does React find out? It does not watch PDFium. Instead:

1. `pageEditCommand` puts a new number for the page into `annotationRevisions`.
2. The page picture, the annotation list, the form fields and the text are all cached under that number.
3. The number is new, so nothing is in the cache, so everything is read again.

For most edits, undo puts the **old** number back. The old picture is still in the cache, so undo often redraws at once. Edits to a single line of text are the exception: they get a fresh number each time, because their object ids are worked out again.

> [!WARNING]
> The name `annotationRevisions` is historical. It covers form values and page text as well.

## Dispatch: what happens to a command

> **TL;DR:** The page list and history change at once, and the PDFium work runs behind them.

```mermaid
sequenceDiagram
  participant U as Component
  participant S as Session
  participant W as Worker
  U->>S: dispatch(command)
  S->>S: apply to the page list, add to undo stack
  S->>W: send the engine work
  S->>U: store changes, label and status update
  W-->>S: done, or failed
  S-->>U: promise resolves with true or false
```

- [`dispatch`](../../../packages/core/src/document/document-session.ts#createDocumentSession) returns before the worker is finished. The worker handles calls in order, so later reads and saves still see the edit.
- Pass a function when the command must remember the current content: `dispatch((content) => deletePages(content, ids))`.
- If the engine work fails, the session sets `failedEdit`, and the UI tells the user.
- A command with `discardOnApplyFailure` is removed from the history when its first attempt fails. Text edits use this, because a failed text edit changes nothing on the page.

### Try it: two stacks and a saved point

> **TL;DR:** Edit, undo and save, and watch what each does to the two stacks.

These are the app's own `execute`, `undo`, `redo` and `markSaved`, and its own page commands. Only the worker is missing, because these commands do not need it. Before each press, say what both stacks will hold.

<UndoLab />

The last goal is why the status has to look at the command that was on top when you saved, and not at the number of commands. After that goal the document can have as many commands as when you saved, and still be another document.

## Walkthrough: rotate a page, then undo

> **TL;DR:** No worker call is needed at all, because rotation is only a number in the page list.

1. The user presses **Rotate clockwise**. The [`pagesActions`](../../../packages/ui/src/actions/pages.ts#pagesActions) row calls `actions.rotate(target, 90)`.
2. [`useDocumentActions`](../../../packages/ui/src/editor/use-document-actions.ts#useDocumentActions) dispatches `rotatePages(pageIds, 90)`.
3. [`execute`](../../../packages/core/src/document/history.ts#execute) applies it, pushes it on the undo stack and empties the redo stack.
4. The store updates. The page slot swaps its width and height, and `PageCanvas` asks for a picture with the new rotation.
5. The user presses Undo. The command turns the page back by the same amount.
6. The undo stack is empty again, so [`isDirty`](../../../packages/core/src/document/history.ts#isDirty) says no, and the status goes back to `clean`.

## Check yourself

<Quiz />

Now say these in your own words, and then open the answer.

1. What is the difference between `apply` and `applyInEngine`?

   ::: details Answer

   `apply` changes the page list and revisions on the main thread, at once. `applyInEngine` changes the PDF in the worker, a little later.

   :::

2. Why does `deletePages` take the current content as a parameter?

   ::: details Answer

   It must remember which pages it removes and where they were, so that undo can put them back ([`deletePages`](../../../packages/core/src/document/commands.ts#deletePages)).

   :::

To practise, do [exercise 3](../exercises#exercise-3) and [exercise 4](../exercises#exercise-4).

## Where to look next

- **Primary source:** [createStore](https://zustand.docs.pmnd.rs/reference/apis/create-store), the store without React that a session is built on.
- [Add a command](../add-a-feature#add-a-command) for the steps.
- Tests that show every rule: [document-session.test.ts](../../../packages/core/src/document/document-session.test.ts) and [commands.test.ts](../../../packages/core/src/document/commands.test.ts).

## Reference

> **TL;DR:** Skip this on a first read. Come back when you need it.

### Edits that need something first

> **TL;DR:** `prepareEdit` marks the document as changed while the edit waits for a font, so saving cannot overtake it.

Some edits cannot be sent at once. Typing in a new font needs the font loaded first. During that time a user could press Save. [`prepareEdit`](../../../packages/core/src/document/document-session.ts#prepareEdit) solves this:

- The document counts as `dirty` from the moment the edit is on its way.
- `save`, `buildPdf` and undo wait for it. The buttons call `prepared()` first.
- If the document was closed in the meantime, the edit is dropped.
