import { expect, test, type Page, type TestInfo } from "playwright/test";
import { bounds, corpus, download, inspectPdf, lateFrames, palette, rendered } from "./helpers";
import { drawnDraft, openForEditing, painted, press } from "./text-frames";

type SlowEngine = Window & { slowEngine?: boolean; fileBuilt?: () => void };

/** @param page Browser tab. @returns The frame of the line once it was edited. */
const editedLine = (page: Page) => page.getByRole("button", { name: /^Edit text: Zebra / });

/** @param page Browser tab. @returns The open editor's text. */
const editorOf = (page: Page) => page.getByRole("textbox", { name: /^(Page|Paragraph|New) text$/ });

/**
 * Types into the first line of a page, with an engine that answers late from then on: fonts and edits take a while.
 * @param page Browser tab.
 * @param file The PDF fixture.
 * @returns When the text is typed and its box is still open.
 */
async function typeInLine(page: Page, file = "text.pdf") {
  await page.addInitScript(() => {
    const NativeWorker = Worker;
    window.Worker = class SlowWorker extends NativeWorker {
      /** @param message The engine request. @param transfer Its buffers. @returns Nothing. */
      override postMessage(message: unknown, transfer: Transferable[]) {
        if ((window as SlowEngine).slowEngine) setTimeout(() => super.postMessage(message, transfer), 300);
        else super.postMessage(message, transfer);
      }
    };
  });
  await openForEditing(page, corpus(file));
  await press(page.getByRole("button", { name: /^Edit text: / }).first());
  await expect(editorOf(page)).toBeFocused();
  await drawnDraft(page);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ArrowLeft");
  await page.evaluate(() => Object.assign(window, { slowEngine: true }));
  await page.keyboard.insertText("Zebra ");
}

/** @param page Browser tab. @param info The test output directory. @returns The text of the file that is saved. */
async function savedText(page: Page, info: TestInfo) {
  const path = info.outputPath("kept.pdf");
  await download(page, path);
  return inspectPdf(path).text;
}

for (const state of ["just closed", "still open"]) {
  test(`saving with a text box ${state} writes what was typed in it`, async ({ page }, info) => {
    await typeInLine(page);
    if (state === "just closed") await page.keyboard.press("Enter");
    expect(await savedText(page, info)).toContain("Zebra");
    await expect(editorOf(page)).toHaveCount(0);
    await expect(editedLine(page)).toBeVisible();
  });
}

test("saving with new text still open writes it", async ({ page }, info) => {
  await openForEditing(page, corpus("text.pdf"));
  await palette(page, ">Add text");
  const paper = await bounds(await rendered(page));
  await page.mouse.click(paper.x + paper.width * 0.2, paper.y + paper.height * 0.4);
  await expect(editorOf(page)).toBeFocused();
  await page.keyboard.type("Zebra crossing");
  expect(await savedText(page, info)).toContain("Zebra crossing");
});

test("a text box closed while a save is running keeps its text", async ({ page }, info) => {
  await page.addInitScript(() => {
    const NativeWorker = Worker;
    window.Worker = class StuckWorker extends NativeWorker {
      /** @param message The engine request. @param transfer Its buffers. @returns Nothing. */
      override postMessage(message: { method?: string }, transfer: Transferable[]) {
        const send = () => super.postMessage(message, transfer);
        if (message.method === "assemble" && !(window as SlowEngine).fileBuilt)
          Object.assign(window, { fileBuilt: send });
        else send();
      }
    };
  });
  await typeInLine(page);
  await page.keyboard.press("Enter");
  await expect(editedLine(page)).toBeVisible();
  const pending = page.waitForEvent("download");
  await page.keyboard.press("ControlOrMeta+s");
  await page.waitForFunction(() => (window as SlowEngine).fileBuilt);
  await press(editedLine(page));
  await expect(editorOf(page)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.insertText("Second ");
  await page.keyboard.press("Enter");
  await expect(editorOf(page)).toHaveCount(0);
  // Time enough for its fonts, so that only the save is still in its way.
  await page.waitForTimeout(1000);
  await page.evaluate(() => (window as SlowEngine).fileBuilt!());
  await pending;
  await expect(page.getByRole("button", { name: /^Edit text: Second Zebra / })).toBeVisible();
  expect(await savedText(page, info)).toContain("Second Zebra");
});

test("closing the tab right after a text box asks first, and saves the text", async ({ page }, info) => {
  await typeInLine(page);
  await page
    .getByRole("button", { name: /^Close / })
    .first()
    .click();
  const dialog = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  await expect(dialog).toBeVisible();
  const path = info.outputPath("closed.pdf");
  await download(page, path, () => dialog.getByRole("button", { name: /^Save/ }).first().click());
  expect(inspectPdf(path).text).toContain("Zebra");
});

test("leaving the site with a text box open asks first", async ({ page }) => {
  await typeInLine(page);
  const asked = page.waitForEvent("dialog");
  const leaving = page.reload({ timeout: 5000 }).catch(() => undefined);
  const dialog = await asked;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
  await leaving;
  await expect(editedLine(page)).toBeVisible();
});

test("undo right after a text box was closed takes back that edit, not the one before", async ({ page }) => {
  await typeInLine(page);
  await page.keyboard.press("Enter");
  await press(editedLine(page));
  await expect(editorOf(page)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.insertText("Second ");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ControlOrMeta+z");
  // Only a screen reader is told: the page itself shows what happened.
  await expect(page.getByRole("status").getByText("Undone: edit text")).toHaveClass("sr-only");
  await expect(page.getByRole("button", { name: "Dismiss" })).toHaveCount(0);
  await expect(editedLine(page)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Edit text: Second / })).toHaveCount(0);
});

test("text typed in a box is kept when its page is scrolled out of reach", async ({ page }) => {
  await typeInLine(page, "pages-mixed.pdf");
  await painted(page);
  const pages = page.getByLabel("Document pages");
  await lateFrames(page, 400);
  await page.mouse.wheel(0, 20_000);
  await expect(editorOf(page)).toHaveCount(0);
  await pages.evaluate((node) => node.scrollTo(0, 0));
  await expect(editedLine(page)).toBeVisible();
});
