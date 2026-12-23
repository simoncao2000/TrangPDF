# TrangPDF architecture

A guide for developers joining the project. It explains how the parts fit together, where things live, and how
to add a feature. The README covers setup and commands.

## The idea in one paragraph

TrangPDF edits PDFs entirely on the device. A **worker** runs PDFium (the engine behind Chrome's PDF viewer)
compiled to WebAssembly and does all the PDF work. The **document model** keeps a list of pages and an undo
history, and turns every edit into a **command** that it can apply and undo. The **React UI** shows pages, tools
and panels, and asks the model to run commands. Nothing is uploaded anywhere.

```text
 React UI (packages/ui)
   screens, tools, panels, actions
          │  run command / read state
          ▼
 Document model (packages/core/document)
   session · commands · undo history · workspace (open files)
          │  engine calls, in order
          ▼
 Engine client ──postMessage──▶ Worker: PDFium wasm (packages/core/engine)
          ▲                         render · text · annotations · forms · fonts · assemble
          │  bitmaps
 Render pipeline (packages/core/render)
   queue · cache · page renderer
```

## Packages

| Package             | What it owns                                                                                                               | May import       |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `packages/shared`   | Types shared everywhere: `Result`, PDF geometry, file adapter contract, text runs                                          | nothing          |
| `packages/core`     | Document model, commands, history, workspace, engine protocol and client, the PDFium worker, the render pipeline, geometry | `shared`         |
| `packages/platform` | Browser adapters: opening and saving files, recent files, font files                                                       | `shared`         |
| `packages/ui`       | The React editor: shell, viewer, tools, panels, organise, routing, theme, actions                                          | `core`, `shared` |
| `apps/web`          | Puts it together for the browser: creates the worker, the services and the app                                             | everything       |

Rules that keep this healthy:

- `core` never imports React or a browser file API. It can be tested in Bun without a DOM.
- `ui` never talks to the worker directly. It goes through the document session or the page renderer.
- Platform-specific code (web today, desktop and phone later) lives in `platform` behind the `shared` contracts.

## How an edit flows

Example: you highlight a word.

1. **UI.** The drawing surface (`ui/components/annotations/DrawingSurface.tsx`) turns your drag into a highlight
   annotation.
2. **Command.** It asks the session to run a command built by `core/annotations/annotation-commands.ts`. A
   command has `apply` and `undo` for the page list, plus `applyInEngine` and `undoInEngine` for the work PDFium
   must do (`core/document/commands.ts`, `page-edit-command.ts`).
3. **Session.** `core/document/document-session.ts` applies it, records it in the history
   (`core/document/history.ts`) and sends the engine calls in order.
4. **Engine.** `core/engine/engine-client.ts` posts the call to the worker. `engine-host.ts` dispatches it to
   `pdfium-engine.ts`, which writes the annotation with PDFium.
5. **Redraw.** The page gets a new revision. The page renderer (`core/render/page-renderer.ts`) asks the worker
   for a fresh bitmap through a prioritised queue and a cache, and `PageCanvas` draws it.
6. **Undo.** The history runs the command's `undo` and `undoInEngine`. The page redraws the same way.

Every change that can be undone is a command. If you add a new kind of edit, add a command. Don't change engine
state from the UI.

## How a user action flows

Everything that has a name (it appears in a menu, the command palette, the phone sheet, or has a shortcut) is an
**action** in `packages/ui/src/actions/`. Each area file (`file.ts`, `edit.ts`, `view.ts`, `tools.ts`,
`pages.ts`) is a plain function from the current context to a list of actions:

```text
stores → context → area functions → one action list
                                         ↓
                   menu bar · command palette · phone sheets · keyboard binder
                                         ↓
                                 run → session → engine
```

Add an action by adding a row to one area file. It then appears in the menus, the palette and the shortcuts
automatically. Interactions that have no name (dragging, nudging a selected mark with the arrow keys, typing in
the text editor) stay inside the component that owns them. See `packages/ui/src/actions/README.md`.

## Where things live in the UI

```text
packages/ui/src/
  actions/        the action registry and the one keyboard binder
  components/
    shell/        title bar, menu bar, tool palette, phone shell and bars
    viewer/       page viewport, page canvas, thumbnail rail, zoom, page jump
    organize/     organise view, page menu, Move to, insert pages
    annotations/  drawing surface, annotation layer, text boxes
    page-text/    editing the PDF's own text (Lexical as the editing surface)
    text-format/  font, size, colour, style controls and frames
    comments/     threads, composer, rich comment body
    forms/        form fields and the Fields panel
    signatures/   drawing, typing and placing signatures
    inspector/    the Properties panel
    palette/      the command palette
    dialogs/      export, password, open errors, unsaved changes
    primitives/   buttons, dialogs, sheets, menus
  editor/         services context, hooks, export and insert flows, background page scans
  routing/        URL state: mode, page, zoom, panel (TanStack Router)
  state/          small Zustand stores: viewer, layout, tools, signatures, theme, toasts
  themes/         design tokens (CSS custom properties) and Tailwind theme
```

Documents themselves live in the session, not in a React store. URL state holds only what should survive a
reload or the back button: mode, page, zoom and open panel.

## Editing PDF text

The PDFium worker provides editable regions in PDF points. It keeps source object handles in the worker and
sends region IDs, bounds, text, and styled runs to the editor. `DocumentSession` caches region reads by page
revision, so zoom changes can reuse the result. Lexical holds the draft while you type.

For imported text, the worker reads source Unicode and character geometry in one pass. The region detector
sorts fragments by their baselines and writing direction, then separates text at wide gaps and eligible table
dividers. Text reconstruction restores spaces inside the region. An object that draws several cells or columns
at once is split at those gaps first.

`detectTextBlocks` (`core/page-text/text-blocks.ts`) then groups regions into blocks: a wrapped paragraph, a list
item with its marker, or a line on its own. It scores each line against the line above it by spacing, edges,
face, size, and whether the upper line was full. Lines join only when the score is clear, because a wrong join
can damage the layout and a missed one only leaves two boxes. Table cells and lines with superscripts stay
single. The groups found first are kept for the session (`ui/state/text-group-store.ts`), so moving one block
never regroups another. Merge lines and Split lines in the paragraph controls overrule them.

A block opens in `BlockEditor`, a single line in `PageTextEditor`. Both leave the page's own ink on screen until
something changes. An edit rewraps its paragraph from the edited line down: `layoutBlock` keeps the lines above it
as they are, and measures words in the PDF's own face where that face has the letters. Longer text extends the
block downwards. Nothing else moves; the editor warns when the text now covers something.

The worker stages changed runs as PDF text objects before it applies the edit. It retains source objects for
unchanged runs and keeps detached originals for undo. Edited lines store their reading order in PDF marks,
so the worker can keep original paint slots when the source objects were shuffled. If the original font lacks
a glyph, the existing font resolution path can choose a standard or bundled font. It limits compression to
90% of the natural width. The worker rejects a missing-glyph fallback that would expand across a recognized
table divider, before it changes the page.
Each region owns whole source objects. Splitting one source object requires exact access to glyph codes,
positioning, and graphics state for the untouched text.

## Performance rules

- Rendering is virtualised. Only visible pages and thumbnails render, through a prioritised, cancellable queue.
- Opening a document reads only page sizes. Whole-document scans (annotations, form fields, search) run in
  cancellable batches when their panel or tool first needs them (`ui/editor/scan-pages.ts`).
- The worker handles calls one at a time and in order, so commands never interleave.
- Target: page 1 of the 1,000-page corpus file paints in under 0.3 s on desktop and phone.

## Testing

| Layer                                        | Where                                 | Run                                               |
| -------------------------------------------- | ------------------------------------- | ------------------------------------------------- |
| Unit and property tests                      | next to the code (`*.test.ts`)        | `bun run test`                                    |
| PDF fixtures                                 | `test-corpus/` (see its README)       | regenerate with `python3 test-corpus/generate.py` |
| Component catalogue                          | `*.stories.tsx` beside each component | `bun story`                                       |
| End to end (desktop, Pixel 7, iPhone WebKit) | `e2e/`                                | `bun run e2e`                                     |

Every change keeps `bun run typecheck`, `lint`, `format:check`, `test`, `build` and `e2e` green.

## Conventions

- Every function has a doc comment with `@param` and `@returns`. Lines stay under 120 characters, functions take
  at most 4 parameters, and files stay small (under about 300 lines).
- Tailwind with theme tokens only. No per-component CSS.
- Code lives with its feature. If you can't tell where something belongs, ask which screen or tool it serves.
- One way to do each thing: one action list, one command per edit, one render pipeline.

## Adding a feature: a checklist

1. **Design** it with a Storybook story for each state.
2. **Model:** if it changes the document, add a command in `packages/core` and an engine method if PDFium has to
   do the work. Test it in Bun.
3. **UI:** add the component under the matching `components/` folder, with a story.
4. **Action:** if it has a name, add it to the right area file in `actions/`.
5. **Tests:** unit tests for logic, and an e2e step if it's a main user flow.

## Where this is heading

The next steps simplify further: one tool registry (each tool defined once), one page-actions module shared by
Organize, the rail and the phone, one output pipeline for save, export, extract and flatten, an engine split
into one service per area, and finally a `features/` folder layout. The action list, the tool registry and the
output pipeline's writers are also how plugins will extend the app (export formats, conversion, OCR).
