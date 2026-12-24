import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { expect, test, type Locator, type Page, type TestInfo } from "playwright/test";
import { bounds, corpus, download, openPdf, palette, rendered } from "./helpers";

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
    const inset = 4;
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
    await page.keyboard.insertText("a much longer caption than the page has room for ".repeat(32));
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

test("editing selected lines and undoing leaves the same lines selected", async ({ page }, info) => {
  await openForEditing(page, await loneLines(info));
  const picked = [/^Edit text: Diploma$/, /^Edit text: Next row$/].map((name) => frameOf(page, name));
  for (const frame of picked) {
    await frame.focus();
    await page.keyboard.press("Shift+Space");
  }
  const selected = page.locator("[data-selected]");
  /** @returns The names of the selected frames. */
  const names = () => selected.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("aria-label")));
  await expect(selected).toHaveCount(2);
  const before = await names();
  const canvas = await rendered(page);
  /** @returns The page as drawn. */
  const pixels = () => canvas.evaluate((node) => (node as HTMLCanvasElement).toDataURL());
  const original = await pixels();
  await page.getByRole("button", { name: "Bold", exact: true }).first().click();
  await expect.poll(pixels).not.toBe(original);
  await palette(page, ">Undo");
  await expect.poll(pixels).toBe(original);
  await expect.poll(names).toEqual(before);
});

test("desktop: growing a paragraph pushes the next text down and one undo restores both", async ({ page }) => {
  await openForEditing(page, corpus("paragraph-push.pdf"));
  const paragraph = frameOf(page, /^Edit text: Paragraph starts/);
  const below = frameOf(page, /^Edit text: Clipped text stays visible/);
  const original = await paragraph.getAttribute("aria-label");
  const oldGap = (await bounds(below)).y - (await bounds(paragraph)).y;
  const field = page.locator('input[aria-label="field"]');
  const oldFieldGap = (await bounds(field)).y - (await bounds(paragraph)).y;
  await caretAt(await openFrame(page, paragraph), 20);
  await page.keyboard.insertText(" additional words to make more lines ".repeat(4));
  await commit(page);
  await expect.poll(async () => (await bounds(below)).y - (await bounds(paragraph)).y).toBeGreaterThan(oldGap + 25);
  const edited = await bounds(paragraph);
  expect((await bounds(below)).y).toBeGreaterThan(edited.y + edited.height);
  await expect(page.getByText("The longer text now covers what is below it")).toHaveCount(0);
  await expect
    .poll(async () => (await bounds(field)).y - (await bounds(paragraph)).y)
    .toBeGreaterThan(oldFieldGap + 25);
  await palette(page, ">Undo");
  await expect(paragraph).toHaveAttribute("aria-label", original!);
  await expect.poll(async () => (await bounds(below)).y - (await bounds(paragraph)).y).toBeCloseTo(oldGap, 1);
  await expect.poll(async () => (await bounds(field)).y - (await bounds(paragraph)).y).toBeCloseTo(oldFieldGap, 1);
  await palette(page, ">Redo");
  await expect
    .poll(async () => (await bounds(field)).y - (await bounds(paragraph)).y)
    .toBeGreaterThan(oldFieldGap + 25);
});

/** @param info The test output directory. @returns A page with isolated lines and a same-row neighbour. */
async function loneLines(info: TestInfo): Promise<string> {
  await mkdir(info.outputDir, { recursive: true });
  const path = info.outputPath("lone-lines.pdf");
  const script = [
    "import sys",
    "from pypdf import PdfWriter",
    "from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject",
    "pdf = PdfWriter()",
    "page = pdf.add_blank_page(width=320, height=240)",
    "name = NameObject",
    "font = DictionaryObject({name('/Type'): name('/Font'), name('/Subtype'): name('/Type1'), name('/BaseFont'): name('/Courier')})",
    "page[name('/Resources')] = DictionaryObject({name('/Font'): DictionaryObject({name('/F1'): font})})",
    "contents = DecodedStreamObject()",
    "rows = [(40, 200, 'Diploma'), (148, 200, 'Vancouver, BC'), (40, 160, 'Next row'), (40, 85, 'A short heading')]",
    "contents.set_data('\\n'.join(f'BT /F1 12 Tf {x} {y} Td ({value}) Tj ET' for x, y, value in rows).encode())",
    "page.replace_contents(contents)",
    "pdf.write(sys.argv[1])",
  ].join("\n");
  execFileSync("python3", ["-c", script, path]);
  return path;
}

/** @param page The browser tab. @param root The line frame. @returns Its focused editor. */
async function openLine(page: Page, root: Locator) {
  await root.scrollIntoViewIfNeeded();
  const at = await bounds(root);
  if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
    await page.touchscreen.tap(at.x + 8, at.y + at.height / 2);
  } else {
    await root.click();
  }
  const editor = page.getByRole("textbox", { name: "Page text", exact: true });
  await expect(editor).toBeFocused();
  return editor;
}

for (const where of ["desktop", "phone gestures"]) {
  test(`${where}: a lone line uses free space without wrapping`, async ({ page }, info) => {
    await openForEditing(page, await loneLines(info));
    const original = frameOf(page, /^Edit text: A short heading$/);
    const canvas = await rendered(page);
    const originalPixels = await canvas.evaluate((node) => (node as HTMLCanvasElement).toDataURL());
    const unchanged = await openLine(page, original);
    await page.keyboard.press("Enter");
    await expect(unchanged).toHaveCount(0);
    expect(await canvas.evaluate((node) => (node as HTMLCanvasElement).toDataURL())).toEqual(originalPixels);
    const before = await bounds(original);
    const edit = "A short heading with more text";
    const editor = await openLine(page, original);
    await editor.fill(edit);
    await page.keyboard.press("Enter");
    await expect(editor).toHaveCount(0);
    const grown = frameOf(page, /^Edit text: A short heading with more text$/);
    await expect(grown).toBeVisible();
    const after = await bounds(grown);
    expect(after.width).toBeGreaterThan(before.width);
    expect(after.height).toBeCloseTo(before.height, 0);
    await palette(page, ">Undo");
    await expect(original).toBeVisible();
  });

  test(`${where}: a lone line wraps before its neighbour and pushes the next row`, async ({ page }, info) => {
    await openForEditing(page, await loneLines(info));
    const label = frameOf(page, /^Edit text: Diploma$/);
    const neighbour = frameOf(page, /^Edit text: Vancouver, BC$/);
    const below = frameOf(page, /^Edit text: Next row$/);
    const sibling = await bounds(neighbour);
    const oldY = (await bounds(below)).y;
    const editor = await openLine(page, label);
    const replacement = "Diploma in applied science";
    await editor.fill(replacement);
    await page.keyboard.press("Enter");
    const wrapped = frameOf(page, /^Edit text: Diploma in applied science$/);
    await expect(wrapped).toBeVisible();
    const column = await bounds(wrapped);
    expect(column.x + column.width).toBeLessThanOrEqual(sibling.x + 3);
    expect((await bounds(neighbour)).x).toBeCloseTo(sibling.x, 0);
    expect((await bounds(below)).y).toBeGreaterThan(oldY + 10);
    await palette(page, ">Undo");
    await expect(label).toBeVisible();
    expect((await bounds(below)).y).toBeCloseTo(oldY, 0);
    await palette(page, ">Redo");
    await expect(wrapped).toBeVisible();
    const again = await openFrame(page, wrapped);
    await expect(again).toHaveText(replacement);
    await caretAt(again, 0);
    await page.keyboard.insertText("Extraordinarily ");
    await commit(page);
    await expect(frameOf(page, /^Edit text: Extraordinarily Diploma in applied science$/)).toBeVisible();
    const saved = info.outputPath("wrapped.pdf");
    await download(page, saved);
    await openForEditing(page, saved);
    const reopened = frameOf(page, /^Edit text: Extraordinarily Diploma in applied science$/);
    await expect(await openFrame(page, reopened)).toHaveText("Extraordinarily Diploma in applied science");
  });
}
