<div align="center">

<img src="apps/web/public/favicon.svg" width="72" height="72" alt="TrangPDF logo" />

# TrangPDF

**A calm, private PDF editor that runs entirely on your device.**

Read, organise, mark up, fill, sign and edit the text of PDFs in the browser. No uploads, no account, no server.

![Bun](https://img.shields.io/badge/Bun-workspaces-f9f1e1?logo=bun&logoColor=black)
![React](https://img.shields.io/badge/React-19-61dafb?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646cff?logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-38bdf8?logo=tailwindcss&logoColor=white)
![PDFium](https://img.shields.io/badge/PDFium-WebAssembly-654ff0?logo=webassembly&logoColor=white)

</div>

<br />

<p align="center">
  <img src=".github/assets/app-viewer-wide-light.png" alt="TrangPDF reading a document in the light theme" width="49%" />
  <img src=".github/assets/app-comments-wide-dark.png" alt="A highlight with its comment thread in the dark theme" width="49%" />
</p>

## Contents

- [Why TrangPDF](#why-trangpdf)
- [Features](#features)
- [Screenshots](#screenshots)
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [Getting started](#getting-started)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Testing](#testing)
- [Roadmap](#roadmap)

## Why TrangPDF

Most PDF tools ask you to upload a file before you can rotate a page. TrangPDF does the work where the file already is.

- **Private by design.** Files are read and written on your device. Nothing is sent anywhere.
- **The real engine.** Rendering and saving use PDFium, the same library that powers Chrome's PDF viewer, compiled to WebAssembly.
- **Safe to experiment.** Every edit can be undone, and a save is checked by reopening the result before it reaches your disk.
- **One codebase, many shells.** The editor is a set of platform-free packages, so the same code will power the desktop and mobile apps.

## Features

### Viewer

- Open by picker, drag and drop anywhere on the window, or from the recent files list. Several files open in tabs.
- Smooth, virtualised scrolling that stays fast on very large documents: page 1 of a 1,000-page file appears in about 0.2 s.
- Crisp rendering at any zoom: fit width, fit page, or 50% to 400% presets, sharp on high-density screens.
- Pinch to zoom on touch screens, trackpad pinch or `Ctrl/⌘` + scroll on desktop, and double-tap on phones. Only the page scales, never the interface.
- A command palette (`Ctrl/⌘ K`) to search the text, run any command, jump to a page or switch files.
- Password-protected files open after you enter the password, and stay encrypted when saved.
- Clear messages for damaged files, files that are not PDFs, and files over 500 MB.

### Edit text

- Click a paragraph, line or list item of the PDF's own text to change it, with the caret where you clicked. The edit is written back as real PDF text, not a box on top.
- The text sits in a box that grows as you type. Drag its sides to change where lines wrap, or drag its edge to move it, with guides that line it up with the text around it.
- With the Select tool, draw a box around any text to pick it. Then move it, format it, delete it, or click it to edit it as one.
- Bold, italic, underline, size, colour and font on selected words. Fonts come from the PDF, a bundled set, your device or a font file you add.
- Alignment, line spacing and the space before and after a paragraph, and lines merged into one paragraph or split apart.
- Copied and pasted text keeps its format, or takes the document's, or becomes plain text.
- Add new text anywhere: double-click empty paper. It starts in the colour the page's text already uses.
- When the PDF's font lacks a letter, the closest matching font takes over for that letter at its natural width, so text never looks squashed.
- The page stays still when you open a text, also when you are zoomed in on a phone.

### Mark up and comment

- Select text and choose Copy, Highlight or Comment. Underline, strikethrough and squiggly too.
- Sticky notes, freehand drawing, rectangles, ellipses, lines and arrows, each with colour, opacity and width.
- Every mark can hold a comment thread with replies, in bold, italic, underline and colour. The Comments panel groups them by page.

### Fill and sign

- Fill text fields, checkboxes, lists and choices in place. The Fields tab tracks what's done and checks required fields before export.
- Draw or type a signature, keep it on the device, and drag it onto the page where it belongs.
- Insert images, and flatten everything into the page when you export a copy to send.

### Pages

- An organise view with a grid of every page: select, reorder by drag or keyboard, rotate, delete, extract and insert pages from another PDF.
- The same tools in the page rail: drag thumbnails to reorder, right-click a thumbnail or the page itself for **Move to** and **Delete**, and an **Add pages** tile at the end.
- Undo and redo for every change, with no messages popping up over your work.
- Pages you delete or leave out are gone from the saved file, along with their form fields, drawings, tags and bookmarks.

### Saving

- **Save** writes back to the same file where the browser allows it (File System Access API).
- **Save as** picks a new name and location, with a download fallback in every other browser.
- **Export a copy** of all, the current or selected pages, optionally flattened.
- A prompt before closing a document or the tab while there are unsaved changes.

### Everywhere

- Light and dark themes that follow the system, or can be set by hand.
- A wide layout for desktop, and a phone layout with a floating tool bar, tool menus that open in one tap, and one document menu for pages, search, comments and fields.
- Keyboard access and visible focus throughout.

## Screenshots

The interface is a "sketchbook": quiet neutral surfaces, a single hand-lettered typeface, and paper that looks like paper.

<table>
  <tr>
    <td width="50%"><img src=".github/assets/app-edit-text-wide-dark.png" alt="Editing a paragraph of the PDF's text with the format bar" /></td>
    <td width="50%"><img src=".github/assets/app-form-signed-wide-light.png" alt="A form filled in and signed, with the Fields panel" /></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Edit text</b>: the PDF's own words, with fonts and styles</sub></td>
    <td align="center"><sub><b>Fill and sign</b>: drag your signature onto the page</sub></td>
  </tr>
  <tr>
    <td><img src=".github/assets/app-organize-wide-light.png" alt="Organise view with two pages selected" /></td>
    <td><img src=".github/assets/app-rail-menu-wide-dark.png" alt="The page rail's right-click menu with Move to and Delete" /></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Organise</b>: select, reorder, rotate, extract</sub></td>
    <td align="center"><sub><b>Page rail</b>: move, delete or add pages without leaving the page</sub></td>
  </tr>
  <tr>
    <td><img src=".github/assets/app-start-wide-light.png" alt="Start screen with a drop zone" /></td>
    <td><img src=".github/assets/app-viewer-wide-dark.png" alt="Reading in the dark theme" /></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Start</b>: drop a file or pick a recent one</sub></td>
    <td align="center"><sub><b>Dark theme</b></sub></td>
  </tr>
</table>

<p align="center">
  <img src=".github/assets/app-edit-text-narrow-light.png" alt="Editing a paragraph on a phone" width="24%" />
  <img src=".github/assets/app-tools-narrow-light.png" alt="The phone tool bar's + menu" width="24%" />
  <img src=".github/assets/app-tool-card-narrow-dark.png" alt="The Draw tool's options on a phone" width="24%" />
  <img src=".github/assets/app-organize-narrow-light.png" alt="Organising pages on a phone" width="24%" />
</p>
<p align="center"><sub>On a phone: editing text, the tool menu, a tool's options, and organising pages</sub></p>

|              |                                                                                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Typeface** | [Playpen Sans](https://fonts.google.com/specimen/Playpen+Sans), a variable handwriting face with wide script coverage, self-hosted through Fontsource |
| **Palette**  | Neutral greys with ink-dark actions. Colour is kept for meaning, never decoration                                                                     |
| **Tokens**   | Three layers: primitives → semantic roles → components, all CSS custom properties exposed to Tailwind                                                 |
| **Themes**   | Light and dark, chosen by the system or by hand, applied before first paint to avoid a flash                                                          |
| **Icons**    | [Lucide](https://lucide.dev), stroke icons matched to the hand-drawn weight                                                                           |
| **Motion**   | Short and calm: under 300 ms except sheets and toasts, and off when reduced motion is requested                                                       |

## Tech stack

| Area                | Choice                                                                                               | Why                                                          |
| ------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Runtime and tooling | [Bun](https://bun.sh) workspaces                                                                     | One fast tool for installs, scripts, tests and type checking |
| UI                  | [React 19](https://react.dev)                                                                        | Components, concurrent rendering, StrictMode safety          |
| Language            | [TypeScript](https://www.typescriptlang.org), strict                                                 | Typed boundaries between every layer                         |
| Build               | [Vite 8](https://vite.dev)                                                                           | Dev server with HMR, worker and WebAssembly bundling         |
| Styling             | [Tailwind CSS 4](https://tailwindcss.com)                                                            | Utility classes generated from the design tokens             |
| PDF engine          | [PDFium](https://pdfium.googlesource.com/pdfium/) via [`@embedpdf/pdfium`](https://www.embedpdf.com) | Rendering, page assembly, encryption, in WebAssembly         |
| Concurrency         | Web Worker                                                                                           | The engine never blocks the interface                        |
| State               | [Zustand](https://zustand.docs.pmnd.rs)                                                              | A framework-free store in the core, React bindings in the UI |
| Routing             | [TanStack Router](https://tanstack.com/router)                                                       | Mode, page, zoom and panel in the URL, with back and forward |
| Text editing        | [Lexical](https://lexical.dev)                                                                       | The typing surface; saved output is always PDF text objects  |
| Fonts               | [harfbuzzjs](https://github.com/harfbuzz/harfbuzzjs) and wawoff2                                     | Subset and embed only the letters a document uses            |
| Drag and drop       | [dnd-kit](https://dndkit.com)                                                                        | Accessible sorting by mouse, touch and keyboard              |
| Icons               | [lucide-react](https://lucide.dev)                                                                   | Consistent, tree-shaken SVG icons                            |
| Font                | [Playpen Sans](https://fontsource.org/fonts/playpen-sans) via Fontsource                             | Self-hosted, no font CDN                                     |
| Tests               | `bun test` + [fast-check](https://fast-check.dev)                                                    | Unit tests and property-based tests                          |
| End to end          | [Playwright](https://playwright.dev)                                                                 | Real flows on desktop Chromium, Pixel and iPhone WebKit      |
| Components          | [Storybook](https://storybook.js.org)                                                                | Every component in isolation, in both themes                 |
| Linting             | [ESLint](https://eslint.org) with import boundaries                                                  | Keeps each layer from reaching into the wrong one            |

## Architecture

> [!TIP]
> New to the code? The [developer guide](https://trangpdf.pages.dev/docs/) explains every part, how to add a feature and how to test it, with exercises. Its source is in [`apps/docs`](apps/docs).

The app runs in the browser, and the PDF engine runs beside it in a worker. This is what happens when you read, edit and save:

```mermaid
flowchart LR
    subgraph ui["packages/ui · React"]
        direction TB
        views["<b>Pages and tools</b><br/>viewer, text,<br/>notes, forms"]
        actions["<b>Actions</b><br/>menus, palette,<br/>shortcuts"]
    end

    subgraph core["packages/core · no React"]
        direction TB
        renderer["<b>Page renderer</b><br/>visible pages<br/>first, cached"]
        session["<b>Session</b><br/>commands,<br/>undo and redo"]
    end

    subgraph worker["packages/core · in a Web Worker"]
        direction TB
        pdfium["<b>PDFium</b><br/>reads, draws,<br/>writes PDFs"]
        fonts["<b>HarfBuzz</b><br/>embeds only the<br/>letters used"]
    end

    subgraph platform["packages/platform"]
        files["<b>File adapter</b><br/>open, save,<br/>recent files"]
    end

    device[("<b>Your device</b><br/>nothing is<br/>uploaded")]

    views -- "show" --> renderer
    views -- "edit" --> session
    actions -- "run" --> session
    renderer <-- "bitmaps" --> pdfium
    session <-- "typed messages" --> pdfium
    pdfium --> fonts
    actions -- "open, save" --> files
    files <--> device

    classDef screen fill:#e6f0fa,stroke:#2a6fb0,color:#1f2d3a
    classDef model fill:#e4f3ec,stroke:#2f7d5b,color:#1f2d3a
    classDef engine fill:#fdf1d3,stroke:#b07d12,color:#3b3b38
    classDef file fill:#f0f0ed,stroke:#84847c,color:#3b3b38
    class views,actions screen
    class renderer,session model
    class pdfium,fonts engine
    class files,device file
    classDef group fill:none,stroke:#8b949e,stroke-dasharray:4 4
    class ui,core,worker,platform group
```

`apps/web` starts the app and connects the packages. `packages/ui` builds on `core`, while `core` and `platform` know nothing of each other or of the interface. All of them share the types in `packages/shared`. ESLint enforces these rules.

### How it works

- **Engine in a worker.** PDFium runs in a Web Worker behind a typed request and response protocol, with request ids and cancellation. The main thread only ever sees bitmaps and plain data.
- **Commands, not mutations.** Every edit (rotate, move, delete, insert, annotate, fill, retype) is a command with a pure `apply` and `undo` over an immutable document. History is two stacks, and "unsaved changes" means the top of the undo stack differs from the one that was saved.
- **Rendering pipeline.** Visible pages are rendered first by a cancellable queue, results are kept in a 256 MB LRU bitmap cache, and identical requests share one render.
- **Saving.** PDFium assembles the new file from the original bytes and any inserted documents, then the result is reopened to verify it before it is written.
- **One list of actions.** Every named action (Save, Undo, Rotate, a tool…) is defined once with its title, icon and shortcut. The menu bar, command palette, phone sheets and keyboard all read that one list, so a shortcut label can never disagree with its key.
- **Paragraphs from loose letters.** A PDF stores letters at positions, not paragraphs. The engine groups them into lines, lists and paragraphs, so text can be edited the way it reads.
- **Lazy scans.** Opening a file reads only page sizes. Annotations, form fields and search are scanned in cancellable batches when their panel first needs them.
- **Ports and adapters.** The editor talks to a `FileAdapter` interface. The web adapter uses the File System Access API with fallbacks. Desktop and mobile adapters will plug in the same way.

### Project structure

```text
.
├── apps/
│   ├── docs/                developer guide, published at /docs
│   └── web/                 Vite app: wires the engine, adapters and UI together
├── packages/
│   ├── core/src/
│   │   ├── document/        session, commands, history, selection
│   │   ├── annotations/     marks and comment threads as commands
│   │   ├── forms/           form fields and their commands
│   │   ├── page-text/       text runs, fonts and text-edit commands
│   │   ├── engine/          PDFium worker, protocol, client
│   │   ├── render/          render queue, bitmap cache, page renderer
│   │   └── geometry/        zoom and page size maths
│   ├── platform/src/web/    File System Access adapter, recent files, font files
│   ├── shared/src/          FileAdapter contract, PDF types, Result
│   └── ui/src/
│       ├── actions/         the one list of named actions and the keyboard binder
│       ├── components/      shell, viewer, organize, annotations, page-text, text-format,
│       │                    comments, forms, signatures, inspector, palette, dialogs, primitives
│       ├── editor/          services, export and insert flows, background page scans
│       ├── routing/         URL state (TanStack Router)
│       ├── state/           viewer, layout, tool, signature, toast and theme stores
│       └── themes/          design tokens and Tailwind theme
├── e2e/                     Playwright flows on desktop, Pixel and iPhone
└── test-corpus/             ten PDFs that cover every feature and awkward case, plus a generator
```

## Getting started

You need [Bun](https://bun.sh) 1.3 or newer.

```bash
bun install
bun run dev
```

Open the address Vite prints, usually <http://localhost:5173>. The public landing page is at `/`.
Open `/app` for the editor, or choose a PDF on the landing page to open it locally in the editor.

The landing page serves static HTML with canonical and social metadata, FAQ and software structured data,
`robots.txt` and a sitemap. The editor requests `noindex`. Set `SITE_URL` when building for a custom domain.

| Script              | What it does                              |
| ------------------- | ----------------------------------------- |
| `bun run dev`       | Start the web app with hot reload         |
| `bun run docs`      | Start the developer guide                 |
| `bun run build`     | Build the web app and the guide           |
| `bun run typecheck` | Type check every package                  |
| `bun run lint`      | Lint, including the layer boundary rules  |
| `bun run test`      | Run unit and property tests               |
| `bun run e2e`       | Run the end-to-end flows in real browsers |
| `bun story`         | Open the Storybook component catalogue    |

> [!TIP]
> Saving back to the same file needs the File System Access API (Chrome, Edge and other Chromium browsers). In other browsers, Save downloads a copy instead.

## Deploying

The site is a static build hosted on **Cloudflare Pages**, built by Cloudflare from this repository.

- Pages project settings: build command `bun run build`, build output directory `apps/web/dist`, root directory `/`, production branch `main`. Every other branch and pull request gets its own preview URL.
- `apps/web/public/_headers` sets the security policy (strict CSP, HSTS, no referrer, permissions lockdown) and caching.
- There is no `404.html`, so Pages serves `index.html` for app routes (single-page fallback) and reloads land in the app.
- GitHub Actions (`.github/workflows/ci.yml`) checks every pull request and push to `main`: type check, lint, format, build and tests, then the Storybook check and the end-to-end suite in Chromium and WebKit against the production build with its real headers.

Run `bun run preview:prod` to build and serve the app at `http://localhost:5199` with the production headers.

## Keyboard shortcuts

| Action                             | macOS                                                                                                                                                                              | Windows and Linux                         |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Open a file                        | `⌘ O`                                                                                                                                                                              | `Ctrl O`                                  |
| Save                               | `⌘ S`                                                                                                                                                                              | `Ctrl S`                                  |
| Save as                            | `⇧ ⌘ S`                                                                                                                                                                            | `Ctrl Shift S`                            |
| Undo                               | `⌘ Z`                                                                                                                                                                              | `Ctrl Z`                                  |
| Redo                               | `⇧ ⌘ Z`                                                                                                                                                                            | `Ctrl Y` or `Ctrl Shift Z`                |
| Select all pages                   | `⌘ A`                                                                                                                                                                              | `Ctrl A`                                  |
| Delete selected pages              | `Delete` or `⌫`                                                                                                                                                                    | `Delete` or `Backspace`                   |
| Pick up and drop a page            | `M`, then arrows, then `M` or `Enter`                                                                                                                                              | same                                      |
| Clear selection, or leave organise | `Esc`                                                                                                                                                                              | `Esc`                                     |
| Zoom the page                      | `⌘` + scroll, or pinch                                                                                                                                                             | `Ctrl` + scroll, or pinch                 |
| Command palette                    | `⌘ K` or `⌘ P`                                                                                                                                                                     | `Ctrl K` or `Ctrl P`                      |
| Run a command                      | `⇧ ⌘ P`                                                                                                                                                                            | `Ctrl Shift P`                            |
| Show or hide the page rail         | `⌘ B`                                                                                                                                                                              | `Ctrl B`                                  |
| Tools                              | `V` select, `E` edit text, `N` note, `H` highlight, `U` underline, `K` strikethrough, `D` draw, `R` rectangle, `O` ellipse, `L` line, `A` arrow, `T` add text, `I` image, `G` sign | same                                      |
| Move picked text                   | Arrow keys, with `⇧` for bigger steps                                                                                                                                              | Arrow keys, with `Shift` for bigger steps |
| Delete picked text                 | `Delete` or `⌫`                                                                                                                                                                    | `Delete` or `Backspace`                   |
| Back to the Select tool            | `Esc`                                                                                                                                                                              | `Esc`                                     |

## Testing

Run `bun story` and open [Storybook](http://127.0.0.1:6006) to try UI components in isolation.
If port 6006 is in use, run `bun story --port 6007`.
Use the toolbar to switch themes and preview the desktop or mobile viewport.
Place `*.stories.tsx` beside their components under `packages/ui/src/`. Shared fixtures live in `packages/ui/stories/`.

Run `bun run build-storybook` to create a static preview in `storybook-static/`.
Install Chromium once with `bunx playwright install chromium`, then run
`bun run test-storybook` to check the catalog in a browser.

```bash
bun run test     # unit and property tests
bun run e2e      # end-to-end flows (install browsers once: bunx playwright install chromium webkit)
```

- **Core function tests** (`bun run e2e core`) create, change, delete, undo, save and reopen every kind of content: text, images, annotations, signatures and form fields. Run them after every change.
- **End-to-end tests** run real flows in Chromium (desktop and Pixel 7) and WebKit (iPhone 14): editing text in four kinds of font and checking the saved file, exporting a flattened form and checking it in macOS Quick Look, opening and scrolling the 1,000-page file against time limits, phone gestures and tap-to-sign, a page that stays still while its text is edited, and a long undo, redo and save session.
- **Unit tests** cover commands, history, selection, zoom maths, the render queue, the bitmap cache and file validation.
- **Property tests** with fast-check run random sequences of edits and check that undoing all of them returns the exact starting document.
- **Test corpus** in `test-corpus/` packs every feature and awkward case into ten PDFs:
  - text layouts: columns, tables, lists, tagged and letter-by-letter text, rotated and kerned text, Arabic
  - fonts: standard, TrueType, CID Unicode, subset and Type3
  - mixed page sizes, rotations and crop boxes
  - every form field type, every annotation kind and comment threads
  - scans and images
  - AES-256 encryption and a damaged file
  - a 1,000-page file for performance

  `test-corpus/README.md` lists each page, what it guards, any password, and how to regenerate the files. A corpus test fails when a file is missing, over its size budget or not listed.

## Roadmap

- [x] **Phase 0: Setup.** Workspaces, engine running in a worker
- [x] **Phase 1: Viewer.** Open, render, zoom, navigate, passwords, recent files
- [x] **Phase 2: Page tools.** Reorder, rotate, delete, insert, extract, undo, save
- [x] **Phase 3: Annotations, comments and forms**
  - [x] Select text and choose Copy, Highlight or Comment
  - [x] Edit the page's own text in place (click, retype, drag to move), add new page text
  - [x] Several files open in tabs, command palette (search text, run commands, switch files), collapsible sidebars
  - [x] Every markup is a comment, Acrobat style: threads with replies, a Comments panel grouped by page
  - [x] Highlight, underline, strikethrough, squiggly, sticky notes, freehand drawing, rectangles, ellipses, lines and arrows, with colour and size properties and undo
  - [x] Redesigned shell: menu bar (File, Edit, View, Tools, Pages), files in their own tab row, a tool palette you drag anywhere and turn flat or upright, tools visible at every width
  - [x] Phone layout: file switcher and floating tool bar with + menu
  - [x] Insert images, draw and save signatures on the device, and flatten on export
  - [x] Fill forms in place, track progress in the Fields tab, undo changes and check required fields before export
  - [x] Phone top bar with one document menu for Pages, Search, Comments and Fields
  - [x] Organize on the phone with a touch-and-hold page menu and Move to…
  - [x] Typed signatures
  - [x] Rich text: fonts, size, colour, bold, italic and underline on selected words, with fonts from the PDF, bundled fonts, the device and font files
  - [x] Rich comments: bold, italic, underline and colour
  - [x] Click a line to edit it with the caret where you clicked; double-click empty paper for a new text box
  - [x] Edit whole paragraphs and list items, with alignment, spacing, merge and split
  - [x] A text box that grows as you type, wraps to the width you drag, and moves with alignment guides
  - [x] Pick text with a box in Select, then move, format, delete or edit it as one
  - [x] Copy and paste text with its format
  - [x] Drag a signature from the Sign panel onto the page
  - [x] Phone tool menus that open in one tap
  - [x] Pinch, double-tap and trackpad zoom on the page only
  - [x] Component catalogue in Storybook
  - [x] Page rail tools: drag to reorder, Move to and Delete, Add pages. Right-click a page for the same menu
  - [x] Large files open fast: whole-document scans run only when needed
  - [x] One action list for menus, palette, phone and shortcuts
  - [x] End-to-end tests on desktop, Pixel and iPhone
- [ ] **Phase 4: Desktop app.** Tauri 2, open PDFs from the system, save in place, auto-updates
- [ ] **Phase 5: Mobile app.** Capacitor, share sheet, touch gestures, bottom sheets
- [ ] **Phase 6: Sync and paid tier.** Accounts, document sync, OCR
- [ ] **Phase 7: Advanced.** True redaction, compression, certificate signatures, conversion

## Acknowledgements

- [PDFium](https://pdfium.googlesource.com/pdfium/) and [EmbedPDF](https://www.embedpdf.com) for the WebAssembly build.
- [Playpen Sans](https://github.com/TypeTogether/Playpen-Sans) by TypeTogether, under the SIL Open Font License.
- [Lucide](https://lucide.dev) icons, under the ISC License.
