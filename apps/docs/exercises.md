# Exercises

> **TL;DR:** Thirteen small tasks in the real code. Each one takes a few minutes, and `git` takes you back.

## Before you start

> **TL;DR:** Work on a branch and throw it away at the end.

[Your first change](./first-change#get-the-app-running) made the branch `practice`. Stay on it.

```bash
git switch practice
bun run test
```

All tests should pass before you begin. After an exercise that changes code, go back with `git restore .` and delete the files you made. Try each exercise before you open its answer.

Some exercises need a small test file. Make it as `packages/core/src/practice.test.ts` and run it with:

```bash
bun test packages/core/src/practice.test.ts
```

## Exercise 1

**Break a rule of the architecture.** Belongs to [Architecture](./architecture).

- **Goal:** see that lint protects the layers.
- **Steps:**
  1. Make the file `packages/core/src/practice.ts` with one line: `import { useState } from "react"; export const x = useState;`
  2. Run `bun run lint`.
  3. Read the message, then delete the file.
- **Expected:** one error that names the rule and the reason.

::: details Answer

```text
1:1  error  'react' import is restricted from being used by a pattern. This package must not depend on React  no-restricted-imports
```

The rule and its message are in [eslint.config.js](../../eslint.config.js).

:::

## Exercise 2

**Count the workers.** Belongs to [Architecture](./architecture).

- **Goal:** see that all tabs share one engine.
- **Steps:**
  1. Run `bun run dev`, open `/app` and open `test-corpus/text.pdf`.
  2. In Chrome DevTools, open **Sources** and find **Threads**. Count the workers.
  3. Open `test-corpus/form.pdf` too and count again.
- **Expected:** the number does not change.

::: details Answer

One, both times. A tab in the app is a session, and all sessions share the engine.

:::

## Exercise 3

**Write a command that reverses the pages.** Belongs to [Document and undo](./areas/document) and [Pages](./areas/pages).

- **Goal:** write a command with its undo, and prove it.
- **Steps:**
  1. In `practice.test.ts`, write `reversePages(): Command`. Use `content.pages.toReversed()`.
  2. Load `three-pages.pdf` into a session. Look at [annotation-session.test.ts](../../packages/core/src/annotations/annotation-session.test.ts) for how.
  3. Dispatch the command and check the order with `page.sourceIndex`. Then undo and check again.
- **Expected:** `[2, 1, 0]`, then `[0, 1, 2]`.

::: details Answer

```ts
function reversePages(): Command {
  const reverse = (content: DocumentContent): DocumentContent => ({ ...content, pages: content.pages.toReversed() });
  return { label: "Reverse pages", apply: reverse, undo: reverse };
}
```

Reversing twice gives the first order back, so `apply` and `undo` are the same function. It does not need to remember anything.

:::

## Exercise 4

**Watch the unsaved mark.** Belongs to [Document and undo](./areas/document).

- **Goal:** understand the saved point.
- **Steps:**
  1. Load `three-pages.pdf` into a session and print `session.store.getState().status`.
  2. Dispatch `rotatePages([firstId], 90)` and print it. Save with `await session.save(async () => ({ name: "x.pdf" }))` and print it.
  3. Undo and print it. Redo and print it.
  4. Before you run it, write down what you expect.
- **Expected:** five words. Two of them surprise most people.

::: details Answer

`clean`, `dirty`, `clean`, `dirty`, `clean`.

After the save and one undo, the document is different from the file, so it is **dirty**. After the redo it is the same as the file again, so it is **clean**. The history remembers the saved command and not a yes or no ([`markSaved`](../../packages/core/src/document/history.ts#markSaved)).

:::

## Exercise 5

**Convert a point by hand.** Belongs to [Drawing pages](./areas/rendering).

- **Goal:** feel the two coordinate systems.
- **Steps:**
  1. A US Letter page is 612 by 792 points. A letter stands at x = 72, y = 720. Work out where it is on the screen at 100% zoom. One point is 96/72 pixels.
  2. Check with `pdfToScreen({ x: 72, y: 720 }, pageFrame({ cropBox: { x: 0, y: 0, width: 612, height: 792 }, rotation: 0 }, 0, 1))`. Both are in `packages/core/src/geometry/coordinates.ts`.
  3. Change the second parameter of `pageFrame` to `90`. Explain the new x.
- **Expected:** your numbers and the function agree.

::: details Answer

x = 72 × 96 / 72 = **96**. From the top, the letter is 792 − 720 = 72 points down, so y is also **96**.

Turned by 90 degrees, the result is x = 960, y = 96. The bottom of the page is now on the left. So the height in the PDF, 720 points, becomes the distance from the left: 720 × 96 / 72 = 960.

:::

## Exercise 6

**Add an engine method.** Belongs to [The engine](./areas/engine) and [Add a feature](./add-a-feature).

- **Goal:** go through all places that a method needs.
- **Steps:**
  1. Add `countPageObjects` to `EngineMethods`: it takes a `PageAddress` and returns a `number`.
  2. Run `bun run typecheck`. Read what it says and where.
  3. Write the method in `PdfiumEngine` with `withPage` and `this.pdfium.FPDFPage_CountObjects(page)`. Connect it in the host.
  4. Call it in `practice.test.ts` with `createTestEngine` for the three pages of `three-pages.pdf`.
- **Expected:** one type error at step 2, then `[1, 1, 1]`.

::: details Answer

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

:::

## Exercise 7

**Extract one page of 1,000.** Belongs to [Saving and files](./areas/saving).

- **Goal:** see what trimming does.
- **Steps:**
  1. Load `large-1000-pages.pdf` into a session. Keep its `byteLength` before you load it, because loading gives the bytes away.
  2. Call `await session.buildPdf([firstId])` and print the length of the result.
  3. In `trimmedCopy` of `pdfium-engine.ts`, find the call that trims, and read what it is given.
- **Expected:** a result about 100 times smaller than the file.

::: details Answer

About 17 kB from a file of 1.7 MB. [`trimmedCopy`](../../packages/core/src/engine/pdfium-engine.ts#trimmedCopy) gives `trimCopy` two lists: the page objects that are kept and those that are left out. What only the second list uses is removed.

:::

## Exercise 8

**Group lines into paragraphs.** Belongs to [Finding text](./areas/text-reading).

- **Goal:** see lines and blocks as data.
- **Steps:**
  1. Load `text-layouts.pdf`. Read the text of its fifth page with `await session.readTextObjects(pageId)`.
  2. Print the number of lines. Pass them to `detectTextBlocks` and print the number of blocks.
  3. Take the block with four lines. Call `detectTextBlocks` again with `{ apart: new Set([itsSecondLineId]), joined: [] }`.
- **Expected:** 16 lines and 8 blocks, then 10 blocks.

::: details Answer

16 lines, 8 blocks. The four-line paragraph becomes three blocks: the first line, the line you set apart, and the last two together. That makes 10. **Split lines** in the app does the same thing: it writes such a choice into the group record.

:::

## Exercise 9

**Forget to hide the old text.** Belongs to [Editing text](./areas/text-editing) and [Testing](./testing).

- **Goal:** see what guards the most important rule of text editing.
- **Steps:**
  1. At the end of `layoutBlock` in `block-layout.ts`, return `hide: []` instead of `hide`.
  2. What will a user see? Write it down.
  3. Run `bun test packages/core` and read the names of the tests that fail. Then `git restore .`.
- **Expected:** several tests fail, in more than one file.

::: details Answer

The user sees the old text and the new text on top of each other. Among the tests that fail are "rewraps from the edited line down and keeps the lines above it" and "keeps neighbor bounds through block edit, undo and redo". The first looks at the data, the second at the real page.

:::

## Exercise 10

**Half a delete.** Belongs to [Annotations and comments](./areas/annotations).

- **Goal:** understand why a delete needs a marker and not only a hidden flag.
- **Steps:**
  1. In `remove` of `pdfium-annotations.ts`, delete the line that sets `REMOVED_KEY`.
  2. Run `bun test packages/core/src/annotations packages/core/src/engine/annotations.test.ts`.
  3. Read the names of the failing tests, then `git restore .`.
- **Expected:** six tests fail. One of them is about the saved file.

::: details Answer

The list of annotations looks at the marker, not at the hidden flag. So the mark would still be in the list. The test "saves new annotations and drops removed ones" shows the worse half: the saved file would keep a hidden mark that the user believes is gone.

:::

## Exercise 11

**Fill in a form and flatten it.** Belongs to [Forms and signatures](./areas/forms-signatures).

- **Goal:** see the difference between a field and its picture.
- **Steps:**
  1. Open `test-corpus/form.pdf` in the app. Open the **Fields** tab on the right and note the number at the top.
  2. Click `full_name` in the list and type a name. Leave the field. What does the number say now?
  3. Choose **File**, then export, tick **Flatten annotations** and export the file.
  4. Open the exported file. Try to change the name.
- **Expected:** the number goes up by one. In the new file the name is there, but it is not a field.

::: details Answer

The number goes from "10 of 13 done" to "11 of 13 done". In the flattened file, the name is part of the page. There is nothing to click, and the Fields tab is empty.

:::

## Exercise 12

**Write a command without help.** Belongs to [The interface](./areas/ui).

- **Goal:** do again what [Your first change](./first-change) showed you, this time alone.
- **Steps:**
  1. Add "Last page" to the **Pages** menu, below "Previous page". When should it be enabled?
  2. Give it the shortcut Ctrl+End, or ⌘End on a Mac. Look at another row that has `keys`.
  3. Make the tests of `packages/ui/src/actions` pass again.
- **Expected:** the command works from the menu, from the command palette and with its keys. On the last page it is off.

::: details Answer

```ts
{
  id: "last-page",
  title: "Last page",
  menu: "Pages",
  group: 2,
  icon: ChevronDown,
  keys: parse("Mod+End"),
  enabled: open && viewer.currentPage < pages.length - 1,
  run: () => viewer.goToPage(pages.length - 1),
},
```

The test "all menu titles retain their original order" wants "Last page" at the end of the `Pages` list in [menu-titles.json](../../packages/ui/src/actions/__fixtures__/menu-titles.json). The menu shows the shortcut by itself.

:::

## Exercise 13

**Break this guide.** Belongs to [Testing](./testing) and [Debugging and maintenance](./maintenance).

- **Goal:** see how the guide stays true.
- **Steps:**
  1. In `packages/core/src/document/history.ts`, rename the function `markSaved` to `rememberSaved`, everywhere it is used in the code.
  2. Run `bun test apps/docs`.
  3. Look at which pages it names. Then `git restore .`.
- **Expected:** the test fails and names three pages: two with an old link and one with an old quote.

::: details Answer

`bun test apps/docs` names this page and the walkthrough, because `history.ts does not declare markSaved`. It also names the page about saving, which quotes a line with the old name. You would fix all three and read the sentences around them.

:::
