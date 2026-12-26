import { expect, test, type Page } from "playwright/test";
import { bounds, corpus, openPdf, palette, rendered } from "./helpers";

// A mouse, as a long press belongs to the text.
test.use({ hasTouch: false });

/** @param page Browser tab. @param number The page. @returns The menu a right click on it opens. */
async function menuOf(page: Page, number: number) {
  const sheet = await bounds(await rendered(page, number));
  await page.mouse.click(sheet.x + sheet.width / 2, sheet.y + sheet.height / 2, { button: "right" });
  const menu = page.getByRole("menu", { name: `Actions for page ${number}` });
  await expect(menu).toBeInViewport({ ratio: 1 });
  return menu;
}

/** @param page Browser tab. @returns The shape of each page in the rail, in order: the sample's pages all differ. */
const shapes = (page: Page) =>
  page
    .getByRole("navigation", { name: "Pages" })
    .locator("canvas")
    .evaluateAll((nodes) => nodes.map((node) => Math.round((100 * node.clientHeight) / node.clientWidth)));

/** @param page Browser tab. @param file A sample. @returns Once it is open and fits the window. */
async function open(page: Page, file: string) {
  await page.goto("/app");
  await openPdf(page, corpus(file));
  await palette(page, ">Fit page");
  await rendered(page);
}

test("a right click on a page moves it or deletes it, and undo brings it back", async ({ page }) => {
  await open(page, "three-pages.pdf");
  const [first, second, third] = await shapes(page);
  const menu = await menuOf(page, 1);
  await menu.getByRole("textbox", { name: "Move page 1 to position" }).fill("3");
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect.poll(() => shapes(page)).toEqual([second, third, first]);
  // The page that was moved stays in view.
  await expect(page.getByRole("textbox", { name: "Page number" })).toHaveValue("3");
  await palette(page, ">Undo");
  await expect.poll(() => shapes(page)).toEqual([first, second, third]);

  await palette(page, ":2");
  await (await menuOf(page, 2)).getByRole("menuitem", { name: "Delete page" }).click();
  await expect.poll(() => shapes(page)).toEqual([first, third]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => shapes(page)).toEqual([first, second, third]);
});

test("the page menu closes without a change, and the only page cannot go", async ({ page }) => {
  await open(page, "text.pdf");
  const menu = await menuOf(page, 1);
  await expect(menu.getByRole("menuitem", { name: "Delete page" })).toBeDisabled();
  await expect(menu.getByRole("textbox")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await menuOf(page, 1);
  await page.mouse.click(5, 5);
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Undo", exact: true }).first()).toBeDisabled();
});

for (const tool of ["Select", "Edit text", "Highlight", "Draw", "Rectangle", "Note", "Add text", "Sign"]) {
  test(`with ${tool} in hand, the page menu opens and the press makes nothing`, async ({ page }) => {
    await open(page, "text.pdf");
    const sheet = await bounds(await rendered(page));
    await palette(page, `>${tool}`);
    const menu = page.getByRole("menu", { name: "Actions for page 1" });
    /** @param y How far down the page, from 0 to 1. @param button The mouse button. @returns Once the menu closed. */
    const press = async (y: number, button: "left" | "right") => {
      await page.mouse.click(sheet.x + sheet.width * 0.3, sheet.y + sheet.height * y, { button });
      await expect(menu).toBeVisible();
      await expect(page.locator("[contenteditable=true]")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
    };
    // The first line of text, then empty paper.
    for (const y of [0.106, 0.5]) {
      await press(y, "right");
      if (process.platform !== "darwin") continue;
      // On a Mac, Control and a click is a right click that starts as a plain press.
      await page.keyboard.down("Control");
      await press(y, "left");
      await page.keyboard.up("Control");
    }
    await expect(page.getByRole("button", { name: "Undo", exact: true }).first()).toBeDisabled();
  });
}

test("the page menu keeps typed text, and its keys do not reach the picked text", async ({ page }) => {
  await open(page, "three-pages.pdf");
  await palette(page, ">Add text");
  const sheet = await bounds(await rendered(page));
  await page.mouse.click(sheet.x + sheet.width * 0.3, sheet.y + sheet.height * 0.2);
  await expect(page.locator("[contenteditable=true]")).toBeFocused();
  await page.keyboard.type("Kept words");
  const menu = await menuOf(page, 1);
  const line = page.getByRole("button", { name: "Edit text: Kept words" });
  await menu.getByRole("menuitem", { name: "Delete page" }).click();
  await expect.poll(async () => (await shapes(page)).length).toBe(2);
  await palette(page, ">Undo");
  await expect.poll(async () => (await shapes(page)).length).toBe(3);
  await palette(page, ":1");

  await palette(page, ">Select");
  await page.mouse.move(sheet.x + sheet.width * 0.8, sheet.y + sheet.height * 0.1);
  await page.mouse.down();
  await page.mouse.move(sheet.x + sheet.width * 0.25, sheet.y + sheet.height * 0.3, { steps: 8 });
  await page.mouse.up();
  await expect(line).toHaveAttribute("aria-pressed", "true");
  await line.click({ button: "right" });
  await expect(menu.getByRole("textbox")).toBeFocused();
  await page.keyboard.type("2");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Delete");
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Delete page" })).toBeFocused();
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await palette(page, ">Edit text");
  await expect(line).toBeVisible();
});

test("a field and an open text keep the browser's own menu", async ({ page }) => {
  /** @returns Whether the page took over the right click at a point. */
  const taken = async (x: number, y: number) => {
    await page.evaluate(() => {
      window.addEventListener(
        "contextmenu",
        (event) => (document.body.dataset.taken = String(event.defaultPrevented)),
        {
          once: true,
        },
      );
    });
    await page.mouse.click(x, y, { button: "right" });
    return page.evaluate(() => document.body.dataset.taken);
  };
  await open(page, "form.pdf");
  const field = await bounds(page.getByLabel("full_name", { exact: true }).first());
  expect(await taken(field.x + 20, field.y + field.height / 2)).toBe("false");
  await open(page, "text.pdf");
  await palette(page, ">Edit text");
  await page.getByRole("button", { name: "Edit text: Check before you walk" }).click();
  const text = page.getByRole("textbox", { name: "Page text" });
  await expect(text).toBeFocused();
  const { x, y, height } = await bounds(text);
  expect(await taken(x + 30, y + height / 2)).toBe("false");
  await expect(page.getByRole("menu")).toHaveCount(0);
});
