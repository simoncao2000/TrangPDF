# PDF test corpus

Page numbers below start at one. Tests use zero-based indexes from
`packages/core/src/testing/corpus-pages.ts`. The first five text layouts match `text-blocks.json`.

| File                 | Page   | What it covers                                                                                                                                   | Feature guarded                                    |
| -------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| text.pdf             | 1      | Original two-line Helvetica sample                                                                                                               | Text selection and highlights                      |
| three-pages.pdf      | 1–3    | Mixed sizes and rotation                                                                                                                         | Viewer and organise                                |
| text-layouts.pdf     | 1      | Two-column paper                                                                                                                                 | Paragraph and column detection                     |
| text-layouts.pdf     | 2      | Ruled and unruled tables                                                                                                                         | Cell boundaries                                    |
| text-layouts.pdf     | 3      | Invoice                                                                                                                                          | Alignment and numeric columns                      |
| text-layouts.pdf     | 4      | Presentation slide                                                                                                                               | Headings and list items                            |
| text-layouts.pdf     | 5      | Letter with figure and caption                                                                                                                   | Paragraph editing and resize                       |
| text-layouts.pdf     | 6      | A list as Word writes it: symbol-font and Courier `o` bullets                                                                                    | List detection and editing                         |
| text-layouts.pdf     | 7      | A two-level list whose bullets are separate text objects                                                                                         | List detection and wrapped items                   |
| text-layouts.pdf     | 8      | Tagged character objects, two columns, a hanging bullet and a wrapped paragraph                                                                  | Text edit isolation                                |
| text-layouts.pdf     | 9      | Lines with letter spacing, word spacing and kerning, whose letters must keep their places                                                        | Text edit of files saved before                    |
| text-layouts.pdf     | 10     | A line that an earlier version of the app wrote one marked object per word                                                                       | Text edit of files saved before                    |
| text-layouts.pdf     | 11     | Word gaps encoded as TJ offsets with zero space width                                                                                            | Text selection and text edit                       |
| text-layouts.pdf     | 12     | TJ pair adjustments and explicit word spacing                                                                                                    | Text edit and selection geometry                   |
| text-layouts.pdf     | 13     | Text inside a Form XObject                                                                                                                       | Text edit and selection                            |
| text-layouts.pdf     | 14     | Rotated, skewed and scaled text matrices                                                                                                         | Text edit geometry                                 |
| text-layouts.pdf     | 15     | Right-to-left Arabic word using local Playpen Sans Arabic glyphs                                                                                 | Viewer and bidirectional text selection            |
| fonts.pdf            | 1      | Fourteen standard fonts including bold and italic families                                                                                       | Viewer and rich text fonts                         |
| fonts.pdf            | 2      | Embedded TrueType subsets with size, font and colour changes on one baseline                                                                     | Rich text fonts and text edit                      |
| fonts.pdf            | 3      | Embedded Type0/CID Lora with Vietnamese and accented Latin                                                                                       | Text selection, text edit and Unicode extraction   |
| fonts.pdf            | 4      | Embedded Lora subset without a space glyph, with TJ offsets between words                                                                        | In-place text edit width and word spacing          |
| fonts.pdf            | 5      | Times subset holding only the original glyphs, drawn at 80% horizontal scale, for edits that need a fallback font                                | Text edit width fit (no squashed text)             |
| fonts.pdf            | 6      | Glyph drawn by a Type3 character procedure                                                                                                       | Viewer and text edit                               |
| pages-mixed.pdf      | 1      | Upright, Roman page label and outline root                                                                                                       | Object stream reading and navigation               |
| pages-mixed.pdf      | 2      | 90° and nested bookmark                                                                                                                          | Rotation and text placement                        |
| pages-mixed.pdf      | 3      | 180° and restarted decimal labels                                                                                                                | Caret placement                                    |
| pages-mixed.pdf      | 4      | 270°                                                                                                                                             | Page import                                        |
| pages-mixed.pdf      | 5      | Inherited 90° rotation                                                                                                                           | Page tree inheritance                              |
| pages-mixed.pdf      | 6      | CropBox inset from MediaBox                                                                                                                      | Viewer clipping and annotation coordinates         |
| pages-mixed.pdf      | 7      | A4                                                                                                                                               | Zoom and page geometry                             |
| pages-mixed.pdf      | 8      | US Letter                                                                                                                                        | Zoom and page geometry                             |
| pages-mixed.pdf      | 9      | A3                                                                                                                                               | Zoom and page geometry                             |
| pages-mixed.pdf      | 10     | 100 × 100 pt                                                                                                                                     | Zoom and page geometry                             |
| pages-mixed.pdf      | 11     | Landscape with one incremental update                                                                                                            | Latest revision on open                            |
| form.pdf             | 1      | Original typed and untyped widgets                                                                                                               | Forms and widget discovery                         |
| form.pdf             | 2      | Single-line, multiline, password, numeric, required, read-only and length-limited text, checkbox, radio, combo, list, button and empty signature | Forms, signatures and export/flatten               |
| form.pdf             | 3      | Stored text and checked box                                                                                                                      | Read existing form values                          |
| form.pdf             | 4      | Widgets without appearance streams                                                                                                               | Forms and export/flatten                           |
| annotated.pdf        | 1      | Imported square and named stamp                                                                                                                  | Comments, export/flatten                           |
| annotated.pdf        | 2      | Four text markups, ink, square, circle, arrow line, polygon, free text, note, stamp and link                                                     | Viewer, comments, export/flatten                   |
| annotated.pdf        | 3      | Rich text with a plain fallback and two levels of replies                                                                                        | Comments and thread reconstruction                 |
| annotated.pdf        | 4      | Hidden, print-only and locked notes                                                                                                              | Viewer visibility, comment editing and export      |
| annotated.pdf        | 5      | JPEG scan, translucent PNG, luminosity mask, Multiply and Screen                                                                                 | Image rendering, blending and empty text selection |
| encrypted.pdf        | 1–3    | AES-256 with printing and copying restricted                                                                                                     | Password prompt and retry                          |
| damaged.pdf          | —      | Truncated document                                                                                                                               | Viewer error handling                              |
| large-1000-pages.pdf | 1–1000 | Founder-supplied 1,000-page document                                                                                                             | 1,000-page performance and organise                |

The encrypted sample uses `harbour` for the user and `harbour-owner` for the owner.
Fixed encryption randomness makes this test reproducible and is unsafe for real documents.

## Regenerate

Run `python3 test-corpus/generate.py` with pypdf 5.4.0, cryptography, pikepdf 10.19.0, ReportLab 4.1.0,
Pillow 12.1.1 and FontTools 4.69.1. Install the workspace dependencies first for Fontsource assets.
The generator leaves the founder-supplied performance sample untouched.

Use `python3 test-corpus/generate.py --only pages-mixed.pdf` to replace one fixture.
For the size-limit message, `python3 test-corpus/generate.py --huge` writes a sparse
`huge-over-500mb.pdf` in the OS temporary directory and prints its path.
