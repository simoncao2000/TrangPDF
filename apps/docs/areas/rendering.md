# Drawing pages

> **TL;DR:** Only the pages you can see are drawn, nearest first, through one renderer that caches pictures and shares duplicate requests.

**After this page** you can put a layer on a page that fits at any zoom and any turn. New words are in the [Glossary](../glossary#engine-and-drawing).

## Why this matters to you

- A 1,000-page file must feel as fast as a 5-page one. One wrong loop over all pages breaks that.
- Flashes, blurry pages and jumps are the bugs users notice most, and they start here.
- Every layer over the page depends on the same coordinate functions.

## The mental model

> **TL;DR:** A page on screen is a stack: the picture from PDFium at the bottom, then React layers for search, text, forms and annotations.

```mermaid
flowchart BT
  canvas["Page picture from PDFium"] -->|covered by| search["Search highlight"]
  search -->|covered by| text["Text layer"]
  text -->|covered by| forms["Form layer"]
  forms -->|covered by| marks["Annotation layer"]
  class canvas focus
```

You can see this order in [`PageViewport`](../../../packages/ui/src/components/viewer/PageViewport.tsx#PageViewport). The picture leaves out the annotations that the editor draws itself (`hideEditable`). Otherwise each highlight would be drawn twice. Thumbnails have no layers, so their pictures show everything.

## Only visible pages exist

> **TL;DR:** Every page gets a slot with the right size, but only visible pages and their neighbours are mounted.

- On open, the worker reads only page sizes, never page contents.
- [`layoutPages`](../../../packages/core/src/geometry/page-layout.ts#layoutPages) places every page in one tall column.
- [`visibleRange`](../../../packages/core/src/geometry/page-layout.ts#visibleRange) picks the slots in view plus one on each side. Only those become components.
- Work that needs every page, such as the comments panel, waits until its panel opens. Then it reads in small groups.

Use [`usePanelScan`](../../../packages/ui/src/editor/use-panel-scan.ts#usePanelScan) when you need data from all pages. It stops when the panel closes and keeps the pages that have not changed.

## From a request to a picture

> **TL;DR:** Cache first, then a shared request, then a queue that serves the nearest page first.

```mermaid
flowchart TB
  canvas["PageCanvas"] -->|asks for a size| renderer["PageRenderer"]
  renderer -->|looks here first| cache["Bitmap cache"]
  renderer -->|otherwise adds a job| queue["Render queue"]
  queue -->|sends two at a time| worker["Worker"]
  worker -->|returns a bitmap| cache
  class renderer focus
```

- **The key** holds the document, page, rotation, layer choice, revision and pixel size. Two components that ask for the same key share one render.
- **The cache** keeps the most recently used pictures up to 256 MB ([`DESKTOP_CACHE_BYTES`](../../../packages/core/src/render/bitmap-cache.ts#DESKTOP_CACHE_BYTES)) and frees the rest.
- **The queue** runs two jobs at a time, lowest priority number first. The priority is the distance from the page you are reading.
- **Cancelling** matters. When you scroll past a page, its waiting job is dropped and never reaches the worker.

> [!NOTE]
> [`MOBILE_CACHE_BYTES`](../../../packages/core/src/render/bitmap-cache.ts#MOBILE_CACHE_BYTES) (96 MB) exists, but nothing passes it to the renderer yet. Phones use the desktop budget.

## No flash after an edit

> **TL;DR:** What you typed stays on the page as a still picture until PDFium's new picture is drawn.

When a text editor closes, the canvas still shows the old text for a moment. Without care you would see old text, or none. [`useTextPaint`](../../../packages/ui/src/components/viewer/page-paint.ts#useTextPaint) copies the editor's last look, keeps the copy above the canvas, and removes it when the canvas has drawn the new revision.

If you write a new editor that covers the page, commit through `useTextPaint`. Do not dispatch directly.

## Coordinates: the page is upside down

> **TL;DR:** PDF counts up from the bottom-left in points, the screen counts down from the top-left in pixels, and four functions convert between them.

- A **point** is 1/72 of an inch. A US Letter page is 612 by 792 points.
- In a PDF, y grows **upwards**.
- At 100% zoom one point is 96/72 CSS pixels ([`CSS_PIXELS_PER_POINT`](../../../packages/core/src/geometry/zoom.ts#CSS_PIXELS_PER_POINT)).
- A page can be turned, by the file itself and by the user. Both turns are added up.

Everything goes through [coordinates.ts](../../../packages/core/src/geometry/coordinates.ts):

| Function                                                                                  | Use it for                                               |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| [`pageFrame`](../../../packages/core/src/geometry/coordinates.ts#pageFrame)               | Describing how a page is shown: crop box, rotation, zoom |
| [`pdfRectToScreen`](../../../packages/core/src/geometry/coordinates.ts#pdfRectToScreen)   | Placing a box over something on the page                 |
| [`screenToPdf`](../../../packages/core/src/geometry/coordinates.ts#screenToPdf)           | Turning a press into a place on the page                 |
| [`screenDeltaToPdf`](../../../packages/core/src/geometry/coordinates.ts#screenDeltaToPdf) | Turning a drag into a distance on the page               |

Never do this math in a component. A version that ignores rotation works on your test file and fails on a scanned one.

### Try it: one dot, two ways to count

> **TL;DR:** Move the dot, turn the page, and see which numbers change.

This page is 200 by 140 points. It is placed with the functions above, the same ones the app uses. Before you touch a control, say what you expect:

- You make the PDF's y larger. Does the dot go up or down, and does the screen's y grow?
- You turn the page. Which of the four numbers change?

<PlaceLab />

Turning the page never changes the PDF's numbers. That is why annotations are stored in points: they stay on their word however the page is shown.

## Walkthrough: you scroll down

> **TL;DR:** One state update per frame decides which pages mount, and each new page asks for its picture.

1. The scroll handler stores the scroll position once per animation frame.
2. `visibleRange` gives the new first and last slot. Pages that left the view unmount.
3. An unmounted `PageCanvas` cancels its ticket. If no one else wants that picture, the job is dropped.
4. A newly mounted `PageCanvas` first draws any cached picture of that page, at any size.
5. It then requests the exact size. The queue sends the page nearest to the reading line first.

## Check yourself

<Quiz />

Now say these in your own words, and then open the answer.

1. Why does the main picture leave out some annotations while thumbnails do not?

   ::: details Answer

   On the main page, a layer on top draws the marks that can be edited, so they can move without a new picture. A thumbnail has no such layer.

   :::

2. Why does `PageCanvas` wait 120 ms after a zoom?

   ::: details Answer

   While you zoom, the size changes many times each second. Only the last size is worth drawing ([`scheduleBitmapResize`](../../../packages/ui/src/components/viewer/use-page-bitmap-size.ts#scheduleBitmapResize)).

   :::

To practise, do [exercise 5](../exercises#exercise-5).

## Where to look next

- **Primary source:** [PDF specification, 8.3.2 Coordinate Spaces](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf#page=122). For the pictures, [ImageBitmap](https://developer.mozilla.org/en-US/docs/Web/API/ImageBitmap) on MDN.
- [Editing text](./text-editing) for the busiest layer.
- Speed limits are tested in [verify.spec.ts](../../../e2e/verify.spec.ts) with the 1,000-page file.
- [page-renderer.test.ts](../../../packages/core/src/render/page-renderer.test.ts) shows sharing and cancelling in small steps.

## Reference

> **TL;DR:** Skip this on a first read. Come back when you need it.

### Zooming without white flashes

> **TL;DR:** The old picture is stretched until the sharp one is ready.

```tsx packages/ui/src/components/viewer/PageCanvas.tsx
if (paintedImage.current !== identity) {
  const placeholder = renderer.bestCached(image);
  if (placeholder && draw(placeholder)) paintedImage.current = identity;
}
```

1. You zoom. The page slot changes size at once, and CSS stretches the canvas with it.
2. The new pixel size has to stay the same for 120 ms before it is requested ([`scheduleBitmapResize`](../../../packages/ui/src/components/viewer/use-page-bitmap-size.ts#scheduleBitmapResize)).
3. The sharp picture arrives and replaces the stretched one.

One picture is never larger than 16 megapixels ([`MAX_BITMAP_PIXELS`](../../../packages/core/src/geometry/zoom.ts#MAX_BITMAP_PIXELS)). At a very high zoom a page therefore gets slightly soft instead of running out of memory.
