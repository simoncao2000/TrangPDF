import { samples } from "../packages/core/src/testing/corpus-pages";
import { expect, test, type Locator } from "playwright/test";
import { caretInsideWord, corpus, openPdf, palette } from "./helpers";

const names = ["Courier", "Courier-Bold", "Courier-Oblique"];

/** @param locator A text outline. @returns Its page-relative x, y, width and height. */
async function geometry(locator: Locator) {
  return locator.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const page = node.closest("[data-page]")!.getBoundingClientRect();
    return [box.x - page.x, box.y - page.y, box.width, box.height];
  });
}

test("marquee selects three lines, centers the range, and undoes it in one step", async ({ page }) => {
  await page.goto("/app");
  await openPdf(page, corpus(samples.standard.file));
  await palette(page, ">Edit text");
  const lines = names.map((name) => page.getByRole("button", { name: `Edit text: ${name}`, exact: true }));
  const [first, , third] = lines;
  if (!first || !third) throw new Error("Expected three lines");
  await third.scrollIntoViewIfNeeded();
  const before = await Promise.all(lines.map(geometry));
  const a = (await first.boundingBox())!;
  const b = (await third.boundingBox())!;
  await page.mouse.move(a.x - 6, a.y - 6);
  await page.mouse.down();
  await page.mouse.move(a.x + 20, b.y + b.height / 2, { steps: 10 });
  for (const line of lines) await expect(line).toHaveAttribute("aria-pressed", "true");
  const range = page.getByRole("button", { name: "Selected text range" });
  await expect(range).toHaveCount(0);
  await page.mouse.up();
  await expect(range).toHaveCount(1);
  await expect(range).toHaveAttribute("stroke-dasharray", "4 3");

  const centre = page.getByRole("button", { name: "Align centre" });
  await centre.click();
  await expect
    .poll(async () => {
      const x = await Promise.all(lines.map(geometry));
      const centers = x.map(([left, , width]) => left! + width! / 2);
      return Math.max(...centers) - Math.min(...centers);
    })
    .toBeLessThan(0.5);
  await page.keyboard.press("Escape");
  await expect(range).toHaveCount(0);
  await palette(page, ">Undo");
  await palette(page, ">Edit text");
  await expect.poll(() => Promise.all(lines.map(geometry))).toEqual(before);

  const line = (await first.boundingBox())!;
  await first.click({ position: { x: 2 + ((line.width - 4) * 2) / "Courier".length, y: line.height / 2 } });
  const after = await geometry(page.locator("[data-text-editor-outline]"));
  after.forEach((value, index) => expect(Math.abs(value - before[0]![index]!)).toBeLessThanOrEqual(0.5));

  const editor = page.getByRole("textbox", { name: "Page text" });
  await expect(editor).toBeFocused();
  await caretInsideWord(editor, "Courier", 2);
  await editor.getByText("Courier", { exact: true }).dblclick();
  /** @returns The text selected by the browser. */
  const selectedWord = () =>
    page.evaluate(/** @returns The current selection text. */ () => window.getSelection()?.toString());
  await expect.poll(selectedWord).toBe("Courier");
});

test("Shift toggles lines and dragging the range moves its members together", async ({ page }) => {
  await page.goto("/app");
  await openPdf(page, corpus(samples.standard.file));
  await palette(page, ">Edit text");
  const [first, second, third] = names.map((name) =>
    page.getByRole("button", { name: `Edit text: ${name}`, exact: true }),
  );
  if (!first || !second || !third) throw new Error("Expected three lines");
  const range = page.getByRole("button", { name: "Selected text range" });
  await first.click({ modifiers: ["Shift"] });
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await expect(range).toHaveCount(1);
  await expect(page.getByRole("textbox", { name: "Page text" })).toHaveCount(0);
  await third.click({ modifiers: ["Shift"] });
  await expect(range).toHaveCount(1);
  await third.click({ modifiers: ["Shift"] });
  await expect(third).toHaveAttribute("aria-pressed", "false");
  await expect(range).toHaveCount(1);
  await second.click({ modifiers: ["Shift"] });
  await expect(range).toHaveCount(1);

  const lines = [first, second, third];
  const before = await Promise.all(lines.map(geometry));
  const box = (await range.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height;
  await page.keyboard.down("Alt");
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 32, y, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Alt");

  await expect
    .poll(async () => (await Promise.all(lines.map(geometry))).map(([left], i) => Math.round(left! - before[i]![0]!)))
    .toEqual([32, 32, 0]);
  await palette(page, ">Undo");
  await palette(page, ">Edit text");
  await expect.poll(() => Promise.all(lines.map(geometry))).toEqual(before);
});

test("keyboard extends and toggles a text range and announces its size", async ({ page }) => {
  await page.goto("/app");
  await openPdf(page, corpus(samples.standard.file));
  await palette(page, ">Edit text");
  const first = page.getByRole("button", { name: "Edit text: Courier", exact: true });
  const range = page.getByRole("button", { name: "Selected text range" });
  const status = page.locator('[aria-live="polite"]').filter({ hasText: /lines selected/ });
  await first.focus();
  await page.keyboard.press("Shift+ArrowDown");
  await expect(range).toBeFocused();
  await expect(status).toHaveText("2 lines selected");
  await expect(first).toHaveAttribute("tabindex", "-1");
  await page.keyboard.press("Shift+ArrowDown");
  await expect(status).toHaveText("3 lines selected");
  await page.keyboard.press("Shift+ArrowUp");
  await expect(status).toHaveText("2 lines selected");
  await page.keyboard.press("Shift+Space");
  await expect(first).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator('[aria-live="polite"]').filter({ hasText: "1 line selected" })).toHaveCount(1);

  const editor = page.getByRole("textbox", { name: "Page text" });
  await page.keyboard.press("Enter");
  await expect(editor).toHaveText("Courier-Bold");
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await first.focus();
  await page.keyboard.press("Space");
  await expect(editor).toHaveText("Courier");
});

test("editing a selected line and undoing leaves no stale range highlight", async ({ page }) => {
  await page.goto("/app");
  await openPdf(page, corpus(samples.standard.file));
  await palette(page, ">Edit text");
  const first = page.getByRole("button", { name: "Edit text: Courier", exact: true });
  const second = page.getByRole("button", { name: "Edit text: Courier-Bold", exact: true });
  await first.click({ modifiers: ["Shift"] });
  await second.click({ modifiers: ["Shift"] });
  const range = page.getByRole("button", { name: "Selected text range" });
  await expect(range).toBeVisible();

  await first.click();
  const editor = page.getByRole("textbox", { name: "Page text" });
  await editor.fill("Changed text");
  await page.keyboard.press("Enter");
  const edited = page.getByRole("button", { name: "Edit text: Changed text", exact: true });
  await expect(edited).toBeVisible();
  await expect(range).toHaveCount(0);
  await expect(page.locator("[data-text-line][data-selected]")).toHaveCount(0);

  await edited.click({ modifiers: ["Shift"] });
  await second.click({ modifiers: ["Shift"] });
  await expect(range).toBeVisible();
  await page.keyboard.press("Control+z");
  await expect(first).toBeVisible();
  await expect(range).toBeVisible();
  await expect(page.locator("[data-text-line][data-selected]")).toHaveCount(2);

  await first.click();
  await editor.fill("");
  await page.keyboard.press("Enter");
  await expect(first).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(first).toBeVisible();

  const third = page.getByRole("button", { name: "Edit text: Courier-Oblique", exact: true });
  await first.click({ modifiers: ["Shift"] });
  await second.click({ modifiers: ["Shift"] });
  await third.click({ modifiers: ["Shift"] });
  const status = page.locator('[aria-live="polite"]').filter({ hasText: /lines selected/ });
  await expect(status).toHaveText("3 lines selected");
  await page.keyboard.press("Control+Shift+z");
  await expect(first).toHaveCount(0);
  await expect(status).toHaveText("2 lines selected");
  await page.keyboard.press("Control+z");
  await expect(first).toHaveAttribute("aria-pressed", "false");
  await expect(second).toHaveAttribute("aria-pressed", "true");
  await expect(third).toHaveAttribute("aria-pressed", "true");
});
