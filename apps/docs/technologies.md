# The technologies

> **TL;DR:** TypeScript and React on top, PDFium in WebAssembly below, and a Web Worker between them. This page explains only the parts a web developer may not know.

## Why this matters to you

- You know TypeScript and React. You may not know how a PDF works inside, and that is where most surprises are.
- Each section says what the thing is, why it is here, and where to see it.

## The list

> **TL;DR:** Small and ordinary, apart from the PDF engine.

| Part                                                                                           | Version in use     | What it does here                              |
| ---------------------------------------------------------------------------------------------- | ------------------ | ---------------------------------------------- |
| [Bun](https://bun.sh/docs)                                                                     | 1.4.4              | Installs packages, runs scripts and unit tests |
| [TypeScript](https://www.typescriptlang.org/docs/)                                             | see `package.json` | Strict types everywhere                        |
| [React](https://react.dev)                                                                     | 19                 | The interface                                  |
| [Vite](https://vite.dev)                                                                       | 8                  | Development server and build                   |
| [Tailwind CSS](https://tailwindcss.com/docs)                                                   | 4                  | Styling, with this project's own colours       |
| [Zustand](https://zustand.docs.pmnd.rs)                                                        | 5                  | Small stores for state                         |
| [TanStack Router](https://tanstack.com/router)                                                 | 1                  | The view in the address                        |
| [Lexical](https://lexical.dev)                                                                 | 0.53               | Typing inside a text box                       |
| [dnd kit](https://dndkit.com)                                                                  | 6                  | Dragging pages                                 |
| [PDFium](https://pdfium.googlesource.com/pdfium/) through [EmbedPDF](https://www.embedpdf.com) | 2.15.1             | Reads, draws and writes PDFs                   |
| [HarfBuzz](https://harfbuzz.github.io) and wawoff2                                             | 1.6, 2.0           | Cut and unpack fonts                           |
| [Playwright](https://playwright.dev)                                                           | see `package.json` | Tests in real browsers                         |
| [Storybook](https://storybook.js.org)                                                          | see `package.json` | A catalogue of components                      |

The exact versions are in the `package.json` files. Trust those if this table is older.

## What a PDF is

> **TL;DR:** A PDF is a list of drawing instructions, not a text document. It does not know what a paragraph is.

A page in a PDF says things like this:

```text
use font F1 at size 11
go to x=72, y=700
draw the letters "The survey crew walked the"
go to x=72, y=686
draw the letters "northern transect twice"
```

Three facts explain most of this project's code:

1. **There are no paragraphs.** The page has pieces of text at places. This app has to work out which pieces belong together. See [Finding text](./areas/text-reading).
2. **There is no word wrap.** If you type a word, nothing moves by itself. The app lays out the lines again and writes them. See [Editing text](./areas/text-editing).
3. **y goes up.** The point (0, 0) is at the bottom left of the page. On a screen it is at the top left. Units are **points**: 72 points are one inch.

Fonts are often **subsets**: the file holds only the letters that the text uses. Type a letter that is not there and the app must find another font for it.

## WebAssembly

> **TL;DR:** WebAssembly runs compiled C++ in the browser. Its memory is one big array, and you clean up yourself.

PDFium is written in C++. The package `@embedpdf/pdfium` has it compiled to a `.wasm` file. We call its C functions from TypeScript, with numbers as addresses. The rules for that are in [The engine](./areas/engine#memory-you-must-manage).

## Web Worker

> **TL;DR:** A worker is a second thread. It keeps the page smooth while a PDF is being drawn.

JavaScript in a page runs on one thread. If drawing a PDF page took 200 ms there, scrolling would freeze for 200 ms. In a worker, it does not. The two sides cannot share variables. They send messages, and large data is **transferred**: it moves without being copied.

## Zustand without React

> **TL;DR:** `packages/core` uses the part of Zustand that knows nothing about React.

A document session is a plain store from `zustand/vanilla`. The UI connects to it with a hook. This is why the core can be tested without a browser.

## Lexical

> **TL;DR:** Lexical gives us a caret, a selection and typing. It never sees the PDF.

When you click a paragraph, a Lexical editor opens in the same place with the same text and look. When you leave it, its content becomes a command. The PDF changes only through that command, apart from a preview.

## Check yourself

<Quiz />

Now say these in your own words, and then open the answer.

1. Why can this app not ask the PDF "what is in the second paragraph"?

   ::: details Answer

   A PDF has no paragraphs. It has pieces of text at places on the page. The app must work out which belong together ([`detectTextBlocks`](../../packages/core/src/page-text/text-blocks.ts#detectTextBlocks)).

   :::

2. Why might a letter you type need another font?

   ::: details Answer

   Most PDFs embed only the letters they use. A new letter may be missing ([`chooseFace`](../../packages/core/src/engine/pdfium-engine.ts#chooseFace)).

   :::

## Where to look next

- **Primary source:** [WebAssembly concepts](https://developer.mozilla.org/en-US/docs/WebAssembly/Guides/Concepts) and [Using Web Workers](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers) on MDN.
- [Architecture](./architecture) for how these parts are joined.
- The [PDF reference](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf) if you ever need the exact rule. You rarely will.
