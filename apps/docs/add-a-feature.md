# Add a feature

> **TL;DR:** Decide what kind of change it is. A view change needs an action. A change to the page list needs a command. A change inside the PDF needs an engine method too.

## Why this matters to you

- Each kind of feature has a fixed path. If you follow it, undo, the dirty mark, menus and shortcuts work without extra code.
- This page follows two features that already exist, so you can open every file and compare.

## Which path do you need?

> **TL;DR:** Ask where the changed fact lives.

```mermaid
flowchart TB
  start["What does it change?"] -->|only the view| action["An action"]
  start -->|the list of pages| command["A command, then an action"]
  start -->|something inside the PDF| known{"Can the engine do it already?"}
  known -->|yes| edit["A page edit command, then the UI"]
  known -->|no| method["An engine method first"]
  method -->|then| edit
  class start focus
```

| Change         | Example                              | Where the fact lives           |
| -------------- | ------------------------------------ | ------------------------------ |
| View only      | Zoom in, show a panel                | A Zustand store or the address |
| Page list      | Rotate, move, delete                 | The document state             |
| Inside the PDF | A highlight, a field's value, a text | PDFium, in the worker          |

## Before you write code

> **TL;DR:** Five questions save most of the later trouble.

1. Which core function can this break, and which test would notice?
2. What does undo do? If you cannot say it in one sentence, the design is not ready.
3. What happens in a file with 1,000 pages?
4. How does it work on a phone and with the keyboard only?
5. Does the file still look right in another PDF reader?

## Add a command

> **TL;DR:** A command says how to apply a change and how to undo it. Example: rotate pages.

**Step 1. Write the command** in `packages/core`. If it only changes the page list, it is a pair of plain functions:

```ts packages/core/src/document/commands.ts
return {
  label: `Rotate ${pagesLabel(ids.size)}`,
  apply: (content) => rotate(content, degrees),
  undo: (content) => rotate(content, -degrees),
};
```

If it changes something inside the PDF, use [`pageEditCommand`](../../packages/core/src/document/page-edit-command.ts#pageEditCommand). It gives the page a new revision, so the screen updates by itself:

```ts packages/core/src/forms/form-commands.ts
return pageEditCommand(content, pageId, `Fill ${widget.name}`, {
  apply: (engine, at) => engine("setFormField", { ...at, id: widget.id, value }),
  undo: (engine, at) => engine("setFormField", { ...at, id: widget.id, value: before }),
});
```

**Step 2. Test it** beside the code. Test apply, then undo:

```ts packages/core/src/document/commands.test.ts
  it("rotates selected pages and undoes exactly", () => {
    const start = content(3);
    const command = rotatePages(["a:1"], 90);
    const rotated = command.apply(start);
    expect(rotated.pages.map((page) => page.rotation)).toEqual([0, 90, 0]);
```

**Step 3. Give the UI a function.** Commands on the whole document go into [`useDocumentActions`](../../packages/ui/src/editor/use-document-actions.ts#useDocumentActions):

```ts packages/ui/src/editor/use-document-actions.ts
      rotate(pageIds, degrees) {
        session.dispatch(rotatePages(pageIds, degrees));
        confirm(`Rotated ${describePages(numbersOf(pageIds))}`);
      },
```

`confirm` is only for screen readers. Others see the result on the page.

**Step 4. Add an action** in `packages/ui/src/actions`, so that menus, the command palette and shortcuts get it. See [The interface](./areas/ui#actions-one-list-for-every-command). Then update [menu-titles.json](../../packages/ui/src/actions/__fixtures__/menu-titles.json), because a test compares the menus with it.

**Step 5. Add it to the core test** if users can now create, change or delete something in a new way: [core.spec.ts](../../e2e/core.spec.ts).

## Add an engine method

> **TL;DR:** Four places: the protocol, the engine, the host and a test. TypeScript tells you if you forget the host.

Follow `restoreAnnotation`, a small one.

**Step 1. Describe the call** in the protocol: parameters and result.

```ts packages/core/src/engine/protocol.ts
  restoreAnnotation: { params: PageAddress & { id: string }; result: null };
```

**Step 2. Do the work** in the engine. `withPage` loads the page and closes it again:

```ts packages/core/src/engine/pdfium-engine.ts
  restoreAnnotation(at: PageAddress, id: string): Result<null, "unknown-document" | "unknown-annotation"> {
    return this.withPage(at, (page) => (this.annotations.restore(page, id) ? ok(null) : err("unknown-annotation")));
  }
```

If the call changes page text, use `withHeldPage` instead. [Held pages](./areas/engine#held-pages) says why.

**Step 3. Connect it** in the host. Add the name to [`EngineApi`](../../packages/core/src/engine/engine-host.ts#EngineApi) and add a handler:

```ts packages/core/src/engine/engine-host.ts
    async restoreAnnotation({ id, ...at }) {
      return [unwrap(requireEngine().restoreAnnotation(at, id))];
    },
```

Does the call take text or numbers that come from outside? Check them here, before C++ sees them.

**Step 4. Test it** with the real PDFium. [`createTestEngine`](../../packages/core/src/testing/fixtures.ts#createTestEngine) gives you an engine without a browser. Also test the file: save, open again, compare.

**Step 5. Use it** from a command, never from a component. Reads are different: a component may ask the session or use a hook such as [`usePageAnnotations`](../../packages/ui/src/components/annotations/use-page-annotations.ts#usePageAnnotations).

> [!TIP]
> A new error code goes into [`EngineErrorCode`](../../packages/core/src/engine/protocol.ts#EngineErrorCode). Then decide what the user reads when it happens.

## Before you say it is done

> **TL;DR:** Go through this list once, on the real app.

- [ ] Works with mouse, touch and keyboard
- [ ] Undo and redo work, more than once
- [ ] Saved, opened again, still right. Also in another PDF reader
- [ ] Works on a rotated page and at another zoom
- [ ] Works while a second file is open in another tab
- [ ] Light and dark theme, wide and phone layout
- [ ] No message for something the user can see
- [ ] A story for a new component, a test for new logic
- [ ] `bun run trang check` and `bun run e2e core` pass

## Check yourself

<Quiz />

Now say these in your own words, and then open the answer.

1. Why do you not call the engine from a component to change something?

   ::: details Answer

   Then there would be no undo, no unsaved mark and no new revision, so the screen would show old data.

   :::

2. You want a button that turns every page upside down. Say what undo does, in one sentence.

   ::: details Answer

   It turns the same pages back by the same amount. The command already exists: [`rotatePages`](../../packages/core/src/document/commands.ts#rotatePages) with 180 degrees.

   :::

To practise, do [exercise 3](./exercises#exercise-3), [exercise 6](./exercises#exercise-6) and [exercise 12](./exercises#exercise-12).

## Where to look next

- [Document and undo](./areas/document) for the details of commands.
- [Testing](./testing) for the kinds of tests.
