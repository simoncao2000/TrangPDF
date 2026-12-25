import { execFileSync } from "node:child_process";
import { expect, test, type Page, type TestInfo } from "playwright/test";
import { bounds, corpus, download, openPdf, palette } from "./helpers";

/** Width of text.pdf, in points. */
const PAGE_WIDTH = 612;

interface Pen {
  readonly text: string;
  readonly x: number;
  readonly y: number;
}

/** @param path A PDF. @returns Where the pen starts each text of page one, in points, read by another PDF library. */
function pens(path: string): Pen[] {
  const script = [
    "import json,sys",
    "from pypdf import PdfReader",
    "pens=[]",
    "def visit(text,cm,tm,font,size):",
    "  if text.strip():",
    "    x=tm[4]*cm[0]+tm[5]*cm[2]+cm[4]; y=tm[4]*cm[1]+tm[5]*cm[3]+cm[5]",
    "    pens.append(dict(text=text.strip(),x=x,y=y))",
    "PdfReader(sys.argv[1]).pages[0].extract_text(visitor_text=visit)",
    "print(json.dumps(pens))",
  ].join("\n");
  return JSON.parse(execFileSync("python3", ["-c", script, path], { encoding: "utf8" }));
}

/** @param page The page with an open text box. @returns A point on the top edge of its frame, away from the handles. */
async function grip(page: Page) {
  const frame = await bounds(page.locator("[data-text-editor-outline]"));
  return { x: frame.x + frame.width * 0.7, y: frame.y + 1 };
}

for (const kind of ["new", "existing"] as const) {
  test(
    `Select shows alignment guides while dragging the ${kind} text frame`,
    /** @param fixtures The browser page. @returns Completion of the drag and guide checks. */
    async ({ page }: { page: Page }) => {
      await page.goto("/app");
      await openPdf(page, corpus("text.pdf"));
      await palette(page, ">Edit text");
      const first = page.getByRole("button", { name: "Edit text: Tide tables for the headland", exact: true });
      const next = page.getByRole("button", { name: "Edit text: Check before you walk", exact: true });
      const source = await first.boundingBox();
      const target = await next.boundingBox();
      if (!source || !target) throw new Error("Expected both lines in text.pdf");

      await palette(page, ">Select");
      await expect(page.locator("[data-text-line]")).toHaveCount(0);
      if (kind === "new") {
        await page.mouse.dblclick(target.x + 240, target.y + 75);
        const draft = page.getByRole("textbox", { name: "New text" });
        await expect(draft).toBeFocused();
        await page.keyboard.insertText("test");
      } else {
        await page.mouse.click(source.x + 18, source.y + 9);
        await expect(page.getByRole("textbox", { name: /^(Page|Paragraph) text$/ })).toBeFocused();
      }

      const guides = page.locator("[data-snap-guide]");
      const { x, y } = await grip(page);
      await page.mouse.move(x, y);
      await page.mouse.down();
      if (kind === "new") {
        await page.mouse.move(x - 236, y, { steps: 8 });
        await expect(page.locator('[data-snap-guide="x"]')).toBeVisible();
      } else {
        await page.mouse.move(x + 150, y + target.y - source.y + 2, { steps: 8 });
        await expect(page.locator('[data-snap-guide="y"]')).toBeVisible();
      }
      await page.mouse.up();
      await expect(guides).toHaveCount(0);
    },
  );
}

for (const zoomIns of [0, 2]) {
  test(
    `saved text sits on the line its guides showed after ${zoomIns} zoom steps`,
    /** @param fixtures The browser page. @param info The test's output folder. @returns Completion of the checks. */
    async ({ page }: { page: Page }, info: TestInfo) => {
      await page.addInitScript(() => Object.defineProperty(window, "showSaveFilePicker", { value: undefined }));
      await page.goto("/app");
      await openPdf(page, corpus("text.pdf"));
      for (let step = 0; step < zoomIns; step++) await palette(page, ">Zoom in");
      await palette(page, ">Edit text");
      const name = "Check before you walk";
      const target = await bounds(page.getByRole("button", { name: `Edit text: ${name}`, exact: true }));
      const paper = await bounds(page.locator("[data-page] [data-page-canvas]").first());
      await palette(page, ">Select");
      const at = { x: target.x + 260, y: target.y + 75 };
      await page.mouse.dblclick(at.x, at.y);
      await expect(page.getByRole("textbox", { name: "New text" })).toBeFocused();
      await page.keyboard.insertText("Zebra");

      const guide = {
        x: page.locator('[data-snap-guide="x"]'),
        y: page.locator('[data-snap-guide="y"]'),
      };
      const { x, y } = await grip(page);
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (let step = -90; step < -50 && !(await guide.y.isVisible()); step++)
        await page.mouse.move(x + target.x + 2 - at.x, y + step);
      const drawn = { x: await bounds(guide.x), y: await bounds(guide.y) };
      await page.mouse.up();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("textbox", { name: "New text" })).toHaveCount(0);

      await expect(page.getByRole("button", { name: /^Undo/ }).first()).toBeEnabled();
      const path = info.outputPath("aligned.pdf");
      await download(page, path);
      const texts = pens(path);
      const saved = texts.find(({ text }) => text === "Zebra")!;
      const line = texts.find(({ text }) => text === name)!;
      const scale = paper.width / PAGE_WIDTH;
      const error = { x: (saved.x - line.x) * scale, y: (saved.y - line.y) * scale };
      const drawnAt = {
        x: drawn.x.x + drawn.x.width / 2 - paper.x,
        y: paper.y + paper.height - (drawn.y.y + drawn.y.height / 2),
      };
      expect(Math.abs(error.x)).toBeLessThan(0.5);
      expect(Math.abs(error.y)).toBeLessThan(0.5);
      expect(Math.abs(drawnAt.x - line.x * scale)).toBeLessThanOrEqual(0.6);
      expect(Math.abs(drawnAt.y - line.y * scale)).toBeLessThanOrEqual(0.6);
    },
  );
}
