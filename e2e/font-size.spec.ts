import { expect, test, type Locator, type Page } from "playwright/test";
import { corpus, openPdf, palette, rendered } from "./helpers";

/** @param page The editor. @returns The size box of the format toolbar. */
const sizeBox = (page: Page) =>
  page.getByRole("toolbar", { name: "Text formatting" }).getByRole("textbox", { name: "Font size" });

/** @param target The control. @returns Its press by touch on a phone, otherwise by mouse. */
async function press(target: Locator) {
  if (await target.page().evaluate(() => matchMedia("(pointer: coarse) and (max-width: 640px)").matches)) {
    await target.tap();
  } else await target.click();
}

/** @param page The editor. @param text The text to type over the box's value. @returns After typing. */
async function typeSize(page: Page, text: string) {
  await press(sizeBox(page));
  await expect(sizeBox(page)).toBeFocused();
  await page.keyboard.type(text);
}

/**
 * @param page The editor.
 * @returns The size before the steps, after checking that "+" and "-" give whole numbers.
 */
async function expectWholeSteps(page: Page) {
  const bar = page.getByRole("toolbar", { name: "Text formatting" });
  const shown = Number(await sizeBox(page).inputValue());
  await press(bar.getByRole("button", { name: "Increase font size" }));
  await expect(sizeBox(page)).toHaveValue(String(Math.floor(shown) + 1));
  await press(bar.getByRole("button", { name: "Decrease font size" }));
  await expect(sizeBox(page)).toHaveValue(String(Math.floor(shown)));
  return Math.floor(shown);
}

/** @param editor The text editor. @returns The text of the runs sized 18 points. */
const resized = (editor: Locator) =>
  editor
    .locator('span[style*="* 18)"]')
    .allTextContents()
    .then((parts) => parts.join(""));

/** @param page The editor. @returns The open editor of the first line, with its first four characters selected. */
async function selectWord(page: Page) {
  await press(page.getByRole("button", { name: /^Edit text: .*\p{L}/u }).first());
  const editor = page.getByLabel("Page text", { exact: true });
  await expect(editor).toBeFocused();
  await editor.press("ControlOrMeta+a");
  await editor.press("ArrowLeft");
  for (let i = 0; i < 4; i++) await editor.press("Shift+ArrowRight");
  return editor;
}

/** @param fixtures The editor browser page. @returns The verified flow. */
async function pageText({ page }: { page: Page }) {
  await page.goto("/app");
  await openPdf(page, corpus("text.pdf"));
  await rendered(page);
  await palette(page, ">Edit text");
  let editor = await selectWord(page);
  const word = await page.evaluate(() => window.getSelection()!.toString());
  const start = await expectWholeSteps(page);

  await typeSize(page, "30");
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Delete");
  await expect(sizeBox(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sizeBox(page)).toHaveValue(String(start));
  await expect(editor).toBeFocused();

  await typeSize(page, "18");
  await page.keyboard.press("Enter");
  await expect(editor).toBeFocused();
  await expect(sizeBox(page)).toHaveValue("18");
  await expect.poll(() => resized(editor)).toBe(word);
  await editor.press("Enter");
  await expect(editor).toBeHidden();
  editor = await selectWord(page);
  await expect(sizeBox(page)).toHaveValue("18");
  await editor.press("Escape");

  await palette(page, ">Undo");
  editor = await selectWord(page);
  await expect(sizeBox(page)).toHaveValue(String(start));
}

/** @param fixtures The editor browser page. @returns The verified flow. */
async function blurCommits({ page }: { page: Page }) {
  await page.goto("/app");
  await openPdf(page, corpus("text.pdf"));
  await rendered(page);
  await palette(page, ">Edit text");
  const editor = await selectWord(page);
  const word = await page.evaluate(() => window.getSelection()!.toString());
  await typeSize(page, "18");
  await sizeBox(page).blur();
  await expect.poll(() => resized(editor)).toBe(word);
  await expect(editor).toBeVisible();
  // A press outside ends the edit; the typed size must land before the line is committed.
  await typeSize(page, "20");
  const paper = (await (await rendered(page)).boundingBox())!;
  if (await page.evaluate(() => matchMedia("(max-width: 640px)").matches)) {
    await page.touchscreen.tap(paper.x + 8, paper.y + 8);
  } else await page.mouse.click(paper.x + 8, paper.y + 8);
  await expect(editor).toBeHidden();
  await selectWord(page);
  await expect(sizeBox(page)).toHaveValue("20");
}

/** @param fixtures The editor browser page. @returns The verified flow. */
async function paragraph({ page }: { page: Page }) {
  await page.goto("/app");
  await openPdf(page, corpus("text.pdf"));
  await rendered(page);
  /** @returns The toolbar's size box, after selecting the first line and opening Format. */
  const format = async () => {
    await palette(page, ">Select");
    await page.getByRole("group", { name: "Page text layer" }).first().focus();
    await page.keyboard.press("Shift+ArrowDown");
    await press(page.getByRole("toolbar", { name: "Selected text" }).getByRole("button", { name: "Format" }));
    await expect(sizeBox(page)).toBeVisible();
    return sizeBox(page);
  };
  await format();
  const start = await expectWholeSteps(page);
  await typeSize(page, "30");
  await page.keyboard.press("Escape");
  await expect(sizeBox(page)).toHaveValue(String(start));

  await typeSize(page, "18");
  await page.keyboard.press("Enter");
  await expect(sizeBox(page)).toHaveValue("18");
  await page.keyboard.press("Escape");
  await expect(await format()).toHaveValue("18");
  await page.keyboard.press("Escape");
  await palette(page, ">Undo");
  await expect(await format()).toHaveValue(String(start));
}

/** @param fixtures The editor browser page. @returns The verified flow. */
async function addedText({ page }: { page: Page }) {
  await page.goto("/app");
  await openPdf(page, corpus("text.pdf"));
  const paper = (await (await rendered(page)).boundingBox())!;
  await palette(page, ">Add text");
  const at = { x: paper.x + 120, y: paper.y + 190 };
  if (await page.evaluate(() => matchMedia("(max-width: 640px)").matches)) await page.touchscreen.tap(at.x, at.y);
  else await page.mouse.click(at.x, at.y);
  const editor = page.getByRole("textbox", { name: "New text" });
  await expect(editor).toBeFocused();
  await page.keyboard.type("Harbour");
  await editor.press("ControlOrMeta+a");
  const start = await expectWholeSteps(page);

  await typeSize(page, "30");
  await page.keyboard.press("Escape");
  await expect(sizeBox(page)).toHaveValue(String(start));
  await expect(editor).toBeFocused();

  await typeSize(page, "18");
  await page.keyboard.press("Enter");
  await expect(editor).toBeFocused();
  await expect.poll(() => resized(editor)).toBe("Harbour");
}

/** @param fixtures The editor browser page. @returns The verified frame resize. */
async function lineFrame({ page }: { page: Page }) {
  await page.goto("/app");
  await openPdf(page, corpus("text.pdf"));
  await rendered(page);
  await palette(page, ">Edit text");
  await press(page.getByRole("button", { name: /^Edit text: .*\p{L}/u }).nth(1));
  const editor = page.getByLabel("Page text", { exact: true });
  await expect(editor).toBeFocused();
  await editor.press("ControlOrMeta+a");
  expect(Number(await sizeBox(page).inputValue())).toBeLessThan(30);
  expect(Number(await sizeBox(page).inputValue())).toBeGreaterThan(5);
  const outline = page.locator("[data-text-editor-outline]");
  const original = (await outline.boundingBox())!;

  await typeSize(page, "30");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await outline.boundingBox())!.height).toBeGreaterThan(original.height);
  const enlarged = (await outline.boundingBox())!;
  expect(enlarged.width).toBeGreaterThan(original.width);
  const ink = (await editor.locator("[data-lexical-text]").first().boundingBox())!;
  expect(enlarged.x).toBeCloseTo(original.x, 0);
  expect(ink.x + ink.width).toBeLessThanOrEqual(enlarged.x + enlarged.width + 3);
  const toolbar = (await page.getByRole("toolbar", { name: "Text formatting" }).boundingBox())!;
  expect(toolbar.y + toolbar.height <= enlarged.y || toolbar.y >= enlarged.y + enlarged.height).toBe(true);

  await typeSize(page, "5");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await outline.boundingBox())!.height).toBeLessThan(original.height);
  expect((await outline.boundingBox())!.width).toBeLessThan(original.width);
}

// The phone projects only run titles with "phone gestures", and the desktop project skips those.
for (const [name, flow] of [
  ["the single-line frame follows font size", lineFrame],
  ["typed and stepped sizes resize the selected words of page text", pageText],
  ["leaving the size box applies the typed size to the line being edited", blurCommits],
  ["a typed size resizes a selected paragraph in one undo step", paragraph],
  ["a typed size resizes an added text box", addedText],
] as const) {
  test(name, flow);
  test(`phone gestures: ${name}`, flow);
}
