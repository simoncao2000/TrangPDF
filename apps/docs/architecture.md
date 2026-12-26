# Architecture

> **TL;DR:** The React UI asks a document session to run commands, and the session sends the PDF work to PDFium, which runs in a Web Worker.

## Why this matters to you

- Every feature crosses the same three layers, so once you know them you know where to look for any bug.
- Lint rules enforce the layers. Code in the wrong package fails the build, not just the review.
- Nothing is sent to a server. There is no backend to look for, and no place to add one without changing the promise to users.

## The big picture

> **TL;DR:** One main thread for the interface, one worker for the PDF, and a typed list of messages between them.

Think of a restaurant. The UI is the dining room. The document session is the head waiter, who writes down every order and can take the last one back. The worker is the kitchen: one cook, one order at a time, in the order they arrive.

```mermaid
flowchart TB
  ui["React UI"] -->|runs a command| session["Document session"]
  ui -->|asks for page pictures| renderer["Page renderer"]
  session -->|sends edits and reads| client["Engine client"]
  renderer -->|sends render jobs| client
  client <-->|posts messages| worker["Worker with PDFium"]
  ui -->|opens and writes files| files["File adapter"]
  class session focus
```

- **React UI**: screens, tools, panels and the text editor. It keeps no copy of the PDF.
- **Document session**: the open document. It holds the page list, the undo history and the unsaved state.
- **Page renderer**: gets page pictures, shares duplicate requests and keeps a cache.
- **Engine client**: turns a function call into a message for the worker, and a reply into a resolved promise.
- **Worker with PDFium**: opens, draws, edits and writes PDFs. PDFium is the PDF library inside Chrome, compiled to WebAssembly (compiled code that a browser can run).
- **File adapter**: the browser's file pickers and downloads.

## Packages and who may import whom

> **TL;DR:** Imports only go downwards, and only the app picks a platform.

| Package                                            | What it owns                                                                | May import         |
| -------------------------------------------------- | --------------------------------------------------------------------------- | ------------------ |
| [`packages/shared`](../../packages/shared/src)     | Types used everywhere, such as the file adapter contract and `Result`       | nothing            |
| [`packages/core`](../../packages/core/src)         | Document session, commands, history, worker, PDFium, rendering, text layout | `shared`           |
| [`packages/platform`](../../packages/platform/src) | The browser's version of the file adapter and font storage                  | `shared`           |
| [`packages/ui`](../../packages/ui/src)             | The React editor                                                            | `core`, `shared`   |
| [`apps/web`](../../apps/web/src)                   | The landing page, startup, and joining the parts for the browser            | everything         |
| `apps/docs`                                        | This guide                                                                  | nothing in the app |

These rules live in [eslint.config.js](../../eslint.config.js), so `bun run lint` checks them:

```js eslint.config.js
  restrict(["packages/platform/src/**"], [react, ui, core]),
  restrict(["packages/ui/src/**"], [platform]),
```

Why so strict?

- `core` never imports React or a browser file API, so its tests run in Bun without a browser.
- `ui` never imports a platform. It gets one through React context. A desktop or phone app could pass a different one.

## How the parts are joined

> **TL;DR:** One function in `apps/web` builds the four services, and React context hands them to every component.

```ts apps/web/src/services.ts
export function createWebServices(engine: EngineClient): EditorServices {
  return {
    files: createWebFileAdapter(),
    fontFiles: createWebFontFileStore(),
    workspace: createWorkspace(() => createDocumentSession(engine)),
    renderer: new PageRenderer(engine),
  };
}
```

- A **workspace** is the set of open tabs. Each tab has its own document session.
- All sessions share one engine client, and so one worker.
- Components read the services with [`useEditorServices`](../../packages/ui/src/editor/hooks.ts#useEditorServices) and document state with [`useDocument`](../../packages/ui/src/editor/hooks.ts#useDocument).

## What happens at startup

> **TL;DR:** The worker starts loading PDFium before the React editor has even been downloaded.

```mermaid
sequenceDiagram
  participant M as main.tsx
  participant B as startEditor
  participant W as Worker
  participant R as React editor
  M->>B: passes the PDFium address
  B->>W: starts it and sends "init"
  B->>R: loads the editor code
  R->>W: later calls wait in line
```

[`startEditor`](../../apps/web/src/bootstrap.ts#startEditor) does this in a few lines. If PDFium fails to load, nothing happens yet. The first attempt to open a file reports it, because that is when a person can act on it.

## Where state lives

> **TL;DR:** Document facts live in the session, view facts live in small stores, and only what should survive a reload lives in the address.

| Kind of state                        | Where                                                                                              | Example                                 |
| ------------------------------------ | -------------------------------------------------------------------------------------------------- | --------------------------------------- |
| The document                         | [`DocumentState`](../../packages/core/src/document/document-state.ts#DocumentState) in the session | page order, unsaved changes, undo label |
| Annotations, field values, page text | PDFium, in the worker                                                                              | a highlight's colour                    |
| The view                             | Zustand stores in [`packages/ui/src/state`](../../packages/ui/src/state)                           | zoom, tool in hand, open sidebars       |
| Things to keep across a reload       | the address, read by [`packages/ui/src/routing`](../../packages/ui/src/routing)                    | reading or organizing pages             |

The second row surprises most newcomers. The session does **not** hold a list of highlights. It holds a **revision number** per page, and the UI reads the page again when the number changes. [Document and undo](./areas/document) explains why.

## Three rules that keep it working

> **TL;DR:** Edits are commands, the worker does one thing at a time, and reads are keyed by revision.

1. **Every change that can be undone is a command.** Never change PDFium's state from a component.
2. **The worker handles calls one at a time, in order.** An edit sent before a save is always in the saved file. No locks are needed.
3. **Every picture and every page read is keyed by the page's revision.** Give the page a new revision and the screen updates by itself.

## Check yourself

1. Which package may import `@pdf-editor/platform`, and why is that list so short?
2. Where is the colour of an existing highlight stored?
3. Why can the editor code download at the same time as PDFium?
4. Two documents are open in two tabs. How many workers are running?
5. What would break if `packages/core` imported React?

Answers: [Architecture](./answers#architecture). To practise, do [exercise 1](./exercises#exercise-1) and [exercise 2](./exercises#exercise-2).

## Where to look next

- [Document and undo](./areas/document) for sessions and commands.
- [The engine](./areas/engine) for the worker and PDFium.
- [Code walkthroughs](./walkthroughs) to follow one action from the first press to the saved file.

## Words used here

| Word             | Meaning                                                     |
| ---------------- | ----------------------------------------------------------- |
| Command          | An object that knows how to make an edit and how to undo it |
| Document session | The object that holds one open document                     |
| PDFium           | The PDF library inside Chrome                               |
| Web Worker       | A second thread in the browser that cannot touch the page   |
| WebAssembly      | Compiled code, here from C++, that a browser can run        |
| Zustand          | A small library for state shared between React components   |
