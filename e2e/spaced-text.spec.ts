import { samples } from "../packages/core/src/testing/corpus-pages";
import { expect, test, type Page } from "playwright/test";
import { bounds, corpus } from "./helpers";
import { drawnDraft, FRAME_SLACK, frameOf, openForEditing, outlineOf, painted, press } from "./text-frames";

/**
 * Opens a text, changes it and closes it again.
 * @param page Browser tab.
 * @param text What it says.
 * @param change Changes it, with the caret at its end.
 * @returns The boxes of its frame before, while it is open and changed, and after.
 */
async function edit(page: Page, text: string, change: () => Promise<string>) {
  const before = await bounds(frameOf(page, text));
  await press(frameOf(page, text));
  await drawnDraft(page);
  await page.getByRole("textbox", { name: "Page text" }).press("End");
  const now = await change();
  await painted(page);
  const open = await bounds(outlineOf(page));
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(outlineOf(page)).toHaveCount(0);
  return { before, open, after: await bounds(frameOf(page, now)) };
}

test.beforeEach(({ page }) => openForEditing(page, corpus(samples.spacing.file), samples.spacing.pageIndex));

for (const [how, text] of [
  ["letters are set wide apart", "HARBOUR OPENING HOURS"],
  ["blanks are wide", "Boats wait beside the outer wall"],
  ["letters are a little loose", "Loose letters along this line"],
  ["letters are a little tight", "Tight letters along this line"],
  ["letters are kerned", "Waves break over the low wall"],
] as const) {
  test(`typing in a line whose ${how} moves none of it, open or closed`, async ({ page }) => {
    const { before, open, after } = await edit(page, text, async () => {
      await page.keyboard.type("i");
      return `${text}i`;
    });
    // The line is a narrow letter longer; one that closed up would be shorter.
    expect(after.width - before.width).toBeGreaterThan(1);
    expect(after.width - before.width).toBeLessThan(12);
    expect(Math.abs(open.width - after.width)).toBeLessThanOrEqual(FRAME_SLACK);
    expect(Math.abs(open.x - after.x)).toBeLessThanOrEqual(FRAME_SLACK);
  });
}

test("letters that are set apart stay so in bold, open and closed", async ({ page }) => {
  const text = "HARBOUR OPENING HOURS";
  const { before, open, after } = await edit(page, text, async () => {
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("ControlOrMeta+b");
    return text;
  });
  expect(after.width).toBeGreaterThan(before.width);
  // The browser's bold letters are only nearly as wide as the page's.
  expect(Math.abs(open.width - after.width) / after.width).toBeLessThan(0.02);
});
