import { writeFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "playwright/test";
import { TEXT_GAP, bounds, openPdf, palette, rendered } from "./helpers";

const PAGE = { width: 320, height: 200 };
const EM = 24;
/** Where the pen starts, and the width of the blank it draws before the name. */
const ORIGIN = 50;
const GAP = 36;
/** Blank room before the ink of an S in Times Bold, in points. */
const S_BEARING = 0.035 * EM;

/**
 * Builds a page with a name written between two wide blanks in one string, as many files have it.
 * @returns A complete, deterministic PDF.
 */
function indentedPdf(): Uint8Array {
  // Times Bold draws a blank a quarter em wide; word spacing makes up the rest of the gap.
  const stream = `BT /F1 ${EM} Tf ${GAP - EM / 4} Tw ${ORIGIN} 100 Td ( Simon ) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] ` +
      `/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += "xref\n0 6\n0000000000 65535 f \n";
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

/**
 * @param editor The open line editor.
 * @param letter A letter of its text.
 * @returns The letter's left edge on screen.
 */
function letterLeft(editor: Locator, letter: string): Promise<number> {
  return editor.evaluate((root, wanted) => {
    const text = root.querySelector("[data-lexical-text]")!.firstChild!;
    const at = text.textContent!.indexOf(wanted);
    const range = document.createRange();
    range.setStart(text, at);
    range.setEnd(text, at + 1);
    return range.getBoundingClientRect().left;
  }, letter);
}

/** @param page Browser tab. @param x A place in points. @returns The place on screen. */
async function screenX(page: Page, x: number): Promise<number> {
  const paper = await bounds(await rendered(page));
  return paper.x + (x / PAGE.width) * paper.width;
}

test("the blanks around a line are no part of its text", async ({ page }, info) => {
  const path = info.outputPath("indented.pdf");
  await writeFile(path, indentedPdf());
  await page.addInitScript(() => {
    navigator.clipboard.writeText = (text) => {
      document.documentElement.dataset.copied = text;
      return Promise.resolve();
    };
  });
  await page.goto("/app");
  await openPdf(page, path);
  await rendered(page);
  await palette(page, ">Select");
  await page.getByRole("group", { name: "Page text layer" }).first().focus();
  await page.keyboard.press("Shift+ArrowDown");
  await page.getByRole("toolbar", { name: "Selected text" }).getByRole("button", { name: "Copy" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-copied", "Simon");
  await palette(page, ">Edit text");

  const paper = await bounds(await rendered(page));
  const y = paper.y + ((PAGE.height - 106) / PAGE.height) * paper.height;
  await expect(page.getByRole("button", { name: "Edit text: Simon", exact: true })).toBeVisible();
  // Just inside the left edge of the S the page shows.
  await page.mouse.click(await screenX(page, ORIGIN + GAP + 2), y);
  const editor = page.getByRole("textbox", { name: "Page text" });
  await expect(editor).toBeFocused();
  await expect(editor).not.toHaveCSS("opacity", "0");
  expect(await editor.evaluate((root) => root.textContent)).toBe("Simon");

  /** @returns How far the S is from the page's left edge, in screen pixels. */
  const sLeft = async () => (await letterLeft(editor, "S")) - (await screenX(page, 0));
  const points = (await screenX(page, 1)) - (await screenX(page, 0));
  expect((await sLeft()) / points).toBeCloseTo(ORIGIN + GAP, 0);
  await page.keyboard.press("Home");
  await page.keyboard.press("Backspace");
  expect(await editor.evaluate((root) => root.textContent)).toBe("Simon");
  expect((await sLeft()) / points).toBeCloseTo(ORIGIN + GAP, 0);

  // A typed blank is distance: the letters stay where it pushed them, and the frame starts at the first one.
  await page.keyboard.press("Space");
  const pushed = (await sLeft()) / points;
  expect(pushed).toBeGreaterThan(ORIGIN + GAP + 3);
  await page.keyboard.press("Enter");
  await expect(editor).toHaveCount(0);
  const frame = page.getByRole("button", { name: "Edit text: Simon", exact: true });
  await expect
    .poll(async () => {
      const box = await frame.boundingBox();
      return box ? (box.x + TEXT_GAP - (await screenX(page, 0))) / points : NaN;
    })
    .toBeCloseTo(pushed + S_BEARING, 0);
});
