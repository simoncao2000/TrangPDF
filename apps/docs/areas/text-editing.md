# Editing text

> **TL;DR:** Lexical holds what you type, the worker writes only the lines that changed, and the old text objects are kept so undo is exact.

**After this page** you can follow one typed letter from the text box into the PDF, and back with undo. New words are in the [Glossary](../glossary#text).

## Why this matters to you

- Editing the PDF's own text is what sets TrangPDF apart. Most apps cover the old text with a box.
- The draft on screen and the text PDFium writes must look the same. Two different programs draw them.
- Typing, pasting, moving, resizing, undo and saving all meet here.

## The mental model

> **TL;DR:** You edit a stage copy in the browser, and on closing it the worker repaints only the changed lines on the page.

```mermaid
sequenceDiagram
  participant U as User
  participant L as Lexical draft
  participant S as Session
  participant W as Worker
  U->>L: opens it and types
  L->>L: wraps like the page
  U->>L: presses outside
  L->>S: editPageBlock command
  S->>W: rewritePageBlock
  W->>W: swaps old and new lines
  W-->>S: ids of new and old lines
```

**Lexical** is a text editor library for React. It gives us a caret, a selection, typing, and undo while the box is open. It knows nothing about PDF.

## Which editor opens

> **TL;DR:** Almost all text uses `TextDraft`. Only lines that cannot be wrapped again use `PageTextEditor`.

| What you press                                    | Component                                                                                                                                                                                      | Command                                                                                     | Engine call        |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------ |
| A paragraph, a bulleted line or a line on its own | [`BlockEditor`](../../../packages/ui/src/components/page-text/BlockEditor.tsx#BlockEditor), which renders [`TextDraft`](../../../packages/ui/src/components/page-text/TextDraft.tsx#TextDraft) | [`editPageBlock`](../../../packages/core/src/page-text/page-text-commands.ts#editPageBlock) | `rewritePageBlock` |
| Empty paper with Add text                         | [`NewTextEditor`](../../../packages/ui/src/components/annotations/NewTextEditor.tsx#NewTextEditor), also `TextDraft`                                                                           | `editPageBlock`                                                                             | `rewritePageBlock` |
| A line that only the line writer can redraw       | [`PageTextEditor`](../../../packages/ui/src/components/page-text/PageTextEditor.tsx#PageTextEditor)                                                                                            | [`editPageText`](../../../packages/core/src/page-text/page-text-commands.ts#editPageText)   | `editPageText`     |

The line writer exists for text that cannot be wrapped again: turned, skewed, mirrored, squeezed or right-to-left lines. Such a line is marked `lineWriterOnly`. [`PageTextLayer`](../../../packages/ui/src/components/page-text/PageTextLayer.tsx#PageTextLayer) decides which editor to open.

> [!TIP]
> When you fix a bug in text editing, check both editors. A fix in one often belongs in the other.

## The editable block

> **TL;DR:** A block is turned into items, one per paragraph, and each item remembers the lines it came from.

[`EditableBlock`](../../../packages/core/src/page-text/block-layout.ts#EditableBlock) is the data shape both sides share:

```ts packages/core/src/page-text/block-layout.ts
export interface EditableBlock {
  // …
  readonly items: readonly BlockItem[];
```

A [`BlockItem`](../../../packages/core/src/page-text/block-layout.ts#BlockItem) holds the text as styled runs, its left edges, its line distance, its list marker, and `source`: the lines as they were on the page. The `source` is what makes it possible to change only what changed.

## Only changed lines are written

> **TL;DR:** Lines above your change keep their original objects, and the paragraph wraps again from the changed line down.

[`layoutBlock`](../../../packages/core/src/page-text/block-layout.ts#layoutBlock) compares the new text with `source` and returns two lists:

```ts packages/core/src/page-text/block-layout.ts
export interface BlockRewrite {
  readonly write: readonly PlacedLine[];
  /** The original fragments to switch off. */
  readonly hide: readonly string[];
}
```

Why not write everything again? The original objects may use kerning, special glyphs or a font we can read but not write. Every line we leave alone is a line we cannot damage.

The font is chosen for each **letter**, not for each word: the document's own font first, then a standard PDF font, then a bundled one. Most PDFs hold only the letters they use, so a new letter often needs another font. See [the reference](#fonts-which-face-writes-a-letter).

Rules that users rely on:

- A longer paragraph grows downwards. Nothing below it is pushed away.
- A move changes only positions. The text inside is not written again.
- A box whose sides you dragged keeps that width, also after saving, because the width is stored in the line mark.

## Undo keeps the original objects

> **TL;DR:** Old lines are switched off and parked far off the page, so undo only has to switch them on again.

`rewriteBlock` in [pdfium-page-text.ts](../../../packages/core/src/engine/pdfium-page-text.ts#rewriteBlock) stages all new lines first. If any of them fails, they are destroyed and the page is as it was. Then it swaps:

1. New objects are added in the place of the old ones, so the reading order stays right.
2. Old objects are set inactive: not drawn and not saved.
3. They are also moved 100,000 points away. PDFium's text reader still sees inactive objects, and would drop new text drawn in the same place as a duplicate.

Undo and redo call [`togglePageTextEdit`](../../../packages/core/src/engine/pdfium-engine.ts#togglePageTextEdit), which swaps the two sets again. No text is ever rebuilt from a copy.

## The draft must match the page

> **TL;DR:** The worker tells the draft its exact widths, so lines break in the same place on screen and on the page.

- `measurePageBlock` returns an [`ItemFit`](../../../packages/core/src/page-text/block-layout.ts#ItemFit) per paragraph: letter and space widths, and how much slack a line may use.
- Until you type, the page's own ink stays visible under a transparent draft. Opening a text changes nothing on screen.
- After you close it, a copy of the draft stays up until the new picture is drawn. See [No flash after an edit](./rendering#no-flash-after-an-edit).

## Walkthrough: fix one word in a paragraph

> **TL;DR:** One press, one command, and only the lines from that word down are new.

1. You press a word. `PageTextLayer` opens `BlockEditor` for the paragraph, with the caret at the press.
2. [`editableBlock`](../../../packages/core/src/page-text/block-items.ts#editableBlock) reads the block into items. `TextDraft` loads them into Lexical.
3. You type. The draft hides the page's ink from the changed line down and draws its own.
4. You press outside. `finish` compares the draft with the start. No change means no command.
5. Fonts that the new text needs are registered in the worker first ([`registerEditFonts`](../../../packages/ui/src/components/text-format/register-edit-fonts.ts#registerEditFonts)).
6. [`commitBlockDraft`](../../../packages/ui/src/components/page-text/draft-commands.ts#commitBlockDraft) dispatches `editPageBlock`. The page gets a new revision.
7. The worker lays the block out, writes the changed lines and switches the old ones off.
8. The new line ids come back, and the paragraph's group is updated so it stays one box.
9. The canvas draws the new picture, and the copy of the draft is removed.

## Check yourself

<Quiz />

Now say these in your own words, and then open the answer.

1. When does a line open in `PageTextEditor` instead of `TextDraft`?

   ::: details Answer

   When it cannot be wrapped again: turned, skewed, mirrored, squeezed or right-to-left text. The worker marks such lines `lineWriterOnly`, and [`unitBlock`](../../../packages/ui/src/components/page-text/text-units.ts#unitBlock) then gives no block.

   :::

2. Why is `source` kept on every item?

   ::: details Answer

   To write only what changed. Lines that are the same keep their original objects ([`layoutBlock`](../../../packages/core/src/page-text/block-layout.ts#layoutBlock)).

   :::

3. Why are switched-off objects moved off the page as well?

   ::: details Answer

   PDFium's text reader still sees inactive objects. New text in the same place would be dropped as a copy.

   :::

To practise, do [exercise 9](../exercises#exercise-9).

## Where to look next

- **Primary source:** [Editor State](https://lexical.dev/docs/concepts/editor-state) in the Lexical docs. For fonts, [PDF specification, 9.6.4 Font Subsets](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf#page=266), and [hb-subset](https://harfbuzz.github.io/harfbuzz-hb-subset.html) in the HarfBuzz manual.
- [core.spec.ts](../../../e2e/core.spec.ts) for the actions that must never break.
- [text-no-flash.spec.ts](../../../e2e/text-no-flash.spec.ts) and [edit-stays-put.spec.ts](../../../e2e/edit-stays-put.spec.ts) for what the user sees between steps.
- [page-block-edit.test.ts](../../../packages/core/src/engine/page-block-edit.test.ts) for the writer with the real PDFium.

## Reference

> **TL;DR:** Skip this on a first read. Come back when you need it.

### Fonts: which face writes a letter

> **TL;DR:** The document's own font first, then a standard PDF font, then a bundled look-alike, decided per letter.

Most PDFs embed only the letters they use. If the page has no "Q", its font may not have one either. [`chooseFace`](../../../packages/core/src/engine/pdfium-engine.ts#chooseFace) tries in this order:

1. The document's font, if it has the glyph **and** can encode it.
2. One of the 14 standard fonts that every PDF viewer has.
3. A bundled font: Lora for serif text, Inter for sans serif, JetBrains Mono for fixed width.

Only the missing letter changes its face, not the whole word. New embedded fonts are cut down to the letters in use by [`subsetFont`](../../../packages/core/src/engine/font-subset.ts#subsetFont) with HarfBuzz, a text shaping library.

To make the draft look right, the browser needs the same fonts. When a browser refuses a document's font program, [`outlineFont`](../../../packages/core/src/page-text/outline-font.ts#outlineFont) builds a new one from the glyph outlines.

### Paste

> **TL;DR:** Clipboard HTML is read into styled runs, and a small menu lets the user change how the last paste looks.

- [`readPastedText`](../../../packages/ui/src/components/text-format/pasted-text.ts#readPastedText) turns HTML into runs with font names, size, colour, bold, italic and underline.
- [`usePaste`](../../../packages/ui/src/components/page-text/use-paste.ts#usePaste) offers three looks: **Keep formatting**, **Match document** and **Plain text**.
- Copying writes HTML too, so text can go to another app and back.
