import { samples } from "../packages/core/src/testing/corpus-pages";
import { devices, expect, test, type Locator, type Page } from "playwright/test";
import {
  TEXT_GAP,
  bounds,
  caretInsideWord,
  corpus,
  expectTouchControls,
  openPdf,
  palette,
  rendered,
  singlePage,
} from "./helpers";

/** `embedded` counts the document faces the line is set in. */
const fixtures = [
  { name: "fonts-truetype-subset", sample: samples.trueType, line: /^Edit text: Harbour/, baseline: 152, embedded: 6 },
  { name: "fonts-standard14", sample: samples.standard, line: /^Edit text: Courier$/, baseline: 62, embedded: 0 },
  { name: "fonts-cid-unicode", sample: samples.cid, line: /^Edit text: Tiếng/, baseline: 152, embedded: 1 },
] as const;

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

/** @param page The open PDF. @param zoom The target page zoom. @returns Completion of the zoom commands. */
async function zoomTo(page: Page, zoom: number) {
  const canvas = page.locator("[data-page-canvas]").first();
  for (const step of [0.5, 0.75, 1, 1.25, 1.5, 2].filter((step) => step <= zoom)) {
    await palette(page, ">Zoom in");
    await expect.poll(async () => (await bounds(canvas)).width).toBe(816 * step);
  }
}

for (const { name, sample, line, baseline, embedded } of fixtures) {
  for (const zoom of [0.5, 1]) {
    test(`phone gestures align PDF text in ${name} at ${zoom * 100}%`, async ({ page, browser, baseURL }, info) => {
      expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
      await page.addInitScript(() => {
        const load = FontFace.prototype.load;
        const gate = new Promise<void>((resolve) => {
          window.addEventListener("release-test-fonts", () => resolve(), { once: true });
        });
        /** @returns The face after the test allows document fonts to load. */
        FontFace.prototype.load = async function () {
          if (this.family.startsWith("pdf-face-document-")) await gate;
          return load.call(this);
        };
      });
      await page.goto("/app");
      const path = await singlePage(info, sample);
      await openPdf(page, path);
      await zoomTo(page, zoom);
      await palette(page, ">Edit text");
      const target = page.getByRole("button", { name: line }).first();
      const canvas = await rendered(page);
      const pdf = await pdfInk(target);
      expect(pdf.right).toBeGreaterThan(pdf.left);
      const frame = (await target.boundingBox())!;
      const beforeFrame = await pageFrameBox(target);
      await target.tap({ position: { x: 12, y: frame.height / 2 } });
      const root = page.getByRole("textbox", { name: "Page text" });
      await expect(root).toBeFocused();
      await expectSameFrame(beforeFrame, page.locator("[data-text-editor-outline]"));
      await expect(root.locator("[data-lexical-text]").first()).toBeVisible();
      /**
       * @param draft The measured editor glyph bounds.
       * @returns Signed offsets from the PDF line, in CSS pixels.
       */
      const offset = (draft: Awaited<ReturnType<typeof draftInk>>) => ({
        left: draft.left - pdf.left,
        right: draft.right - pdf.right,
        baseline: draft.baseline - (baseline * zoom * 4) / 3,
      });
      if (embedded) {
        const pending = await draftInk(root);
        console.log(name, zoom, "pending", offset(pending), pending.faces, pending.opacity);
        expect(pending.faces).toEqual([]);
        expect(pending.size).toBeGreaterThanOrEqual(16);
        expect.soft(pending.opacity).toBe("0");
      }
      await page.evaluate(() => window.dispatchEvent(new Event("release-test-fonts")));
      await expect.poll(async () => (await draftInk(root)).opacity).toBe("1");
      if (name === "fonts-standard14" && zoom === 1) {
        await caretInsideWord(root, "Courier", 1);
      }
      const draft = await draftInk(root);
      if (embedded) expect(draft.faces).toHaveLength(embedded);
      const deltas = offset(draft);
      console.log(name, zoom, "ready", deltas, draft.size, draft.family);
      expect(draft.size).toBeGreaterThanOrEqual(16);
      // Focus zoom at reduced page zoom can add sub-pixel rounding to the measured glyph bounds.
      const alignmentTolerance = zoom < 1 ? 1.5 : 1;
      for (const delta of Object.values(deltas)) expect.soft(Math.abs(delta)).toBeLessThanOrEqual(alignmentTolerance);
      await expect(canvas).toBeVisible();

      if (zoom === 1) {
        const desktop = await browser.newPage({ baseURL, viewport: { width: 1280, height: 900 } });
        try {
          await desktop.goto("/app");
          await openPdf(desktop, path);
          await palette(desktop, ">Edit text");
          const desktopTarget = desktop.getByRole("button", { name: line }).first();
          const desktopFrame = (await desktopTarget.boundingBox())!;
          await desktopTarget.click({ position: { x: 12, y: desktopFrame.height / 2 } });
          const desktopRoot = desktop.getByRole("textbox", { name: "Page text" });
          await expect(desktopRoot).toBeFocused();
          await expect.poll(async () => (await draftInk(desktopRoot)).opacity).toBe("1");
          const reference = await draftInk(desktopRoot);
          expect(draft.family).toEqual(reference.family);
          expect(draft.faces).toEqual(reference.faces);
        } finally {
          await desktop.close();
        }
      }
    });
  }
}

test("phone gestures place the caret at 200% page zoom", async ({ page }) => {
  await page.goto("/app");
  await openPdf(page, corpus(samples.standard.file));
  await zoomTo(page, 2);
  await palette(page, ">Edit text");
  const line = page.getByRole("button", { name: "Edit text: Courier", exact: true });
  const frame = await bounds(line);
  await line.tap({ position: { x: 2 + ((frame.width - 4) * 3) / "Courier".length, y: frame.height / 2 } });
  const editor = page.getByRole("textbox", { name: "Page text" });
  await expect(editor).toBeFocused();
  await caretInsideWord(editor, "Courier", 3);
});

test("phone gestures place the caret on a rotated page", async ({ page }) => {
  await page.goto("/app");
  await openPdf(page, corpus(samples.upright.file));
  await palette(page, `:${samples.half.pageIndex + 1}`);
  await rendered(page, samples.half.pageIndex + 1);
  await palette(page, ">Edit text");
  const line = page
    .getByRole("group", { name: `Page ${samples.half.pageIndex + 1}`, exact: true })
    .getByRole("button", { name: "Edit text: Page 3", exact: true });
  await line.tap();
  const editor = page.getByRole("textbox", { name: "Page text" });
  await expect(editor).toBeFocused();
  await caretInsideWord(editor, "Page 3", 3);
});

test("phone gestures scroll when a touch starts on a line and moves past tap slop", async ({ page }, info) => {
  test.skip(info.project.name !== "pixel-7", "Native touch dragging requires Chromium CDP");
  await page.goto("/app");
  await openPdf(page, corpus(samples.standard.file));
  await zoomTo(page, 1);
  await palette(page, ">Edit text");
  const line = page.getByRole("button", { name: "Edit text: Courier-Oblique", exact: true });
  await line.scrollIntoViewIfNeeded();
  const viewport = page.getByLabel("Document pages");
  /** @returns The document's vertical scroll offset. */
  const scrollTop = () => viewport.evaluate((element) => element.scrollTop);
  const before = await scrollTop();
  const box = await bounds(line);
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
    for (const distance of [15, 40, 80, 120]) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: start.x, y: start.y - distance }],
      });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await cdp.detach();
  }
  await expect.poll(scrollTop).toBeGreaterThan(before);
  await expect(page.getByRole("textbox", { name: "Page text" })).toHaveCount(0);
});

test("phone gestures format a selected text range and restore the tool dock", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Playwright native touch dragging requires Chromium CDP");
  await page.setViewportSize(devices["Pixel 7"].viewport);
  await page.goto("/app");
  await openPdf(page, corpus(samples.standard.file));
  await palette(page, ">Edit text");

  const first = page.getByRole("button", { name: "Edit text: Courier", exact: true }).first();
  const last = page.getByRole("button", { name: "Edit text: Courier-Oblique", exact: true }).first();
  await first.scrollIntoViewIfNeeded();
  await last.scrollIntoViewIfNeeded();
  await holdDrag(page, first, last);
  const range = page.getByRole("button", { name: "Selected text range" });
  await expect(range).toHaveCount(1);
  await expect(range).toHaveAttribute("stroke-dasharray", "4 3");

  const strip = page.getByRole("toolbar", { name: "Text formatting" });
  const dock = page.getByRole("toolbar", { name: "Tools", exact: true });
  await expectTouchControls(strip);
  await page.setViewportSize({ width: 320, height: 640 });
  await expectTouchControls(strip);
  await expect(dock).toBeHidden();
  await expect(page.getByRole("textbox", { name: "Page text" })).toBeHidden();

  await strip.getByRole("button", { name: "Bold" }).tap();
  await expect(strip.getByRole("button", { name: "Bold" })).toHaveAttribute("aria-pressed", "true");
  await strip.getByRole("button", { name: "Paragraph options" }).tap();
  const paragraph = page.getByRole("dialog", { name: "Paragraph options" });
  await expectTouchControls(paragraph);
  await expect(paragraph.getByRole("button", { name: "Align centre" })).toBeVisible();
  await expect(paragraph.getByRole("button", { name: "Increase line spacing" })).toBeVisible();
  await expect(paragraph.getByRole("button", { name: "Increase space before" })).toBeVisible();
  await expect(paragraph.getByRole("button", { name: "Increase space after" })).toBeVisible();

  await strip.getByRole("button", { name: "Text colour" }).tap();
  const colour = page.getByRole("dialog", { name: "Text colour" });
  await expectTouchControls(colour);
  await expect(strip).toBeHidden();
  await colour.getByRole("button", { name: "Back to paragraph formatting" }).tap();
  await expect(paragraph).toBeVisible();

  await strip.getByRole("button", { name: "Done" }).tap();
  await expect(range).toHaveCount(0);
  await expect(strip).toBeHidden();
  await expect(dock).toBeVisible();

  const before = await pageFrameBox(first);
  await first.tap();
  await expectSameFrame(before, page.locator("[data-text-editor-outline]"));
});

/** @param fixtures Playwright fixtures. @returns After verifying both phone widths and colour controls. */
async function narrowFormatBar({ page }: { page: Page }) {
  await page.setViewportSize(devices["Pixel 7"].viewport);
  await page.goto("/app");
  await openPdf(page, corpus("text.pdf"));
  await palette(page, ">Add text");
  const paper = (await (await rendered(page, 1)).boundingBox())!;
  await page.touchscreen.tap(paper.x + 120, paper.y + 190);
  const bar = page.getByRole("toolbar", { name: "Text formatting" });
  await expectTouchControls(bar);
  await page.setViewportSize({ width: 320, height: 640 });
  await expectTouchControls(bar);
  const font = await bounds(bar.getByRole("button", { name: /^Font:/ }));
  const bold = await bounds(bar.getByRole("button", { name: "Bold" }));
  expect(bold.y).toBeGreaterThanOrEqual(font.y + font.height);
  await bar.getByRole("button", { name: /^Font:/ }).tap();
  const options = page.getByRole("listbox", { name: "Fonts" }).getByRole("option");
  await expect(options.first()).toBeVisible();
  const names = (await options.allInnerTexts())
    .filter((text) => !text.includes("Document font"))
    .filter((text) => text.split("\n")[0]!.length <= 15)
    .map((text) => text.split("\n")[0]!);
  const longest = names.reduce((a, b) => (b.length > a.length ? b : a), "");
  await options.filter({ hasText: longest }).first().tap();
  const fontButton = bar.getByRole("button", { name: /^Font:/ });
  await expect(fontButton).toHaveAccessibleName(`Font: ${longest}`);
  expect(await fontButton.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await bar.getByRole("button", { name: "Text colour" }).tap();
  await expectTouchControls(page.getByRole("dialog", { name: "Text colour" }));
}

test("phone gestures fit the Add text format bar and colour picker", narrowFormatBar);

/** @param locator The frame. @returns Its page-relative bounding box. */
async function pageFrameBox(locator: Locator) {
  return locator.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const page = node.closest("[data-page]")!.getBoundingClientRect();
    return [box.x - page.x, box.y - page.y, box.width, box.height];
  });
}

/** @param before The idle geometry. @param outline The editor outline. @returns Completion of the comparison. */
async function expectSameFrame(before: number[], outline: Locator) {
  const after = await pageFrameBox(outline);
  after.forEach((value, index) => expect(Math.abs(value - before[index]!)).toBeLessThanOrEqual(0.5));
}

test("phone gestures hold one line, then move and clear a range", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Playwright native touch dragging requires Chromium CDP");
  await page.goto("/app");
  await openPdf(page, corpus(samples.standard.file));
  await palette(page, ">Edit text");
  const lines = ["Courier", "Courier-Bold", "Courier-Oblique"].map((name) =>
    page.getByRole("button", { name: `Edit text: ${name}`, exact: true }).first(),
  );
  const [first, , last] = lines;
  if (!first || !last) throw new Error("Expected three lines");
  const format = page.getByRole("toolbar", { name: "Text formatting" });
  const range = page.getByRole("button", { name: "Selected text range" });
  const status = page.locator('[aria-live="polite"]').filter({ hasText: /line[s]? selected/ });
  await first.scrollIntoViewIfNeeded();
  await holdDrag(page, first, first);
  await expect(status).toHaveText("1 line selected");
  await expect(format).toBeVisible();
  await format.getByRole("button", { name: "Done" }).tap();

  await last.scrollIntoViewIfNeeded();
  await holdDrag(page, first, last);
  await expect(status).toHaveText("3 lines selected");
  const before = await Promise.all(lines.map(pageFrameBox));
  const box = (await range.boundingBox())!;
  const edge = { x: box.x + box.width / 2, y: box.y + box.height };
  await page.touchscreen.tap(edge.x, edge.y);
  await expect(range).toBeVisible();
  await expect(format).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [edge] });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: edge.x + 42, y: edge.y }],
      modifiers: 1,
    });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], modifiers: 1 });
  } finally {
    await cdp.detach();
  }
  await expect
    .poll(async () =>
      (await Promise.all(lines.map(pageFrameBox))).map(([left], i) => Math.round(left! - before[i]![0]!)),
    )
    .toEqual([42, 42, 42]);
  await expect(status).toHaveText("3 lines selected");
  const paper = (await page.locator("[data-page-canvas]").first().boundingBox())!;
  await page.touchscreen.tap(Math.min(paper.x + paper.width - 24, 350), edge.y + 50);
  await expect(range).toHaveCount(0);
  await expect(format).toBeHidden();
  await palette(page, ">Undo");
  await palette(page, ">Edit text");
  await expect.poll(() => Promise.all(lines.map(pageFrameBox))).toEqual(before);
});

/**
 * @param page The open editor.
 * @param first The starting line.
 * @param last The ending line.
 * @returns Completion of the held gesture.
 */
async function holdDrag(page: Page, first: Locator, last: Locator) {
  const a = (await first.boundingBox())!;
  const b = (await last.boundingBox())!;
  const start = { x: a.x + 12, y: a.y + a.height / 2 };
  const middle = { x: start.x, y: (a.y + b.y) / 2 + b.height / 2 };
  const end = { x: b.x + 12, y: b.y + b.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
    await expect(first).toHaveAttribute("aria-pressed", "true");
    if (first !== last) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [middle] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [end] });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await cdp.detach();
  }
}

/**
 * @param target The edit target enclosing the PDF line.
 * @returns Horizontal canvas ink edges relative to the page.
 */
function pdfInk(target: Locator) {
  return target.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    const surface = node.closest("[data-page]")!.querySelector("canvas")!;
    const pageRect = surface.getBoundingClientRect();
    const density = surface.width / pageRect.width;
    const x = Math.max(0, Math.floor((rect.left - pageRect.left) * density));
    const y = Math.max(0, Math.floor((rect.top - pageRect.top) * density));
    const width = Math.ceil(rect.width * density);
    const height = Math.ceil(rect.height * density);
    const pixels = surface.getContext("2d")!.getImageData(x, y, width, height).data;
    let left = width;
    let right = -1;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3]! < 128 || Math.min(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!) > 180) continue;
      const col = (i / 4) % width;
      left = Math.min(col, left);
      right = Math.max(col, right);
    }
    return { left: (x + left) / density, right: (x + right + 1) / density };
  });
}

/**
 * @param root The focused Lexical contenteditable.
 * @returns The draft ink edges and baseline relative to the page, and the current fonts.
 */
function draftInk(root: Locator) {
  return root.evaluate((node) => {
    const surface = node.closest("[data-page]")!.querySelector("canvas")!.getBoundingClientRect();
    const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    /**
     * Draws a piece, since WebKit reports no ink outside a text's advance box.
     * @param text The piece's text. @param font Its CSS font.
     * @returns Its ink edges from its origin.
     */
    const drawnInk = (text: string, font: string) => {
      const [zoom, room] = [4, 200];
      context.font = font;
      const { width } = context.measureText(text);
      context.canvas.width = width * zoom + 2 * room;
      context.canvas.height = 400;
      context.font = font;
      context.setTransform(zoom, 0, 0, zoom, room, 250);
      context.fillText(text, 0, 0);
      const pixels = context.getImageData(0, 0, context.canvas.width, 400);
      const columns = Array.from(pixels.data.keys())
        .filter((at) => at % 4 === 3 && pixels.data[at]! >= 128)
        .map((at) => ((at - 3) / 4) % pixels.width);
      const left = columns.reduce((least, column) => Math.min(least, column), Infinity);
      const right = columns.reduce((most, column) => Math.max(most, column), -Infinity);
      return { left: (left - room) / zoom, right: (right + 1 - room) / zoom, width };
    };
    const pieces = Array.from(node.querySelectorAll<HTMLElement>("[data-lexical-text]"));
    const ink = pieces.map((piece) => {
      const css = getComputedStyle(piece);
      const font = `${css.fontStyle} ${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
      const range = document.createRange();
      range.selectNodeContents(piece);
      const rect = range.getBoundingClientRect();
      const drawn = drawnInk(piece.textContent!, font);
      const scale = rect.width / drawn.width;
      return {
        left: rect.left - surface.left + drawn.left * scale,
        right: rect.left - surface.left + drawn.right * scale,
        family: css.fontFamily,
      };
    });
    const marker = document.createElement("span");
    marker.style.display = "inline-block";
    node.querySelector("p")!.append(marker);
    const baseline = marker.getBoundingClientRect().top - surface.top;
    marker.remove();
    return {
      left: Math.min(...ink.map(({ left }) => left)),
      right: Math.max(...ink.map(({ right }) => right)),
      baseline,
      size: parseFloat(getComputedStyle(node).fontSize),
      family: ink.map(({ family }) => family),
      faces: [...document.fonts]
        .filter(({ family, status }) => status === "loaded" && family.startsWith("pdf-face-document-"))
        .map(({ family }) => family),
      opacity: getComputedStyle(node.closest("[data-page-text-editor]")!.querySelector("[style*=--pdf-text-scale]")!)
        .opacity,
    };
  });
}

test("editor startup preserves glyph widths for embedded TJ gaps", async ({ page }) => {
  await page.goto("/app");
  await openPdf(page, corpus(samples.embedded.file));
  await zoomTo(page, 1);
  await palette(page, `:${samples.embedded.pageIndex + 1}`);
  await rendered(page, samples.embedded.pageIndex + 1);
  await palette(page, ">Edit text");
  const target = page.getByRole("button", { name: "Edit text: Tide tables today", exact: true });
  await target.scrollIntoViewIfNeeded();
  const [, , frameWidth] = await pageFrameBox(target);

  const editor = page.getByRole("textbox", { name: "Page text" });
  await target.tap({ position: { x: 12, y: (await bounds(target)).height / 2 } });
  await expect(editor).toBeFocused();
  await expect.poll(async () => (await draftInk(editor)).opacity).toBe("1");
  const run = editor.locator("[data-lexical-text]");
  await expect(run).toHaveCount(1);
  const original = await run.evaluate((piece) => {
    const css = getComputedStyle(piece);
    const scale = new DOMMatrix(css.transform).a;
    const box = piece.getBoundingClientRect();
    const node = piece.firstChild!;
    const range = document.createRange();
    const starts = Array.from(node.textContent!.matchAll(/\S+/gu), ({ index }) => {
      range.setStart(node, index);
      range.setEnd(node, index + 1);
      return range.getBoundingClientRect().left - box.left;
    });
    const paper = piece.closest("[data-page]")!.querySelector("canvas")!.getBoundingClientRect();
    return { scale, starts: starts.map((x) => x + box.left - paper.left), spacing: parseFloat(css.wordSpacing) };
  });
  expect(original.scale).toBe(1);
  const ink = await draftInk(editor);
  expect(Math.abs(ink.right - ink.left - (frameWidth! - 2 * TEXT_GAP))).toBeLessThanOrEqual(0.5);
  // The fixture uses /W advances of 2061 and 2762 for the first two words, with a TJ gap of 800.
  const pdfStarts = [0, 2861, 6423].map((units) => ((48 + (units * 11) / 1000) * 4) / 3);
  const drift = original.starts.map((x, index) => x - pdfStarts[index]!);
  console.log("Word start drift in CSS px", drift, "largest", Math.max(...drift.map(Math.abs)));
  expect(original.spacing).toBeGreaterThan(0);

  await run.evaluate((piece) => window.getSelection()!.collapse(piece.firstChild!, piece.textContent!.length));
  await page.keyboard.insertText("\u00a0Tide");
  await expect(editor).toHaveText("Tide tables today Tide");
  // The draft now has the blanks the page writer will write: the file's own gap, of which the face draws 250 units.
  const { spacing, size } = await run.evaluate((piece) => {
    const { wordSpacing, fontSize } = getComputedStyle(piece);
    return { spacing: parseFloat(wordSpacing), size: parseFloat(fontSize) };
  });
  expect(spacing).toBeCloseTo(((800 - 250) / 1000) * size, 2);
  const applied = await run.evaluate((piece) => {
    // WebKit rounds the rects of text ranges to whole pixels, but not those of elements.
    const spaced = piece.getBoundingClientRect().width;
    const spacing = piece.style.wordSpacing;
    piece.style.wordSpacing = "0px";
    const natural = piece.getBoundingClientRect().width;
    piece.style.wordSpacing = spacing;
    const inflation = parseFloat(getComputedStyle(piece).fontSize) / ((11 * 4) / 3);
    return (spaced - natural) * inflation;
  });
  expect(applied).toBeCloseTo(spacing * 3, 1);

  await run.evaluate((piece) => {
    const node = piece.firstChild!;
    window.getSelection()!.setBaseAndExtent(node, 0, node, "Tide tables ".length);
  });
  const toolbar = page.getByRole("toolbar", { name: "Text formatting" });
  await toolbar.getByRole("button", { name: /^Font:/ }).tap();
  await page.getByRole("option", { name: "JetBrains Mono", exact: true }).tap();
  await expect(run).toHaveCount(2);
  const replacement = run.first();
  await expect(replacement).toHaveCSS("font-family", /jet-brains-mono/);
  // The page writer keeps the line's gaps in any font; this one draws 600 units of them itself.
  const swapped = await replacement.evaluate((piece) => parseFloat(getComputedStyle(piece).wordSpacing));
  expect(swapped).toBeCloseTo(((800 - 600) / 1000) * size, 2);
  await expect(replacement).toHaveCSS("transform", "none");
  await expect(run.last()).toHaveCSS("word-spacing", `${spacing}px`);
});
