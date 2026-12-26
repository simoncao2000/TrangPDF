# The product

> **TL;DR:** TrangPDF is a PDF editor that runs fully in the browser. Files never leave the device.

## Why this matters to you

- The promise "nothing is uploaded" rules out some easy solutions, such as a server that converts files.
- Knowing what users do most tells you what must never break.

## Who uses it and what for

> **TL;DR:** People who have a PDF and want to change it now, without an account and without sending it anywhere.

| They want to     | The app offers                                                       |
| ---------------- | -------------------------------------------------------------------- |
| Read             | Fast scrolling, zoom, search, tabs, files with passwords             |
| Change text      | Click a paragraph and type. Fonts, size, colour, alignment           |
| Mark up          | Highlight, draw, shapes, notes, comments with replies                |
| Fill in and sign | Form fields, drawn and typed signatures                              |
| Work with pages  | Move, turn, delete, insert, merge, extract                           |
| Keep the result  | Save to the same file, download, or export with everything flattened |

## What must always work

> **TL;DR:** Text, pictures, marks, forms and signing. A broken one is fixed before anything else.

1. Text, pictures and annotations: create, read, change and delete. For text, "create" means both typing and pasting.
2. Filling in forms, and signing.

Each of these must be right on the screen, after undo and redo, and in the file when it is saved and opened again. [core.spec.ts](../../e2e/core.spec.ts) tests exactly this list. Run it after every change, whatever the change is about.

## What the app promises

> **TL;DR:** Privacy, safe files, and no surprises in the document.

- **Private.** No file, text or name is sent to a server. The site's security header ([_headers](../../apps/web/public/_headers)) lets the page talk only to its own address.
- **Safe.** A new file is opened again and checked before it replaces the old one.
- **Undo for everything.** Every edit is a command with an undo.
- **Quiet.** No pop-up after an edit. The page does not jump, and moving something never changes what is in it.
- **Honest.** If something cannot be done, the app says so. It never saves half of it.

## What it does not do yet

> **TL;DR:** No certificate signatures, no real redaction, no OCR and no accounts.

The [README](../../README.md) has the roadmap. In short, these are not in the app today:

- Signatures with a certificate. See [Forms and signatures](./areas/forms-signatures#signatures).
- **Redaction**, which means removing text for good. Covering text with a rectangle does **not** remove it.
- **OCR**, which means reading text from scanned pictures.
- Desktop and phone apps. The packages are ready for them, but only the web app exists.

## Check yourself

<Quiz />

Now say these in your own words, and then open the answer.

1. A friend says: "Just add a server, it would be easier." What do you answer?

   ::: details Answer

   It would break the promise that files never leave the device. People open contracts and forms here because of it. The security header would block the requests too.

   :::

## Where to look next

- [The technologies](./technologies) if PDFium, workers or Zustand are new to you.
- [Architecture](./architecture) for how the parts fit together.
