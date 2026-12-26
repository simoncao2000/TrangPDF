# Cheat sheet

> **TL;DR:** The commands, places and rules you need most, on one page.

## Commands

| I want to                                | Run                                                       |
| ---------------------------------------- | --------------------------------------------------------- |
| Start the app                            | `bun run dev`                                             |
| Check everything before a push           | `bun run trang check` and `bun run e2e core`              |
| Run tests near my change                 | `bun test packages/core/src/document`                     |
| Run one browser test                     | `bun run trang e2e "part of the title" --project desktop` |
| See a component                          | `bun story`                                               |
| Take a picture of the app                | `bun run trang do --pdf form.pdf shot page`               |
| Try the built site with its real headers | `bun run preview:prod`                                    |
| See why GitHub is red                    | `bun run trang ci main`                                   |
| Work on this guide                       | `bun run docs`                                            |

## Where is it?

| Looking for                       | Go to                                                                                                                                                                                                                                                                                                   |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The open document                 | [document-session.ts](../../packages/core/src/document/document-session.ts)                                                                                                                                                                                                                             |
| Commands                          | [commands.ts](../../packages/core/src/document/commands.ts), [annotation-commands.ts](../../packages/core/src/annotations/annotation-commands.ts), [form-commands.ts](../../packages/core/src/forms/form-commands.ts), [page-text-commands.ts](../../packages/core/src/page-text/page-text-commands.ts) |
| All calls to the worker           | [protocol.ts](../../packages/core/src/engine/protocol.ts)                                                                                                                                                                                                                                               |
| PDFium code                       | [packages/core/src/engine](../../packages/core/src/engine)                                                                                                                                                                                                                                              |
| How lines become paragraphs       | [text-blocks.ts](../../packages/core/src/page-text/text-blocks.ts)                                                                                                                                                                                                                                      |
| How a paragraph is laid out again | [block-layout.ts](../../packages/core/src/page-text/block-layout.ts)                                                                                                                                                                                                                                    |
| Menus and shortcuts               | [packages/ui/src/actions](../../packages/ui/src/actions)                                                                                                                                                                                                                                                |
| Tools and their keys              | [tool-catalog.ts](../../packages/ui/src/editor/tool-catalog.ts)                                                                                                                                                                                                                                         |
| Colours and sizes                 | [packages/ui/src/themes](../../packages/ui/src/themes)                                                                                                                                                                                                                                                  |
| Opening and saving files          | [web-file-adapter.ts](../../packages/platform/src/web/web-file-adapter.ts)                                                                                                                                                                                                                              |
| Security headers                  | [_headers](../../apps/web/public/_headers)                                                                                                                                                                                                                                                              |

## Which one do I use?

| Question                                    | Answer                                                                                      |
| ------------------------------------------- | ------------------------------------------------------------------------------------------- |
| The user can undo it?                       | A command, through `session.dispatch`                                                       |
| It changes something inside the PDF?        | [`pageEditCommand`](../../packages/core/src/document/page-edit-command.ts#pageEditCommand)  |
| I need the document's state in a component? | [`useDocument`](../../packages/ui/src/editor/hooks.ts#useDocument) with a small selector    |
| I need data from every page?                | [`usePanelScan`](../../packages/ui/src/editor/use-panel-scan.ts#usePanelScan)               |
| I place something on the page?              | [`pdfRectToScreen`](../../packages/core/src/geometry/coordinates.ts#pdfRectToScreen)        |
| I turn a click into a place in the PDF?     | [`screenToPdf`](../../packages/core/src/geometry/coordinates.ts#screenToPdf)                |
| My code calls PDFium with memory?           | [`PdfiumHeap`](../../packages/core/src/engine/pdfium-heap.ts#PdfiumHeap) helpers            |
| My action leaves or saves the document?     | Call [`finishOpenDrafts`](../../packages/ui/src/state/open-draft.ts#finishOpenDrafts) first |

## Rules

1. Every change that can be undone is a command.
2. The worker does one call at a time, in order.
3. Everything that shows a page is read again when the page's revision changes.
4. Use `page.id`, never the page number.
5. No message for something the user can see.
6. Core never imports React. The UI never imports a platform.
7. Undo, redo, save, open again. Then it is tested.

## Numbers

| Number   | Meaning                                    |
| -------- | ------------------------------------------ |
| 72       | Points in one inch                         |
| 96 / 72  | Pixels for one point at 100% zoom          |
| 500 MB   | The largest file that opens                |
| 1024 px  | From this width on, the wide layout        |
| 0.85 em  | A larger gap ends a line of text           |
| 2 points | The score a line needs to join a paragraph |
| 256 MB   | The budget for page pictures               |

## The areas

[Architecture](./architecture) · [The engine](./areas/engine) · [Document and undo](./areas/document) · [Drawing pages](./areas/rendering) · [Finding text](./areas/text-reading) · [Editing text](./areas/text-editing) · [Annotations and comments](./areas/annotations) · [Forms and signatures](./areas/forms-signatures) · [Pages](./areas/pages) · [Saving and files](./areas/saving) · [The interface](./areas/ui)
