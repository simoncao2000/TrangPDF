# Testing

> **TL;DR:** Unit tests run in Bun with the real PDFium. Browser tests check what a user sees, and what is in the saved file.

## Why this matters to you

- A PDF can look right on the screen and be wrong in the file. Only a test that saves and opens it again finds that.
- Most rules here exist because something broke once. A failing test is often right.

## The mental model

> **TL;DR:** The closer a test is to the code, the faster it is. The closer it is to the user, the more it proves.

```mermaid
flowchart TB
  unit["Unit tests in Bun"] -->|fast, many| story["Storybook check"]
  story -->|each component opens| e2e["Browser tests"]
  e2e -->|real clicks, saved files| hand["Your own eyes and a phone"]
  class e2e focus
```

| Kind       | Command                                | Where                           | Needs a browser     |
| ---------- | -------------------------------------- | ------------------------------- | ------------------- |
| Unit       | `bun run test`                         | `*.test.ts` beside the code     | No                  |
| Components | `bun run test-storybook`               | `*.stories.tsx`                 | Chromium            |
| Browser    | `bun run e2e`                          | [`e2e/`](../../e2e)             | Chromium and WebKit |
| Speed      | `bun run e2e --project=perf --no-deps` | Tests with `@perf` in the title | Chromium            |

## Unit tests with a real engine

> **TL;DR:** `createTestEngine` runs the real PDFium inside Bun, so you can test PDF work in milliseconds.

```ts packages/core/src/annotations/annotation-session.test.ts
const { session, firstPage } = await openSession("three-pages.pdf");

session.dispatch((content) => addAnnotation(content, firstPage, square));
expect(session.store.getState()).toMatchObject({ status: "dirty", undoLabel: "Add rectangle" });
expect(await idsOn(session, firstPage)).toEqual(["sq"]);

session.undo();
expect(session.store.getState().status).toBe("clean");
```

There is no fake PDFium anywhere. The test engine from [fixtures.ts](../../packages/core/src/testing/fixtures.ts) uses the same host and the same messages as the app, only without a thread.

Run one file or one test:

```bash
bun test packages/core/src/annotations
bun test -t "rotates selected pages"
```

Some tests are **property tests**, with `fast-check`: they run many random lists of edits, undo all of them, and expect the first document back.

## The test files

> **TL;DR:** Ten small PDFs in `test-corpus/` hold every hard case we know. Use them, and never a private file.

[Their README](../../test-corpus/README.md) lists each page and what it guards. They are made by a script, [generate.py](../../test-corpus/generate.py), so a test page can be explained and made again. [text-blocks.json](../../test-corpus/text-blocks.json) lists which lines belong together on five of the pages.

> [!CAUTION]
> Do not add a real person's document. If a bug only shows in a private file, build a small page that has the same problem.

## Browser tests

> **TL;DR:** Playwright opens the real app. Helpers do the common steps, and `core.spec.ts` guards what must always work.

Useful helpers in [helpers.ts](../../e2e/helpers.ts) and [text-frames.ts](../../e2e/text-frames.ts):

| Helper                                          | What it does                                      |
| ----------------------------------------------- | ------------------------------------------------- |
| [`openPdf`](../../e2e/helpers.ts#openPdf)       | Opens a file and waits for the first page         |
| [`palette`](../../e2e/helpers.ts#palette)       | Runs a command by its name                        |
| [`download`](../../e2e/helpers.ts#download)     | Saves, and keeps the file                         |
| [`inspectPdf`](../../e2e/helpers.ts#inspectPdf) | Reads the saved file with **another** PDF library |
| [`frameOf`](../../e2e/text-frames.ts#frameOf)   | Finds a text frame by its text                    |

Run only what you need:

```bash
bun run e2e core
bun run e2e text-box --project=desktop
bun run trang e2e "phone gestures" --project webkit-iphone
```

Know these facts before you write one:

- By default the tests start the development server on port 5199. With `E2E_PROD=1` they use the built app and its real headers, as GitHub does. Run `bun run build` first.
- A test runs on the phone projects only if its title has `phone gestures`, `landing`, `editor startup` or `1000 pages`. See [playwright.config.ts](../../playwright.config.ts).
- Wait for what the user sees, not for a time. `await expect(box).toBeFocused()` is good. `waitForTimeout(500)` fails on a slow machine.

## Trying things by hand, from the command line

> **TL;DR:** `trang do` opens the app, does the steps you list and saves pictures.

```bash
bun run trang do --pdf form.pdf shot start press r shot tool
bun run trang story PageTile
bun run trang bench --runs 5
```

`do` knows the steps `open`, `click`, `drag`, `type`, `press`, `palette`, `shot`, `save` and some more. See [args.ts](../../scripts/trang/args.ts). `bench` measures the 1,000-page file and prints the middle value of all runs.

## Which test should you write?

> **TL;DR:** The smallest one that would have caught the bug.

| You changed                                     | Write                                                               |
| ----------------------------------------------- | ------------------------------------------------------------------- |
| A calculation, a command, the layout of lines   | A unit test beside it                                               |
| How PDFium is called                            | A unit test with `createTestEngine` that also saves and opens again |
| A component's look                              | A story                                                             |
| Focus, dragging, scrolling, touch               | A browser test                                                      |
| A new way to create, change or delete something | A line in `core.spec.ts` too                                        |

First see the test **fail** without your change. A test that never failed proves nothing.

## Walkthrough: a bug becomes a test

> **TL;DR:** This one is real. Read the test, then the reason it exists.

1. The report: "I deleted a paragraph and it came back."
2. Deleting a few letters worked. Deleting everything at once did not. So the test must select **all** and then delete.
3. The list `REMOVALS` in [core.spec.ts](../../e2e/core.spec.ts) now has every way to take all text out: delete, cut, type over, paste over, and delete and then type.
4. After each way, the test closes the box, looks at the ink on the page, checks that the other frames did not move, undoes, redoes, saves and opens the file again.

## Check yourself

<Quiz />

Now say these in your own words, and then open the answer.

1. Why do the unit tests use the real PDFium and not a fake one?

   ::: details Answer

   Most bugs are in how PDFium behaves. A fake one would only behave the way we think it does.

   :::

2. Why does `inspectPdf` use another library to read the file?

   ::: details Answer

   A mistake that this app makes when it writes could be hidden when the same code reads it.

   :::

To practise, do [exercise 9](./exercises#exercise-9) and [exercise 13](./exercises#exercise-13).

## Where to look next

- **Primary source:** [Best Practices](https://playwright.dev/docs/best-practices) of Playwright. For property tests, [fast-check](https://fast-check.dev/docs/introduction/).
- [e2e/README.md](../../e2e/README.md) for the time limits and what each browser test checks.
- [Debugging and maintenance](./maintenance) for when a test fails only on GitHub.
