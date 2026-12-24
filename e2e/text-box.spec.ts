import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { expect, test, type Locator, type Page, type TestInfo } from "playwright/test";
import { bounds, download, openPdf, palette, rendered } from "./helpers";

/** @param info The test output directory. @returns A page with a label, a neighbour on its row and two more lines. */
async function loneLines(info: TestInfo): Promise<string> {
  await mkdir(info.outputDir, { recursive: true });
  const path = info.outputPath("lone-lines.pdf");
  const script = [
    "import sys",
    "from pypdf import PdfWriter",
    "from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject as name",
    "pdf = PdfWriter()",
    "page = pdf.add_blank_page(width=320, height=240)",
    "font = DictionaryObject({name('/Type'): name('/Font'), name('/Subtype'): name('/Type1'),",
    "    name('/BaseFont'): name('/Courier')})",
    "page[name('/Resources')] = DictionaryObject({name('/Font'): DictionaryObject({name('/F1'): font})})",
    "contents = DecodedStreamObject()",
    "rows = [(40, 200, 'Subject'), (148, 200, 'Riverside, UK'), (40, 150, 'Next row'), (40, 85, 'A short heading')]",
    "contents.set_data('\\n'.join(f'BT /F1 12 Tf {x} {y} Td ({value}) Tj ET' for x, y, value in rows).encode())",
    "page.replace_contents(contents)",
    "pdf.write(sys.argv[1])",
  ].join("\n");
  execFileSync("python3", ["-c", script, path]);
  return path;
}

/** @param page Browser tab. @param path A PDF. @returns When its text frames show. */
async function openForEditing(page: Page, path: string) {
  await page.addInitScript(() => Object.defineProperty(window, "showSaveFilePicker", { value: undefined }));
  await page.goto("/app");
  await openPdf(page, path);
  await rendered(page);
  await palette(page, ">Edit text");
}

/** @param page Browser tab. @param name The text. @returns Its closed frame. */
const frameOf = (page: Page, name: string) => page.getByRole("button", { name: `Edit text: ${name}`, exact: true });

/** @param page Browser tab. @returns The open editor's text. */
const editorOf = (page: Page) => page.getByRole("textbox", { name: /^(Page|Paragraph) text$/ });

/** @param page Browser tab. @returns The open editor's outline. */
const outlineOf = (page: Page) => page.locator("[data-text-editor-outline]");

/** @param page Browser tab. @param label The grip or handle's name. @returns It. */
const control = (page: Page, label: string) => page.getByRole("button", { name: label, exact: true });

/** @param page Browser tab. @param name A closed frame's text. @returns Its open editor, the caret at the end. */
async function open(page: Page, name: string) {
  const frame = frameOf(page, name);
  await frame.scrollIntoViewIfNeeded();
  const at = await bounds(frame);
  const point = { x: at.x + 8, y: at.y + 8 };
  if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
  await expect(editorOf(page)).toBeFocused();
  await expect(outlineOf(page)).toBeVisible();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ArrowRight");
  return editorOf(page);
}

/**
 * Drags with snapping off.
 * @param page Browser tab.
 * @param from Where to press.
 * @param by How far to go.
 * @returns After the release.
 */
async function drag(page: Page, from: { x: number; y: number }, by: { x: number; y: number }) {
  await page.keyboard.down("Alt");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
}

/** @param target A control. @returns Its middle. */
async function middle(target: Locator) {
  const box = await bounds(target);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** @param page Browser tab. @param except A name to leave out. @returns Every other closed frame's name and box. */
async function otherFrames(page: Page, except: RegExp) {
  const frames = await page.getByRole("button", { name: /^Edit text: / }).all();
  const found = await Promise.all(
    frames.map(async (frame) => {
      const box = await bounds(frame);
      const rounded = [box.x, box.y, box.width, box.height].map(Math.round);
      return `${await frame.getAttribute("aria-label")} ${rounded.join(" ")}`;
    }),
  );
  return found.filter((entry) => !except.test(entry)).sort();
}

/** @param page Browser tab. @returns The paper's box. */
const paper = async (page: Page) => bounds(page.locator("[data-page] [data-page-canvas]").first());

/** @returns The frame tests for one kind of device. */
function suite(where: string) {
  test(`${where}: the frame follows typing, stops at a neighbour and the page edge, then wraps`, async ({
    page,
  }, info) => {
    await openForEditing(page, await loneLines(info));
    const neighbour = await bounds(frameOf(page, "Riverside, UK"));
    await open(page, "Subject");
    const first = await bounds(outlineOf(page));
    await page.keyboard.type(" of arts");
    await expect.poll(async () => (await bounds(outlineOf(page))).width).toBeGreaterThan(first.width + 20);
    await page.keyboard.type(" and applied science");
    await expect.poll(async () => (await bounds(outlineOf(page))).height).toBeGreaterThan(first.height * 1.5);
    const wrapped = await bounds(outlineOf(page));
    expect(wrapped.x + wrapped.width).toBeLessThanOrEqual(neighbour.x + 3);
    await page.keyboard.press("Escape");

    const scroll = () => page.getByLabel("Document pages").evaluate((node) => node.scrollWidth);
    const width = await scroll();
    await open(page, "A short heading");
    const short = await bounds(outlineOf(page));
    await page.keyboard.type(" that keeps running on until it meets the edge of this small page and wraps");
    await expect.poll(async () => (await bounds(outlineOf(page))).height).toBeGreaterThan(short.height * 1.5);
    const long = await bounds(outlineOf(page));
    const sheet = await paper(page);
    expect(long.x + long.width).toBeLessThanOrEqual(sheet.x + sheet.width + 1);
    expect(await scroll()).toBe(width);
  });

  test(`${where}: the side handles resize the box, which saves and reopens at that width`, async ({ page }, info) => {
    await openForEditing(page, await loneLines(info));
    const others = await otherFrames(page, /heading/);
    await open(page, "A short heading");
    const before = await bounds(outlineOf(page));
    const scrolled = await page.getByLabel("Document pages").evaluate((node) => [node.scrollLeft, node.scrollTop]);
    await drag(page, await middle(control(page, "Resize text box from the right")), { x: -before.width / 2, y: 0 });
    const narrow = await bounds(outlineOf(page));
    expect(narrow.width).toBeLessThan(before.width * 0.6);
    expect(narrow.x).toBeCloseTo(before.x, 0);
    expect(narrow.height).toBeGreaterThan(before.height * 1.5);
    await expect(editorOf(page)).toBeFocused();
    expect(await page.getByLabel("Document pages").evaluate((node) => [node.scrollLeft, node.scrollTop])).toEqual(
      scrolled,
    );

    await drag(page, await middle(control(page, "Resize text box from the left")), { x: -30, y: 0 });
    const wider = await bounds(outlineOf(page));
    expect(wider.x).toBeCloseTo(before.x - 30, 0);
    expect(wider.x + wider.width).toBeCloseTo(narrow.x + narrow.width, 0);
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(editorOf(page)).toHaveCount(0);
    expect(await otherFrames(page, /heading|short|^Edit text: A /)).toEqual(others);

    const saved = info.outputPath("resized.pdf");
    await download(page, saved);
    await openForEditing(page, saved);
    await page
      .getByRole("button", { name: /^Edit text: A / })
      .first()
      .click();
    await expect(outlineOf(page)).toBeVisible();
    await expect.poll(async () => (await bounds(outlineOf(page))).width).toBeCloseTo(wider.width, 0);
  });

  test(`${where}: grip and border move the box, one undo takes it back and Escape drops it`, async ({ page }, info) => {
    await openForEditing(page, await loneLines(info));
    const home = await bounds(frameOf(page, "A short heading"));
    const others = await otherFrames(page, /heading/);
    await open(page, "A short heading");
    const start = await bounds(outlineOf(page));
    await drag(page, await middle(control(page, "Move text box")), { x: 20, y: 30 });
    const gripped = await bounds(outlineOf(page));
    expect([gripped.x - start.x, gripped.y - start.y].map(Math.round)).toEqual([20, 30]);
    await drag(page, { x: gripped.x + 12, y: gripped.y }, { x: 10, y: -10 });
    const bordered = await bounds(outlineOf(page));
    expect([bordered.x - gripped.x, bordered.y - gripped.y].map(Math.round)).toEqual([10, -10]);
    await page.keyboard.press("Escape");
    await expect(editorOf(page)).toHaveCount(0);
    expect((await bounds(frameOf(page, "A short heading"))).x).toBeCloseTo(home.x, 0);

    await open(page, "A short heading");
    await page.keyboard.type("!");
    await drag(page, await middle(control(page, "Move text box")), { x: 20, y: 30 });
    await page.keyboard.press("Enter");
    await expect(editorOf(page)).toHaveCount(0);
    await expect.poll(async () => (await bounds(frameOf(page, "A short heading!"))).x).toBeCloseTo(home.x + 20, 0);
    expect(await otherFrames(page, /heading/)).toEqual(others);
    await palette(page, ">Undo");
    await expect(frameOf(page, "A short heading")).toBeVisible();
    expect((await bounds(frameOf(page, "A short heading"))).y).toBeCloseTo(home.y, 0);
  });

  test(`${where}: arrow keys on the grip and handles move and resize the box`, async ({ page }, info) => {
    await openForEditing(page, await loneLines(info));
    await open(page, "A short heading");
    const start = await bounds(outlineOf(page));
    await control(page, "Move text box").focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Shift+ArrowDown");
    const moved = await bounds(outlineOf(page));
    expect([moved.x - start.x, moved.y - start.y].map(Math.round)).toEqual([1, 10]);
    await control(page, "Resize text box from the right").focus();
    await page.keyboard.press("Shift+ArrowLeft");
    await expect.poll(async () => (await bounds(outlineOf(page))).width).toBeCloseTo(start.width - 10, 0);
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("Escape");
    await expect(editorOf(page)).toBeFocused();
    await control(page, "Move text box").focus();
    await page.keyboard.press("Shift+ArrowUp");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Escape");
    // Resized and moved back to where it was, the box commits nothing.
    await page.keyboard.press("Enter");
    await expect(editorOf(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Undo/ }).first()).toBeDisabled();
  });

  test(`${where}: a narrowed box that covers text says so and moves nothing`, async ({ page }, info) => {
    await openForEditing(page, await loneLines(info));
    const others = await otherFrames(page, /Subject/);
    await open(page, "Subject");
    await drag(page, await middle(control(page, "Resize text box from the right")), { x: -200, y: 0 });
    // Commits without any typing.
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(page.getByText("The longer text now covers what is below it")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Undo/ }).first()).toBeEnabled();
    await expect.poll(() => otherFrames(page, /Edit text: (D|i|p|l|o|m|a)/)).toEqual(others);
  });

  test(`${where}: on a turned page the handles work along the text`, async ({ page }, info) => {
    await openForEditing(page, await loneLines(info));
    await palette(page, ">Rotate");
    await palette(page, ">Edit text");
    const frame = frameOf(page, "A short heading");
    await frame.scrollIntoViewIfNeeded();
    await expect.poll(async () => (await bounds(frame)).height).toBeGreaterThan((await bounds(frame)).width);
    await open(page, "A short heading");
    const before = await bounds(outlineOf(page));
    await control(page, "Resize text box from the right").focus();
    await page.keyboard.press("Shift+ArrowUp");
    await expect.poll(async () => (await bounds(outlineOf(page))).height).toBeCloseTo(before.height - 10, 0);
  });
}

// The phone projects only run titles with "phone gestures", and the desktop project skips those.
suite("desktop");
suite("phone gestures");
