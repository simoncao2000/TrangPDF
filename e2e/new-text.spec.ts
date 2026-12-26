import { samples } from "../packages/core/src/testing/corpus-pages";
import { expect, test, type Page } from "playwright/test";
import { bounds, corpus, download, palette, rendered } from "./helpers";
import {
  FRAME_SLACK,
  control,
  drag,
  expectHugs,
  frameOf,
  middle,
  openForEditing,
  outlineOf,
  press,
} from "./text-frames";

/** @param page Browser tab. @returns The editor of text that is not on the page yet. */
const newText = (page: Page) => page.getByRole("textbox", { name: "New text" });

/** @param page Browser tab. @returns The Undo button. */
const undo = (page: Page) => page.getByRole("button", { name: /^Undo/ }).first();

/** @param page Browser tab. @param at Where to press. @returns After a click, or a tap on a phone. */
async function pressAt(page: Page, at: { x: number; y: number }) {
  if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) await page.touchscreen.tap(at.x, at.y);
  else await page.mouse.click(at.x, at.y);
}

/**
 * Starts a new text on a page.
 * @param page Browser tab.
 * @param at Where to press, as shares of the page's width and height.
 * @param number The page.
 * @returns The page's box and the spot that was pressed.
 */
async function startText(page: Page, at: { x: number; y: number }, number = 1) {
  if (number > 1) await palette(page, `:${number}`);
  const sheet = await bounds(await rendered(page, number));
  await palette(page, ">Add text");
  const spot = { x: sheet.x + sheet.width * at.x, y: sheet.y + sheet.height * at.y };
  await pressAt(page, spot);
  await expect(newText(page)).toBeFocused();
  return { sheet, spot };
}

/** @param page Browser tab. @returns Once the open text is on the page and the frames show. */
async function finish(page: Page) {
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(newText(page)).toHaveCount(0);
  await palette(page, ">Edit text");
}

/** A frame's box. */
type Box = Awaited<ReturnType<typeof bounds>>;

/** @param actual A frame. @param wanted Where it should be. @returns Nothing; fails when a side is off. */
function expectSameBox(actual: Box, wanted: Box) {
  for (const side of ["x", "y", "width", "height"] as const) {
    expect(Math.abs(actual[side] - wanted[side]), side).toBeLessThanOrEqual(FRAME_SLACK);
  }
}

/** @returns The tests of new text for one kind of device. */
function suite(where: string) {
  test(`${where}: new text keeps its frame when it closes, is undone and is reopened`, async ({ page }, info) => {
    await openForEditing(page, corpus("text.pdf"));
    await startText(page, { x: 0.2, y: 0.4 });
    const format = page.getByRole("toolbar", { name: "Text formatting" });
    await expect(format.getByRole("textbox", { name: "Font size" })).toHaveValue("9");
    await page.keyboard.type("one two three");
    await expectHugs(page, outlineOf(page));
    const typed = await bounds(outlineOf(page));
    await finish(page);
    expectSameBox(await bounds(frameOf(page, "one two three")), typed);

    await palette(page, ">Undo");
    await expect(frameOf(page, "one two three")).toHaveCount(0);
    await expect(undo(page)).toBeDisabled();
    await palette(page, ">Redo");
    expectSameBox(await bounds(frameOf(page, "one two three")), typed);

    const saved = info.outputPath("new-text.pdf");
    await download(page, saved);
    await openForEditing(page, saved);
    expectSameBox(await bounds(frameOf(page, "one two three")), typed);
  });

  test(`${where}: new text wraps before the page edge and keeps the width it is given`, async ({ page }, info) => {
    await openForEditing(page, corpus("text.pdf"));
    const { sheet } = await startText(page, { x: 0.5, y: 0.4 });
    await page.keyboard.type(
      "several plain words that keep running on until they meet the edge of the page, and then go on below for a while",
    );
    const wrapped = await bounds(outlineOf(page));
    expect(wrapped.x + wrapped.width).toBeLessThanOrEqual(sheet.x + sheet.width);
    await drag(page, await middle(control(page, "Resize text box from the right")), { x: -wrapped.width / 3, y: 0 });
    const narrow = await bounds(outlineOf(page));
    expect(narrow.x).toBeCloseTo(wrapped.x, 0);
    expect(Math.abs(narrow.width - (wrapped.width * 2) / 3)).toBeLessThanOrEqual(FRAME_SLACK);
    expect(narrow.height).toBeGreaterThan(wrapped.height * 1.2);
    await expect(newText(page)).toBeFocused();
    await finish(page);
    const closed = page.getByRole("button", { name: /^Edit text: several plain words/ });
    await expect(closed).toHaveCount(1);

    const saved = info.outputPath("narrow.pdf");
    await download(page, saved);
    await openForEditing(page, saved);
    await expect(closed).toHaveCount(1);
    await press(closed);
    await expect(outlineOf(page)).toBeVisible();
    await expect
      .poll(async () => Math.abs((await bounds(outlineOf(page))).width - narrow.width))
      .toBeLessThanOrEqual(FRAME_SLACK);
  });

  test(`${where}: new text moves with its frame, empty or not, and Escape keeps it`, async ({ page }) => {
    await openForEditing(page, corpus("text.pdf"));
    await startText(page, { x: 0.2, y: 0.4 });
    const empty = await bounds(outlineOf(page));
    await drag(page, await middle(control(page, "Move text box")), { x: 30, y: 20 });
    const moved = await bounds(outlineOf(page));
    expect([moved.x - empty.x, moved.y - empty.y].map(Math.round)).toEqual([30, 20]);
    await expect(newText(page)).toBeFocused();

    await page.keyboard.type("low tide");
    const typed = await bounds(outlineOf(page));
    await drag(page, await middle(control(page, "Move text box")), { x: -12, y: 25 });
    const dropped = await bounds(outlineOf(page));
    expect([dropped.x - typed.x, dropped.y - typed.y].map(Math.round)).toEqual([-12, 25]);
    expect(dropped.width).toBeCloseTo(typed.width, 0);
    await expect(newText(page)).toHaveText("low tide");
    await page.keyboard.press("Escape");
    await expect(newText(page)).toHaveCount(0);
    await palette(page, ">Edit text");
    expectSameBox(await bounds(frameOf(page, "low tide")), dropped);
  });

  test(`${where}: a new text box without letters leaves nothing behind`, async ({ page }) => {
    await openForEditing(page, corpus("text.pdf"));
    const lines = page.getByRole("button", { name: /^Edit text: / });
    await expect(lines).toHaveCount(2);
    const { spot } = await startText(page, { x: 0.2, y: 0.4 });
    await page.keyboard.type("  ");
    await page.keyboard.press("Enter");
    await pressAt(page, { x: spot.x, y: spot.y + 160 });
    await expect(newText(page)).toHaveCount(0);
    await expect(undo(page)).toBeDisabled();
    await palette(page, ">Edit text");
    await expect(lines).toHaveCount(2);
  });

  test(`${where}: a size chosen before typing is the size of the letters and of the frame`, async ({ page }) => {
    await openForEditing(page, corpus("text.pdf"));
    await startText(page, { x: 0.2, y: 0.4 });
    const bar = page.getByRole("toolbar", { name: "Text formatting" });
    const small = await bounds(outlineOf(page));
    for (let step = 0; step < 6; step++) await press(bar.getByRole("button", { name: "Increase font size" }));
    await expect.poll(async () => (await bounds(outlineOf(page))).height).toBeGreaterThan(small.height * 1.2);
    const large = await bounds(outlineOf(page));
    expect(Math.abs(large.x - small.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(large.y - small.y)).toBeLessThanOrEqual(1);
    await newText(page).focus();
    await page.keyboard.type("Hg");
    const typed = await bounds(outlineOf(page));
    // The empty frame holds a whole line and starts at the pen; the typed one hugs its letters.
    expect(typed.x - large.x).toBeGreaterThanOrEqual(-1);
    expect(typed.x - large.x).toBeLessThanOrEqual(FRAME_SLACK + 1);
    expect(typed.y - large.y).toBeGreaterThanOrEqual(-1);
    expect(typed.y + typed.height).toBeLessThanOrEqual(large.y + large.height + 1);
    await finish(page);
    expectSameBox(await bounds(frameOf(page, "Hg")), typed);
  });

  for (const { file, pageIndex } of [samples.quarter, samples.half, samples.crop]) {
    const number = pageIndex + 1;
    test(`${where}: new text on page ${number} of ${file} stays where it was typed`, async ({ page }, info) => {
      await openForEditing(page, corpus(file));
      await startText(page, { x: 0.3, y: 0.5 }, number);
      await page.keyboard.type("upright");
      await expectHugs(page, outlineOf(page));
      const typed = await bounds(outlineOf(page));
      expect(typed.width).toBeGreaterThan(typed.height);
      await finish(page);
      expectSameBox(await bounds(frameOf(page, "upright")), typed);

      const saved = info.outputPath("turned.pdf");
      await download(page, saved);
      await openForEditing(page, saved);
      if (number > 1) await palette(page, `:${number}`);
      await rendered(page, number);
      const reopened = await bounds(frameOf(page, "upright"));
      expect(Math.abs(reopened.width - typed.width)).toBeLessThanOrEqual(FRAME_SLACK);
      expect(Math.abs(reopened.height - typed.height)).toBeLessThanOrEqual(FRAME_SLACK);
    });
  }
}

// The phone projects only run titles with "phone gestures", and the desktop project skips those.
suite("desktop");
suite("phone gestures");
