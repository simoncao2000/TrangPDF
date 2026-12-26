import { expect, test, type Page } from "playwright/test";
import { samples } from "../packages/core/src/testing/corpus-pages";
import { bounds, corpus, download, openPdf, palette, rendered, singlePage } from "./helpers";

// A mouse, so that a double click on empty paper starts new text.
test.use({ hasTouch: false });

/** The sample's letters are of five colours, and most are red. */
const RED = { swatch: "#CC3333", css: "rgb(204, 51, 51)" };
const CHARCOAL = { swatch: "Charcoal", css: "rgb(59, 59, 56)" };
const TEAL = { swatch: "Teal", css: "rgb(31, 122, 122)" };

/** @param page Browser tab. @returns The open box. */
const box = (page: Page) => page.getByRole("textbox", { name: /^(New|Page|Paragraph) text$/ });

/** @param page Browser tab. @param name A colour. @returns Its button in Properties. */
const swatch = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).first();

/** @param page Browser tab. @param css A colour. @returns Once the open box has letters, all of that colour. */
const expectLetters = (page: Page, css: string) =>
  expect
    .poll(() =>
      box(page)
        .locator("[data-lexical-text]")
        .evaluateAll((nodes) => [...new Set(nodes.map((node) => getComputedStyle(node).color))]),
    )
    .toEqual([css]);

/** @param page Browser tab. @param file A PDF. @returns A place on its first page without text. */
async function open(page: Page, file: string) {
  await page.goto("/app");
  await openPdf(page, file);
  await palette(page, ">Fit page");
  const { x, y, width, height } = await bounds(await rendered(page));
  return { x: x + width * 0.3, y: y + height * 0.8 };
}

/** @param page Browser tab. @param at An empty place. @param css The colour to expect. @returns Once text is typed. */
async function type(page: Page, at: { x: number; y: number }, css: string) {
  await page.mouse.click(at.x, at.y);
  await expect(box(page)).toBeFocused();
  await page.keyboard.type("New words");
  await expectLetters(page, css);
}

test("new text takes the colour of most of the page's letters and keeps it in the saved file", async ({
  page,
}, info) => {
  await page.addInitScript(() => Object.defineProperty(window, "showSaveFilePicker", { value: undefined }));
  const at = await open(page, await singlePage(info, samples.trueType));
  await page.mouse.dblclick(at.x, at.y);
  await expect(box(page)).toBeFocused();
  await page.keyboard.type("Twice");
  await expectLetters(page, RED.css);
  await page.keyboard.press("Escape");
  await expect(box(page)).toHaveCount(0);

  await palette(page, ">Add text");
  await expect(swatch(page, RED.swatch)).toHaveAttribute("aria-pressed", "true");
  await type(page, at, RED.css);
  await page.mouse.click(at.x + 200, at.y - 200);
  const saved = info.outputPath("saved.pdf");
  await download(page, saved);
  await open(page, saved);
  await palette(page, ">Edit text");
  await page.getByRole("button", { name: "Edit text: New words" }).click();
  await expectLetters(page, RED.css);
});

test("new text is charcoal on a page without text, unless another colour is picked", async ({ page }) => {
  const at = await open(page, corpus("three-pages.pdf"));
  await palette(page, ">Add text");
  await expect(swatch(page, CHARCOAL.swatch)).toHaveAttribute("aria-pressed", "true");
  await type(page, at, CHARCOAL.css);
  await page.keyboard.press("Escape");
  await expect(box(page)).toHaveCount(0);

  await palette(page, ">Add text");
  await swatch(page, TEAL.swatch).click();
  await type(page, at, TEAL.css);
});
