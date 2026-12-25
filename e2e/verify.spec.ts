import { samples } from "../packages/core/src/testing/corpus-pages";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { expect, test, type Page } from "playwright/test";
import {
  bounds,
  corpus,
  download,
  editWord,
  expectTouchControls,
  inspectPdf,
  openPalette,
  openPdf,
  paintTime,
  palette,
  pinch,
  rendered,
  singlePage,
  sign,
  stroke,
} from "./helpers";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    // Exercise the supported download fallback even on browsers with native file pickers.
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined });
    Object.defineProperty(window, "showOpenFilePicker", { value: undefined });
  });
  await page.goto("/app");
  await expect(page).toHaveTitle("TrangPDF");
});

/** @param page Browser tab. @returns First page editable text in reading order. */
async function layer(page: Page) {
  const objects = page.locator('[data-page][aria-label="Page 1"] [aria-label^="Edit text: "]');
  await expect(objects.first()).toBeVisible();
  return objects.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("aria-label")!.slice(11)).join(" "));
}

/** @param text Extracted PDF text. @returns Whitespace-normalized text. */
function compact(text: string) {
  return text.normalize("NFC").replace(/\s+/gu, " ").trim();
}

test("text round trip", async ({ page }, info) => {
  for (const sample of [samples.latex, samples.trueType, samples.cid, samples.standard]) {
    const name = `${sample.file}-${sample.pageIndex + 1}`;
    await test.step(name, async () => {
      await page.goto("/app");
      const source = await singlePage(info, sample);
      await openPdf(page, source);
      await palette(page, ">Edit text");
      const original = compact(await layer(page));
      const extracted = compact(inspectPdf(source).text);
      const word = sample === samples.cid ? "Biển" : "Lighthouse";
      const edit = await editWord(page, word);
      const first = edit.before.match(/\p{L}[\p{L}\p{M}]*/u)![0];
      expect(original).toContain(first);
      expect(extracted).toContain(first);
      const path = info.outputPath(name + "-saved.pdf");
      await download(page, path);
      await page.goto("/app");
      await openPdf(page, path);
      await palette(page, ">Edit text");
      expect(compact(await layer(page))).toBe(original.replace(first, word));
      expect(compact(inspectPdf(path).text)).toBe(extracted.replace(first, word));
    });
  }
});

/** @param page Browser tab. @param name Fixture with pages to append. @returns Once insertion completes. */
async function append(page: Page, name: string) {
  const chooser = page.waitForEvent("filechooser");
  await palette(page, ">Import pages from a file");
  await (await chooser).setFiles(corpus(name));
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Insert \d/ })
    .click();
}

/** @param page Browser tab. @returns Screen bounds of the selected tide line after highlighting it. */
async function highlightTide(page: Page) {
  await palette(page, ">Edit text");
  const text = page.getByRole("button", { name: /Edit text: Tide/ }).first();
  await text.scrollIntoViewIfNeeded();
  const label = await text.locator("xpath=ancestor::*[@data-page]").getAttribute("aria-label");
  const canvas = page.getByRole("group", { name: label!, exact: true }).locator("[data-page-canvas]");
  const original = await bounds(canvas);
  const line = await bounds(text);
  await palette(page, ">Select");
  const current = await bounds(canvas);
  const scale = current.width / original.width;
  const x = current.x + (line.x - original.x) * scale;
  const y = current.y + (line.y - original.y + line.height / 2) * scale;
  await page.mouse.move(x + line.width * scale * 0.15, y);
  await page.mouse.down();
  await page.mouse.move(x + line.width * scale * 0.85, y, { steps: 8 });
  await page.mouse.up();
  await page.getByRole("toolbar", { name: "Selected text" }).getByRole("button", { name: "Highlight" }).click();
  await expect(page.locator('[data-page] [data-annotation][aria-label="Highlight"]')).toHaveCount(1);
  return { x, y: y - (line.height * scale) / 2, width: line.width * scale, height: line.height * scale };
}

test("flatten export in Quick Look and the app", async ({ page }, info) => {
  await openPdf(page, await singlePage(info, samples.fields));
  await page.getByLabel("all_full_name", { exact: true }).fill("Ada Harbour");
  await page.getByLabel("all_contact", { exact: true }).check();
  await sign(page, false);
  await palette(page, ">Select");
  await expect(page.locator('[data-annotation][aria-label="Signature"]')).toHaveCount(1);
  // Form pages contain only widgets. Append a selectable corpus line for the markup operation.
  await append(page, "text.pdf");
  await palette(page, ":2");
  await rendered(page, 2);
  await highlightTide(page);
  await palette(page, ">Export a copy");
  await page.getByLabel("Flatten annotations").check();
  const path = info.outputPath("flat.pdf");
  await download(page, path, () => page.getByRole("button", { name: "Export", exact: true }).click());
  const pdf = inspectPdf(path);
  expect(pdf.annotations).toEqual([]);
  expect(pdf.fields).toEqual([]);
  execFileSync("qlmanage", ["-t", "-s", "800", "-o", dirname(path), path], { timeout: 30_000 });
  await page.goto("/app");
  await openPdf(page, path);
  const png = (await readFile(path + ".png")).toString("base64");
  const inkSamples = await (
    await rendered(page)
  ).evaluate(async (app: HTMLCanvasElement, data) => {
    const image = new Image();
    image.src = "data:image/png;base64," + data;
    await image.decode();
    const quick = document.createElement("canvas");
    quick.width = image.width;
    quick.height = image.height;
    quick.getContext("2d")!.drawImage(image, 0, 0);
    return [quick, app].map((canvas) => {
      const scale = Math.min(canvas.width / 612, canvas.height / 792);
      const left = (canvas.width - 612 * scale) / 2;
      const top = (canvas.height - 792 * scale) / 2;
      return [
        [75, 82, 140, 17],
        [300, 712, 170, 44],
        [77, 161, 6, 6],
      ].map(([x, y, w, h]) => {
        const pixels = canvas
          .getContext("2d")!
          .getImageData(left + x! * scale, top + y! * scale, Math.max(1, w! * scale), Math.max(1, h! * scale)).data;
        let ink = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i + 3]! > 200 && pixels[i]! < 200) ink++;
        }
        return ink;
      });
    });
  }, png);
  for (const areas of inkSamples) for (const ink of areas) expect(ink).toBeGreaterThan(2);
});

test("1000 pages, scroll and zoom", async ({ page }, info) => {
  const firstMs = await openPdf(page, corpus("large-1000-pages.pdf"));
  await (await openPalette(page)).fill(":500");
  const jump = page.getByRole("option", { name: /Go to page 500/ });
  await expect(jump).toBeVisible();
  const start = await page.evaluate(() => performance.now());
  await jump.click();
  const jumpMs = (await paintTime(page, 500)) - start;
  const viewport = page.getByLabel("Document pages");
  await viewport.hover();
  const monitor = await page.evaluateHandle(() => {
    const measures = { maxFrameMs: 0, maxTaskMs: 0, frame: 0 };
    let last = performance.now();
    const frame = (now: number) => {
      measures.maxFrameMs = Math.max(measures.maxFrameMs, now - last);
      last = now;
      measures.frame = requestAnimationFrame(frame);
    };
    measures.frame = requestAnimationFrame(frame);
    const observer = new PerformanceObserver((list) => {
      for (const task of list.getEntries()) measures.maxTaskMs = Math.max(measures.maxTaskMs, task.duration);
    });
    if (PerformanceObserver.supportedEntryTypes.includes("longtask")) observer.observe({ type: "longtask" });
    return { measures, observer, start: last };
  });
  // Mobile WebKit has no Playwright wheel or native swipe API. Model inertial scrolling over animation frames.
  if (info.project.name === "webkit-iphone") {
    await viewport.evaluate(async (el) => {
      const start = el.scrollTop;
      const distance = el.scrollHeight - el.clientHeight - start;
      const begin = performance.now();
      let progress = 0;
      while (progress < 1) {
        const now = await new Promise<number>((resolve) => requestAnimationFrame(resolve));
        progress = Math.min(1, (now - begin) / 900);
        el.scrollTop = start + distance * (1 - (1 - progress) ** 3);
      }
    });
  } else {
    const delta = await viewport.evaluate((el) => Math.ceil((el.scrollHeight - el.scrollTop) / 12));
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, delta);
      await page.evaluate(() => new Promise(requestAnimationFrame));
    }
  }
  await rendered(page, 1000);
  const timing = await monitor.evaluate(async ({ measures, observer, start }) => {
    await new Promise(requestAnimationFrame);
    cancelAnimationFrame(measures.frame);
    for (const task of observer.takeRecords()) measures.maxTaskMs = Math.max(measures.maxTaskMs, task.duration);
    observer.disconnect();
    const perf = performance as Performance & { memory?: { usedJSHeapSize: number } };
    return {
      scrollMs: performance.now() - start,
      maxFrameMs: measures.maxFrameMs,
      maxTaskMs: measures.maxTaskMs,
      heapBytes: perf.memory?.usedJSHeapSize ?? null,
    };
  });
  const result = { firstMs, jumpMs, ...timing };
  const path = "e2e/results/perf.json";
  await mkdir(dirname(path), { recursive: true });
  const prior = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return "{}";
  });
  await writeFile(path, JSON.stringify({ ...JSON.parse(prior), [info.project.name]: result }, null, 2));
  const paper = page.locator('[data-page][aria-label="Page 1000"]');
  const width = (await bounds(paper)).width;
  if (info.project.name === "webkit-iphone") await palette(page, ">Zoom in");
  else await pinch(page, false);
  await expect.poll(async () => (await bounds(paper)).width).toBeGreaterThan(width);
  if (info.project.name === "webkit-iphone") await palette(page, ">Fit width");
  else await pinch(page, false, true);
  await expect.poll(async () => Math.abs((await bounds(paper)).width - width)).toBeLessThan(3);
  expect.soft(firstMs).toBeLessThanOrEqual(3000);
  expect.soft(jumpMs).toBeLessThanOrEqual(2000);
  expect.soft(Math.max(timing.maxFrameMs, timing.maxTaskMs)).toBeLessThanOrEqual(500);
});

test("phone gestures, markup menu, page menu and tap-to-sign", async ({ page }, info) => {
  await openPdf(page, corpus("three-pages.pdf"));
  const paper = await rendered(page);
  const toolbar = page.getByRole("toolbar", { name: "Tools" });
  const header = page.locator("header").filter({ visible: true }).first();
  const heights = [(await bounds(header)).height, (await bounds(toolbar)).height];
  const width = (await bounds(paper)).width;
  await pinch(page, info.project.name === "webkit-iphone");
  await expect.poll(async () => (await bounds(paper)).width).toBeGreaterThan(width);
  expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1);
  expect([(await bounds(header)).height, (await bounds(toolbar)).height]).toEqual(heights);
  await palette(page, ">Fit page");
  await palette(page, ">Draw");
  const drawKey = toolbar.getByRole("button", { name: /^Draw/ });
  await expect(drawKey).toHaveAttribute("aria-pressed", "true");
  const markupKey = toolbar.getByRole("button", { name: /^Markup/ });
  await markupKey.tap();
  await expect(markupKey).toHaveAttribute("aria-pressed", "true");
  const popover = page.getByRole("menu", { name: "Markup" });
  await expect(popover).toBeVisible();
  await expect(toolbar.getByRole("slider", { name: "Opacity" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(popover).toBeHidden();
  await palette(page, ">Organize pages");
  const tile = page.locator("[data-page-tile]").first();
  const touch = await tile.evaluateHandle((target) => {
    const box = target.getBoundingClientRect();
    const point = { identifier: 1, target, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
    const legacy = document as Document & { createTouch?: (...args: unknown[]) => Touch };
    return legacy.createTouch
      ? legacy.createTouch(window, target, 1, point.clientX, point.clientY, point.clientX, point.clientY)
      : new Touch(point);
  });
  await tile.dispatchEvent("touchstart", { touches: [touch], targetTouches: [touch], changedTouches: [touch] });
  await expect(page.getByLabel("Actions for page 1")).toBeVisible();
  await tile.dispatchEvent("touchend", { touches: [], targetTouches: [], changedTouches: [touch] });
  await page.keyboard.press("Escape");
  await palette(page, ">Back to reading");
  await sign(page, true);
  await palette(page, ">Select");
  await expect(page.locator('[data-annotation][aria-label="Signature"]')).toHaveCount(1);
});

/** @param fixtures Playwright fixtures. @returns After checking the first-use menu and dismissal. */
async function firstTapMenu({ page }: { page: Page }) {
  await openPdf(page, corpus("three-pages.pdf"));
  await rendered(page);
  const toolbar = page.getByRole("toolbar", { name: "Tools" });
  const markup = toolbar.getByRole("button", { name: /^Markup/ });
  await expect(markup).toHaveAttribute("aria-pressed", "false");
  await markup.tap();

  const menu = toolbar.getByRole("menu", { name: "Markup" });
  const opacity = toolbar.getByRole("slider", { name: "Opacity" });
  const highlight = menu.getByRole("menuitemradio", { name: "Highlight" });
  await expect(markup).toHaveAttribute("aria-pressed", "true");
  await expect(highlight).toHaveAttribute("aria-checked", "true");
  await expect(opacity).toBeVisible();
  /** @returns The top of the options slider in viewport pixels. */
  async function optionsTop() {
    return (await bounds(opacity)).y;
  }
  await expect.poll(optionsTop).toBeLessThan((await bounds(menu)).y);
  await expect(highlight).toHaveCSS("min-height", "44px");
  const underline = menu.getByRole("menuitemradio", { name: "Underline" });
  await expect(highlight).toHaveCSS("animation-duration", "0.42s");
  await expect(underline).toHaveCSS("animation-delay", "0.07s");
  const markupCard = toolbar.locator("[data-phone-menu]");
  await expectTouchControls(markupCard);
  await page.setViewportSize({ width: 320, height: 640 });
  await expectTouchControls(markupCard);
  await expect(markupCard).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(highlight).toBeFocused();
  await markupCard.focus();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitemradio").last()).toBeFocused();
  await expect(menu.locator('[tabindex="0"]')).toHaveCount(1);

  await markup.tap();
  await expect(menu).toBeHidden();
  await markup.tap();
  await underline.hover();
  await page.mouse.down();
  await expect(underline).toHaveCSS("transition-delay", "0s");
  await page.mouse.up();
  await expect(menu).toBeHidden();
  await expect(markup).toHaveAccessibleName(/^Markup: Underline/);

  await toolbar.getByRole("button", { name: "More tools" }).tap();
  const more = toolbar.getByRole("menu", { name: "More tools" });
  await expect(more).toBeVisible();
  await page.locator("[data-phone-menu-scrim]").tap({ position: { x: 12, y: 32 } });
  await expect(more).toBeHidden();

  const documentKey = page.getByRole("button", { name: "Document menu" });
  const documentMenu = page.getByRole("menu", { name: "Document menu" });
  await documentKey.tap();
  await expect(documentMenu).toBeVisible();
  await toolbar.getByRole("button", { name: "More tools" }).tap();
  await expect(more).toBeVisible();
  await expect(documentMenu).toBeHidden();
  await markup.tap();
  await expect(menu).toBeVisible();
  await expect(more).toBeHidden();
  await documentKey.tap();
  await expect(documentMenu).toBeVisible();
  await expect(menu).toBeHidden();
  await documentKey.tap();
  await expect(documentMenu).toBeHidden();
  await documentKey.tap();
  await page.keyboard.press("Escape");
  await expect(documentMenu).toBeHidden();
  await expect(documentKey).toBeFocused();

  await markup.tap();
  await documentKey.focus();
  await expect(menu).toBeHidden();
  await expect(documentKey).toBeFocused();
}

test("phone gestures on a fresh load open Markup and its options in one tap", firstTapMenu);

/** @param fixtures Playwright fixtures. @returns After verifying document dismissal and menu reachability. */
async function documentMenuDismissal({ page }: { page: Page }) {
  await page.setViewportSize({ width: 375, height: 667 });
  await openPdf(page, corpus("three-pages.pdf"));
  await palette(page, ">Fit page");
  await palette(page, ">Draw");
  const paper = await rendered(page);
  const box = await bounds(paper);
  const documentKey = page.getByRole("button", { name: "Document menu" });
  const menu = page.getByRole("menu", { name: "Document menu" });
  const card = page.locator("[data-phone-menu]");
  const annotations = page.locator("[data-annotation]");
  const before = await annotations.count();
  const pageSurface = page.getByRole("group", { name: "Page 1", exact: true });
  await pageSurface.evaluate(
    /** @param node The page that must not receive the dismissing tap. @returns Nothing. */ (node) => {
      node.addEventListener(
        "pointerdown",
        /** @returns Nothing. */ () => node.setAttribute("data-received-pointer", ""),
        { capture: true, once: true },
      );
    },
  );
  await documentKey.tap();
  await expect(menu).toBeVisible();
  await page.touchscreen.tap(box.x + box.width * 0.25, box.y + box.height * 0.65);
  await expect(menu).toBeHidden();
  await expect(pageSurface).not.toHaveAttribute("data-received-pointer", "");
  await expect(documentKey).toBeFocused();
  await palette(page, ">Select");
  await expect(annotations).toHaveCount(before);

  await documentKey.tap();
  await expectTouchControls(card);
  for (const row of await menu.locator("[data-phone-menu-row]").all()) {
    await row.evaluate(
      /** @param node The command to reveal. @returns Nothing. */
      (node) => node.scrollIntoView({ block: "center" }),
    );
    await expect(row).toBeInViewport({ ratio: 1 });
  }
  await menu.getByRole("menuitem", { name: "Settings" }).tap();
  await expect(menu.getByRole("menuitemradio", { name: "System" })).toHaveAttribute("aria-checked", "true");
  const last = menu.getByRole("menuitem", { name: "Close file" });
  await expect(last).toHaveCSS("animation-delay", "0.35s");
  await card.evaluate(
    /** @param node The document menu card. @returns Nothing. */ (node) => {
      node.scrollTop = node.scrollHeight;
    },
  );
  await expect(last).toBeInViewport();
  const bottom = (await bounds(last)).y + (await bounds(last)).height;
  const cardBox = await bounds(card);
  expect(bottom).toBeLessThanOrEqual(cardBox.y + cardBox.height);
  await page.keyboard.press("Escape");
  await expect(documentKey).toBeFocused();

  await documentKey.tap();
  await menu.getByRole("menuitemradio", { name: "Pages" }).tap();
  await expect(menu).toBeHidden();
  await expect(documentKey).toBeFocused();

  await documentKey.tap();
  await page.getByRole("button", { name: /Switch file/ }).tap();
  await expect(menu).toBeHidden();
  await expect(page.getByRole("dialog")).toBeVisible();
}

test("phone gestures dismiss the document menu over the page and keep its last row reachable", documentMenuDismissal);

/** @param fixtures Playwright fixtures. @returns After checking the narrow tool cards. */
async function narrowToolMenus({ page }: { page: Page }) {
  await page.setViewportSize({ width: 320, height: 640 });
  await openPdf(page, corpus("three-pages.pdf"));
  await palette(page, ">Fit page");
  const paper = await rendered(page);
  const { x, y, width, height } = await bounds(paper);
  const line = { x: x + width * 0.2, y: y + height * 0.4, width: width * 0.4, height: 12 };
  await stroke(page, "Draw", line);
  await palette(page, ">Select");
  await page.getByRole("button", { name: "Drawing", exact: true }).tap();

  const toolbar = page.getByRole("toolbar", { name: "Tools" });
  await toolbar.getByRole("button", { name: /^Select/ }).tap();
  const card = toolbar.locator("[data-phone-menu]");
  await expect(toolbar.getByRole("dialog", { name: "Properties" })).toBeVisible();
  await expect(card.getByRole("slider", { name: "Line width" })).toBeVisible();
  await expectTouchControls(card);
  await page.keyboard.press("Escape");

  await toolbar.getByRole("button", { name: "More tools" }).tap();
  await toolbar.getByRole("menuitemradio", { name: "Shapes" }).tap();
  await toolbar.getByRole("button", { name: /^Shapes:/ }).tap();
  await expect(card.getByRole("slider", { name: "Line width" })).toBeVisible();
  await expectTouchControls(card);
  await expect(card.getByRole("menuitemradio", { name: "Ellipse" })).toBeVisible();
  await page.keyboard.press("Escape");

  await toolbar.getByRole("button", { name: /^Draw/ }).tap();
  await expect(card.getByRole("slider", { name: "Line width" })).toBeVisible();
  await expectTouchControls(card);
}

test("phone gestures fit Select properties and Shapes options at 320 px", narrowToolMenus);

interface PageState {
  size: number[];
  rotation: number;
  text: string;
  annotations: string[][];
  colours: string[];
}

/** @param path Saved PDF. @returns Semantic state of each page in document order. */
function historyState(path: string): PageState[] {
  const script = `
import json,sys
from pypdf import PdfReader
def state(p):
    stack, colour, colours = [], ['0'], []
    def operation(op, args, cm, tm):
        nonlocal colour
        if op == b'q': stack.append(colour)
        if op == b'Q' and stack: colour=stack.pop()
        if op in (b'rg',b'g',b'k',b'sc',b'scn') and all(not hasattr(x,'startswith') or x.replace('.','',1).lstrip('-').isdigit() for x in map(str,args)): colour=[str(float(x)) for x in args]
        if op in (b'TJ',b'Tj'): colours.append(','.join(colour))
    text=p.extract_text(visitor_operand_before=operation)
    annots=[ref.get_object() for ref in p.get('/Annots',[])]
    return dict(text=' '.join(text.split()),size=list(map(float,p.mediabox)),rotation=p.rotation,
        colours=sorted(set(c for c in colours if any(float(x) for x in c.split(',')))),
        annotations=sorted([[str(a.get(k,'')) for k in ('/Subtype','/Contents','/RC')] for a in annots]))
print(json.dumps([state(p) for p in PdfReader(sys.argv[1]).pages]))
`;
  return JSON.parse(execFileSync("python3", ["-c", script, path], { encoding: "utf8" }));
}

test("mixed undo, redo and saved state", async ({ page }, info) => {
  await openPdf(page, corpus("text.pdf"));
  await append(page, "three-pages.pdf");
  await palette(page, ":1");
  await rendered(page);
  let serial = 0;
  /** @returns Semantic snapshot from a fresh download. */
  async function snapshot() {
    const path = info.outputPath(`history-${serial++}.pdf`);
    await download(page, path);
    return historyState(path);
  }
  const states = [await snapshot()];
  expect(states[0]).toHaveLength(4);
  const line = await highlightTide(page);
  states.push(await snapshot());
  expect(states.at(-1)![0]!.annotations.flat()).toContain("/Highlight");
  await palette(page, ">Note");
  await page.mouse.click(line.x + 30, line.y + 100);
  states.push(await snapshot());
  expect(states.at(-1)![0]!.annotations.flat()).toContain("/Text");
  const author = page.getByRole("textbox", { name: "Your name" });
  const comment = page.getByRole("textbox", { name: "Add a comment" });
  await comment.click();
  await comment.press("ControlOrMeta+b");
  await page.keyboard.insertText("Reviewed");
  await page.getByLabel("Send", { exact: true }).click();
  await author.fill("Reviewer");
  await author.press("Enter");
  states.push(await snapshot());
  expect(states.at(-1)![0]!.annotations.flat()).toContain("/Text");
  expect(states.at(-1)![0]!.annotations.flat().join(" ")).toContain("<b>Reviewed</b>");
  const edit = await editWord(page, "Harbour");
  states.push(await snapshot());
  expect(states.at(-1)![0]!.text).toContain(compact(edit.after));
  await palette(page, ">Organize pages");
  await page.getByRole("option", { name: "Page 2", exact: true }).click({ button: "right" });
  await page.getByRole("button", { name: "Move to…" }).click();
  await page.getByLabel("Later").click();
  await page.getByLabel("Later").click();
  await page.getByRole("button", { name: "Move page 2" }).click();
  await palette(page, ">Back to reading");
  await palette(page, ":1");
  states.push(await snapshot());
  const previous = states.at(-2)!;
  expect(states.at(-1)).toEqual([previous[0], previous[2], previous[1], previous[3]]);
  await stroke(page, "Draw", { ...line, y: line.y + 130 });
  states.push(await snapshot());
  expect(states.at(-1)![0]!.annotations.flat()).toContain("/Ink");
  await palette(page, ">Edit text");
  await page
    .getByRole("button", { name: /^Edit text: Harbour/ })
    .first()
    .click();
  const editor = page.getByLabel("Page text", { exact: true });
  await editor.press("ControlOrMeta+a");
  await page
    .getByRole("button", { name: /^Text colour/ })
    .filter({ visible: true })
    .first()
    .click();
  await page.getByRole("button", { name: "Blue", exact: true }).filter({ visible: true }).last().click();
  await page.keyboard.press("Escape");
  await editor.press("Enter");
  await expect(editor).toBeHidden();
  // The colour edit is written by the worker after the editor closes; save once it has landed.
  const before = states.at(-1)![0]!.colours;
  let coloured = states.at(-1)!;
  await expect
    .poll(async () => {
      coloured = await snapshot();
      return coloured[0]!.colours;
    })
    .not.toEqual(before);
  states.push(coloured);
  for (const state of states.slice(0, -1).reverse()) {
    await palette(page, ">Undo");
    expect(await snapshot()).toEqual(state);
  }
  for (const state of states.slice(1)) {
    await palette(page, ">Redo");
    expect(await snapshot()).toEqual(state);
  }
  const path = info.outputPath("mixed-final.pdf");
  await download(page, path);
  await page.goto("/app");
  await openPdf(page, path);
  await palette(page, ">Edit text");
  expect(compact(await layer(page))).toContain(compact(edit.after));
  expect(await snapshot()).toEqual(states.at(-1));
});
