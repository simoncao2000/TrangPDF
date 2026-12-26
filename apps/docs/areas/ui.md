# The interface

> **TL;DR:** The UI is React plus small stores. Every command a user can run is one row in a list, and menus, shortcuts, the command palette and the phone all read that list.

## Why this matters to you

- You will add buttons and shortcuts here more than anywhere else, and there is one right place for each.
- The same component runs on a wide desktop and on a phone. A change can look fine on one and break the other.
- Storybook shows every component by itself, so you do not need a PDF to work on most of them.

## The mental model

> **TL;DR:** Stores and the document give a snapshot. The snapshot makes a list of actions. All menus and keys use that list.

```mermaid
flowchart TB
  stores["Stores and document"] -->|make| context["Action context"]
  context -->|is given to| registry["Action registry"]
  registry -->|fills| menus["Menus and palette"]
  registry -->|binds| keys["Shortcuts"]
  registry -->|fills| phone["Phone menus"]
  menus -->|run| session["Session commands"]
  class registry focus
```

## How a component gets its data

> **TL;DR:** Three hooks cover almost everything: services, document state and view state.

| You need                                 | Use                                                                               | Example                                   |
| ---------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------- |
| Files, the renderer, the current session | [`useEditorServices`](../../../packages/ui/src/editor/hooks.ts#useEditorServices) | `session.dispatch(...)`                   |
| Something about the document             | [`useDocument`](../../../packages/ui/src/editor/hooks.ts#useDocument)             | `useDocument((state) => state.pages)`     |
| Something about the view                 | A Zustand store in [`state/`](../../../packages/ui/src/state)                     | `useViewer((state) => state.currentPage)` |

**Zustand** is a small state library. A component names the part it needs, and it draws again only when that part changes. So always select the smallest part: `useDocument((state) => state.status)`, not the whole state.

[`EditorProvider`](../../../packages/ui/src/editor/EditorProvider.tsx#EditorProvider) gives these services to the tree. When the user switches tabs, it swaps the session, and every component shows the other document.

## Which component is where

> **TL;DR:** `EditorApp` picks the screen, `Workbench` is the desktop layout, and `PhoneShell` is the phone layout.

| Folder in `packages/ui/src/components`                     | What is in it                                                                                                                                                                                               |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shell`                                                    | Title bar, menus, tabs, tool palette, [`Workbench`](../../../packages/ui/src/components/shell/Workbench.tsx#Workbench), [`PhoneShell`](../../../packages/ui/src/components/shell/PhoneShell.tsx#PhoneShell) |
| `viewer`                                                   | The scrolling pages, the page list, zoom                                                                                                                                                                    |
| `page-text`, `text-format`                                 | Text frames, the text editors, fonts and paragraph controls                                                                                                                                                 |
| `annotations`, `comments`, `images`, `signatures`, `forms` | One folder per kind of content                                                                                                                                                                              |
| `inspector`                                                | The panel on the right: Properties, Comments, Fields                                                                                                                                                        |
| `organize`                                                 | The page grid                                                                                                                                                                                               |
| `dialogs`, `palette`, `start`                              | Dialogs, the command palette, the first screen                                                                                                                                                              |
| `primitives`                                               | Buttons, menus, sheets and other parts that everything uses                                                                                                                                                 |

The wide layout starts at 1024 pixels ([`WIDE_LAYOUT_QUERY`](../../../packages/ui/src/hooks/use-media-query.ts#WIDE_LAYOUT_QUERY)). Below that, the phone layout is shown.

## Actions: one list for every command

> **TL;DR:** To add a command, add one row. Its place in the row list is its place in the menu.

```ts packages/ui/src/actions/pages.ts
    {
      id: "next-page",
      title: "Next page",
      menu: "Pages",
      group: 2,
      icon: ChevronDown,
      enabled: open && viewer.currentPage < pages.length - 1,
      run: () => viewer.goToPage(viewer.currentPage + 1),
    },
```

- Leave out `menu` if the command should only be in the command palette.
- `when: "editable"` turns it off while a document cannot be changed.
- `keys: parse("Mod+Shift+Z")` binds a shortcut. `Mod` is ⌘ on a Mac and Ctrl elsewhere. The menu shows the right label by itself.
- Shortcuts do not fire while the user is typing in a field, apart from a few with Ctrl or ⌘. See [`allowsEditableShortcut`](../../../packages/ui/src/hooks/use-shortcut.ts#allowsEditableShortcut).

A test keeps the menu wording and order: [registry.test.ts](../../../packages/ui/src/actions/registry.test.ts). The folder has its own [README](../../../packages/ui/src/actions/README.md).

What does **not** belong in the list? Things that need a place or a pointer, such as dragging a mark or typing in a field. Those stay in their component.

## The address keeps the view

> **TL;DR:** Mode, page, zoom and open panel are in the address, so the browser's Back button closes a panel.

[`ViewSearch`](../../../packages/ui/src/routing/search.ts#ViewSearch) lists what can be there. Default values are left out, so the address stays short. [`openViewPanel`](../../../packages/ui/src/routing/view-history.ts#openViewPanel) adds a step to the browser history, which is why Back works on a phone.

## Colours, type and themes

> **TL;DR:** Use Tailwind classes that name a role, such as `bg-surface` or `text-muted`. Never write a colour value in a component.

The CSS has three layers in [`themes/`](../../../packages/ui/src/themes):

1. `primitives.css`: the raw values, such as `--palette-light-canvas: #f1f1ef`.
2. `palettes/light.css` and `palettes/dark.css`: which raw value each role has in that theme.
3. [`index.css`](../../../packages/ui/src/themes/index.css): makes Tailwind classes from the roles, and removes Tailwind's own colours.

A page is always white paper, also in the dark theme. So anything drawn **on** a page uses the `paper` colours, which never change.

## Phone rules

> **TL;DR:** Big targets, no layout jumps, and only the page zooms.

- Touch targets are at least `--target-touch` in size. The test helper [`expectTouchControls`](../../../e2e/helpers.ts#expectTouchControls) checks this.
- Pinch zooms the page, not the interface. See [use-pinch-zoom.ts](../../../packages/ui/src/components/viewer/use-pinch-zoom.ts).
- Opening a text must not move the page. A test guards it: [edit-stays-put.spec.ts](../../../e2e/edit-stays-put.spec.ts).
- Safari is different in many small ways. Test a phone change in the `webkit-iphone` project, and on a real iPhone if touch or the keyboard is involved.

## Messages to the user

> **TL;DR:** Do not announce what the user can already see.

A **toast** is the short message at the bottom. It is for saved files, copied text, hints and errors. After an edit, the page itself shows the result, so the message uses the tone `spoken`: only screen readers hear it. See [`Toast`](../../../packages/ui/src/state/toast-store.ts#Toast).

## Walkthrough: pressing R

> **TL;DR:** A key press finds a row, the row sets a store, and the page reacts.

1. The user presses R. [`useActionKeys`](../../../packages/ui/src/actions/use-action-keys.ts#useActionKeys) has bound all keys of the current action list.
2. The match is `tool-square`. Its `run` switches to reading and calls `setTool("square")`.
3. The annotation store changes. The tool palette and each visible page read `tool` from it, so only they draw again.
4. On each page, `AnnotationLayer` now shows the `DrawingSurface`, and the pointer becomes a cross.
5. The user presses Escape. The row `select-tool` puts the Select tool back.

## Check yourself

1. Where do you add a command so that it is in the menu, the command palette and the shortcuts?
2. Why should a component select only a small part of the state?
3. Why does a mark on the page use `paper` colours and not theme colours?
4. What makes the Back button close a panel on a phone?
5. A page was rotated. Why is there no visible message?

Answers: [The interface](../answers#ui). To practise, do [exercise 12](../exercises#exercise-12).

## Where to look next

- [Add a feature](../add-a-feature) for all steps from command to menu.
- `bun story` opens Storybook with every component.
- [Drawing pages](./rendering) for what happens inside the viewer.

## Words used here

| Word            | Meaning                                                            |
| --------------- | ------------------------------------------------------------------ |
| Action          | A named command with a title, an icon, keys and a function         |
| Command palette | The search box that opens with Ctrl+K or ⌘K                        |
| Role            | A name for what a colour is for, such as "surface" or "muted text" |
| Selector        | A function that picks one part of a store                          |
| Toast           | A short message that goes away by itself                           |
