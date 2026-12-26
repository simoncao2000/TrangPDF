import { expect, test } from "playwright/test";

test.skip(process.env.E2E_PROD !== "1", "The guide is part of the built site only");

test("the developer guide draws its diagrams and searches under the site's own headers", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto("/docs/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("developer guide");
  await expect(page.locator(".diagram svg")).toContainText("Document session");

  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("searchbox").fill("held pages");
  await page.locator("#localsearch-list a").first().click();
  await expect(page).toHaveURL(/\/docs\/areas\/engine#held-pages$/);
  await expect(page.getByRole("link", { name: /withHeldPage/ }).first()).toHaveAttribute(
    "href",
    /pdfium-engine\.ts#L\d+$/,
  );
  expect(errors).toEqual([]);
});
