import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { expect, test, type Locator, type Page, type TestInfo } from "playwright/test";
import { TEXT_GAP, bounds, corpus, download, openPdf, palette, rendered } from "./helpers";
import { onPaper } from "./text-frames";

/** The letter page of the text block sample. */
const LETTER = 4;
const VOLUNTEERS = /^Edit text: Volunteers kept/;
const CAPTION = /^Edit text: Figure 1\. The lower shelf/;

/**
 * @param info The test's artifact directory.
 * @returns A one-page PDF: a letter with paragraphs, a caption and single lines.
 */
async function letter(info: TestInfo): Promise<string> {
  await mkdir(info.outputDir, { recursive: true });
  const path = info.outputPath("letter.pdf");
  const script = [
    "import sys",
    "from pypdf import PdfReader, PdfWriter",
    "pdf = PdfWriter()",
    "pdf.add_page(PdfReader(sys.argv[1]).pages[int(sys.argv[3])])",
    "pdf.write(sys.argv[2])",
  ].join("\n");
  execFileSync("python3", ["-c", script, corpus("text-blocks.pdf"), path, String(LETTER)]);
  return path;
}

/** @param page Browser tab. @param path PDF to open. @returns When its text can be edited. */
async function openForEditing(page: Page, path: string) {
  await page.addInitScript(() => Object.defineProperty(window, "showSaveFilePicker", { value: undefined }));
  await page.goto("/app");
  await openPdf(page, path);
  await rendered(page);
  await palette(page, ">Edit text");
}

/** @param page Browser tab. @param name The frame's name. @returns The first text frame with it. */
const frameOf = (page: Page, name: RegExp) => page.getByRole("button", { name }).first();

/** @param page Browser tab. @returns The open paragraph's text. */
const editorOf = (page: Page) => page.getByRole("textbox", { name: "Paragraph text" });

/**
 * Opens a text frame with the caret near the start of its first line.
 * @param page Browser tab.
 * @param frame The text frame.
 * @returns The open editor.
 */
async function openFrame(page: Page, frame: Locator) {
  await frame.scrollIntoViewIfNeeded();
  const box = await bounds(frame);
  const at = { x: box.x + 24, y: box.y + 9 };
  if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) await page.touchscreen.tap(at.x, at.y);
  else await page.mouse.click(at.x, at.y);
  await expect(editorOf(page)).toBeFocused();
  return editorOf(page);
}

/** @param editor The open editor. @param offset A place in its first text. @returns After the caret moved. */
function caretAt(editor: Locator, offset: number) {
  return editor.evaluate((root, at) => {
    const text = root.querySelector("[data-lexical-text]")!.firstChild!;
    window.getSelection()!.collapse(text, at);
  }, offset);
}

/** @param page Browser tab. @returns When the draft is on the page. */
async function commit(page: Page) {
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(editorOf(page)).toHaveCount(0);
}

/**
 * @param page Browser tab, used to decode the images.
 * @param before A screenshot.
 * @param after Another of the same size.
 * @returns The largest difference of any colour channel of any pixel.
 */
function largestDifference(page: Page, before: Buffer, after: Buffer): Promise<number> {
  return page.evaluate(
    async (images) => {
      const [a, b] = await Promise.all(
        images.map(async (image) => {
          const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${image}`)).blob());
          const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
          context.drawImage(bitmap, 0, 0);
          return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
        }),
      );
      return a!.reduce((most, value, index) => Math.max(most, Math.abs(value - b![index]!)), 0);
    },
    [before.toString("base64"), after.toString("base64")],
  );
}

// The project settings run the "phone gestures" half on the phones and the rest on the desktop.
for (const where of ["desktop", "phone gestures"]) {
  test(`${where}: opening a paragraph changes none of its pixels`, async ({ page }, info) => {
    await openForEditing(page, await letter(info));
    const frame = frameOf(page, VOLUNTEERS);
    await frame.scrollIntoViewIfNeeded();
    const box = await bounds(frame);
    // Past the frame and the inner half of the square on its left side.
    const inset = TEXT_GAP + 2;
    const clip = {
      x: Math.ceil(box.x + inset),
      y: Math.ceil(box.y + inset),
      width: Math.floor(Math.min(box.width, 300) - 2 * inset),
      height: Math.floor(box.height - 2 * inset),
    };
    await page.mouse.move(2, 2);
    const before = await page.screenshot({ clip });
    await openFrame(page, frame);
    await expect(page.getByRole("toolbar", { name: "Text formatting" })).toBeVisible();
    // The controls above cast a faint shadow, which is all that may differ.
    await expect.poll(async () => largestDifference(page, before, await page.screenshot({ clip }))).toBeLessThan(16);
  });

  test(`${where}: a larger size spreads the lines, which stay as they were typed`, async ({ page }, info) => {
    await openForEditing(page, await letter(info));
    const home = await bounds(frameOf(page, VOLUNTEERS));
    await openFrame(page, frameOf(page, VOLUNTEERS));
    await page.keyboard.press("ControlOrMeta+a");
    const size = page.getByRole("toolbar", { name: "Text formatting" }).getByRole("textbox", { name: "Font size" });
    await size.focus();
    await size.fill("22");
    await size.press("Enter");
    const outline = page.locator("[data-text-editor-outline]");
    await expect.poll(async () => (await bounds(outline)).height).toBeGreaterThan(home.height * 2.5);
    const open = await onPaper(outline);
    await editorOf(page).focus();
    await commit(page);
    const height = async () => (await frameOf(page, VOLUNTEERS).boundingBox())?.height ?? 0;
    await expect.poll(height).toBeGreaterThan(home.height * 2);
    const closed = await onPaper(frameOf(page, VOLUNTEERS));
    expect(Math.abs(closed.height - open.height)).toBeLessThan(3);
    expect(Math.abs(closed.y - open.y)).toBeLessThan(3);
  });

  test(`${where}: an empty line between paragraphs is still there after closing`, async ({ page }, info) => {
    await openForEditing(page, await letter(info));
    await openFrame(page, frameOf(page, VOLUNTEERS));
    await editorOf(page).press("ControlOrMeta+a");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.type("After an empty line");
    const typed = await bounds(editorOf(page).locator("p").nth(2));
    await commit(page);
    const closed = await bounds(frameOf(page, /^Edit text: After an empty line/));
    expect(Math.abs(closed.y + closed.height / 2 - (typed.y + typed.height / 2))).toBeLessThan(3);
  });

  test(`${where}: a paragraph rewraps as one, undoes in one step and stays one after saving`, async ({
    page,
  }, info) => {
    await openForEditing(page, await letter(info));
    const frame = frameOf(page, VOLUNTEERS);
    const original = await frame.getAttribute("aria-label");
    const top = (await bounds(frame)).y;
    await caretAt(await openFrame(page, frame), 0);
    await page.keyboard.type("Many of the ");
    await commit(page);
    const edited = frameOf(page, /^Edit text: Many of the Volunteers kept the work/);
    await expect(edited).toBeVisible();
    expect(Math.abs((await bounds(edited)).y - top)).toBeLessThan(2);

    const saved = info.outputPath("saved.pdf");
    await download(page, saved);
    await palette(page, ">Undo");
    await expect(frameOf(page, VOLUNTEERS)).toHaveAttribute("aria-label", original!);

    await openForEditing(page, saved);
    await expect(await openFrame(page, edited)).toHaveText(/^Many of the Volunteers kept .* have of the weeks/);
  });

  test(`${where}: Enter starts a paragraph and Backspace joins it again`, async ({ page }, info) => {
    await openForEditing(page, await letter(info));
    const editor = await openFrame(page, frameOf(page, VOLUNTEERS));
    const text = await editor.textContent();
    await caretAt(editor, "Volunteers".length);
    await page.keyboard.press("Enter");
    await expect(editor.locator("p")).toHaveCount(2);
    await expect(editor.locator("p").first()).toHaveText("Volunteers");
    await page.keyboard.press("Backspace");
    await expect(editor.locator("p")).toHaveCount(1);
    expect(await editor.textContent()).toBe(text);
  });

  test(`${where}: a longer paragraph that covers other text says so`, async ({ page }, info) => {
    await openForEditing(page, await letter(info));
    await openFrame(page, frameOf(page, CAPTION));
    await page.keyboard.type("a much longer caption than the page has room for ".repeat(6));
    await commit(page);
    await expect(page.getByText("The longer text now covers what is below it")).toBeVisible();
  });
}

test.describe("with a mouse", () => {
  // Touch puts the format strip over the foot of the Properties panel.
  test.use({ hasTouch: false });

  test("lines can be split and merged by hand", async ({ page }, info) => {
    await openForEditing(page, await letter(info));
    const frame = frameOf(page, CAPTION);
    await frame.focus();
    await page.keyboard.press("Shift+Space");
    await page.getByRole("button", { name: "Split lines" }).click();
    await expect(page.getByRole("button", { name: "Edit text: from the road.", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Merge lines" }).click();
    await expect(page.getByRole("button", { name: "Edit text: from the road.", exact: true })).toHaveCount(0);
  });
});

test("Home and End move the caret within its line and leave the page still", async ({ page }, info) => {
  await openForEditing(page, await letter(info));
  const selected = () => page.evaluate(() => window.getSelection()!.toString());
  /**
   * @param editor The open editor.
   * @param line The text of the line the caret is in.
   * @returns After the keys were checked and the draft was dropped.
   */
  async function checkKeys(editor: Locator, line: RegExp) {
    const top = (await bounds(editor)).y;
    await page.keyboard.press("End");
    await page.keyboard.press("Shift+Home");
    expect(await selected()).toMatch(line);
    await page.keyboard.press("Home");
    await page.keyboard.press("Shift+End");
    expect(await selected()).toMatch(line);
    // Long enough for a smooth scroll to show.
    await page.waitForTimeout(400);
    expect(Math.abs((await bounds(editor)).y - top)).toBeLessThan(1);
    await page.keyboard.press("Escape");
    await expect(editor).toHaveCount(0);
  }
  const paragraph = await openFrame(page, frameOf(page, VOLUNTEERS));
  // One line of the paragraph, not all of it.
  await checkKeys(paragraph, /^Volunteers kept .{20,100}$/);

  const single = frameOf(page, /^Edit text: Dear Ms Tran,/);
  const box = await bounds(single);
  await page.mouse.click(box.x + 24, box.y + 9);
  const line = page.getByRole("textbox", { name: "Page text" });
  await expect(line).toBeFocused();
  await checkKeys(line, /^Dear Ms Tran,$/);

  await palette(page, ">Add text");
  const sheet = await bounds(await rendered(page));
  await page.mouse.click(sheet.x + 80, sheet.y + 300);
  const added = page.getByRole("textbox", { name: "New text" });
  await expect(added).toBeFocused();
  await page.keyboard.type("Fresh words");
  await checkKeys(added, /^Fresh words$/);
});

test("typing in a justified paragraph changes no letter spacing", async ({ page }) => {
  await openForEditing(page, corpus("text-blocks.pdf"));
  await openFrame(page, page.getByRole("button", { name: /^Edit text: The survey crew/ }).first());
  await page.keyboard.type("x");
  const spacings = () =>
    editorOf(page)
      .locator("[data-lexical-text]")
      .evaluateAll((runs) => runs.map((run) => Math.abs(parseFloat(getComputedStyle(run).letterSpacing) || 0)));
  await expect.poll(async () => Math.max(...(await spacings()))).toBeLessThan(0.05);
});
