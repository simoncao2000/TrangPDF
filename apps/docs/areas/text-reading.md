# Finding text

> **TL;DR:** A PDF has no words or paragraphs, only pieces of ink with positions, so the app rebuilds lines and paragraphs from geometry.

**After this page** you can find out why two lines are, or are not, one paragraph. New words are in the [Glossary](../glossary#text).

## Why this matters to you

- This is the hardest part of the project, and the source of most user reports.
- A small change to one number can fix one file and break ten others. The test suite knows those files.
- You need the vocabulary on this page to read any code with "text" in its name.

## The mental model

> **TL;DR:** Imagine cut-out letters glued on a table. Nobody wrote down which ones form a word, so you judge by distance.

In HTML a paragraph is an element. In a PDF, a page is a list of drawing commands like "put these 7 letters here, in this font, at this size". One command may draw a word, half a word, a whole line, or two columns at once. There are often no spaces in the data at all.

So reading a page takes four steps, from small pieces to paragraphs:

```mermaid
flowchart TB
  objects["Text objects from PDFium"] -->|split where the pen jumps far| split["Split objects"]
  split -->|joined along a baseline| lines["Lines"]
  lines -->|scored against the line above| blocks["Blocks: paragraphs"]
  blocks -->|the user's own merges win| units["Units with a frame"]
  class blocks focus
```

The first two steps run in the worker and the last two on the main thread. The files are in the [reference](#files).

## Words you must know

> **TL;DR:** Text object, line, block and unit are four different sizes of text. Mixing them up is the most common mistake.

- **Text object**: one drawing command in the PDF.
- **Line**: a [`PageTextObject`](../../../packages/core/src/page-text/page-text.ts#PageTextObject). Its name is misleading: it is usually several text objects that share a **baseline**, the line that letters stand on.
- **Block**: lines that form a paragraph or a list item ([`TextBlock`](../../../packages/core/src/page-text/text-blocks.ts#TextBlock)).
- **Unit**: what gets one dashed frame on the page: a block, or a line on its own.
- **Em**: the font size used as a unit of length. In 10 point text, 0.5 em is 5 points.

Almost every limit in this code is in ems, not points. That way the same rule works for a footnote and for a title.

## Step 1: split objects that draw two things

> **TL;DR:** Some PDFs draw "Job title" and "2024" as one object with a big jump in between, so that object is cut in two first.

LaTeX does this often. [`WideTextSplitter`](../../../packages/core/src/engine/pdfium-text-split.ts#WideTextSplitter) looks for a gap far wider than the object's usual word gap. It writes the pieces as new objects, then checks that they read and measure like the original. If they do not, the original stays.

## Step 2: lines

> **TL;DR:** Pieces join when they share a baseline, have a similar size and stand closer than 0.85 em.

[`detectTextRegions`](../../../packages/core/src/engine/text-regions.ts#detectTextRegions) sorts all pieces by angle and baseline, then walks along each row from left to right:

```ts packages/core/src/engine/text-regions.ts
if (em <= 0 || Math.max(left.em, right.em) > 2 * em || right.start <= left.start + 0.01) return false;
if (Math.max(left.stretch, right.stretch) > 1.12 * Math.min(left.stretch, right.stretch)) return false;
if (gap < -0.18 * em || gap > MAX_GAP_EM * em) return false;
```

- A gap over 0.2 em becomes a space ([`needsTextSpace`](../../../packages/core/src/engine/text-regions.ts#needsTextSpace)).
- A drawn vertical rule between two pieces keeps them apart. That is how table cells stay separate.
- Lines the editor wrote itself carry a private mark, `/TrangPDFLine`, in the PDF. The mark wins over geometry, so your own edits read back correctly. See [pdfium-line-marks.ts](../../../packages/core/src/engine/pdfium-line-marks.ts).

## Step 3: paragraphs

> **TL;DR:** Each line is scored against the line above it, and it joins only from 2 points on.

[`detectTextBlocks`](../../../packages/core/src/page-text/text-blocks.ts#detectTextBlocks) first asks if anything **rules out** a join, in [`mayJoin`](../../../packages/core/src/page-text/text-blocks.ts#mayJoin): turned text, a bullet on the lower line, sizes more than 15% apart, a drawn rule in between. Then [`continuation`](../../../packages/core/src/page-text/text-blocks.ts#continuation) adds up evidence. The same distance as the other lines gives +1.5. Left edges that line up give +1. Another font takes 1.5 away. All points are in the [reference](#paragraph-scores).

The rule behind the numbers: **a wrong join can damage the layout, a missed join only leaves two boxes.** So when in doubt, the code keeps lines apart. The user can press **Merge lines**.

### Try it: break a paragraph

> **TL;DR:** One small difference is forgiven, and two together split the line off.

The dashed boxes come from the app's own `detectTextBlocks`. The last line starts with 5 points: the distance of the line above it (+1.5), the same left edge (+1), the same font (+0.5), a full line above it (+1), and a small first letter (+1). You change that line. Work out the score first, then check it with the boxes.

<JoinLab />

A wrong distance or a wrong edge splits the line by itself. The scores are that strict because this is also how a reader sees a new paragraph. A size more than 15% apart is never scored at all: `mayJoin` says no first.

## Step 4: groups stay as they were first found

> **TL;DR:** The first grouping of a page is remembered, so editing one text never regroups another.

Suppose you delete a line. The lines around it now have other neighbours, and a fresh detection could group them differently. Users hate that. So [`keepGroups`](../../../packages/ui/src/state/text-group-store.ts#keepGroups) records every group the first time it is seen, and the detector follows the record from then on.

- **Merge lines** and **Split lines** write to the same record through [`groupText`](../../../packages/ui/src/state/text-group-store.ts#groupText).
- The record is not saved in the file. A paragraph the editor wrapped is found again by its line marks.
- The record is keyed by page id. Page ids must therefore differ between open files.

## Walkthrough: one page, from ink to frames

> **TL;DR:** The worker reads lines once per page revision, and the rest happens in React.

1. You pick **Edit text**. `PageTextLayer` needs the text of each visible page.
2. [`usePageTextObjects`](../../../packages/ui/src/components/annotations/use-page-annotations.ts#usePageTextObjects) or the session's `readTextObjects` asks for it. The answer is cached by page revision.
3. In the worker, [`list`](../../../packages/core/src/engine/pdfium-page-text.ts#list) splits wide objects, finds lines, and describes each one: text, box, size, colour, runs, nearby walls.
4. Back in React, [`textUnits`](../../../packages/ui/src/components/page-text/text-units.ts#textUnits) groups the lines and joins their text for the frame's accessible name.
5. Each unit gets one [`ParagraphFrame`](../../../packages/ui/src/components/page-text/ParagraphFrame.tsx#ParagraphFrame), the dashed outline.

## When a paragraph is not grouped

> **TL;DR:** Reproduce it as data first, then find which score was too low.

1. Get the lines: print the result of `readTextObjects` for the page.
2. Put them into a test like those in [text-blocks.test.ts](../../../packages/core/src/page-text/text-blocks.test.ts). It needs no browser and no PDF.
3. Work out the score by hand with the [table](#paragraph-scores). One entry is usually the reason.
4. Change as little as possible, then run all tests. [text-blocks.json](../../../test-corpus/text-blocks.json) holds the expected groups of the test files.

A known example: the first line of a paragraph may stand alone when it ends with a full stop and is a little short. Both facts lower the score.

## Check yourself

<Quiz />

Now say these in your own words, and then open the answer.

1. Why are the limits written in ems and not in points?

   ::: details Answer

   So that one rule works for small and large text. An em is the font size.

   :::

2. What are the four sizes of text, from small to large?

   ::: details Answer

   Text object, line, block, unit. A unit is what gets a frame.

   :::

To practise, do [exercise 8](../exercises#exercise-8).

## Where to look next

- **Primary source:** [PDF specification, 9.4.3 Text-Showing Operators](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf#page=258), and [PDF specification, 9.10 Extraction of Text Content](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf#page=300).
- [Editing text](./text-editing) for what happens after you click a frame.
- [page-text-regions.test.ts](../../../packages/core/src/engine/page-text-regions.test.ts) for lines, with the real PDFium.

## Reference

> **TL;DR:** Skip this on a first read. Come back when you need it.

### Files

> **TL;DR:** One file for each step.

| Step                     | Runs in         | File                                                                           |
| ------------------------ | --------------- | ------------------------------------------------------------------------------ |
| Split wide objects       | the worker      | [pdfium-text-split.ts](../../../packages/core/src/engine/pdfium-text-split.ts) |
| Find lines               | the worker      | [text-regions.ts](../../../packages/core/src/engine/text-regions.ts)           |
| Find paragraphs          | the main thread | [text-blocks.ts](../../../packages/core/src/page-text/text-blocks.ts)          |
| Apply the user's choices | the main thread | [text-units.ts](../../../packages/ui/src/components/page-text/text-units.ts)   |

### Paragraph scores

> **TL;DR:** A line joins the block above it from 2 points on.

These are always added:

| Evidence                                          | Points                                      |
| ------------------------------------------------- | ------------------------------------------- |
| Same distance as between the block's other lines  | +1.5, otherwise −4 if larger, −2 if smaller |
| Left edges line up, or both lines have one centre | +1, otherwise −4                            |
| Same font                                         | +0.5, otherwise −1.5                        |
| The line above was full, so the text had to wrap  | +1, otherwise −3                            |

These are added only when they are true:

| Evidence                                                                        | Points |
| ------------------------------------------------------------------------------- | ------ |
| The lower line starts with a small letter                                       | +1     |
| The line above ends in a hyphen                                                 | +2     |
| One line is bold and the other is not                                           | −3     |
| Another colour                                                                  | −1.5   |
| Only one line reaches the right edge, and no small letter starts the lower line | −2     |
| Both lines are under 28 characters, and no small letter starts the lower line   | −2.5   |
| The line above ends a sentence, and the next word would still have fitted on it | −0.5   |

Two cases have their own numbers:

- **The second line of a block.** There is no distance to compare with yet, so the usual distance on the page is used. The same distance gives +1. A larger one takes 1 away, or 3 when it is over 1.5 em. If the page has no usual distance, 0.9 to 1.5 em gives +0.5, and anything else takes 1 away.
- **An indent.** When only the first line of a paragraph is indented, the second line gets +0.5 for its edge. Text that is indented under a list marker gets +2, and text at the marker's own edge gets 0.
