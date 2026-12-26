# Set up and daily work

> **TL;DR:** Install Bun, run `bun install` and `bun run dev`, and run the checks before you push.

## Why this matters to you

- You can have the app running in a few minutes. No server, no database and no keys are needed.
- The checks here are the same ones that GitHub runs. If they pass on your machine, a red build is rare.

## Get it running

> **TL;DR:** Three commands.

You need [Bun](https://bun.sh/docs/installation). The version is in the root [package.json](../../package.json) under `packageManager`. Then:

```bash
git clone https://github.com/simoncao2000/pdf-editor.git
cd pdf-editor
bun install
bun run dev
```

Open the address that Vite prints and add `/app` to go straight to the editor. The [test files](../../test-corpus/README.md) in `test-corpus/` are good PDFs to try.

For the browser tests you also need two browsers and a Python package, once:

```bash
bunx playwright install chromium webkit
python3 -m pip install pypdf
bun run trang doctor
```

`trang doctor` tells you what is still missing on your machine.

## Commands

> **TL;DR:** `dev` while you work, `trang check` before you push.

| Command                | What it does                                                                           |
| ---------------------- | -------------------------------------------------------------------------------------- |
| `bun run dev`          | Starts the app and reloads it when you save a file                                     |
| `bun run docs`         | Starts this guide in the same way                                                      |
| `bun story`            | Opens Storybook with every component                                                   |
| `bun run typecheck`    | Checks the types of all packages                                                       |
| `bun run lint`         | ESLint, with the import rules between packages                                         |
| `bun run format`       | Formats all files. `format:check` only looks                                           |
| `bun run test`         | Unit tests                                                                             |
| `bun run e2e core`     | Browser tests of the core functions                                                    |
| `bun run build`        | Builds the app and this guide                                                          |
| `bun run preview:prod` | Builds, then serves the result with the real security headers                          |
| `bun run trang check`  | Runs typecheck, lint, format check, build and unit tests, and prints one line for each |

## The loop for a change

> **TL;DR:** Reproduce, change, test close by, test the core, look at it yourself.

```mermaid
flowchart TB
  repro["Reproduce with a test file"] -->|write| test["A test that fails"]
  test -->|make it pass| change["The change"]
  change -->|run| near["Tests beside the code"]
  near -->|then| core["bun run e2e core"]
  core -->|then| look["Look: undo, save, reopen"]
  look -->|then| check["trang check"]
  class test focus
```

1. **Say what could break.** Read [the list of core functions](./product#what-must-always-work). Write down which ones your change can reach.
2. **Reproduce it** with a file from `test-corpus/`. If no file shows the problem, a new page in the corpus may be needed.
3. **Write the test first** where you can. Unit tests are beside the code, as `name.test.ts`.
4. **Change as little as possible**, at the place where things first go wrong.
5. **Check what the user sees**: after closing the text box, after undo and redo, and after saving and opening the file again.

## Coding rules

> **TL;DR:** Lint checks half of them. The other half you can see in any file.

Checked by ESLint and Prettier:

- Packages import only what [Architecture](./architecture#packages-and-who-may-import-whom) allows.
- Lines have at most 120 characters. Functions have at most 4 parameters. Put more into an object.

Not checked by a tool, but followed everywhere:

- Every function has a doc comment with `@param` and `@returns`. Say _why_ or _what it promises_, not how.
- Style with Tailwind and the project's own colour names. There are no CSS files per component.
- Every new or changed component gets a story, `Name.stories.tsx`, beside it.
- Expected failures are return values ([`Result`](../../packages/shared/src/result.ts)), not exceptions.
- Things that can be undone go through a command. See [The document, commands and undo](./areas/document).

## Branches and commits

> **TL;DR:** Work on a branch, use short messages that start with `feat:`, `fix:`, `test:`, `docs:` or `chore:`.

The history shows the style:

```text
feat: move or delete a page from a right click on it
fix(core): mark and select text when a drag starts or ends beside it
test(e2e): wait for the fonts before moving the caret by script
```

Say what changes for the user. GitHub runs all checks for every pull request and for every push to `main`.

> [!WARNING]
> `main` is the live site. A push to `main` publishes it. See [Build, checks and release](./delivery).

## Check yourself

1. Which command tells you what is missing on your machine?
2. Which two checks does `trang check` leave out that GitHub runs?
3. Why must you save and open the file again, and not only look at the screen?

Answers: [Daily work](./answers#workflow).

## Where to look next

- [Add a feature](./add-a-feature) for a first change, step by step.
- [Testing](./testing) for which test to write.
