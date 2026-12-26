# Debugging and maintenance

> **TL;DR:** Find out which side is wrong first: the worker's data, or what the UI makes of it. This page also lists the known limits.

## Why this matters to you

- PDF bugs often look like UI bugs and the other way round. One quick check saves hours.
- Some odd code is odd on purpose. Look here before you clean it up.

## Where is the bug?

> **TL;DR:** Save the file and open it in another PDF reader. That tells you which half to read.

```mermaid
flowchart TB
  see["Something looks wrong"] -->|save, open in another reader| other{"Wrong there too?"}
  other -->|yes| engine["The PDF is wrong: engine or command"]
  other -->|no| screen["The screen is wrong: UI or cache"]
  engine -->|write| unit["A test with createTestEngine"]
  screen -->|write| browser["A browser test"]
  class other focus
```

| What you see                                  | Look first at                                                                                                                           |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Old picture after an edit                     | Does the command change the page's revision? [`pageEditCommand`](../../packages/core/src/document/page-edit-command.ts#pageEditCommand) |
| Something is mirrored or at the wrong height  | A mix of PDF and screen coordinates. [coordinates.ts](../../packages/core/src/geometry/coordinates.ts)                                  |
| Right on a normal page, wrong on a turned one | The page's rotation is not used. Test with `three-pages.pdf`                                                                            |
| A paragraph is split or joined                | [Page text: finding it](./areas/text-reading#when-a-paragraph-is-not-grouped)                                                           |
| Letters change their look after typing        | The font has no such letter. [Editing text](./areas/text-editing)                                                                       |
| Undo does nothing                             | A text box is open. It has its own undo. Close it first                                                                                 |
| Works alone, fails with two tabs              | Something is stored without the tab or page id                                                                                          |
| Works in Chrome, not in Safari                | File access, focus, or touch. Run the `webkit-iphone` project                                                                           |
| Saved file is too big                         | [Trimming](./areas/saving#trimming-why-extracting-one-page-gives-a-small-file)                                                          |

## Tools

> **TL;DR:** Print the data, then look at the page.

- Print what the engine sees: a small test with [`createTestEngine`](../../packages/core/src/testing/fixtures.ts#createTestEngine) and `console.log`. It runs in less than a second.
- Look at the page and keep a picture: `bun run trang do --pdf form.pdf shot page`.
- Playwright keeps a **trace** of every failed test in `e2e/results/artifacts`. Open it with `bunx playwright show-trace <file>`. You can step through each click.
- The worker has its own console context. In Chrome DevTools, open **Sources** and look under **Threads**.

## A test fails only on GitHub

> **TL;DR:** The machine there is slow. Usually the test does not wait for something, and sometimes the app does not either.

1. Read the failing line: `bun run trang ci main`.
2. Run the same test against the built app: `E2E_PROD=1 bun run e2e name-of-test`.
3. Make your machine slow too: slow down the CPU in DevTools, or use the helper [`lateFrames`](../../e2e/helpers.ts#lateFrames).
4. Ask whether a person on a slow phone could see the same thing. If yes, it is a bug in the app, not in the test.

## Updating packages

> **TL;DR:** One at a time, and PDFium only with the full tests.

| Package                        | Care                                                                                                                                                     |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@embedpdf/pdfium`             | It is pinned to an exact version in three `package.json` files. Change all three together. Then run all tests, and compare saved files in another reader |
| `lexical`                      | Pinned. A new version can change caret and paste behaviour. Run the text tests on all browser projects                                                   |
| `harfbuzzjs`, `wawoff2`        | Pinned. They cut fonts. Run the font tests                                                                                                               |
| `react`, `vite`, `tailwindcss` | `trang check` and the Storybook check                                                                                                                    |
| `vitepress`                    | Only this guide. Run `bun run build` and open `/docs`                                                                                                    |

Data that the browser keeps between visits has versions too. When you change the shape of a stored value, raise its `version` and write a `migrate` function, as in [layout-store.ts](../../packages/ui/src/state/layout-store.ts). Otherwise people lose their saved signatures or layout.

## Known limits

> **TL;DR:** These are known. If you fix one, delete its row.

| Limit                                                                                    | Why, and where                                                                                                                                        |
| ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| The first line of a paragraph can stand alone when it ends with a full stop and is short | Both facts lower its score. [text-blocks.ts](../../packages/core/src/page-text/text-blocks.ts)                                                        |
| Lines with turned, squeezed, mirrored or right-to-left text are edited one by one        | The paragraph writer places words from left to right at one scale. `lineWriterOnly` in [page-text.ts](../../packages/core/src/page-text/page-text.ts) |
| Old text objects of an edited paragraph stay in memory until the document closes         | Undo needs them                                                                                                                                       |
| An empty text field without a border cannot be seen until you point at it                | The input is transparent so that the page picture shows. [FormText.tsx](../../packages/ui/src/components/forms/FormText.tsx)                          |
| A form field still scrolls into view on a phone when it gets the focus                   | Only page text has the fix that keeps the page still                                                                                                  |
| The smaller picture cache for phones is not used                                         | `MOBILE_CACHE_BYTES` in [bitmap-cache.ts](../../packages/core/src/render/bitmap-cache.ts) exists, but nothing reads it                                |
| `annotationRevisions` counts **all** page edits, not only annotations                    | The name is older than text editing. [document-state.ts](../../packages/core/src/document/document-state.ts)                                          |
| Covering text with a shape does not remove it                                            | Real redaction is not built yet                                                                                                                       |

## Good places to improve

> **TL;DR:** Pick something small that a test can prove.

- Use the phone cache size on phones, and measure it with `trang bench`.
- Show empty text fields softly, like the drop-down fields.
- Rename `annotationRevisions` to say what it is. The compiler finds every place.
- Add a page to the corpus for each new text layout that is grouped wrongly.

## Keeping this guide true

> **TL;DR:** Links and code in the guide are checked by a test. If you rename something, the test tells you which page to fix.

- A link such as `document-session.ts#dispatch` looks for that name in the code. The line number is added when the guide is built.
- A quoted code block names its file. Each of its lines must still be in that file, in that order.
- The questions of each quiz are in [questions.ts](./questions.ts). The first option is the right one, and all options need the same number of words.
- The labs behind each **Try it** run the app's own functions, so they follow the code by themselves. Their goals are in [labs.ts](./labs.ts), and a test checks that each goal can still be reached.
- The tests are [source-refs.test.ts](./source-refs.test.ts), [practice.test.ts](./practice.test.ts) and [labs.test.ts](./labs.test.ts), and they run with `bun run test`. They cannot check the **sentences**. When you change how something works, search the guide for its name.

## When you are stuck

> **TL;DR:** Ask here about the app, and ask the makers about their library.

| Question about                    | Ask                                                                                                                                                               |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| This app or this guide            | [Issues of this project](https://github.com/simoncao2000/pdf-editor/issues)                                                                                       |
| What a PDFium function does       | The comments in its [header files](https://pdfium.googlesource.com/pdfium/+/refs/heads/main/public/), then the [PDFium group](https://groups.google.com/g/pdfium) |
| The WebAssembly package of PDFium | [Issues of EmbedPDF](https://github.com/embedpdf/embed-pdf-viewer/issues)                                                                                         |
| Caret, selection or paste         | The [Lexical community](https://lexical.dev/community)                                                                                                            |

A good question has the commit, the browser, the steps and a page from `test-corpus/` that shows the problem.

> [!CAUTION]
> Issues are public. Never attach a private PDF. Build a small page that has the same problem.

## Check yourself

<Quiz />

Now say these in your own words, and then open the answer.

1. A test is green on your machine and red on GitHub. Why is "run it again" a bad answer?

   ::: details Answer

   The slow machine may show a real bug that people with slow phones have too. First find out what was late.

   :::

2. Why do stored values have a version?

   ::: details Answer

   An old value from an earlier visit may have another shape. The version tells the app that it must be changed first.

   :::

To practise, do [exercise 13](./exercises#exercise-13).

## Where to look next

- [Testing](./testing) for how to write the test that proves your fix.
- [Cheat sheet](./cheat-sheet) for commands and places on one page.
