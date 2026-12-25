import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { expect, test, type Locator, type Page, type TestInfo } from "playwright/test";
import { TEXT_GAP, bounds, corpus, download, openPdf, palette, rendered } from "./helpers";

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
  // The middle is always on letters; a tap on a list marker lands on no text.
  const point = { x: at.x + at.width / 2, y: at.y + 8 };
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
  const listed = page.getByRole("button", { name: /^Edit text: / });
  await expect(listed.first()).toBeVisible();
  const frames = await listed.all();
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

/** @param info The test output directory. @returns A page of lines with blanks around them, a bullet and a paragraph. */
async function blankLines(info: TestInfo): Promise<string> {
  await mkdir(info.outputDir, { recursive: true });
  const path = info.outputPath("blank-lines.pdf");
  const script = [
    "import sys",
    "from pypdf import PdfWriter",
    "from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject as name",
    "pdf = PdfWriter()",
    "page = pdf.add_blank_page(width=320, height=240)",
    "font = DictionaryObject({name('/Type'): name('/Font'), name('/Subtype'): name('/Type1'),",
    "    name('/BaseFont'): name('/Helvetica'), name('/Encoding'): name('/WinAnsiEncoding')})",
    "page[name('/Resources')] = DictionaryObject({name('/Font'): DictionaryObject({name('/F1'): font})})",
    "contents = DecodedStreamObject()",
    "rows = [(40, 210, '   Indented words'), (40, 180, 'Trailing words   '), (40, 150, 'Plain words here'),",
    "    (40, 120, '\\\\225'), (56, 120, 'Listed words here'), (40, 80, 'A paragraph of several plain words that'),",
    "    (40, 62, 'runs over to a second line and then on'), (40, 44, 'to a third one.')]",
    "contents.set_data('\\n'.join(f'BT /F1 14 Tf {x} {y} Td ({value}) Tj ET' for x, y, value in rows).encode()",
    "    + b'\\\\nBT /F1 14 Tf 0 1 -1 0 305 40 Tm (  Turned words  ) Tj ET')",
    "page.replace_contents(contents)",
    "pdf.write(sys.argv[1])",
  ].join("\n");
  execFileSync("python3", ["-c", script, path]);
  return path;
}

/**
 * @param page Browser tab.
 * @param box A frame's box.
 * @returns The first and last inked pixel across the box's rows, with no frame drawn.
 */
async function inkEdges(page: Page, box: { x: number; y: number; width: number; height: number }) {
  // Whole pixels, so that a pixel of the picture is a pixel of the screen.
  const [x, y] = [Math.floor(box.x - 3), Math.floor(box.y)];
  const clip = { x, y, width: Math.ceil(box.width + 7), height: Math.ceil(box.height) };
  const frames = "[data-text-line], [data-text-editor-outline], span:has(> [data-text-box-control])";
  const style = `${frames} { visibility: hidden !important }`;
  const image = (await page.screenshot({ clip, style })).toString("base64");
  const [left, right] = await page.evaluate(async (data) => {
    const picture = new Image();
    picture.src = `data:image/png;base64,${data}`;
    await picture.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: picture.width, height: picture.height });
    const context = canvas.getContext("2d")!;
    context.drawImage(picture, 0, 0);
    const { data: pixels } = context.getImageData(0, 0, canvas.width, canvas.height);
    const inked: number[] = [];
    for (let at = 0; at < pixels.length; at += 4) {
      if (pixels[at]! + pixels[at + 1]! + pixels[at + 2]! < 450) inked.push((at / 4) % canvas.width);
    }
    // As shares of the width: the picture has the screen's pixels, several to a CSS pixel on a phone.
    return [Math.min(...inked) / picture.width, (Math.max(...inked) + 1) / picture.width];
  }, image);
  return { left: clip.x + left! * clip.width, right: clip.x + right! * clip.width };
}

/** How many pixels antialiasing and rounding may add to the room around the letters. */
const FRAME_SLACK = 2;

/**
 * @param page Browser tab.
 * @param frame A closed frame or an open outline.
 * @param slack How many pixels each side may be off.
 * @returns Once its sides are as far from the first and last inked pixel as they should be.
 */
async function expectHugs(page: Page, frame: Locator, slack = FRAME_SLACK) {
  await expect(async () => {
    const box = await bounds(frame);
    const ink = await inkEdges(page, box);
    expect(Math.abs(ink.left - box.x - TEXT_GAP), "left side").toBeLessThanOrEqual(slack);
    expect(Math.abs(box.x + box.width - ink.right - TEXT_GAP), "right side").toBeLessThanOrEqual(slack);
  }).toPass({ timeout: 5000 });
}

/** @param target A control. @returns Its press, by touch on a phone. */
async function press(target: Locator) {
  if (await target.page().evaluate(() => matchMedia("(pointer: coarse) and (max-width: 640px)").matches)) {
    await target.tap();
  } else await target.click();
}

const WRAPPED = "A paragraph of several plain words that runs over to a secon";

/** @returns The frame tests for one kind of device. */
function suite(where: string) {
  test(`${where}: the frame follows typing, stops at a neighbour and the page edge, then wraps`, async ({
    page,
  }, info) => {
    await openForEditing(page, await loneLines(info));
    const neighbour = await bounds(frameOf(page, "Riverside, UK"));
    await open(page, "Subject");
    const first = await bounds(outlineOf(page));
    await page.keyboard.type(" in full");
    await expect.poll(async () => (await bounds(outlineOf(page))).width).toBeGreaterThan(first.width + 20);
    await page.keyboard.type(" and further details");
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

  test(`${where}: the padding moves the box and the whole square on its side resizes it`, async ({ page }, info) => {
    await openForEditing(page, await loneLines(info));
    await open(page, "A short heading");
    for (const past of [-TEXT_GAP + 1, 0, 3]) {
      const from = await bounds(outlineOf(page));
      await drag(page, { x: from.x + 20, y: from.y + from.height + past }, { x: 9, y: -7 });
      const to = await bounds(outlineOf(page));
      expect([to.x - from.x, to.y - from.y].map(Math.round), `${past} px past the line`).toEqual([9, -7]);
      expect(to.width).toBeCloseTo(from.width, 0);
    }
    for (const past of [-TEXT_GAP + 1, 0, 3]) {
      const from = await bounds(outlineOf(page));
      await drag(page, { x: from.x + from.width + past, y: from.y + from.height / 2 }, { x: 12, y: 0 });
      const to = await bounds(outlineOf(page));
      expect(Math.round(to.x - from.x), `${past} px past the line`).toBe(0);
      expect(Math.round(to.width - from.width), `${past} px past the line`).toBe(12);
    }
  });

  for (const [file, name, stays] of [
    ["text-blocks.pdf", "Shifting Shores: Ten Seasons of Tide Counts", "middle"],
    ["text-blocks.pdf", "L. Nguyen and M. Tran", "middle"],
    ["text.pdf", "Tide tables for the headland", "start"],
  ] as const) {
    test(`${where}: the frame of "${name}" stays as it is when the box closes`, async ({ page }) => {
      await openForEditing(page, corpus(file));
      /** @param box A frame's box. @returns The place typing at the end must not move. */
      const anchor = async (box: Awaited<ReturnType<typeof bounds>>) => {
        const { left, right } = await inkEdges(page, box);
        return stays === "start" ? left : (left + right) / 2;
      };
      const home = await anchor(await bounds(frameOf(page, name)));
      await open(page, name);
      // The tail of a y reaches below all other letters.
      await page.keyboard.type(" by");
      await expect(editorOf(page)).toHaveText(`${name} by`);
      const typed = await bounds(outlineOf(page));
      expect(Math.abs((await anchor(typed)) - home), stays).toBeLessThanOrEqual(1);
      await page.keyboard.press("ControlOrMeta+Enter");
      await expect(editorOf(page)).toHaveCount(0);
      const closed = await bounds(frameOf(page, `${name} by`));
      for (const side of ["x", "y", "width", "height"] as const) {
        expect(Math.abs(closed[side] - typed[side]), side).toBeLessThanOrEqual(1.5);
      }
    });
  }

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
    // Whatever pieces the narrowed box now shows, every other frame is still where it was.
    await expect.poll(() => otherFrames(page, /Subject/)).toEqual(expect.arrayContaining(others));
  });

  for (const name of ["Indented words", "Trailing words", "Plain words here", "• Listed words here", WRAPPED]) {
    test(`${where}: the frame wraps the letters of "${name.slice(0, 16)}" only`, async ({ page }, info) => {
      await openForEditing(page, await blankLines(info));
      const closed = frameOf(page, name);
      await expectHugs(page, closed);
      const home = await bounds(closed);
      // Once something is typed the editor draws a list marker itself, in a face of the browser's whose bearing may
      // differ by two pixels.
      const slack = FRAME_SLACK + (name.startsWith("•") ? 2 : 0);

      const editor = await open(page, name);
      expect(await editor.evaluate((root) => root.textContent)).not.toMatch(/^\s|\s$/);
      await expectHugs(page, outlineOf(page));
      const opened = await bounds(outlineOf(page));
      for (const side of ["x", "y", "width", "height"] as const) {
        expect(Math.abs(opened[side] - home[side]), `${side} on opening`).toBeLessThanOrEqual(1);
      }
      // A typed letter makes the editor draw the text itself, which must start where the page's did.
      const before = await inkEdges(page, home);
      await page.keyboard.type(".");
      const drawn = await inkEdges(page, await bounds(outlineOf(page)));
      // The editor draws a list marker in a face of the browser's, whose bearing may differ by a pixel.
      expect(Math.abs(drawn.left - before.left)).toBeLessThanOrEqual(name.startsWith("•") ? 2.5 : 1);
      await page.keyboard.press("Backspace");

      const half = Math.ceil((await editor.evaluate((root) => root.textContent!.length)) / 2);
      for (let at = 0; at < half; at++) await page.keyboard.press("Backspace");
      await expectHugs(page, outlineOf(page), slack);
      expect((await bounds(outlineOf(page))).width).toBeLessThanOrEqual(home.width + 1);
      await page.keyboard.press("ControlOrMeta+Enter");
      await expect(editorOf(page)).toHaveCount(0);
      const shorter = page.getByRole("button", { name: new RegExp(`^Edit text: ${name.slice(0, 6)}`) });
      await expect(closed).toHaveCount(0);
      await expectHugs(page, shorter);

      const narrow = await bounds(shorter);
      await press(shorter);
      await expect(editor).toBeFocused();
      await page.keyboard.press("ControlOrMeta+a");
      const size = page.getByRole("toolbar", { name: "Text formatting" }).getByRole("textbox", { name: "Font size" });
      await press(size);
      await size.fill("8");
      await size.press("Enter");
      await expect.poll(async () => (await bounds(outlineOf(page))).width).toBeLessThan(narrow.width * 0.8);
      expect((await bounds(outlineOf(page))).height).toBeLessThan(narrow.height);
      await expectHugs(page, outlineOf(page), slack);
      await editor.press("ControlOrMeta+Enter");
      await expect(editorOf(page)).toHaveCount(0);
      await expectHugs(page, shorter);
    });
  }

  test(`${where}: a line turned on the page is edited along its own direction`, async ({ page }, info) => {
    await openForEditing(page, await blankLines(info));
    const home = await bounds(frameOf(page, "Turned words"));
    await press(frameOf(page, "Turned words"));
    await expect(editorOf(page)).toBeFocused();
    expect(await editorOf(page).textContent()).toBe("Turned words");
    const letters = editorOf(page).locator("[data-lexical-text]");
    await expect
      .poll(async () => {
        const drawn = await bounds(letters);
        const along = Math.abs(drawn.y - home.y) + Math.abs(drawn.y + drawn.height - home.y - home.height);
        return drawn.height > drawn.width && along <= 2 * (TEXT_GAP + FRAME_SLACK);
      })
      .toBe(true);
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
