/** Images end to end: a PNG placed as a stamp, moved, kept through a save, and drawn by PDFium. */
import { beforeAll, describe, expect, it } from "bun:test";
import type { ImageAnnotation } from "../annotations/annotation";
import { corpusFile, createTestEngine, type FakeBitmap } from "../testing/fixtures";
import type { EngineClient } from "./engine-client";

let engine: EngineClient;

beforeAll(async () => {
  engine = await createTestEngine();
});

/** An 8 × 8 red PNG. */
const RED_PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAEklEQVR4nGO4IyLyHx9mGBkKAFrGgMFixwLpAAAAAElFTkSuQmCC"),
  (c) => c.charCodeAt(0),
).buffer;

/** An 8 × 8 PNG whose columns are red and clear by turns. */
const HALF_RED_PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFUlEQVR42mP4z8AARGACK80wMhQAAGF3P8G0T45NAAAAAElFTkSuQmCC"),
  (c) => c.charCodeAt(0),
).buffer;

/** An 8 × 8 red JPEG. */
const RED_JPEG = Uint8Array.from(
  atob(
    "/9j/4AAQSkZJRgABAQAASABIAAD/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QA" +
      "tRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6" +
      "Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJ" +
      "ytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQD" +
      "BAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElK" +
      "U1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX" +
      "2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9sAQwAEBAQEBAQGBAQGCQYGBgkMCQkJCQwPDAwMDAwPEg8PDw8PDxISEhISEhISFRUVFRUV" +
      "GRkZGRkcHBwcHBwcHBwc/9sAQwEEBQUHBwcMBwcMHRQQFB0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0d" +
      "HR0dHR0dHR0d/90ABAAB/9oADAMBAAIRAxEAPwDxeiiivyk/v4//2Q==",
  ),
  (c) => c.charCodeAt(0),
).buffer;

/**
 * Counts red pixels on page 1 of a document.
 * @param docId An open document.
 * @returns How many pixels are clearly red.
 */
async function redPixels(docId: string): Promise<number> {
  const page = (await engine.call("renderPage", { docId, pageIndex: 0, width: 612, height: 792 }).promise)
    .bitmap as unknown as FakeBitmap;
  let red = 0;
  for (let i = 0; i < page.pixels.length; i += 4) if (page.pixels[i]! > 200 && page.pixels[i + 1]! < 60) red++;
  return red;
}

describe("images", () => {
  it("places a PNG, moves it, and keeps it through a save", async () => {
    const docId = (await engine.call("open", { source: { bytes: corpusFile("text.pdf") } }).promise).docId;
    const image: ImageAnnotation = {
      kind: "image",
      id: "img",
      rect: { x: 100, y: 100, width: 200, height: 100 },
      color: { r: 0, g: 0, b: 0 },
      opacity: 1,
      image: { bytes: RED_PNG, format: "png" },
    };
    await engine.call("putAnnotation", { docId, pageIndex: 0, annotation: image }).promise;
    expect(await redPixels(docId)).toBe(200 * 100);
    const [read] = await engine.call("getAnnotations", { docId, pageIndex: 0 }).promise;
    expect(read).toMatchObject({ kind: "image", id: "img", rect: image.rect });

    const moved = { ...image, image: undefined, rect: { x: 300, y: 400, width: 100, height: 50 } };
    await engine.call("putAnnotation", { docId, pageIndex: 0, annotation: moved }).promise;
    expect(await redPixels(docId)).toBe(100 * 50);

    const { bytes } = await engine.call("assemble", { parts: [{ docId, pageIndex: 0, rotation: 0 }] }).promise;
    const reopened = (await engine.call("open", { source: { bytes } }).promise).docId;
    expect(await redPixels(reopened)).toBe(100 * 50);
  });

  it("moves a picture to a page of another file, at full resolution and with its transparency", async () => {
    const from = (await engine.call("open", { source: { bytes: corpusFile("text.pdf") } }).promise).docId;
    const to = (await engine.call("open", { source: { bytes: corpusFile("three-pages.pdf") } }).promise).docId;
    const image: ImageAnnotation = {
      kind: "image",
      id: "img",
      rect: { x: 100, y: 100, width: 4, height: 4 },
      color: { r: 0, g: 0, b: 0 },
      opacity: 1,
      image: { bytes: HALF_RED_PNG, format: "png" },
    };
    await engine.call("putAnnotation", { docId: from, pageIndex: 0, annotation: image }).promise;
    const blank = await redPixels(to);
    await engine.call("moveAnnotation", {
      docId: from,
      pageIndex: 0,
      ids: ["img"],
      to: { docId: to, pageIndex: 0 },
      annotation: { ...image, image: undefined, id: "moved", rect: { x: 0, y: 0, width: 200, height: 200 } },
    }).promise;

    expect(await redPixels(from)).toBe(0);
    // Every other column is clear. Copied at the 4 pt it had on the page, the columns would have merged.
    expect(await redPixels(to)).toBe(blank + 100 * 200);
    const { bytes } = await engine.call("assemble", { parts: [{ docId: to, pageIndex: 0, rotation: 0 }] }).promise;
    const reopened = (await engine.call("open", { source: { bytes } }).promise).docId;
    expect(await redPixels(reopened)).toBe(blank + 100 * 200);
  });

  it("moves a JPEG to another page without encoding it again", async () => {
    const docId = (await engine.call("open", { source: { bytes: corpusFile("three-pages.pdf") } }).promise).docId;
    const image: ImageAnnotation = {
      kind: "image",
      id: "photo",
      rect: { x: 0, y: 0, width: 100, height: 100 },
      color: { r: 0, g: 0, b: 0 },
      opacity: 1,
      image: { bytes: RED_JPEG, format: "jpeg" },
    };
    const blank = await redPixels(docId);
    await engine.call("putAnnotation", { docId, pageIndex: 1, annotation: image }).promise;
    await engine.call("moveAnnotation", {
      docId,
      pageIndex: 1,
      ids: ["photo"],
      to: { docId, pageIndex: 0 },
      annotation: { ...image, image: undefined, id: "moved" },
    }).promise;

    expect(await redPixels(docId)).toBe(blank + 100 * 100);
    const { bytes } = await engine.call("assemble", { parts: [{ docId, pageIndex: 0, rotation: 0 }] }).promise;
    expect(Buffer.from(bytes).includes(Buffer.from(RED_JPEG))).toBe(true);
  });

  it("draws a picture on its own, leaving the page as it was", async () => {
    const docId = (await engine.call("open", { source: { bytes: corpusFile("text.pdf") } }).promise).docId;
    const at = { docId, pageIndex: 0 };
    const image: ImageAnnotation = {
      kind: "image",
      id: "img",
      rect: { x: 100, y: 100, width: 200, height: 100 },
      color: { r: 0, g: 0, b: 0 },
      opacity: 1,
      image: { bytes: HALF_RED_PNG, format: "png" },
    };
    await engine.call("putAnnotation", { ...at, annotation: image }).promise;
    const before = await redPixels(docId);
    const drawn = await engine.call("renderAnnotationImage", { ...at, id: "img", size: { width: 80, height: 40 } })
      .promise;
    const { pixels } = drawn.bitmap as unknown as FakeBitmap;
    expect([drawn.width, drawn.height]).toEqual([80, 40]);
    // The first column is red, the one next to it is clear.
    expect([...pixels.slice(4 * 4, 4 * 5)]).toEqual([255, 0, 0, 255]);
    expect(pixels[4 * 15 + 3]).toBe(0);
    expect(await redPixels(docId)).toBe(before);
    // The annotation layer shows this drawing, so the page picture underneath leaves the image out.
    const page = await engine.call("renderPage", { ...at, width: 612, height: 792, hideEditable: true }).promise;
    const under = (page.bitmap as unknown as FakeBitmap).pixels;
    const middle = 4 * ((792 - 150) * 612 + 112);
    expect([...under.slice(middle, middle + 4)]).toEqual([255, 255, 255, 255]);
    expect(await redPixels(docId)).toBe(before);
  });
});
