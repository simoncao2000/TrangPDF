/** What must always work, whatever else changes: see "Core functions come first" in AGENTS.md. */
import { execFileSync } from "node:child_process";
import { expect, test, type Locator, type Page, type TestInfo } from "playwright/test";
import { samples } from "../packages/core/src/testing/corpus-pages";
import { bounds, corpus, download, openPdf, palette, rendered, sign, singlePage } from "./helpers";
import { drag, frameOf, middle, openForEditing, otherFrames } from "./text-frames";

/** Ways to take all of a box's text out, with what each one leaves. */
const REMOVALS: Record<string, { left: string; act: (page: Page) => Promise<void> }> = {
  delete: { left: "", act: (page) => page.keyboard.press("Backspace") },
  cut: { left: "", act: (page) => page.keyboard.press("ControlOrMeta+x") },
  "type over": { left: "Only this", act: (page) => page.keyboard.type("Only this") },
  "paste over": { left: "Only this", act: (page) => paste(page, "Only this") },
  "delete, then type": {
    left: "Only this",
    act: async (page) => {
      await page.keyboard.press("Backspace");
      await page.keyboard.type("Only this");
    },
  },
};

/** @param page Browser tab. @returns The open box's text. */
const box = (page: Page) => page.getByRole("textbox", { name: /^(New|Page|Paragraph) text$/ });

/** @param page Browser tab. @param plain The text. @returns After pasting it where the caret is. */
async function paste(page: Page, plain: string) {
  await box(page).evaluate((root, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    root.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, plain);
}

/** @param page Browser tab. @param name A box's text. @returns Once it is open, with the caret in it. */
async function open(page: Page, name: string) {
  await frameOf(page, name).click();
  await expect(box(page)).toBeFocused();
}

/** @param page Browser tab. @returns Once the open box is closed and the text of the page can be picked again. */
async function finish(page: Page) {
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(box(page)).toHaveCount(0);
  await palette(page, ">Edit text");
}

/** @param page Browser tab. @param info The test. @returns The path of what is saved, once it is open again. */
async function reopen(page: Page, info: TestInfo) {
  const path = info.outputPath(`saved-${Date.now()}.pdf`);
  await download(page, path);
  await page.goto("/app");
  await openPdf(page, path);
  await rendered(page);
  return path;
}

/**
 * @param page Browser tab.
 * @param except The text of a box to leave out.
 * @returns The page's other boxes of text, with their places.
 */
const texts = async (page: Page, except?: string) =>
  (await otherFrames(page, /^$/)).filter((entry) => entry.replace(/( -?\d+){4}$/, "") !== `Edit text: ${except}`);

/**
 * @param page Browser tab.
 * @param area A place on the first page.
 * @returns How many of its pixels the page's own picture has ink on.
 */
function inkIn(page: Page, area: { x: number; y: number; width: number; height: number }) {
  return page
    .locator("[data-page] [data-page-canvas]")
    .first()
    .evaluate((node, { x, y, width, height }) => {
      const canvas = node as HTMLCanvasElement;
      const paper = canvas.getBoundingClientRect();
      const scale = canvas.width / paper.width;
      const at = [(x - paper.x) * scale, (y - paper.y) * scale, width * scale, height * scale] as const;
      const { data } = canvas.getContext("2d")!.getImageData(...at);
      return data.filter((channel, index) => index % 4 === 0 && channel < 128).length;
    }, area);
}

/**
 * Takes all of a box's text out in every way there is, with undo and redo after each.
 * @param page Browser tab, with the text of the page ready to pick.
 * @param name The box's text.
 * @param marker The list marker it starts with, which stays with what is typed in its place.
 * @returns After the last way was undone.
 */
async function checkRemovals(page: Page, name: string, marker = "") {
  const before = await texts(page);
  const others = await texts(page, name);
  expect(others.length).toBe(before.length - 1);
  const area = await bounds(frameOf(page, name));
  const ink = await inkIn(page, area);
  expect(ink).toBeGreaterThan(0);
  for (const [way, { left, act }] of Object.entries(REMOVALS)) {
    await test.step(way, async () => {
      await open(page, name);
      await page.keyboard.press("ControlOrMeta+a");
      await act(page);
      await expect(box(page)).toHaveText(left);
      await finish(page);
      /** @returns Once the text is gone, and only that. */
      const gone = async () => {
        await expect(frameOf(page, name)).toHaveCount(0);
        if (left) await expect(frameOf(page, marker + left)).toBeVisible();
        else await expect.poll(() => inkIn(page, area)).toBe(0);
        await expect.poll(() => texts(page, marker + left)).toEqual(others);
      };
      await gone();
      await palette(page, ">Undo");
      await expect.poll(() => texts(page)).toEqual(before);
      await expect.poll(() => inkIn(page, area)).toBe(ink);
      await palette(page, ">Redo");
      await gone();
      await palette(page, ">Undo");
      await expect.poll(() => texts(page)).toEqual(before);
    });
  }
}

/** @param page Browser tab. @param name A box's text. @returns After all of it is deleted. */
async function deleteText(page: Page, name: string) {
  await open(page, name);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await finish(page);
  await expect(frameOf(page, name)).toHaveCount(0);
}

/** A frame's name has no more letters of its text than this. */
const NAME_LENGTH = 60;
/** A paragraph and a list item of more than one line. */
const OWN = [
  {
    of: "a paragraph",
    sample: samples.letter,
    marker: "",
    text: "Results from the southern beaches were less steady. Two stor",
  },
  {
    of: "a list item",
    sample: samples.slide,
    marker: "• ",
    text: "Shelves that look permanent can vanish in a single storm",
  },
];
for (const { of, sample, marker, text } of OWN) {
  test(`${of} of the file: change, delete, undo and save`, async ({ page }, info) => {
    await openForEditing(page, await singlePage(info, sample));
    const name = marker + text;
    const before = await texts(page);
    const others = await texts(page, name);
    await open(page, name);
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.type("So far: ");
    await finish(page);
    const changed = `${marker}So far: ${text}`.slice(0, NAME_LENGTH);
    await expect(frameOf(page, changed)).toBeVisible();
    await expect.poll(() => texts(page, changed)).toEqual(others);
    await palette(page, ">Undo");
    await expect.poll(() => texts(page)).toEqual(before);

    await checkRemovals(page, name, marker);

    await deleteText(page, name);
    await reopen(page, info);
    await palette(page, ">Edit text");
    await expect.poll(() => texts(page)).toEqual(others);
  });
}

/** New text, typed on one line and pasted as a paragraph that wraps. */
const NEW = [
  {
    way: "typed",
    text: "The boats came in before the rain",
    enter: (page: Page, text: string) => page.keyboard.type(text),
  },
  {
    way: "pasted",
    text: `The boats came in before the rain${", one after another, with their lamps lit".repeat(4)}`,
    enter: paste,
  },
];
for (const { way, text, enter } of NEW) {
  test(`${way} text: create, change, delete, undo and save`, async ({ page }, info) => {
    await openForEditing(page, corpus("text.pdf"));
    const before = await texts(page);
    const sheet = await bounds(await rendered(page));
    await palette(page, ">Add text");
    await page.mouse.click(sheet.x + sheet.width * 0.2, sheet.y + sheet.height * 0.6);
    await expect(box(page)).toBeFocused();
    await enter(page, text);
    await finish(page);
    const name = text.slice(0, NAME_LENGTH);
    await expect(frameOf(page, name)).toBeVisible();
    await expect.poll(() => texts(page, name)).toEqual(before);

    await checkRemovals(page, name);

    await reopen(page, info);
    await palette(page, ">Edit text");
    await open(page, name);
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.type("Then ");
    await finish(page);
    const changed = `Then ${text}`.slice(0, NAME_LENGTH);
    await expect(frameOf(page, changed)).toBeVisible();
    await checkRemovals(page, changed);

    await deleteText(page, changed);
    await reopen(page, info);
    await palette(page, ">Edit text");
    await expect.poll(() => texts(page)).toEqual(before);
  });
}

/** @param page Browser tab. @param name What it is called. @returns The marks of that name on the pages. */
const marks = (page: Page, name: string) => page.locator(`[data-page] [data-annotation][aria-label="${name}"]`);

/**
 * Moves a mark that was just made, deletes it and saves it, with undo and redo on the way.
 * @param page Browser tab, with the mark on the first page.
 * @param info The test.
 * @param name What the mark is called.
 * @param movable Whether it can be dragged; what marks text stays on it.
 * @returns Once the saved file has it and, after another delete, no longer has it.
 */
async function checkMark(page: Page, info: TestInfo, name: string, movable = true) {
  const mark = marks(page, name);
  // Marks can be picked only while no tool that makes them is in hand.
  await palette(page, ">Select");
  await expect(mark).toHaveCount(1);
  await palette(page, ">Undo");
  await expect(mark).toHaveCount(0);
  await palette(page, ">Redo");
  await expect(mark).toHaveCount(1);
  /** @param target The mark. @returns Its corner, in whole pixels. */
  const corner = async (target: Locator) => {
    const { x, y } = await bounds(target);
    return [Math.round(x), Math.round(y)];
  };
  /** @param at Where the mark should be. @returns Once it is there, give or take the rounding of a drag. */
  const isAt = (at: number[]) =>
    expect
      .poll(async () => Math.max(...(await corner(mark)).map((value, index) => Math.abs(value - at[index]!))))
      .toBeLessThanOrEqual(1);
  if (movable) {
    const from = await corner(mark);
    const to = [from[0]! + 60, from[1]! + 40];
    await drag(page, await middle(mark), { x: 60, y: 40 });
    await isAt(to);
    await palette(page, ">Undo");
    await isAt(from);
    await palette(page, ">Redo");
    await isAt(to);
  }
  /** @returns Once the mark is deleted. */
  const remove = async () => {
    await mark.focus();
    await page.keyboard.press("Delete");
    await expect(mark).toHaveCount(0);
  };
  await remove();
  await palette(page, ">Undo");
  await expect(mark).toHaveCount(1);
  const place = await corner(mark);
  await reopen(page, info);
  await palette(page, ">Fit page");
  await expect(mark).toHaveCount(1);
  await isAt(place);
  await palette(page, ">Select");
  await remove();
  await reopen(page, info);
  await expect(marks(page, name)).toHaveCount(0);
}

/** @param page Browser tab. @returns The first page's box once a file is open and fits the window. */
async function openToMark(page: Page) {
  await page.addInitScript(() => Object.defineProperty(window, "showSaveFilePicker", { value: undefined }));
  await page.goto("/app");
  await openPdf(page, corpus("text.pdf"));
  await palette(page, ">Fit page");
  return bounds(await rendered(page));
}

test("images: insert, move, delete, undo and save", async ({ page }, info) => {
  const sheet = await openToMark(page);
  await palette(page, ">Image");
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAEklEQVR4nGO4IyLyHx9mGBkKAFrGgMFixwLpAAAAAElFTkSuQmCC";
  await page
    .locator('input[accept="image/png,image/jpeg"]')
    .first()
    .setInputFiles({ name: "picture.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await expect(page.getByText(/picture.png · 8 × 8/)).toBeVisible();
  await page.mouse.move(sheet.x + sheet.width * 0.3, sheet.y + sheet.height * 0.6);
  await page.mouse.down();
  await page.mouse.move(sheet.x + sheet.width * 0.5, sheet.y + sheet.height * 0.75, { steps: 8 });
  await page.mouse.up();
  await checkMark(page, info, "Image");
});

test("signatures: sign, move, delete, undo and save", async ({ page }, info) => {
  await openToMark(page);
  await sign(page, false, 0.15);
  await checkMark(page, info, "Signature");
});

for (const [tool, name] of [
  ["Highlight", "Highlight"],
  ["Rectangle", "Rectangle"],
  ["Draw", "Drawing"],
  ["Note", "Note"],
] as const) {
  test(`annotations: ${tool}, move, delete, undo and save`, async ({ page }, info) => {
    const sheet = await openToMark(page);
    const at = { x: sheet.x + sheet.width * 0.2, y: sheet.y + sheet.height * 0.5 };
    await palette(page, `>${tool}`);
    if (tool === "Note") {
      await page.mouse.click(at.x, at.y);
      await page.getByRole("textbox", { name: "Add a comment" }).fill("Ask the crew");
      await page.getByLabel("Send", { exact: true }).click();
    } else if (tool === "Highlight") {
      // Along the first line, from the margin to past its end.
      const start = { x: sheet.x + sheet.width * 0.08, y: sheet.y + sheet.height * 0.106 };
      await drag(page, start, { x: sheet.width * 0.7, y: 0 });
    } else await drag(page, at, { x: 180, y: 30 });
    await checkMark(page, info, name, tool !== "Highlight");
  });
}

/** @param path A PDF. @returns The value of each of its first page's fields, read by another program. */
function fieldValues(path: string): Record<string, string> {
  const script = [
    "import json,sys",
    "from pypdf import PdfReader",
    "found={}",
    "for ref in PdfReader(sys.argv[1]).pages[0]['/Annots']:",
    "  field=ref.get_object()",
    "  field=field if '/T' in field else field['/Parent'].get_object()",
    "  found[field['/T']]=str(field.get('/V',''))",
    "print(json.dumps(found))",
  ].join("\n");
  return JSON.parse(execFileSync("python3", ["-c", script, path], { encoding: "utf8" }));
}

test("forms: fill in, change, clear, undo and save", async ({ page }, info) => {
  await page.addInitScript(() => Object.defineProperty(window, "showSaveFilePicker", { value: undefined }));
  await page.goto("/app");
  await openPdf(page, corpus("form.pdf"));
  const sheet = page.getByRole("group", { name: "Page 1", exact: true });
  /** @param name A field. @returns Its control on the first page. */
  const field = (name: string) => sheet.getByLabel(name, { exact: true });
  /** @param values The text, tick, option and choice that should be there. @returns Once they are. */
  const shows = async (values: { name: string; contact: boolean; visit: number; site: string }) => {
    await expect(field("full_name")).toHaveValue(values.name);
    await expect(field("contact")).toBeChecked({ checked: values.contact });
    await expect(field("visit").nth(values.visit)).toBeChecked();
    await expect(field("site")).toHaveValue(values.site);
  };
  const empty = { name: "", contact: false, visit: 0, site: "Headland" };
  const filled = { name: "Ada Harbour", contact: true, visit: 1, site: "Dunes" };
  await shows(empty);
  await field("full_name").fill("Ada Harbour");
  await field("full_name").press("Enter");
  await field("contact").check({ force: true });
  await field("visit").nth(1).check({ force: true });
  await field("site").selectOption("Dunes");
  await shows(filled);
  for (let step = 0; step < 4; step++) await palette(page, ">Undo");
  await shows(empty);
  for (let step = 0; step < 4; step++) await palette(page, ">Redo");
  await shows(filled);
  const saved = fieldValues(await reopen(page, info));
  expect(saved).toMatchObject({ full_name: "Ada Harbour", contact: "/Yes", site: "Dunes" });
  await shows(filled);

  await field("full_name").fill("");
  await field("full_name").press("Enter");
  await field("contact").uncheck({ force: true });
  await field("visit").first().check({ force: true });
  await field("site").selectOption("Headland");
  await shows(empty);
  const cleared = fieldValues(await reopen(page, info));
  expect(cleared).toMatchObject({ full_name: "", contact: "/Off", site: "Headland" });
  expect(cleared.visit).not.toBe(saved.visit);
  await shows(empty);
});
