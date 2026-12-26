import { expect, test } from "playwright/test";
import { bounds, corpus, dblclickCenter, openPdf } from "./helpers";

test.describe(
  "rail page actions",
  /** @returns Nothing. Defines desktop rail tests. */
  () => {
    test.skip(
      /** @returns Whether to skip outside the desktop project. */
      () => test.info().project.name !== "desktop",
    );

    test(
      "rail page actions delete once per double click, undo, and move",
      /** @param fixtures Browser test fixtures. @returns After checking the thumbnail shortcuts. */
      async ({ page }) => {
        await page.goto("/app");
        await openPdf(page, corpus("three-pages.pdf"));
        const rail = page.getByRole("navigation", { name: "Pages" });
        const first = rail.getByRole("button", { name: "Page 1", exact: true });
        const remove = rail.getByRole("button", { name: "Delete page 1" });
        const move = rail.getByRole("button", { name: "Move page 1 to…" });
        const toolbar = page.getByRole("group", { name: "Page and zoom" });
        await expect(remove).toBeHidden();
        await first.tap({ position: { x: 90, y: 12 } });
        await expect(remove).toBeHidden();
        await expect(toolbar.getByText("of 3")).toBeVisible();

        await first.hover();
        await expect(remove).toBeVisible();
        await expect(move).toBeVisible();

        await first.press("m");
        await expect(remove).toBeHidden();
        await first.press("Escape");
        await expect(remove).toBeVisible();

        await dblclickCenter(page, remove);
        await expect(toolbar.getByText("of 2")).toBeVisible();
        await page.getByRole("button", { name: /^Undo / }).click();
        await expect(toolbar.getByText("of 3")).toBeVisible();

        await first.hover();
        await move.click();
        const input = page.getByRole("textbox", { name: "Move page 1 to position" });
        await expect(input).toBeFocused();
        await page.mouse.move(500, 50);
        await expect(move).toBeVisible();
        await input.press("Escape");
        await expect(first).toBeFocused();

        await first.hover();
        await move.click();
        await input.fill("3");
        await input.press("Enter");
        await expect(page.getByText("Moved 1 page", { exact: true })).toBeVisible();
        await expect(rail.getByRole("button", { name: "Page 3", exact: true })).toHaveAttribute("aria-current", "page");
      },
    );

    test(
      "rail page actions clear hover when a deleted page is restored",
      /** @param fixtures Browser test fixtures. @returns After checking hover on the restored page. */
      async ({ page }) => {
        await page.goto("/app");
        await openPdf(page, corpus("three-pages.pdf"));
        const rail = page.getByRole("navigation", { name: "Pages" });
        const third = rail.getByRole("button", { name: "Page 3", exact: true });
        const remove = rail.getByRole("button", { name: "Delete page 3" });
        const move = rail.getByRole("button", { name: "Move page 3 to…" });

        await third.hover();
        await expect(remove).toBeVisible();
        await expect(move).toBeVisible();
        await remove.click();
        await expect(third).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Dismiss" })).toHaveCount(0);
        await page.getByRole("button", { name: /^Undo / }).click();
        await expect(third).toBeVisible();
        await expect(remove).toBeHidden();
        await expect(move).toBeHidden();
      },
    );

    test(
      "rail page actions show the full add menu and append and undo a blank page",
      /** @param fixtures Browser test fixtures. @returns After checking the menu and blank page. */
      async ({ page }) => {
        await page.setViewportSize({ width: 1024, height: 820 });
        await page.goto("/app");
        await openPdf(page, corpus("text.pdf"));
        const rail = page.getByRole("navigation", { name: "Pages" });
        await rail.getByRole("button", { name: "Page 1", exact: true }).hover();
        await expect(rail.getByRole("button", { name: "Delete page 1" })).toHaveAttribute(
          "title",
          "Keep at least one page",
        );
        await expect(rail.getByRole("button", { name: "Move page 1 to…" })).toBeDisabled();

        await rail.getByRole("button", { name: "Add pages" }).click();
        const menu = page.getByRole("menu", { name: "Add pages" });
        await expect(menu).toBeInViewport({ ratio: 1 });
        const { x, y, width, height } = await bounds(menu);
        expect(x).toBeGreaterThanOrEqual(0);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(x + width).toBeLessThanOrEqual(1024);
        expect(y + height).toBeLessThanOrEqual(820);

        await menu.getByRole("menuitem", { name: "Blank page" }).click();
        await expect(page.getByRole("status").getByText("Added a blank page")).toHaveClass("sr-only");
        const added = rail.getByRole("button", { name: "Page 2", exact: true });
        await expect(added).toHaveAttribute("aria-current", "page");
        await expect(added).toBeInViewport();
        await expect(page.locator('[data-page][aria-label="Page 2"]')).toBeInViewport();
        await expect(page.getByRole("textbox", { name: "Page number" })).toHaveValue("2");

        await page.getByRole("button", { name: /^Undo / }).click();
        await expect(added).toHaveCount(0);
        await expect(page.locator('[data-page][aria-label="Page 2"]')).toHaveCount(0);
      },
    );

    test(
      "rail page actions open the file chooser from another PDF",
      /** @param fixtures Browser test fixtures. @returns After the existing import dialog opens. */
      async ({ page }) => {
        await page.addInitScript(
          /** @returns Nothing. Selects the supported file input fallback. */
          () => {
            Object.defineProperty(window, "showOpenFilePicker", { value: undefined });
          },
        );
        await page.goto("/app");
        await openPdf(page, corpus("text.pdf"));
        await page.getByRole("button", { name: "Add pages" }).click();
        const chooser = page.waitForEvent("filechooser");
        await page.getByRole("menuitem", { name: "From another PDF…" }).click();
        await (await chooser).setFiles(corpus("three-pages.pdf"));
        await expect(page.getByRole("dialog").getByRole("button", { name: /^Insert 3/ })).toBeVisible();
      },
    );
  },
);
