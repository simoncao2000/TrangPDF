# TrangPDF developer guide

> **TL;DR:** This guide teaches you how TrangPDF works and how to change it safely. You need TypeScript and React. You do not need to know anything about PDFs.

TrangPDF is a PDF editor that runs fully in the browser. This guide is for the next developer: you, on your first day, and you again in half a year.

## How to read it

> **TL;DR:** Read the first five pages in order. Read an area page when you work on that area.

| Step | Page                                              | You can then                                      |
| ---- | ------------------------------------------------- | ------------------------------------------------- |
| 1    | [The product](./product)                          | Say what must never break                         |
| 2    | [The technologies](./technologies)                | Say what PDFium, WebAssembly and a worker do here |
| 3    | [Architecture](./architecture)                    | Find the right package for any change             |
| 4    | [One document, from open to save](./walkthroughs) | Follow an action through the whole code           |
| 5    | [Set up and daily work](./workflow)               | Run, change and check the app                     |

After that, pick by task:

| I want to                           | Read                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------- |
| Add something new                   | [Add a feature](./add-a-feature)                                                |
| Fix a text bug                      | [Finding text](./areas/text-reading), then [Editing text](./areas/text-editing) |
| Change marks or comments            | [Annotations and comments](./areas/annotations)                                 |
| Change forms or signing             | [Forms and signatures](./areas/forms-signatures)                                |
| Change the look, menus or shortcuts | [The interface](./areas/ui)                                                     |
| Make it faster                      | [Drawing pages](./areas/rendering)                                              |
| Fix a wrong or big file             | [Saving, exporting and files](./areas/saving)                                   |
| Understand a red build              | [Build, checks and release](./delivery)                                         |
| Find a bug                          | [Debugging and maintenance](./maintenance)                                      |

## The idea in one picture

> **TL;DR:** Every edit goes around this circle.

```mermaid
flowchart TB
  ui["React UI"] -->|sends commands| session["Document session"]
  session -->|asks for the change| worker["Worker with PDFium"]
  session -->|raises the revision| ui
  worker -->|gives pictures and data| ui
  class session focus
```

If you remember only one thing, remember this circle. Undo, saving, tabs and the unsaved mark all work because every edit goes this way.

## How the pages are built

> **TL;DR:** Every page has the same parts, so you can jump to the one you need.

- **TL;DR** lines give the short version of the page and of each section. Reading only these is a good first pass.
- **Mental model**: a picture of the idea, before the details.
- **Walkthrough**: one real action, step by step.
- **Check yourself**: questions without answers. The [answers](./answers) are on their own page, with proof from the code.
- **Exercises**: [thirteen small tasks](./exercises) in the real code.

A link such as [`execute`](../../packages/core/src/document/history.ts#execute) opens the code on GitHub at the right line.

## Is this guide up to date?

> **TL;DR:** Links and quoted code are checked by a test. The bottom of each page names the version it was built from.

The guide is in the same repository as the code, in [apps/docs](../../apps/docs), and it is built together with the app. When code moves, a test names the pages that must change. The [maintenance page](./maintenance#keeping-this-guide-true) explains how. If a sentence is wrong, use **Edit this page** at the bottom.
