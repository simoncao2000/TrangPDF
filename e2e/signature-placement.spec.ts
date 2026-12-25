import { expect, test, type Page } from "playwright/test";
import { bounds, corpus, openPdf, palette } from "./helpers";

const MARK = '[data-annotation][aria-label="Signature"]';

/**
 * Opens three pages with the Sign tool in hand and one saved typed signature.
 * @param page Browser tab.
 * @returns The signature's tile in the Sign panel.
 */
async function savedSignature(page: Page) {
  await page.goto("/app");
  await openPdf(page, corpus("three-pages.pdf"));
  await palette(page, ">Sign");
  await page.getByRole("button", { name: "New signature" }).click();
  const dialog = page.getByRole("dialog", { name: "Add your signature" });
  await dialog.getByText("Type", { exact: true }).click();
  await dialog.getByLabel("Your name").fill("Ada Harbour");
  await dialog.getByRole("button", { name: "Use signature" }).click();
  await expect(dialog).toBeHidden();
  return page.getByRole("button", { name: "Use signature: Ada Harbour" });
}

/**
 * Finds a page's middle, brought into view.
 * @param page Browser tab.
 * @param number The page's number.
 * @returns A point on the page that is on screen.
 */
async function pointOn(page: Page, number: number) {
  const sheet = await bounds(page.getByRole("group", { name: `Page ${number}` }));
  const view = await bounds(page.getByLabel("Document pages"));
  const top = Math.max(sheet.y, view.y);
  const bottom = Math.min(sheet.y + sheet.height, view.y + view.height);
  return { x: sheet.x + sheet.width / 2, y: (top + bottom) / 2 };
}

/**
 * Reads the ink of the signature from its picture.
 * @param page Browser tab.
 * @param number The page's number.
 * @returns The channels of its darkest solid pixel, or white while there is none.
 */
function darkestInMark(page: Page, number: number) {
  const picture = page.getByRole("group", { name: `Page ${number}` }).locator("[data-page-picture]");
  return picture.evaluate((node) => {
    const canvas = node as HTMLCanvasElement;
    const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
    let darkest = [255, 255, 255];
    for (let i = 0; i < data.length; i += 4) {
      const pixel = [data[i]!, data[i + 1]!, data[i + 2]!];
      if (data[i + 3]! > 200 && Math.max(...pixel) < Math.max(...darkest)) darkest = pixel;
    }
    return darkest;
  });
}

/**
 * Whether a page's own picture, under the layers, is blank white around the signature's place.
 * @param page Browser tab.
 * @param area An area in client coordinates.
 * @returns True when nothing is drawn there.
 */
function blankUnder(page: Page, area: { x: number; y: number; width: number; height: number }) {
  return page
    .getByRole("group", { name: "Page 1" })
    .locator("[data-page-canvas]")
    .evaluate((node, { x, y, width, height }) => {
      const canvas = node as HTMLCanvasElement;
      const paper = canvas.getBoundingClientRect();
      const scale = canvas.width / paper.width;
      const { data } = canvas
        .getContext("2d")!
        .getImageData((x - paper.left) * scale, (y - paper.top) * scale, width * scale, height * scale);
      return data.every((channel) => channel === 255);
    }, area);
}

test("a clicked signature follows the pointer until a click places it, in black", async ({ page }) => {
  const tile = await savedSignature(page);
  await tile.click();
  const ghost = page.locator("body > [aria-hidden=true]").filter({ has: page.locator("img") });
  await expect(ghost).toBeVisible();
  await expect(page.locator(MARK)).toHaveCount(0);

  const sheet = await bounds(page.getByRole("group", { name: "Page 1" }));
  const at = { x: sheet.x + sheet.width / 2, y: sheet.y + 150 };
  await page.mouse.move(at.x, at.y, { steps: 5 });
  await expect
    .poll(async () => {
      const box = await bounds(ghost);
      return Math.hypot(box.x + box.width / 2 - at.x, box.y + box.height / 2 - at.y);
    })
    .toBeLessThan(2);
  await expect(page.locator(MARK)).toHaveCount(0);

  await page.mouse.click(at.x, at.y);
  await expect(ghost).toHaveCount(0);
  await expect(page.locator(MARK)).toHaveCount(1);
  const mark = await bounds(page.locator(MARK));
  expect(Math.hypot(mark.x + mark.width / 2 - at.x, mark.y + mark.height / 2 - at.y)).toBeLessThan(3);
  await expect.poll(async () => Math.max(...(await darkestInMark(page, 1)))).toBeLessThan(40);
  // It is in the layer only, so dragging it leaves nothing behind.
  await page.waitForTimeout(500);
  expect(await blankUnder(page, mark)).toBe(true);
});

test("Escape and a click off the page both put the signature back", async ({ page }) => {
  const tile = await savedSignature(page);
  const ghost = page.locator("body > [aria-hidden=true]").filter({ has: page.locator("img") });
  await tile.click();
  await expect(ghost).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(ghost).toHaveCount(0);
  await tile.click();
  await expect(ghost).toBeVisible();
  await page.getByText("Sign tool").click();
  await expect(ghost).toHaveCount(0);
  await expect(page.locator(MARK)).toHaveCount(0);
});

test("a signature dragged onto the next page moves to that page, and undo brings it back", async ({ page }) => {
  const tile = await savedSignature(page);
  await palette(page, ">Fit page");
  await tile.focus();
  await page.keyboard.press("Enter");
  const first = page.getByRole("group", { name: "Page 1" });
  const second = page.getByRole("group", { name: "Page 2" });
  await expect(first.locator(MARK)).toHaveCount(1);

  // Bring the seam between the pages into view.
  await page.getByLabel("Document pages").evaluate((view) => (view.scrollTop += view.clientHeight / 2));
  // Hovering waits until the mark stands still.
  await first.locator(MARK).hover();
  const from = await bounds(first.locator(MARK));
  const to = await pointOn(page, 2);
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  // While it is dragged the mark is above the next page.
  const top = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.getAttribute("aria-label"), to);
  expect(top).toBe("Signature");
  const picture = page.locator("[data-page-picture]");
  await expect
    .poll(() =>
      picture.evaluate((node) => {
        const canvas = node as HTMLCanvasElement;
        const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
        return data.some((value, index) => index % 4 === 3 && value > 200);
      }),
    )
    .toBe(true);
  const carried = await bounds(picture);
  expect(Math.hypot(carried.x + carried.width / 2 - to.x, carried.y + carried.height / 2 - to.y)).toBeLessThan(3);
  await page.mouse.up();

  await expect(second.locator(MARK)).toHaveCount(1);
  await expect(first.locator(MARK)).toHaveCount(0);
  await expect(second.locator(MARK)).toHaveAttribute("aria-pressed", "true");
  const landed = await bounds(second.locator(MARK));
  expect(Math.hypot(landed.x + landed.width / 2 - to.x, landed.y + landed.height / 2 - to.y)).toBeLessThan(3);
  await expect.poll(async () => Math.max(...(await darkestInMark(page, 2)))).toBeLessThan(40);

  await palette(page, ">Undo");
  await expect(first.locator(MARK)).toHaveCount(1);
  await expect(second.locator(MARK)).toHaveCount(0);
});

test("a typed signature is written straight into the big box", async ({ page }) => {
  await page.goto("/app");
  await openPdf(page, corpus("three-pages.pdf"));
  await palette(page, ">Sign");
  await page.getByRole("button", { name: "New signature" }).click();
  const dialog = page.getByRole("dialog", { name: "Add your signature" });
  const name = dialog.getByLabel("Your name");
  await dialog.getByText("Type", { exact: true }).click();
  await page.keyboard.type("Ada");
  await expect(name).toHaveValue("Ada");
  // Picking a style does not take the typing away.
  await dialog.locator("label", { hasText: "Ada" }).nth(1).click();
  await page.keyboard.type("x Harbour");
  await expect(name).toHaveValue("Adax Harbour");
  await expect(name).toHaveCSS("font-family", "Allura");
  await dialog.getByRole("button", { name: "Use signature" }).click();

  // The dialog opens in the mode used last, ready to type.
  await page.getByRole("button", { name: "New signature" }).click();
  await page.keyboard.type("Bo");
  await expect(name).toHaveValue("Bo");
});

test("arrow keys switch between Draw and Type without losing their place", async ({ page }) => {
  await page.goto("/app");
  await openPdf(page, corpus("three-pages.pdf"));
  await palette(page, ">Sign");
  await page.getByRole("button", { name: "New signature" }).click();
  const dialog = page.getByRole("dialog", { name: "Add your signature" });
  const draw = dialog.getByRole("radio", { name: "Draw", exact: true });
  const type = dialog.getByRole("radio", { name: "Type", exact: true });
  await draw.focus();
  await page.keyboard.press("ArrowRight");
  await expect(type).toBeChecked();
  await expect(type).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(draw).toBeChecked();
});

test("a rectangle dragged onto the next page stays on its own", async ({ page }) => {
  await page.goto("/app");
  await openPdf(page, corpus("three-pages.pdf"));
  await palette(page, ">Fit page");
  await palette(page, ">Rectangle");
  const first = page.getByRole("group", { name: "Page 1" });
  const sheet = await bounds(first);
  await page.mouse.move(sheet.x + 150, sheet.y + sheet.height - 260);
  await page.mouse.down();
  await page.mouse.move(sheet.x + 230, sheet.y + sheet.height - 210, { steps: 5 });
  await page.mouse.up();
  await palette(page, ">Select");
  const mark = first.locator('[data-annotation][aria-label="Rectangle"]');
  await expect(mark).toHaveCount(1);
  await page.getByLabel("Document pages").evaluate((view) => (view.scrollTop += view.clientHeight / 2));
  // Hovering waits until the mark stands still.
  await mark.hover();
  const from = await bounds(mark);
  const to = await pointOn(page, 2);
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(async () => {
      const [box, own] = [await bounds(mark), await bounds(first)];
      return Math.abs(own.y + own.height - box.y - box.height);
    })
    .toBeLessThan(8);
});
