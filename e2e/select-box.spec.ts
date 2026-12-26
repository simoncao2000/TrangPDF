import { expect, test, type Page } from "playwright/test";
import { samples } from "../packages/core/src/testing/corpus-pages";
import { bounds, corpus, openPdf, palette } from "./helpers";

const names = ["Courier", "Courier-Bold", "Courier-Oblique"];

/** @param page The editor. @param name The line's text. @returns The line's frame. */
const frame = (page: Page, name: string) => page.getByRole("button", { name: `Edit text: ${name}`, exact: true });

/** @param page The editor. @returns The frame around everything the box picked. */
const rangeOf = (page: Page) => page.getByRole("button", { name: "Selected text range" });

/** @param page The editor. @returns The left edge of each line's frame in client pixels. */
const leftEdges = (page: Page) =>
  Promise.all(names.map((name) => frame(page, name).evaluate((node) => node.getBoundingClientRect().x)));

/**
 * Opens the sample and measures its first lines with Edit text, then goes back to Select.
 * @param page The editor.
 * @returns The lines' boxes in client pixels.
 */
async function openWithSelect(page: Page) {
  await page.goto("/app");
  await openPdf(page, corpus(samples.standard.file));
  await palette(page, ">Edit text");
  await frame(page, names[2]!).scrollIntoViewIfNeeded();
  const boxes = await Promise.all(names.map((name) => bounds(frame(page, name))));
  await palette(page, ">Select");
  await expect(frame(page, names[0]!)).toHaveCount(0);
  return boxes;
}

/**
 * Draws a box from the paper left of the first line to inside the third.
 * @param page The editor.
 * @param boxes The lines' boxes.
 * @param steps How many moves the drag makes.
 * @returns Nothing.
 */
async function drawBox(page: Page, boxes: Awaited<ReturnType<typeof openWithSelect>>, steps = 8) {
  const [first, , third] = boxes;
  await page.mouse.move(first!.x - 20, first!.y - 6);
  await page.mouse.down();
  await page.mouse.move(third!.x + 20, third!.y + third!.height / 2, { steps });
}

test("a Select drag from empty paper picks the text it touches, which moves and undoes as one", async ({ page }) => {
  const boxes = await openWithSelect(page);
  await drawBox(page, boxes);
  for (const name of names) await expect(frame(page, name)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-text-line]")).toHaveCount(3);
  await expect(page.locator("[data-text-selection]")).toHaveCount(0);
  await page.mouse.up();
  const range = rangeOf(page);
  await expect(range).toHaveCount(1);
  await expect(page.getByRole("toolbar", { name: "Text formatting" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Paragraph" })).toBeVisible();

  const before = await leftEdges(page);
  const box = await bounds(range);
  const grip = { x: Math.round(box.x + box.width / 2), y: box.y + box.height };
  await page.keyboard.down("Alt");
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x + 32, grip.y, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  /** @returns How far each line moved across, in whole pixels. */
  const moved = async () => (await leftEdges(page)).map((x, index) => Math.round(x - before[index]!));
  await expect.poll(moved).toEqual([32, 32, 32]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(moved).toEqual([0, 0, 0]);

  await page.keyboard.press("Escape");
  await expect(range).toHaveCount(0);
  await expect(page.locator("[data-text-line]")).toHaveCount(0);
});

test("a quick Select box still picks its text, one line included, and a click on paper lets go", async ({ page }) => {
  const boxes = await openWithSelect(page);
  await drawBox(page, boxes, 1);
  await page.mouse.up();
  await expect(rangeOf(page)).toHaveCount(1);
  await expect(page.locator("[data-text-line]")).toHaveCount(3);

  const [first] = boxes;
  await page.mouse.click(first!.x - 20, first!.y - 6);
  await expect(page.locator("[data-text-line]")).toHaveCount(0);
  await expect(page.getByRole("toolbar", { name: "Text formatting" })).toHaveCount(0);

  await page.mouse.move(first!.x - 20, first!.y + first!.height / 2);
  await page.mouse.down();
  await page.mouse.move(first!.x + 10, first!.y + first!.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator("[data-text-line]")).toHaveCount(1);
  await expect(rangeOf(page)).toHaveCount(1);

  await page.mouse.click(first!.x + first!.width / 2, first!.y + first!.height / 2);
  await expect(page.getByRole("textbox", { name: "Page text" })).toBeFocused();
});

test("a Select drag that starts on text still selects words", async ({ page }) => {
  const [first, , third] = await openWithSelect(page);
  await page.mouse.move(first!.x + 10, first!.y + first!.height / 2);
  await page.mouse.down();
  await page.mouse.move(third!.x + 30, third!.y + third!.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole("toolbar", { name: "Selected text" })).toBeVisible();
  await expect(rangeOf(page)).toHaveCount(0);
  await expect(page.locator("[data-text-line]")).toHaveCount(0);
});

test("a Select box let go before the page answers picks its text, and a jitter picks nothing", async ({ page }) => {
  await page.addInitScript(() => {
    const NativeWorker = Worker;
    window.Worker = class SlowTextWorker extends NativeWorker {
      /** @param message The engine request. @param transfer Its buffers. @returns Nothing. */
      override postMessage(message: { method?: string }, transfer: Transferable[]) {
        const slow = message.method === "getTextObjectAt" || message.method === "getTextObjects";
        setTimeout(() => super.postMessage(message, transfer), slow ? 500 : 0);
      }
    };
  });
  const boxes = await openWithSelect(page);
  await drawBox(page, boxes);
  await page.mouse.up();
  await expect(page.locator("[data-text-line]")).toHaveCount(0);
  await expect(rangeOf(page)).toHaveCount(1);
  await expect(page.locator("[data-text-line]")).toHaveCount(3);

  await page.keyboard.press("Escape");
  await expect(rangeOf(page)).toHaveCount(0);
  const [first] = boxes;
  const y = first!.y + first!.height / 2;
  await page.mouse.move(first!.x - 2, y);
  await page.mouse.down();
  await page.mouse.move(first!.x + 3, y);
  await page.mouse.up();
  await page.waitForTimeout(1500);
  await expect(page.locator("[data-text-line]")).toHaveCount(0);
});

test("text picked in Edit text after a Select box does not stay picked in Select", async ({ page }) => {
  const boxes = await openWithSelect(page);
  await drawBox(page, boxes);
  await page.mouse.up();
  await expect(rangeOf(page)).toHaveCount(1);
  await palette(page, ">Edit text");
  await expect(rangeOf(page)).toHaveCount(1);
  await expect(frame(page, names[0]!)).toHaveAttribute("aria-pressed", "true");
  await palette(page, ">Select");
  await expect(page.locator("[data-text-line]")).toHaveCount(0);
  await expect(page.getByRole("toolbar", { name: "Text formatting" })).toHaveCount(0);
});

test("Escape lets go of a Select box and keeps the focus on the page's text", async ({ page }) => {
  const boxes = await openWithSelect(page);
  await drawBox(page, boxes);
  await page.mouse.up();
  const range = rangeOf(page);
  await range.focus();
  await expect(range).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(range).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Page text layer" }).first()).toBeFocused();
});

test("a press on another page lets go of a Select box", async ({ page }) => {
  const boxes = await openWithSelect(page);
  await drawBox(page, boxes);
  await page.mouse.up();
  await expect(rangeOf(page)).toHaveCount(1);
  const next = page.getByRole("group", { name: "Page 2", exact: true });
  await next.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await expect(rangeOf(page)).toHaveCount(1);
  const paper = await bounds(next);
  await page.mouse.click(paper.x + paper.width - 8, Math.max(paper.y, 200) + 8);
  await expect(rangeOf(page)).toHaveCount(0);
  await expect(page.getByRole("toolbar", { name: "Text formatting" })).toHaveCount(0);
});

test("the pointer looks like the Select tool's icon, and like a text cursor in Edit text", async ({ page }) => {
  const boxes = await openWithSelect(page);
  const [first] = boxes;
  const onText = { x: first!.x + first!.width / 2, y: first!.y + first!.height / 2 };
  const onPaper = { x: first!.x - 20, y: first!.y - 6 };
  /** @param at A place on the page. @returns The pointer there. */
  const pointer = (at: { x: number; y: number }) =>
    page.evaluate(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)!).cursor, at);
  const arrow = /^url\("data:image\/svg\+xml.*\) 3 3, default$/;
  expect(await pointer(onPaper)).toMatch(arrow);
  expect(await pointer(onText)).toMatch(arrow);
  await drawBox(page, boxes);
  await page.mouse.up();
  await expect(rangeOf(page)).toHaveCount(1);
  expect(await pointer(onText)).toMatch(arrow);
  await palette(page, ">Edit text");
  expect(await pointer(onText)).toBe("text");
  expect(await pointer(onPaper)).toBe("text");
});
