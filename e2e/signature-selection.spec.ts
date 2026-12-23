import { expect, test, type Page } from "playwright/test";
import { bounds, corpus, openPdf, palette, rendered, sign } from "./helpers";

/**
 * Places, deletes and restores a typed signature.
 * @param page Browser tab.
 * @param touch Whether to use touch controls.
 * @returns After undo restores the signature.
 */
async function checkSignature(page: Page, touch: boolean) {
  await page.goto("/app");
  await openPdf(page, corpus("three-pages.pdf"));
  await sign(page, touch);

  const signature = page.getByRole("button", { name: "Signature", exact: true });
  const remove = page.getByRole("button", { name: "Delete signature", exact: true });
  await expect(page.getByRole("textbox", { name: "Add a comment" })).toHaveCount(0);
  await expect(signature).toHaveAttribute("aria-pressed", "true");
  await expect(remove).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(remove).toHaveCount(0);
  if (touch) await signature.tap();
  else await signature.click();
  await expect(remove).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Add a comment" })).toHaveCount(0);
  if (touch) {
    const size = (await remove.boundingBox())!;
    expect(size.width).toBeGreaterThanOrEqual(44);
    expect(size.height).toBeGreaterThanOrEqual(44);
    await remove.tap();
  } else {
    await remove.click();
  }
  await expect(signature).toHaveCount(0);
  await palette(page, ">Undo");
  await expect(signature).toHaveCount(1);

  if (!touch) {
    await signature.focus();
    await page.keyboard.press("Delete");
    await expect(signature).toHaveCount(0);
  }
}

test("typed signature has a delete control and no empty comment card", async ({ page }) => {
  await checkSignature(page, false);
});

test("the delete button stays under a signature near the right page edge", async ({ page }) => {
  await page.goto("/app");
  await openPdf(page, corpus("three-pages.pdf"));
  await sign(page, false, 0.97);

  const pageBox = await bounds(await rendered(page));
  const signature = await bounds(page.getByRole("button", { name: "Signature", exact: true }));
  const remove = await bounds(page.getByRole("button", { name: "Delete signature", exact: true }));
  const rightBound = pageBox.x + pageBox.width - 44 - 8;
  // The signature hit target extends 4 CSS pixels beyond the mark.
  expect(Math.abs(remove.x - Math.min(signature.x, rightBound))).toBeLessThanOrEqual(5);
});

test("phone gestures can delete and restore a typed signature", async ({ page }) => {
  await checkSignature(page, true);
});

test("an ordinary image still opens its comment card", async ({ page }) => {
  await page.goto("/app");
  await openPdf(page, corpus("three-pages.pdf"));
  await palette(page, ">Fit page");
  await palette(page, ">Image");
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAEklEQVR4nGO4IyLyHx9mGBkKAFrGgMFixwLpAAAAAElFTkSuQmCC";
  await page
    .locator('input[accept="image/png,image/jpeg"]')
    .first()
    .setInputFiles({
      name: "picture.png",
      mimeType: "image/png",
      buffer: Buffer.from(png, "base64"),
    });
  await expect(page.getByText(/picture.png · 8 × 8/)).toBeVisible();
  const box = await bounds(await rendered(page));
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.65, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole("article", { name: "Image comment" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Add a comment" })).toBeVisible();
});

test("a signature with a comment opens its card on the page", async ({ page }) => {
  await page.goto("/app");
  await openPdf(page, corpus("three-pages.pdf"));
  await sign(page, false);
  await page.getByRole("tab", { name: "Comments" }).click();

  const panel = page.getByRole("tabpanel", { name: "Comments" });
  const composer = panel.getByRole("textbox", { name: "Add a comment" });
  await composer.fill("Approved");
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  const author = page.getByRole("textbox", { name: "Your name" });
  await author.fill("Reviewer");
  await author.press("Enter");

  const card = page.locator("[data-page]").getByRole("article", { name: "Signature comment" });
  await expect(card.getByText("Approved")).toBeVisible();
  await expect(card.getByRole("button", { name: "Delete signature" })).toBeVisible();
});
