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

test("a missed quiz question comes back first in the mixed review, and a right one waits a day", async ({ page }) => {
  await page.goto("/docs/areas/engine");
  const quiz = page.locator("fieldset");
  await expect(quiz).toHaveCount(3);
  await quiz.nth(0).getByRole("button", { name: "The client, which has no method" }).click();
  await expect(quiz.nth(0).getByRole("status")).toContainText(
    "Not quite. The answer is: The host, which has no handler.",
  );
  await quiz.nth(1).getByRole("button", { name: "The file, with the edit included" }).click();
  await expect(quiz.nth(1).getByRole("status")).toContainText("Right.");

  await page.goto("/docs/review");
  await expect(page.getByText("Questions that are due: 2.")).toBeVisible();
  await expect(quiz).toHaveCount(2);
  await expect(quiz.first()).toContainText("You add a method to EngineMethods and do nothing else.");
  await quiz.first().getByRole("button", { name: "The host, which has no handler" }).click();
  await expect(quiz.first().getByRole("link", { name: "The engine" })).toHaveAttribute("href", "/docs/areas/engine");
  await quiz.last().getByRole("button", { name: "All three are rejected at once" }).click();
  await page.getByRole("button", { name: "Show what is still due" }).click();
  await expect(page.getByText("Nothing is due. The next question comes back on")).toBeFocused();
});

test("the labs run the app's own code and tick a goal when it is reached", async ({ page }) => {
  const lab = page.locator(".lab");
  const status = lab.getByRole("status");

  await page.goto("/docs/areas/rendering");
  await lab.getByLabel("PDF x").fill("0");
  await expect(status).toHaveText("0 of 3 goals reached.");
  await lab.getByLabel("PDF y").fill("0");
  await expect(status).toHaveText("1 of 3 goals reached.");
  await lab.getByRole("button", { name: "90°" }).click();
  await expect(lab).toContainText("On the screen: x 0, y 0 pixels.");
  await expect(status).toHaveText("2 of 3 goals reached.");

  await page.goto("/docs/areas/document");
  await lab.getByRole("button", { name: "Rotate the first page" }).click();
  await expect(lab).toContainText("Status: dirty");
  await lab.getByRole("button", { name: "Save" }).click();
  await expect(lab).toContainText("Status: clean");
  await lab.getByRole("button", { name: "Undo" }).click();
  await expect(lab).toContainText("Status: dirty");
  await expect(status).toHaveText("1 of 3 goals reached.");
  await lab.getByRole("button", { name: "Delete the last page" }).click();
  await expect(status).toHaveText("3 of 3 goals reached.");

  await page.goto("/docs/areas/text-reading");
  await expect(lab).toContainText("The app finds one box.");
  await lab.getByLabel("Bold").check();
  await expect(lab).toContainText("The app finds one box.");
  await lab.getByLabel("Another colour").check();
  await expect(lab).toContainText("The app finds 2 boxes.");
  await expect(status).toHaveText("1 of 3 goals reached.");
});
