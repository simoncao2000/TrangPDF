# Glossary

> **TL;DR:** One meaning for each word. The guide and the code use the words this way.

## Document and files

| Word           | Meaning                                                               | In the code                                                                               |
| -------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Assemble       | Build a new PDF from a list of pages                                  | [`assemble`](../../packages/core/src/engine/pdfium-engine.ts#assemble)                    |
| Command        | An object that knows how to make an edit and how to undo it           | [`Command`](../../packages/core/src/document/commands.ts#Command)                         |
| Dirty          | Has changes that are not saved                                        | [`isDirty`](../../packages/core/src/document/history.ts#isDirty)                          |
| Engine work    | The part of a command that PDFium has to do                           | [`PageEngineWork`](../../packages/core/src/document/page-edit-command.ts#PageEngineWork)  |
| File handle    | The browser's permission to read or write one file                    |                                                                                           |
| Flatten        | Draw marks and fields into the page, so that they become part of it   | [`AssembleOptions`](../../packages/core/src/engine/protocol.ts#AssembleOptions)           |
| Organize       | The screen with all pages as tiles                                    | [`OrganizeView`](../../packages/ui/src/components/organize/OrganizeView.tsx#OrganizeView) |
| Page list      | The pages of the document, in order                                   | [`DocumentContent`](../../packages/core/src/document/document-state.ts#DocumentContent)   |
| Page reference | An entry in the page list: which page of which source, turned how far | [`PageRef`](../../packages/core/src/document/document-state.ts#PageRef)                   |
| Revision       | A number for each page that changes when the page's content changes   | `annotationRevisions`                                                                     |
| Save target    | A place to write to, chosen before the bytes exist                    | [`FileAdapter`](../../packages/shared/src/file-adapter.ts#FileAdapter)                    |
| Session        | One open document                                                     | [`DocumentSession`](../../packages/core/src/document/document-session.ts#DocumentSession) |
| Source         | A PDF that is open in the worker and gives pages to the document      | [`SourceDoc`](../../packages/core/src/document/document-state.ts#SourceDoc)               |
| Trim           | Remove data that only left-out pages used                             | [`trimCopy`](../../packages/core/src/engine/trim-copy.ts#trimCopy)                        |

## Engine and drawing

| Word        | Meaning                                                                | In the code                                                                             |
| ----------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Bitmap      | A picture as rows of pixels                                            |                                                                                         |
| Crop box    | The visible part of a PDF page                                         | [`PageGeometry`](../../packages/core/src/engine/protocol.ts#PageGeometry)               |
| Engine      | The worker with PDFium                                                 | [`PdfiumEngine`](../../packages/core/src/engine/pdfium-engine.ts#PdfiumEngine)          |
| Handle      | A number that stands for an object inside PDFium                       |                                                                                         |
| Held page   | A page kept loaded so that its text edits can be undone                | [`withHeldPage`](../../packages/core/src/engine/pdfium-engine.ts#withHeldPage)          |
| Host        | The code in the worker that receives messages and runs them in order   | [`createEngineHost`](../../packages/core/src/engine/engine-host.ts#createEngineHost)    |
| PDFium      | The PDF library inside Chrome                                          |                                                                                         |
| Point       | 1/72 of an inch, the unit inside a PDF                                 | [`CSS_PIXELS_PER_POINT`](../../packages/core/src/geometry/zoom.ts#CSS_PIXELS_PER_POINT) |
| Priority    | The order of drawing. A lower number is drawn sooner                   |                                                                                         |
| Thumbnail   | A small picture of a page                                              |                                                                                         |
| Ticket      | What you get for a render request, so you can wait for it or cancel it |                                                                                         |
| Transfer    | Moving memory to another thread without copying it                     |                                                                                         |
| Virtualised | Only what is in view exists in the page                                | [`visibleRange`](../../packages/core/src/geometry/page-layout.ts#visibleRange)          |
| WebAssembly | Compiled code, here from C++, that a browser can run                   |                                                                                         |
| Web Worker  | A second thread in the browser that cannot touch the page              | [engine.worker.ts](../../packages/core/src/engine/engine.worker.ts)                     |

## Text

| Word            | Meaning                                                           | In the code                                                                                      |
| --------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Baseline        | The line that letters stand on                                    |                                                                                                  |
| Block           | Lines that form a paragraph or a list item                        | [`TextBlock`](../../packages/core/src/page-text/text-blocks.ts#TextBlock)                        |
| Draft           | The text as it is while the box is open                           | [`TextDraft`](../../packages/ui/src/components/page-text/TextDraft.tsx#TextDraft)                |
| Em              | The font size, used as a unit of length                           |                                                                                                  |
| Face            | One font in one weight and slant                                  | [`chooseFace`](../../packages/core/src/engine/pdfium-engine.ts#chooseFace)                       |
| Frame, text box | The dashed outline around one unit                                | [`ParagraphFrame`](../../packages/ui/src/components/page-text/ParagraphFrame.tsx#ParagraphFrame) |
| Glyph           | The drawing of one letter in a font                               |                                                                                                  |
| Item            | One paragraph or list entry of a block                            | [`BlockItem`](../../packages/core/src/page-text/block-layout.ts#BlockItem)                       |
| Lexical         | The text editor library used for typing                           |                                                                                                  |
| Line            | Text objects that share a baseline. The type's name says "object" | [`PageTextObject`](../../packages/core/src/page-text/page-text.ts#PageTextObject)                |
| Page text       | The text of the PDF itself, not a mark on top                     |                                                                                                  |
| Pitch           | The distance from one baseline to the next                        |                                                                                                  |
| Run             | Text in one style                                                 | [`TextRun`](../../packages/shared/src/text-runs.ts#TextRun)                                      |
| Subset          | A font cut down to the letters in use                             | [`subsetFont`](../../packages/core/src/engine/font-subset.ts#subsetFont)                         |
| Text object     | One drawing command in the PDF                                    |                                                                                                  |
| Unit            | Whatever has one frame on the page: a block, or a line on its own | [`textUnits`](../../packages/ui/src/components/page-text/text-units.ts#textUnits)                |
| Wall            | A drawn line or picture edge that text is not joined across       |                                                                                                  |

## Marks and forms

| Word             | Meaning                                                                   | In the code                                                                          |
| ---------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Annotation, mark | A thing on top of the page, stored apart from the page's own content      | [`Annotation`](../../packages/core/src/annotations/annotation.ts)                    |
| Appearance       | The small drawing inside the PDF that tells every reader how a mark looks |                                                                                      |
| Certificate      | A digital proof of who signed. This app does not use one                  |                                                                                      |
| Export value     | The word a checkbox or radio button stores when it is on                  | `exportValue`                                                                        |
| Field            | A named value in a form                                                   |                                                                                      |
| Ink              | A drawing made of strokes                                                 |                                                                                      |
| Markup           | Highlight, underline, strikethrough and squiggly underline                | [`TextMarkupKind`](../../packages/core/src/annotations/annotation.ts#TextMarkupKind) |
| Record           | A plain object that describes a mark or a field                           |                                                                                      |
| Required         | The form's author says the field must be filled in                        |                                                                                      |
| Stamp            | The PDF kind of annotation that holds a picture                           |                                                                                      |
| Widget           | One box on a page that shows a field                                      | [`FormField`](../../packages/core/src/forms/form-field.ts#FormField)                 |

## Interface

| Word            | Meaning                                                                          | In the code                                                                     |
| --------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Action          | A named command with a title, an icon, keys and a function                       | [`Action`](../../packages/ui/src/actions/action.ts#Action)                      |
| Command palette | The box that finds text with Ctrl+K or ⌘K, and commands with Ctrl+Shift+P or ⌘⇧P | [`CommandPalette`](../../packages/ui/src/components/palette/CommandPalette.tsx) |
| Role            | A name for what a colour is for, such as "surface" or "muted text"               |                                                                                 |
| Selector        | A function that picks one part of a store                                        |                                                                                 |
| Toast           | A short message that goes away by itself                                         | [`Toast`](../../packages/ui/src/state/toast-store.ts#Toast)                     |
| Zustand         | A small library for state that components share                                  |                                                                                 |
