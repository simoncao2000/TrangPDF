import { writeFile } from "node:fs/promises";
import { expect, test, type Page } from "playwright/test";
import { bounds, download, inspectPdf, openPdf, palette, rendered } from "./helpers";

/** Courier advance for the fixture's 10pt face, in points. */
const ADVANCE = 6;
const PAGE = { width: 320, height: 200 };
const BASELINE = 160;
const LABEL_X = 40;
const PRICE_X = 148;

/**
 * Writes one text object per glyph, the way many invoices are drawn.
 * @param text Text to draw; a space reserves its advance but draws nothing.
 * @param startX Left edge of the first character, in points.
 * @param baseline Baseline in points.
 * @returns One content-stream command per glyph.
 */
function glyphRuns(text: string, startX: number, baseline: number): string[] {
  const runs: string[] = [];
  [...text].forEach((glyph, index) => {
    if (glyph === " ") return;
    runs.push(`BT /F1 10 Tf 1 0 0 1 ${startX + index * ADVANCE} ${baseline} Tm (${glyph}) Tj ET`);
  });
  return runs;
}

/**
 * Builds a single-page invoice whose total label and price are separate glyph objects on one line.
 * @returns A complete, deterministic PDF.
 */
function invoicePdf(): Uint8Array {
  const stream = [...glyphRuns("Invoice total", LABEL_X, BASELINE), ...glyphRuns("$120.00", PRICE_X, BASELINE)].join(
    "\n",
  );
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] ` +
      `/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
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

interface EngineCallCounts {
  readonly getTextObjects: number;
  readonly editPageText: number;
}

/**
 * Reads the engine protocol calls this page posted to its worker.
 * @param page Browser tab.
 * @returns Counts for the two text methods the test observes.
 */
async function engineCalls(page: Page): Promise<EngineCallCounts> {
  return page.evaluate(() => {
    const calls = (window as Window & { __engineCalls?: EngineCallCounts }).__engineCalls;
    if (!calls) throw new Error("Engine call counter is not installed.");
    return { getTextObjects: calls.getTextObjects, editPageText: calls.editPageText };
  });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    // Exercise the supported download fallback even on browsers with native file pickers.
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined });
    Object.defineProperty(window, "showOpenFilePicker", { value: undefined });
    // Count protocol calls at the worker boundary, where the app sends every engine request.
    const calls = { getTextObjects: 0, editPageText: 0 };
    Object.defineProperty(window, "__engineCalls", { value: calls });
    const worker = Worker.prototype as unknown as {
      postMessage: (message: unknown, transfer?: Transferable[]) => void;
    };
    const post = worker.postMessage;
    worker.postMessage = function (this: Worker, message: unknown, transfer?: Transferable[]) {
      if (message && typeof message === "object" && (message as { kind?: string }).kind === "call") {
        const method = (message as { method?: string }).method;
        if (method === "getTextObjects" || method === "editPageText") calls[method] += 1;
        // A lone line is written by rewritePageBlock, which counts as one text edit.
        if (method === "rewritePageBlock") calls.editPageText += 1;
      }
      post.call(this, message, transfer);
    };
  });
  await page.goto("/app");
});

test("clicking the v in Invoice total edits the whole label but not the price", async ({ page }, info) => {
  const source = info.outputPath("invoice-glyphs.pdf");
  await writeFile(source, invoicePdf());
  await openPdf(page, source);
  await palette(page, ">Edit text");

  const label = page.getByRole("button", { name: "Edit text: Invoice total", exact: true });
  const price = page.getByRole("button", { name: "Edit text: $120.00", exact: true });
  const editor = page.getByRole("textbox", { name: "Page text" });
  // The "v" is the third character; click its painted centre through the page canvas.
  const clickV = async () => {
    const box = await bounds(await rendered(page));
    const x = box.x + ((LABEL_X + 2.5 * ADVANCE) / PAGE.width) * box.width;
    const y = box.y + ((PAGE.height - (BASELINE + 3)) / PAGE.height) * box.height;
    await page.mouse.click(x, y);
  };

  // Wait for the first cached read, then prove a closed unchanged draft writes nothing.
  await expect.poll(async () => (await engineCalls(page)).getTextObjects).toBeGreaterThan(0);
  const textReads = (await engineCalls(page)).getTextObjects;
  await clickV();
  await expect(editor).toBeVisible();
  await expect(editor).toHaveText("Invoice total");
  expect(await editor.innerText()).not.toContain("$120.00");
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  expect(await engineCalls(page)).toEqual({ getTextObjects: textReads, editPageText: 0 });

  await expect(label).toHaveCount(1);
  await expect(price).toHaveCount(1);

  // Repeated zoom and view changes reuse the page-revision read cache.
  for (let round = 0; round < 2; round++) {
    await palette(page, ">Zoom in");
    await expect(label).toHaveCount(1);
    await expect(price).toHaveCount(1);
    await palette(page, ">Zoom out");
    await expect(label).toHaveCount(1);
    await expect(price).toHaveCount(1);
  }
  for (let round = 0; round < 2; round++) {
    await palette(page, ">Organize pages");
    await expect(page.getByLabel("Organize pages")).toBeVisible();
    await palette(page, ">Back to reading");
    await expect(label).toHaveCount(1);
    await expect(price).toHaveCount(1);
  }
  expect(await engineCalls(page)).toEqual({ getTextObjects: textReads, editPageText: 0 });

  await label.click();
  await expect(editor).toHaveText("Invoice total");
  const priceBox = await bounds(price);

  await editor.fill("Amount due");
  await page.keyboard.press("Enter");
  await expect(editor).toHaveCount(0);
  await expect.poll(async () => (await engineCalls(page)).editPageText).toBeGreaterThan(0);
  await expect(page.getByRole("button", { name: "Edit text: Amount due", exact: true })).toBeVisible();
  await expect(price).toBeVisible();

  const movedPrice = await bounds(price);
  expect(Math.abs(movedPrice.x - priceBox.x)).toBeLessThan(1);
  expect(Math.abs(movedPrice.width - priceBox.width)).toBeLessThan(1);

  const saved = info.outputPath("invoice-edited.pdf");
  await download(page, saved);
  await page.goto("/app");
  await openPdf(page, saved);
  await palette(page, ">Edit text");
  await expect(page.getByRole("button", { name: "Edit text: Amount due", exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Edit text: $120.00", exact: true })).toHaveCount(1);
  expect(inspectPdf(saved).text).toContain("$120.00");
});
