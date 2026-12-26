import { samples } from "../packages/core/src/testing/corpus-pages";
import { expect, test, type Locator, type Page } from "playwright/test";
import { TEXT_GAP, bounds, corpus, openPdf, palette, rendered } from "./helpers";
import { control, drag, drawnDraft, middle, press } from "./text-frames";

interface InkFrame {
  readonly open: boolean;
  readonly retained: boolean;
  readonly original: boolean;
  readonly ink: boolean;
  readonly masks: number;
  readonly copies: number;
  /** Whether the editor's own letters show. */
  readonly drawn: boolean;
  readonly raster: number;
}

type Sampler = Window & { textFrames(): InkFrame[] };

/** What goes wrong or slow in the engine. */
interface Trouble {
  readonly failRewrite?: boolean;
  readonly lateFonts?: boolean;
}

/**
 * @param page The browser.
 * @param file The PDF fixture.
 * @param trouble Whether edits are rejected, or fonts arrive only after a second.
 * @returns When the original page is sharp.
 */
async function editText(page: Page, file: { file: string; pageIndex: number }, trouble: Trouble = {}) {
  await page.addInitScript(({ failRewrite, lateFonts }) => {
    const NativeWorker = Worker;
    /** @param ms The least wait. @param reply Runs after it, once frames were painted. @returns Nothing. */
    const hold = (ms: number, reply: () => void) => {
      /** @param frames The frames still to paint. @returns Nothing. */
      const paint = (frames: number) => void (frames ? requestAnimationFrame(() => paint(frames - 1)) : reply());
      setTimeout(paint, ms, 3);
    };
    window.Worker = class DelayedPageWorker extends NativeWorker {
      private readonly renders = new Set<number>();

      /** @param message The engine request. @param transfer Its buffers. @returns Nothing. */
      override postMessage(message: { method?: string; requestId: number }, transfer: Transferable[]) {
        if (message.method === "renderPage") this.renders.add(message.requestId);
        if (failRewrite && message.method === "rewritePageBlock") {
          const data = {
            requestId: message.requestId,
            ok: false,
            error: { code: "text-edit-failed", message: "Rejected" },
          };
          hold(50, () => this.dispatchEvent(new MessageEvent("message", { data })));
        } else if (lateFonts && ["getPageFonts", "measurePageBlock"].includes(message.method ?? "")) {
          setTimeout(() => super.postMessage(message, transfer), 1000);
        } else super.postMessage(message, transfer);
      }

      /** @param type The worker event. @param listener The engine listener. @returns Nothing. */
      override addEventListener(type: string, listener: (event: MessageEvent) => void) {
        super.addEventListener(type, (event: MessageEvent) => {
          if (this.renders.delete(event.data.requestId)) hold(150, () => listener(event));
          else listener(event);
        });
      }
    };
  }, trouble);
  await page.goto("/app");
  await openPdf(page, corpus(file.file));
  if (file.pageIndex) await palette(page, `:${file.pageIndex + 1}`);
  await rendered(page, file.pageIndex + 1);
  await palette(page, ">Edit text");
}

/** @param page The browser. @param target A closed text frame. @returns Starts sampling the displayed text. */
async function sampleText(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  const rect = await bounds(target);
  await target.evaluate((node, rect) => {
    const paper = node.closest("[data-page]")!;
    const canvas = paper.querySelector<HTMLCanvasElement>("[data-page-canvas]")!;
    const context = canvas.getContext("2d")!;
    const box = canvas.getBoundingClientRect();
    const scale = canvas.width / box.width;
    const x = Math.floor((rect.x - box.x) * scale);
    const y = Math.floor((rect.y - box.y) * scale);
    const width = Math.ceil(rect.width * scale);
    const height = Math.ceil(rect.height * scale);
    const original = context.getImageData(x, y, width, height).data;
    const frames: InkFrame[] = [];
    /** @returns The samples up to the last animation frame. */
    const samples = () => frames;
    Object.assign(window, { textFrames: samples });
    /** @returns Nothing. */
    const sample = () => {
      const pixels = context.getImageData(x, y, width, height).data;
      // The box around the letters comes first; they name the scale too.
      const draft = paper.querySelector("[style*=--pdf-text-scale]");
      frames.push({
        open: !!paper.querySelector("[data-page-text-editor]"),
        retained: !!paper.querySelector("[data-text-paint-preview]"),
        original: pixels.every((value, index) => value === original[index]),
        ink: pixels.some((value, index) => index % 4 !== 3 && value < 180),
        masks: paper.querySelectorAll("[data-text-ink-mask]").length,
        copies: paper.querySelectorAll("[data-page-text-editor], [data-text-paint-preview]").length,
        drawn: !!draft && getComputedStyle(draft).opacity !== "0",
        raster: paper.querySelectorAll("[data-page-picture]").length,
      });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }, rect);
}

for (const { kind, file, label, key, lateFonts } of [
  { kind: "line", file: samples.plain, label: /^Edit text: Tide tables/, key: "Enter" },
  { kind: "paragraph", file: samples.paper, label: /^Edit text: The survey crew/, key: "ControlOrMeta+Enter" },
  {
    kind: "bullet",
    file: samples.wordList,
    label: /^Edit text: .*Count the young trees/,
    key: "ControlOrMeta+Enter",
  },
  { kind: "italic", file: samples.standard, label: /^Edit text: Courier$/, key: "Enter" },
].flatMap((text) => [
  { ...text, lateFonts: false },
  { ...text, lateFonts: true },
])) {
  const when = lateFonts ? " before its fonts are there" : "";
  test(`keeps ${kind} ink through closing${when} until the page paints`, async ({ page }) => {
    await editText(page, file, { lateFonts });
    const target = page.getByRole("button", { name: label }).first();
    await sampleText(page, target);
    const box = await bounds(target);
    await page.mouse.click(box.x + box.width / 2, box.y + 8);
    const editor = page.getByRole("textbox", { name: /^(Page|Paragraph) text$/ });
    await expect(editor).toBeFocused();
    if (!lateFonts) await drawnDraft(page);
    await sampled(page, { open: true });
    await page.keyboard.press("ControlOrMeta+a");
    if (kind === "italic") {
      await page.getByRole("toolbar", { name: "Text formatting" }).getByRole("button", { name: "Italic" }).click();
      await editor.focus();
    } else {
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.insertText("X");
    }
    await page.keyboard.press(key);
    await expect(editor).toHaveCount(0);
    await sampled(page, { original: false });
    const frames = await readFrames(page);
    expect(frames).toContainEqual(expect.objectContaining({ open: true, original: true, ink: true, masks: 0 }));
    expect(frames).toContainEqual(expect.objectContaining({ retained: true, original: true }));
    expect(frames.filter(({ copies }) => copies > 1)).toEqual([]);
    // The page's old letters are only covered where the editor's own show, and the other way round.
    expect(frames.filter(({ masks, drawn }) => masks && !drawn)).toEqual([]);
    expect(frames.filter(({ retained, masks, drawn }) => retained && drawn && !masks)).toEqual([]);
    expect(frames.filter(({ open, retained, original }) => !open && !retained && original)).toEqual([]);
    expect(frames.filter(({ open, retained, original }) => !open && retained && !original)).toEqual([]);
    expect(frames.filter(({ open, retained, ink }) => !open && !retained && !ink)).toEqual([]);
  });
}

test("new text stays visible, and is drawn once, from its editor to the page", async ({ page }) => {
  await editText(page, samples.plain);
  await palette(page, ">Add text");
  const paper = await bounds(await rendered(page));
  await page.mouse.click(paper.x + paper.width * 0.2, paper.y + paper.height * 0.4);
  const editor = page.getByRole("textbox", { name: "New text" });
  await expect(editor).toBeFocused();
  await page.keyboard.type("Low tide");
  await sampleText(page, page.locator("[data-text-editor-outline]"));
  await sampled(page, { open: true });
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(editor).toHaveCount(0);
  await sampled(page, { ink: true });
  const frames = await readFrames(page);
  expect(frames).toContainEqual(expect.objectContaining({ retained: true, ink: false }));
  expect(frames.filter(({ copies }) => copies > 1)).toEqual([]);
  expect(frames.filter(({ open, retained, ink }) => !open && !retained && !ink)).toEqual([]);
  expect(frames.filter(({ open, retained, ink }) => (open || retained) && ink)).toEqual([]);
});

/** @param page The browser. @param state What must be on screen. @returns When a frame with all of it was sampled. */
async function sampled(page: Page, state: Partial<InkFrame>) {
  await page.waitForFunction((state) => {
    const wanted = Object.entries(state) as [keyof InkFrame, unknown][];
    return (window as Sampler).textFrames().some((frame) => wanted.every(([key, value]) => frame[key] === value));
  }, state);
}

/** @param page The browser. @returns The rendered frames since the editor opened. */
async function readFrames(page: Page): Promise<InkFrame[]> {
  return page.evaluate(() => {
    const frames = (window as Sampler).textFrames();
    return frames.slice(frames.findIndex(({ open }) => open));
  });
}

test("a failed text edit removes its retained picture and leaves the old ink", async ({ page }) => {
  await editText(page, samples.plain, { failRewrite: true });
  const target = page.getByRole("button", { name: /^Edit text: Tide tables/ });
  await sampleText(page, target);
  const box = await bounds(target);
  await page.mouse.click(box.x + box.width / 2, box.y + 8);
  const editor = page.getByRole("textbox", { name: "Page text" });
  await expect(editor).toBeFocused();
  await sampled(page, { open: true });
  await page.keyboard.insertText("X");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Couldn’t finish: edit text.")).toBeVisible();
  await expect(page.locator("[data-text-paint-preview]")).toHaveCount(0);
  await expect(target).toBeVisible();
  const frames = await readFrames(page);
  expect(frames).toContainEqual(expect.objectContaining({ retained: true, original: true }));
  expect(frames.every(({ original }) => original)).toBe(true);
});

test("moves the open line as page pixels and paints the same pixels at its new place", async ({ page }) => {
  await editText(page, samples.type3);
  await page.getByRole("button", { name: /^Zoom:/ }).click();
  await page.getByRole("menuitemradio", { name: "75%" }).click();
  const canvas = await rendered(page, samples.type3.pageIndex + 1);
  await expect
    .poll(() =>
      canvas.evaluate((node: HTMLCanvasElement) => {
        const box = node.getBoundingClientRect();
        return (
          node.width === Math.round(box.width * devicePixelRatio) &&
          node.height === Math.round(box.height * devicePixelRatio)
        );
      }),
    )
    .toBe(true);
  const target = page.getByRole("button", { name: /^Edit text: AAA$/ });
  await sampleText(page, target);
  const original = await bounds(target);
  const sheet = await bounds(canvas);
  const before = await crop(canvas, original);
  await page.mouse.click(original.x + original.width / 2, original.y + 8);
  const editor = page.getByRole("textbox", { name: "Page text" });
  await expect(editor).toBeFocused();
  const grip = await bounds(page.getByRole("button", { name: "Move text box" }));
  const by = { x: 40, y: 64 };
  await page.keyboard.down("Alt");
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 + by.x, grip.y + grip.height / 2 + by.y, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  const preview = page.locator("[data-page-text-editor] [data-page-picture]");
  await expect(preview).toHaveCount(1);
  expect(await preview.evaluate((node: HTMLCanvasElement) => node.width)).toBeGreaterThan(20);
  await sampled(page, { open: true, masks: 1, raster: 1 });
  await editor.focus();
  await page.keyboard.press("Enter");
  await expect(editor).toHaveCount(0);
  await expect.poll(async () => (await bounds(target)).x).toBeCloseTo(original.x + by.x, 0);
  await expect(page.locator("[data-text-paint-preview]")).toHaveCount(0);
  const moved = await bounds(target);
  const after = await crop(canvas, moved);
  expect(moved.y - (await bounds(canvas)).y - (original.y - sheet.y)).toBeCloseTo(by.y, 0);
  expect(after.length).toBe(before.length);
  expect(after.every((pixel, index) => pixel === before[index])).toBe(true);
  const frames = await readFrames(page);
  expect(frames).toContainEqual(expect.objectContaining({ retained: true, masks: 1, raster: 1 }));
  expect(frames.filter(({ masks, raster }) => masks && !raster)).toEqual([]);
});

/** @param canvas The painted page. @param rect The crop in client pixels. @returns RGBA samples in pixel order. */
async function crop(canvas: Locator, rect: { x: number; y: number; width: number; height: number }) {
  return canvas.evaluate((node: HTMLCanvasElement, area) => {
    const box = node.getBoundingClientRect();
    const sx = node.width / box.width;
    const sy = node.height / box.height;
    const data = node
      .getContext("2d")!
      .getImageData(
        Math.round((area.x - box.x) * sx),
        Math.round((area.y - box.y) * sy),
        Math.round(area.width * sx),
        Math.round(area.height * sy),
      ).data;
    return Array.from(data);
  }, rect);
}

for (const { pointer, file } of [samples.bullets, samples.wordList].flatMap((file) => [
  { file, pointer: "mouse" },
  { file, pointer: "phone gestures" },
])) {
  test(`${pointer} open the marker's item at its start in ${file.file} page ${file.pageIndex + 1}`, async ({
    page,
  }, info) => {
    await editText(page, file);
    const target = page
      .locator(`[data-page][aria-label="Page ${file.pageIndex + 1}"]`)
      .getByRole("button", { name: /^Edit text: .*Count the young trees/ })
      .first();
    await target.scrollIntoViewIfNeeded();
    const box = await bounds(target);
    const start = box.x + TEXT_GAP;
    const point = { x: start + 5, y: box.y + box.height / 2 };
    const clip = { x: Math.floor(start + 3), y: Math.floor(point.y - 3), width: 5, height: 6 };
    const canvas = await rendered(page, file.pageIndex + 1);
    const originalCanvas = await bounds(canvas);
    const before = await page.screenshot({ clip, caret: "hide" });
    const touch = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
    if (touch) await page.touchscreen.tap(point.x, point.y);
    else await page.mouse.click(point.x, point.y);
    const editor = page.getByRole("textbox", { name: /^(Page|Paragraph) text$/ });
    await expect(editor).toBeFocused();
    await page.keyboard.insertText("X");
    await expect(editor).toHaveText(/^XCount the young trees/);
    await expect(page.locator("[data-page-text-editor] [data-block-marker]")).toHaveCount(0);
    // Opening the box may scroll the page by a pixel, which a phone's screen rounds to other rows of its own pixels.
    const scrolled = (await bounds(canvas)).y - originalCanvas.y;
    await page.getByLabel("Document pages").evaluate((view, by) => (view.scrollTop += by), scrolled);
    expect(await bounds(canvas)).toEqual(originalCanvas);
    const after = await page.screenshot({ clip, caret: "hide" });
    const originalInk = await grayInk(page, before);
    const draftInk = await grayInk(page, after);
    if (originalInk.some((pixel, index) => pixel !== draftInk[index])) {
      await info.attach("marker-pixels.txt", {
        body: JSON.stringify({ clip, originalInk, draftInk }),
        contentType: "text/plain",
      });
    }
    expect(originalInk.some((pixel) => pixel < 180)).toBe(true);
    expect(draftInk).toEqual(originalInk);
  });
}

/** @param page The browser. @param png The marker screenshot. @returns Grayscale ink, excluding coloured outlines. */
async function grayInk(page: Page, png: Buffer) {
  return page.evaluate(
    async (url) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, image.width, image.height).data;
      return Array.from({ length: pixels.length / 4 }, (_, index) => {
        const [red, green, blue] = pixels.subarray(index * 4);
        return red === green && green === blue ? red : 255;
      });
    },
    `data:image/png;base64,${png.toString("base64")}`,
  );
}

for (const { file, label, faces } of [
  { file: samples.type3, label: /^Edit text: AAA$/, faces: 0 },
  { file: samples.standard, label: /^Edit text: Courier$/, faces: 0 },
  { file: samples.cid, label: /^Edit text: Tiếng/, faces: 1 },
  { file: samples.trueType, label: /^Edit text: Harbour/, faces: 6 },
]) {
  test(`keeps the original ${file.file} page ${file.pageIndex + 1} ink until the first letter`, async ({
    page,
  }, info) => {
    await editText(page, file);
    const target = page.getByRole("button", { name: label }).first();
    const box = await bounds(target);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    const editor = page.getByRole("textbox", { name: "Page text" });
    await expect(editor).toBeFocused();
    const ink = editor.locator("[data-lexical-text]").first();
    await expect(ink).toHaveCSS("-webkit-text-fill-color", "rgba(0, 0, 0, 0)");
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            [...document.fonts].filter(({ family, status }) => family.startsWith("pdf-face-") && status === "loaded")
              .length,
        ),
      )
      .toBe(faces);
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.insertText("X");
    await expect(editor).toHaveText(/^X/);
    await expect(ink).not.toHaveCSS("-webkit-text-fill-color", "rgba(0, 0, 0, 0)");
    const style = await ink.evaluate((node) => {
      const { fontFamily, fontSize, fontWeight, fontStyle } = getComputedStyle(node);
      return { fontFamily, fontSize, fontWeight, fontStyle };
    });
    await info.attach("first-letter-style.json", { body: JSON.stringify(style), contentType: "application/json" });
  });
}

test("dragging a typed paragraph keeps the untouched line as page pixels under the draft", async ({ page }) => {
  await editText(page, samples.paper);
  const target = page.getByRole("button", { name: /^Edit text: The survey crew/ }).first();
  const box = await bounds(target);
  await page.mouse.click(box.x + box.width / 2, box.y + 8);
  const editor = page.getByRole("textbox", { name: "Paragraph text" });
  await expect(editor).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.insertText("X");
  const grip = page.getByRole("button", { name: "Move text box" });
  await grip.focus();
  await page.keyboard.press("Shift+ArrowRight");
  const draft = page.locator("[data-page-text-editor]");
  await expect(draft.locator("[data-page-picture]").first()).toBeVisible();
  await expect(editor.locator("[data-lexical-text]").first()).toHaveCSS("-webkit-text-fill-color", "rgba(0, 0, 0, 0)");
  await expect(editor.locator("[data-lexical-text]").last()).not.toHaveCSS(
    "-webkit-text-fill-color",
    "rgba(0, 0, 0, 0)",
  );
  await editor.focus();
  // It only stays until the page is painted, so every frame from here on is looked at.
  const retained = page.waitForFunction(() => {
    const inert = '[data-text-paint-preview][aria-hidden="true"][inert]:not(:has([data-text-editor-outline]))';
    return document.querySelector(`${inert} [data-page-picture]`)?.checkVisibility();
  });
  await page.keyboard.press("ControlOrMeta+Enter");
  await retained;
  await expect(page.locator("[data-text-paint-preview]")).toHaveCount(0);
});

for (const how of ["dragged closed", "dragged while open", "typed longer"] as const) {
  test(`a box that is ${how} never shows its frame at the old place again`, async ({ page }) => {
    await editText(page, samples.plain);
    const target = page.getByRole("button", { name: /^Edit text: Tide tables/ });
    const old = await bounds(target);
    if (how !== "dragged closed") {
      await press(target);
      await expect(page.getByRole("textbox", { name: "Page text" })).toBeFocused();
    }
    await page.evaluate(() => {
      const right = () => {
        const frame = document.querySelector('[aria-label^="Edit text: Tide tables"]');
        if (!frame || getComputedStyle(frame).visibility === "hidden") return null;
        return frame.getBoundingClientRect().right;
      };
      const seen: (number | null)[] = [];
      Object.assign(window, { frameEdges: () => seen });
      /** @returns Nothing. */
      const sample = () => {
        seen.push(right());
        requestAnimationFrame(sample);
      };
      sample();
    });
    if (how === "dragged closed") {
      await drag(page, await middle(target), { x: 60, y: 40 });
    } else {
      if (how === "typed longer") await page.keyboard.insertText("wwwwww");
      else await drag(page, await middle(control(page, "Move text box")), { x: 60, y: 40 });
      await page.keyboard.press("ControlOrMeta+Enter");
    }
    await expect(page.getByRole("button", { name: /^Undo/ }).first()).toBeEnabled();
    const moved = old.x + old.width + 20;
    const edges = await page.waitForFunction((moved) => {
      const seen = (window as unknown as { frameEdges(): (number | null)[] }).frameEdges();
      return (seen.at(-1) ?? 0) > moved && seen;
    }, moved);
    const seen = (await edges.jsonValue()) || [];
    // Once it has left its old place, it only comes back where the text now is.
    const left = seen.findIndex((edge) => edge === null || edge > moved);
    expect(seen.slice(left).filter((edge) => edge !== null && edge <= moved)).toEqual([]);
  });
}
