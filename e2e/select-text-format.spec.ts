import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { expect, test, type Locator, type Page, type TestInfo } from "playwright/test";
import { corpus, lateFrames, openPdf, palette } from "./helpers";
import { painted } from "./text-frames";

const names = ["Tide tables for the headland", "Check before you walk", "Low tide at noon", "Inland route"];
const actions = ["Copy", "Highlight", "Comment", "Format"];

/** @param line The visible line outline. @returns Its page-relative geometry and a point inside the text. */
async function lineGeometry(line: Locator) {
  /** @param node The outline. @returns Its geometry relative to the page and a client point inside it. */
  return line.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const paper = node.closest("[data-page]")?.getBoundingClientRect();
    if (!paper) throw new Error("Line is outside the page");
    return { left: box.left - paper.left, width: box.width, x: box.left + 16, y: box.top + box.height / 2 };
  });
}

/**
 * @param page The editor.
 * @param from A point inside the first line.
 * @param to A point inside the third line.
 * @param phone Whether to hold and drag with touch.
 * @returns Completion of the selection gesture.
 */
async function selectRange(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, phone: boolean) {
  if (!phone) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from.x, y: from.y }] });
    await expect(page.locator("[data-text-selection] rect")).toHaveCount(1);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: to.x, y: to.y }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await cdp.detach();
  }
}

/**
 * @param info The test's artifact directory.
 * @returns A PDF with four editable lines and selectable text inside a form.
 */
async function selectionSample(info: TestInfo) {
  await mkdir(info.outputDir, { recursive: true });
  const path = info.outputPath("text.pdf");
  execFileSync("python3", [
    "-c",
    [
      "import sys",
      "from pypdf import PdfWriter",
      "from pypdf.generic import ArrayObject, DecodedStreamObject, DictionaryObject, NameObject, NumberObject",
      "pdf = PdfWriter(clone_from=sys.argv[1])",
      "page = pdf.pages[0]",
      "contents = DecodedStreamObject()",
      "contents.set_data(page.get_contents().get_data() + b'\\nBT /F1 24 Tf 72 640 Td (Low tide at noon) Tj ET')",
      "contents.set_data(contents.get_data() + b'\\nBT /F1 24 Tf 98 600 Td (Inland route) Tj ET')",
      "form = DecodedStreamObject()",
      "form.set_data(b'BT /F1 24 Tf 72 560 Td (Nested text) Tj ET')",
      "form[NameObject('/Subtype')] = NameObject('/Form')",
      "form[NameObject('/BBox')] = ArrayObject([NumberObject(v) for v in (0, 0, 612, 792)])",
      "form[NameObject('/Resources')] = DictionaryObject({NameObject('/Font'): page['/Resources']['/Font']})",
      "page['/Resources'][NameObject('/XObject')] = DictionaryObject({NameObject('/Nested'): pdf._add_object(form)})",
      "contents.set_data(contents.get_data() + b'\\n/Nested Do')",
      "page.replace_contents(contents)",
      "pdf.write(sys.argv[2])",
    ].join("\n"),
    corpus("text.pdf"),
    path,
  ]);
  return path;
}

/**
 * @param page The editor.
 * @param path The four-line test PDF.
 * @param phone Whether to use the phone layout.
 * @returns The verified format and undo flow.
 */
async function formatAndUndo(page: Page, path: string, phone: boolean) {
  await page.goto("/app");
  await openPdf(page, path);
  await palette(page, ">Edit text");
  const lines = names.map((name) => page.getByRole("button", { name: `Edit text: ${name}`, exact: true }).first());
  const [first, , third, fourth] = lines;
  if (!first || !third || !fourth) throw new Error("Expected four lines");
  await third.scrollIntoViewIfNeeded();
  const before = await Promise.all(lines.map(lineGeometry));
  const [from, , to] = before;
  if (!from || !to) throw new Error("Expected selection endpoints");

  await palette(page, ">Select");
  const selection = page.locator("[data-text-selection]");
  const range = selection.locator("[data-text-range]");
  const menu = page.getByRole("toolbar", { name: "Selected text" });
  await selectRange(page, from, to, phone);
  await expect(range).toHaveCount(1);
  await expect(range).toHaveAttribute("stroke-dasharray", "4 3");
  await expect(selection.locator("rect")).toHaveCount(4);
  await expect(menu.getByRole("button")).toHaveText(actions);
  const format = menu.getByRole("button", { name: "Format" });
  if (phone) {
    expect((await format.boundingBox())?.height).toBe(44);
    await format.tap();
  } else await format.click();

  const toolbar = page.getByRole("toolbar", { name: "Text formatting" });
  const paragraph = page.getByRole("dialog", { name: "Paragraph options" });
  await expect(toolbar).toBeVisible();
  await expect(menu).toBeHidden();
  await expect(selection.locator("rect")).toHaveCount(1);
  await expect(page.getByRole("group", { name: "Page text layer" }).first()).toBeVisible();
  const centre = paragraph.getByRole("button", { name: "Align centre" });
  if (phone) await centre.tap();
  else await centre.click();
  await expect(centre).toHaveAttribute("aria-pressed", "true");

  await page.keyboard.press("Escape");
  await expect(selection).toHaveCount(0);
  await expect(toolbar).toBeHidden();
  await palette(page, ">Edit text");
  /** @returns The horizontal center spread of the three lines. */
  const centerSpread = async () => {
    const positions = await Promise.all(lines.slice(0, 3).map(lineGeometry));
    const centers = positions.map(({ left, width }) => left + width / 2);
    return Math.max(...centers) - Math.min(...centers);
  };
  await expect.poll(centerSpread).toBeLessThan(0.5);
  /** @returns The unchanged fourth line's placement. */
  const fourthLeft = async () => (await lineGeometry(fourth)).left;
  await expect.poll(fourthLeft).toBe(before[3]?.left);
  await palette(page, ">Undo");
  /** @returns The page-relative x positions after one undo. */
  const leftEdges = async () => (await Promise.all(lines.map(lineGeometry))).map(({ left }) => left);
  await expect.poll(leftEdges).toEqual(before.map(({ left }) => left));
}

test("Select text formats three lines and restores them with one undo", async ({ page }, info) => {
  await formatAndUndo(page, await selectionSample(info), false);
});

test("phone gestures in Select text open the format strip and undo alignment", async ({ page }, info) => {
  test.skip(info.project.name !== "pixel-7", "Native touch drag uses Chromium CDP on Pixel 7");
  await formatAndUndo(page, await selectionSample(info), true);
});

/** @param fixtures The editor browser page. @returns The verified keyboard selection and dismissal. */
async function keyboardFormat({ page }: { page: Page }) {
  await page.goto("/app");
  await openPdf(page, corpus("text.pdf"));
  await palette(page, ">Select");
  const surface = page.getByRole("group", { name: "Page text layer" }).first();
  await surface.focus();
  await page.keyboard.press("Shift+ArrowDown");
  const menu = page.getByRole("toolbar", { name: "Selected text" });
  await expect(menu.getByRole("button", { name: "Format" })).toBeVisible();
  const selection = page.locator("[data-text-selection]");
  await expect(selection.locator("rect")).toHaveCount(3);
  await page.keyboard.press("Tab");
  await expect(menu.getByRole("button", { name: "Copy" })).toBeFocused();
  for (let step = 0; step < 3; step++) await page.keyboard.press("Tab");
  await expect(menu.getByRole("button", { name: "Format" })).toBeFocused();
  await page.keyboard.press("Enter");
  const toolbar = page.getByRole("toolbar", { name: "Text formatting" });
  await expect(toolbar).toBeVisible();
  await expect(toolbar.getByRole("button").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(toolbar).toBeHidden();
  await expect(selection).toHaveCount(0);
  await expect(surface).toBeFocused();
}

test("Select text keyboard range opens Format and restores focus on Escape", keyboardFormat);

/** @param fixtures The editor browser page. @returns The verified selection actions and outside dismissal. */
async function selectionActions({ page }: { page: Page }) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/app");
  await openPdf(page, corpus("text.pdf"));
  await palette(page, ">Select");
  const surface = page.getByRole("group", { name: "Page text layer" }).first();
  const menu = page.getByRole("toolbar", { name: "Selected text" });
  const toolbar = page.getByRole("toolbar", { name: "Text formatting" });
  /** @returns The menu for the first selected line. */
  const selectFirst = async () => {
    await surface.focus();
    await page.keyboard.press("Shift+ArrowDown");
    await expect(menu.getByRole("button", { name: "Format" })).toBeVisible();
    await page.keyboard.press("ArrowUp");
    await expect(page.locator("[data-text-selection] rect")).toHaveCount(2);
    await expect(menu.getByRole("button", { name: "Format" })).toBeVisible();
  };
  await selectFirst();
  await menu.getByRole("button", { name: "Format" }).click();
  await expect(toolbar).toBeVisible();
  const bounds = await surface.boundingBox();
  if (!bounds) throw new Error("Expected the Select surface");
  await surface.click({ position: { x: bounds.width / 2, y: 220 } });
  await expect(toolbar).toBeHidden();
  await expect(page.locator("[data-text-selection]")).toHaveCount(0);

  await selectFirst();
  await menu.getByRole("button", { name: "Copy" }).click();
  /** @returns The text copied by the selection menu. */
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await expect.poll(clipboard).toBe(names[0]);
  await menu.getByRole("button", { name: "Highlight" }).click();
  const highlights = page.locator('[data-page] [data-annotation][aria-label="Highlight"]');
  await expect(highlights).toHaveCount(1);

  await selectFirst();
  await menu.getByRole("button", { name: "Comment" }).click();
  await expect(highlights).toHaveCount(2);
  await expect(page.getByRole("textbox", { name: "Add a comment" })).toBeVisible();
}

test("Select text keeps Copy, Highlight, Comment and closes Format on an outside click", selectionActions);

/** @param fixtures The editor browser page. @param info The project. @returns The verified read-only menu. */
async function checkUneditableSelection({ page }: { page: Page }, info: TestInfo) {
  await page.goto("/app");
  await openPdf(page, await selectionSample(info));
  await palette(page, ">Select");
  const surface = await page.getByRole("group", { name: "Page text layer" }).first().boundingBox();
  if (!surface) throw new Error("Expected the Select surface");
  const y = surface.y + (surface.height * (792 - 568)) / 792;
  const from = { x: surface.x + (surface.width * 80) / 612, y };
  const to = { x: surface.x + (surface.width * 165) / 612, y };
  await selectRange(page, from, to, info.project.name === "pixel-7");
  const menu = page.getByRole("toolbar", { name: "Selected text" });
  await expect(menu.getByRole("button")).toHaveText(actions.slice(0, 3));
  await expect(page.locator("[data-text-selection] [data-text-range]")).toHaveCount(1);
}

test("Select text omits Format for selectable text inside a PDF form", checkUneditableSelection);
test("phone gestures omit Format for selectable text inside a PDF form", checkUneditableSelection);

/** @param page The editor. @returns The Select surface and its open Format toolbar. */
async function openKeyboardFormat(page: Page) {
  await palette(page, ">Select");
  const surface = page.getByRole("group", { name: "Page text layer" }).first();
  await surface.focus();
  await page.keyboard.press("Shift+ArrowDown");
  await page.getByRole("toolbar", { name: "Selected text" }).getByRole("button", { name: "Format" }).click();
  const toolbar = page.getByRole("toolbar", { name: "Text formatting" });
  await expect(toolbar).toBeVisible();
  return { surface, toolbar };
}

test(
  "Select text leaves plain arrows available for scrolling",
  /** @param fixtures The browser page. @returns Completion of the check. */ async ({ page }) => {
    await page.goto("/app");
    await openPdf(page, corpus("text.pdf"));
    await palette(page, ">Select");
    const surface = page.getByRole("group", { name: "Page text layer" }).first();
    await surface.focus();
    for (const key of ["ArrowDown", "ArrowUp"]) {
      /** @param target The Select surface. @param key The arrow. @returns Whether the event was left uncanceled. */
      const uncanceled = await surface.evaluate(
        (target, key) => target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })),
        key,
      );
      expect(uncanceled).toBe(true);
    }
    await expect(page.getByRole("toolbar", { name: "Selected text" })).toBeHidden();
  },
);

test(
  "Select text Escape closes font and colour popups before closing Format",
  /** @param fixtures The browser page. @returns Completion of the check. */ async ({ page }) => {
    await page.goto("/app");
    await openPdf(page, corpus("text.pdf"));
    const { surface, toolbar } = await openKeyboardFormat(page);
    for (const [name, trigger] of [
      ["Font", /^Font:/],
      ["Text colour", /^Text colour/],
    ] as const) {
      await toolbar.getByRole("button", { name: trigger }).click();
      const popup = page.getByRole("dialog", { name, exact: true });
      await expect(popup).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(popup).toBeHidden();
      await expect(toolbar).toBeVisible();
    }
    await page.keyboard.press("Escape");
    await expect(toolbar).toBeHidden();
    await expect(surface).toBeFocused();
  },
);

test(
  "Select text switching tools with Format open clears the selected lines",
  /** @param fixtures The browser page. @returns Completion of the check. */ async ({ page }) => {
    await page.goto("/app");
    await openPdf(page, corpus("text.pdf"));
    // Format moves the focus on the next frame, which must not take it from the palette.
    await lateFrames(page, 250);
    const { toolbar } = await openKeyboardFormat(page);
    const search = page.getByRole("combobox").filter({ visible: true }).last();
    await page.keyboard.press("ControlOrMeta+k");
    await search.fill(">Edit text");
    await painted(page);
    await expect(search).toBeFocused();
    await search.press("Enter");
    await expect(page.getByRole("button", { name: /^Edit text: Tide tables/ })).toBeVisible();
    await expect(toolbar).toBeHidden();
    await expect(page.locator("[data-text-range]")).toHaveCount(0);
  },
);

test(
  "Select text undo while Format is open clears the selection",
  /** @param fixtures The browser page. @returns Completion of the check. */ async ({ page }) => {
    await page.goto("/app");
    await openPdf(page, corpus("text.pdf"));
    const { surface, toolbar } = await openKeyboardFormat(page);
    const centre = page.getByRole("button", { name: "Align centre" });
    await centre.click();
    await expect(centre).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(surface).toBeVisible();
    await expect(toolbar).toBeHidden();
    await expect(page.locator("[data-text-range], [data-selection-menu]")).toHaveCount(0);
  },
);

test(
  "Select text switching tabs with Format open clears the selection",
  /** @param fixtures The browser page. @param info The artifact directory. @returns Completion of the check. */ async (
    { page },
    info,
  ) => {
    /** @returns Nothing. */
    await page.addInitScript(() => Object.defineProperty(window, "showOpenFilePicker", { value: undefined }));
    await page.goto("/app");
    await openPdf(page, await selectionSample(info));
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Open another file" }).click();
    await (await chooser).setFiles(corpus("annotated.pdf"));
    const textTab = page.getByRole("tab", { name: "text.pdf", exact: true });
    const otherTab = page.getByRole("tab", { name: "annotated.pdf", exact: true });
    await expect(otherTab).toHaveAttribute("aria-selected", "true");
    await textTab.click();
    const { toolbar } = await openKeyboardFormat(page);
    // Format moves focus on the next frame.
    await expect(toolbar.getByRole("button", { name: /^Font:/ })).toBeFocused();
    await textTab.focus();
    await page.keyboard.press("ArrowRight");
    await expect(otherTab).toHaveAttribute("aria-selected", "true");
    await expect(toolbar).toBeHidden();
    await otherTab.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(textTab).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("[data-text-range], [data-selection-menu]")).toHaveCount(0);
  },
);
