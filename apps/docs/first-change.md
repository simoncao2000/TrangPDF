# Your first change

> **TL;DR:** Get the app running, add one command, and see it in two places. Then throw it away.

You do not need to know the code yet. Do the steps first. The explanation comes after them.

## Get the app running

> **TL;DR:** You need Bun. No server, no database and no keys.

Install [Bun](https://bun.sh/docs/installation). The version is in the root [package.json](../../package.json) under `packageManager`. Then:

```bash
git clone https://github.com/simoncao2000/pdf-editor.git
cd pdf-editor
bun install
git switch -c practice
bun run dev
```

Open the address that Vite prints, and add `/app` to it. Drop the file `test-corpus/three-pages.pdf` on the window.

## Add a command

> **TL;DR:** One row in a list.

The **Pages** menu has "Next page" and "Previous page". You add "First page".

1. Open [pages.ts](../../packages/ui/src/actions/pages.ts) and find the row with the id `previous-page`.
2. Put this row right below it, and save the file:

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

3. Go back to the browser. If the document is gone, drop the file again.
4. Open the **Pages** menu. "First page" is there, and it is grey, because you are on the first page.
5. Go to page 3, and choose **Pages**, **First page**. You are back at the start.
6. Go to page 3 again. Press Ctrl+Shift+P, or ⌘⇧P on a Mac, and type `first`. Your command is in the command palette too, and you did nothing for that.

## Let a test find it

> **TL;DR:** A test knows every menu title, so it notices yours.

```bash
bun test packages/ui/src/actions
```

One test fails: "all menu titles retain their original order". It shows `+ "First page"`. The change is on purpose, so tell the test. Add `"First page"` at the end of the `Pages` list in [menu-titles.json](../../packages/ui/src/actions/__fixtures__/menu-titles.json) and run it again. All tests pass.

## What you have just seen

> **TL;DR:** One list feeds everything, and a test guards it.

- Menus, the command palette and shortcuts read **one list of actions**. [The interface](./areas/ui#actions-one-list-for-every-command) has the details.
- `enabled` is worked out again whenever the page changes, so nobody has to switch the row on or off.
- You changed only what the user **looks at**. The document is the same, so there is nothing to undo and nothing to save. A change to the document needs one more part, a command. That comes in [Document and undo](./areas/document).

## Throw it away

```bash
git restore .
```

You keep the branch `practice` for the [exercises](./exercises).

## Check yourself

<Quiz />

## Where to look next

- [The product](./product) for what the app promises. This is step 2 of the guide.
