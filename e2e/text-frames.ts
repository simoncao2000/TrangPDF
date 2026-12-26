/** What the text box tests share: opening text, and measuring and dragging its frame. */
import { expect, type Locator, type Page } from "playwright/test";
import { TEXT_GAP, bounds, openPdf, palette, rendered } from "./helpers";

/** @param page Browser tab. @param path A PDF. @param pageIndex Source page. @returns When its text frames show. */
export async function openForEditing(page: Page, path: string, pageIndex = 0) {
  await page.addInitScript(() => Object.defineProperty(window, "showSaveFilePicker", { value: undefined }));
  await page.goto("/app");
  await openPdf(page, path);
  if (pageIndex) await palette(page, `:${pageIndex + 1}`);
  await rendered(page, pageIndex + 1);
  await palette(page, ">Edit text");
}

/** @param page Browser tab. @param name The text. @returns Its closed frame. */
export const frameOf = (page: Page, name: string) =>
  page.getByRole("button", { name: `Edit text: ${name}`, exact: true });

/** @param page Browser tab. @returns The open editor's outline. */
export const outlineOf = (page: Page) => page.locator("[data-text-editor-outline]");

/** @param page Browser tab. @param label The grip or handle's name. @returns It. */
export const control = (page: Page, label: string) => page.getByRole("button", { name: label, exact: true });

/**
 * Drags with snapping off.
 * @param page Browser tab.
 * @param from Where to press.
 * @param by How far to go.
 * @returns After the release.
 */
export async function drag(page: Page, from: { x: number; y: number }, by: { x: number; y: number }) {
  await page.keyboard.down("Alt");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
}

/** @param target A control. @returns Its middle. */
export async function middle(target: Locator) {
  const box = await bounds(target);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** @param page Browser tab. @param except A name to leave out. @returns Every other closed frame's name and box. */
export async function otherFrames(page: Page, except: RegExp) {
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
export const paper = async (page: Page) => bounds(page.locator("[data-page] [data-page-canvas]").first());

/** @param target A box on a page. @returns It from the paper's corner, wherever the page was just scrolled to. */
export async function onPaper(target: Locator) {
  return target.evaluate((node) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    const sheet = node.closest("[data-page]")!.querySelector("[data-page-canvas]")!.getBoundingClientRect();
    return { x: x - sheet.x, y: y - sheet.y, width, height };
  });
}

/**
 * @param page Browser tab.
 * @param box A frame's box.
 * @returns The first and last inked pixel across the box's rows and the lowest one, with no frame drawn.
 */
export async function inkEdges(page: Page, box: { x: number; y: number; width: number; height: number }) {
  // Whole pixels, so that a pixel of the picture is a pixel of the screen.
  const [x, y] = [Math.floor(box.x - 3), Math.floor(box.y)];
  const clip = { x, y, width: Math.ceil(box.width + 7), height: Math.ceil(box.height + 4) };
  const frames = "[data-text-line], [data-text-editor-outline], span:has(> [data-text-box-control])";
  const style = `${frames} { visibility: hidden !important }`;
  const image = (await page.screenshot({ clip, style })).toString("base64");
  const [left, right, bottom] = await page.evaluate(async (data) => {
    const picture = new Image();
    picture.src = `data:image/png;base64,${data}`;
    await picture.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: picture.width, height: picture.height });
    const context = canvas.getContext("2d")!;
    context.drawImage(picture, 0, 0);
    const { data: pixels } = context.getImageData(0, 0, canvas.width, canvas.height);
    const inked: number[] = [];
    let lowest = 0;
    for (let at = 0; at < pixels.length; at += 4) {
      if (pixels[at]! + pixels[at + 1]! + pixels[at + 2]! >= 450) continue;
      inked.push((at / 4) % canvas.width);
      lowest = Math.floor(at / 4 / canvas.width) + 1;
    }
    // As shares of the size: the picture has the screen's pixels, several to a CSS pixel on a phone.
    return [Math.min(...inked) / picture.width, (Math.max(...inked) + 1) / picture.width, lowest / picture.height];
  }, image);
  return {
    left: clip.x + left! * clip.width,
    right: clip.x + right! * clip.width,
    bottom: clip.y + bottom! * clip.height,
  };
}

/** How many pixels antialiasing and rounding may add to the room around the letters. */
export const FRAME_SLACK = 2;

/**
 * @param page Browser tab.
 * @param frame A closed frame or an open outline.
 * @param slack How many pixels each side may be off.
 * @returns Once its sides are as far from the first and last inked pixel as they should be, and its bottom at the lowest.
 */
export async function expectHugs(page: Page, frame: Locator, slack = FRAME_SLACK) {
  await expect(async () => {
    const box = await bounds(frame);
    const ink = await inkEdges(page, box);
    expect(Math.abs(ink.left - box.x - TEXT_GAP), "left side").toBeLessThanOrEqual(slack);
    expect(Math.abs(box.x + box.width - ink.right - TEXT_GAP), "right side").toBeLessThanOrEqual(slack);
    expect(Math.abs(box.y + box.height - ink.bottom), "bottom").toBeLessThanOrEqual(slack);
  }).toPass({ timeout: 5000 });
}

/** @param target A control. @returns Its press, by touch on a phone. */
export async function press(target: Locator) {
  if (await target.page().evaluate(() => matchMedia("(pointer: coarse) and (max-width: 640px)").matches)) {
    await target.tap();
  } else await target.click();
}

/** @param page Browser tab. @returns When the open text has its fonts: from then on the frame follows the letters. */
export async function drawnDraft(page: Page) {
  await expect(page.locator("[data-page-text-editor] [style*=--pdf-text-scale]").first()).toHaveCSS("opacity", "1");
}

/** @param page Browser tab. @returns When what was done last is on screen, with everything that follows from it. */
export async function painted(page: Page) {
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))),
  );
}
