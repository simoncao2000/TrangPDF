# The engine

> **TL;DR:** All PDF work happens in one Web Worker that answers a typed list of calls, one at a time and in order.

**After this page** you can add a call to the worker that keeps the order and gives its memory back. New words are in the [Glossary](../glossary#engine-and-drawing).

## Why this matters to you

- Any feature that touches the content of a PDF ends in a call to this worker.
- PDFium is C++ code. It does not collect garbage for you, so a forgotten `free` is a real leak.
- The order of calls is a guarantee the rest of the app is built on. Keep it.

## The mental model

> **TL;DR:** The engine client is a phone line, the host is the person who answers, and `PdfiumEngine` does the work.

```mermaid
flowchart TB
  caller["Session or renderer"] -->|calls a method| client["EngineClient"]
  client -->|posts a request| host["Engine host"]
  host -->|checks, then calls| engine["PdfiumEngine"]
  engine -->|hands parts of the work to| helpers["pdfium-*.ts helpers"]
  helpers -->|call C functions| wasm["PDFium in WebAssembly"]
  host -->|posts the result back| client
  class host focus
```

Which file does what is in the [reference](#files).

## The protocol

> **TL;DR:** `EngineMethods` is one TypeScript interface, and every call in the app is checked against it.

```ts packages/core/src/engine/protocol.ts
export interface EngineMethods {
  init: { params: { wasmUrl: string }; result: null };
  open: { params: { source: OpenSource; password?: string }; result: OpenedDocument };
```

The client's [`call`](../../../packages/core/src/engine/engine-client.ts#call) uses this interface to type its parameters and its result, so a typo in a method name does not compile. The host's `handlers` object uses it too. If you add a method and forget its handler, TypeScript fails.

Expected failures come back as a code such as `"wrong-password"` or `"text-edit-failed"`, never as free text. The client throws them as `EngineCallError`, whose `detail.code` you can compare.

## One call at a time

> **TL;DR:** The host keeps a queue and finishes each call before it starts the next.

```ts packages/core/src/engine/engine-host.ts
while (queue.length > 0) {
  await new Promise((resolve) => setTimeout(resolve, 0));
  const next = queue.shift();
  if (next) await run(next);
}
```

- **The order is a promise.** An edit followed by a save always gives a file with the edit in it.
- **The short pause is on purpose.** It lets a "cancel" message that arrived in the same burst take effect before the work starts.
- **An edit to a line cancels waiting renders of that page.** Those pictures would be out of date as soon as they arrived. See [`receive`](../../../packages/core/src/engine/engine-host.ts#receive).
- **A crash ends everything.** If the worker crashes, the client rejects every waiting call and every later one ([`failAll`](../../../packages/core/src/engine/engine-client.ts#failAll)).
- **One slow call delays all others.** Keep each call short. That is why the panels read pages in groups of eight with a pause between them ([`scanPages`](../../../packages/ui/src/editor/scan-pages.ts#scanPages)).

## Memory you must manage

> **TL;DR:** PDFium's memory is one big array that you allocate from and free by hand, so always use the helpers in `PdfiumHeap`.

PDFium hands out numbers, not objects. A page is a number, a font is a number, a text object is a number. Each is an address inside WebAssembly memory. JavaScript never frees them for you.

```ts packages/core/src/engine/pdfium-heap.ts
  withBuffer<T>(bytes: number, work: (ptr: number) => T): T {
    const ptr = this.pdfium.pdfium.wasmExports.malloc(Math.max(bytes, 1));
    try {
      return work(ptr);
    } finally {
      this.pdfium.pdfium.wasmExports.free(ptr);
    }
  }
```

Rules to follow:

- Use `withBuffer`, `withWideString` and their relatives from [`PdfiumHeap`](../../../packages/core/src/engine/pdfium-heap.ts#PdfiumHeap). They free the memory even when the work throws.
- Close what you open: a page with `closePage`, a bitmap with `FPDFBitmap_Destroy`.
- Copy pixels out before you free them. [`renderPage`](../../../packages/core/src/engine/pdfium-engine.ts#renderPage) ends with `.slice()` for this reason.
- PDFium reads a file lazily, so the file's own bytes stay in memory until the document closes.

## Held pages

> **TL;DR:** A page whose text was edited stays loaded, because undo needs the old text objects and they live only in a loaded page.

Most calls load a page, do their work and close the page. Text editing is different:

- When you edit a line, the old text object is switched off, not destroyed. Undo switches it on again.
- PDFium throws switched-off objects away when it closes the page.
- So [`withHeldPage`](../../../packages/core/src/engine/pdfium-engine.ts#withHeldPage) loads the page once and keeps it until the document closes.

A held page also remembers whether it was really changed. Only changed pages are written back when a file is built ([`writeHeldPages`](../../../packages/core/src/engine/pdfium-engine.ts#writeHeldPages)). Pages you only looked at keep their original bytes.

## Walkthrough: drawing one page

> **TL;DR:** One `renderPage` message goes out, and an image that was moved rather than copied comes back.

1. The page renderer calls `engine.call("renderPage", { docId, pageIndex, width, height, … })`.
2. [`EngineClient`](../../../packages/core/src/engine/engine-client.ts#EngineClient) gives the call a `requestId`, remembers the promise and posts the message.
3. The host puts it in the queue. When its turn comes, it calls `PdfiumEngine.renderPage`.
4. PDFium paints white, then the page, then the form fields, into a buffer in its own memory.
5. The pixels are copied out and turned into an `ImageBitmap`, a picture the browser can draw quickly.
6. The bitmap is **transferred**: ownership moves to the main thread without a copy.
7. The client finds the promise by `requestId` and resolves it.

## Check yourself

<Quiz />

Now say these in your own words, and then open the answer.

1. Why does the host wait for a zero-length timer before each call?

   ::: details Answer

   So that a "cancel" message that is already waiting is read before the work starts. A worker reads new messages only between tasks. See [`createEngineHost`](../../../packages/core/src/engine/engine-host.ts#createEngineHost).

   :::

2. Why does an edited page stay loaded until the document closes?

   ::: details Answer

   Undo needs the old text objects. They exist only in the loaded page, and PDFium drops inactive objects when it closes the page ([`withHeldPage`](../../../packages/core/src/engine/pdfium-engine.ts#withHeldPage)).

   :::

3. Why does `renderPage` copy the pixels before it destroys the bitmap?

   ::: details Answer

   The pixels are in PDFium's memory. After the bitmap is destroyed, that memory may be used for something else ([`renderPage`](../../../packages/core/src/engine/pdfium-engine.ts#renderPage)).

   :::

To practise, do [exercise 6](../exercises#exercise-6).

## Where to look next

- **Primary source:** [fpdfview.h](https://pdfium.googlesource.com/pdfium/+/refs/heads/main/public/fpdfview.h), where PDFium explains its own functions and who frees what. For transfers, [Transferable objects](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Transferable_objects) on MDN.
- [Add an engine method](../add-a-feature#add-an-engine-method) for the steps.
- [Drawing pages](./rendering) for what happens around the render call.
- Tests beside the code: [engine.test.ts](../../../packages/core/src/engine/engine.test.ts) starts the real PDFium in Bun.

## Reference

> **TL;DR:** Skip this on a first read. Come back when you need it.

### Files

> **TL;DR:** The client is on the main thread. Everything else is in the worker.

| File                                                                   | Role                                                               |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------ |
| [protocol.ts](../../../packages/core/src/engine/protocol.ts)           | The list of calls: parameters, results and error codes             |
| [engine-client.ts](../../../packages/core/src/engine/engine-client.ts) | Runs on the main thread. Matches replies to calls by `requestId`   |
| [engine.worker.ts](../../../packages/core/src/engine/engine.worker.ts) | The worker's entry point. It only connects messages to the host    |
| [engine-host.ts](../../../packages/core/src/engine/engine-host.ts)     | The queue, cancelling, and checking input                          |
| [pdfium-engine.ts](../../../packages/core/src/engine/pdfium-engine.ts) | Open documents, held pages, rendering and building files           |
| `pdfium-*.ts`                                                          | One helper per subject: annotations, comments, forms, images, text |

### Checking what comes in

> **TL;DR:** The host checks text runs and blocks before PDFium sees them, because bad input to C++ code can crash the whole worker.

[`checkedBlock`](../../../packages/core/src/engine/engine-host.ts#checkedBlock) rejects numbers that are not finite, text with line breaks inside a run, and blocks over the limits. A rejected block gives the error `"invalid-text-runs"`, and the page is unchanged.
