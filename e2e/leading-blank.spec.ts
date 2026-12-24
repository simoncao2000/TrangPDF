import { writeFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "playwright/test";
import { bounds, openPdf, palette, rendered } from "./helpers";

const PAGE = { width: 320, height: 200 };
const EM = 24;
/** Where the pen starts, and the width of the blank it draws before the name. */
const ORIGIN = 50;
const GAP = 36;

/**
 * Builds a page with a name written after a wide blank in the same string, as many CVs have it.
 * @returns A complete, deterministic PDF.
 */
function indentedPdf(): Uint8Array {
  // Times Bold draws a blank a quarter em wide; word spacing makes up the rest of the gap.
  const stream = `BT /F1 ${EM} Tf ${GAP - EM / 4} Tw ${ORIGIN} 100 Td ( Simon) Tj ET`;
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

test("a line that starts with a blank keeps the caret on its letters, and Backspace removes the blank", async ({
  page,
}, info) => {
  const path = info.outputPath("indented.pdf");
  await writeFile(path, indentedPdf());
  await page.goto("/app");
  await openPdf(page, path);
  await palette(page, ">Edit text");

  const paper = await bounds(await rendered(page));
  const y = paper.y + ((PAGE.height - 106) / PAGE.height) * paper.height;
  // Just inside the left edge of the S the page shows.
  await page.mouse.click(await screenX(page, ORIGIN + GAP + 2), y);
  const editor = page.getByRole("textbox", { name: "Page text" });
  await expect(editor).toBeFocused();
  await expect(editor).not.toHaveCSS("opacity", "0");

  /** @returns How far the S is from the page's left edge, in screen pixels. */
  const sLeft = async () => (await letterLeft(editor, "S")) - (await screenX(page, 0));
  const points = (await screenX(page, 1)) - (await screenX(page, 0));
  expect((await sLeft()) / points).toBeCloseTo(ORIGIN + GAP, 0);
  await page.keyboard.press("Backspace");
  expect(await editor.evaluate((root) => root.textContent)).toBe("Simon");
  expect((await sLeft()) / points).toBeCloseTo(ORIGIN, 0);

  await page.keyboard.press("Enter");
  await expect(editor).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit text: Simon", exact: true })).toBeVisible();
  await palette(page, ">Undo");
  await expect(page.getByRole("button", { name: /^Edit text:\s+Simon$/ })).toBeVisible();
});
