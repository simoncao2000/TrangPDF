import { expect, test, type Page } from "playwright/test";
import { samples } from "../packages/core/src/testing/corpus-pages";
import { bounds, corpus, openPdf, palette, singlePage } from "./helpers";

type Box = Awaited<ReturnType<typeof bounds>>;

// A mouse, so that the bar floats beside the text as on a computer.
test.use({ hasTouch: false });

const names = ["Courier", "Courier-Bold", "Courier-Oblique"] as const;

/** @param page The editor. @returns The open editor's paragraphs. */
const paragraphs = (page: Page) =>
  page.getByRole("textbox", { name: /^(New|Page|Paragraph) text$/ }).locator("xpath=./*");

/** @param page The editor. @param name The line's text. @returns The line's frame. */
const frame = (page: Page, name: string) => page.getByRole("button", { name: `Edit text: ${name}`, exact: true });

/** @param page The editor. @returns The frame around everything the box picked. */
const rangeOf = (page: Page) => page.getByRole("button", { name: "Selected text range" });

/** @param page The editor. @returns The first page's texts, top to bottom, while Edit text is in hand. */
const texts = (page: Page) =>
  page
    .getByRole("group", { name: "Page 1", exact: true })
    .locator("[data-text-line]")
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("aria-label")!.replace("Edit text: ", "")));

/** @param page The editor. @returns The boxes of the first lines and all texts of the page, with Select in hand. */
async function openLines(page: Page) {
  await page.goto("/app");
  await openPdf(page, corpus(samples.standard.file));
  await palette(page, ">Edit text");
  await frame(page, names[2]).scrollIntoViewIfNeeded();
  const boxes = await Promise.all(names.map((name) => bounds(frame(page, name))));
  const before = await texts(page);
  await palette(page, ">Select");
  await expect(frame(page, names[0])).toHaveCount(0);
  return { boxes, before, left: before.filter((text) => !names.some((name) => name === text)) };
}

/** @param page The editor. @param boxes The lines' boxes. @returns Once a box holds all of them. */
async function pick(page: Page, boxes: readonly Box[]) {
  const [first, last] = [boxes[0]!, boxes.at(-1)!];
  await page.mouse.move(first.x - 20, first.y - 6);
  await page.mouse.down();
  await page.mouse.move(last.x + 20, last.y + last.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(rangeOf(page)).toHaveCount(1);
}

/** @param box A box. @returns Its middle. */
const middle = ({ x, y, width, height }: Box) => ({ x: x + width / 2, y: y + height / 2 });

/** @param page The editor. @returns Once an open box is closed by a press on empty paper. */
async function pressPaper(page: Page) {
  const paper = await bounds(page.getByRole("group", { name: "Page 1", exact: true }));
  await page.mouse.click(paper.x + paper.width - 10, 600);
  await expect(page.locator("[data-page-text-editor]")).toHaveCount(0);
}

/**
 * Sends a clipboard event to whatever has the focus, as the keys do.
 * @param page The editor.
 * @param type The event.
 * @param given What a paste brings.
 * @returns What a copy or cut put on the clipboard.
 */
const clipboard = (page: Page, type: "copy" | "cut" | "paste", given: { text?: string; html?: string } = {}) =>
  page.evaluate(
    ({ type, given }) => {
      const clipboardData = new DataTransfer();
      if (given.text) clipboardData.setData("text/plain", given.text);
      if (given.html) clipboardData.setData("text/html", given.html);
      const target = document.activeElement ?? document.body;
      target.dispatchEvent(new ClipboardEvent(type, { clipboardData, bubbles: true, cancelable: true }));
      return { text: clipboardData.getData("text/plain"), html: clipboardData.getData("text/html") };
    },
    { type, given },
  );

/** @param page The editor. @returns Once Edit text is in hand; in the palette it stands below "Undo edit text". */
async function toEditText(page: Page) {
  const tool = page.getByRole("button", { name: "Edit text", exact: true });
  await tool.click();
  await expect(tool).toHaveAttribute("aria-pressed", "true");
}

test("a click in a Select box opens all of it as one text, and one undo takes the edit back", async ({ page }) => {
  const { boxes, before } = await openLines(page);
  await pick(page, boxes);
  const { x, y } = middle(boxes[1]!);
  await page.mouse.click(x, y);
  await expect(paragraphs(page)).toHaveText([...names]);
  await page.keyboard.press("End");
  await page.keyboard.type(" too");
  await expect(paragraphs(page)).toHaveText([names[0], `${names[1]} too`, names[2]]);
  await pressPaper(page);
  const edited = before.map((text) => (text === names[1] ? `${text} too` : text));
  await toEditText(page);
  await expect.poll(() => texts(page)).toEqual(edited);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => texts(page)).toEqual(before);
});

test("a click on the white space in a Select box puts the caret after the paragraph on that row", async ({ page }) => {
  const { boxes, before } = await openLines(page);
  const right = Math.max(...boxes.map(({ x, width }) => x + width));
  const undo = page.getByRole("button", { name: "Undo", exact: true }).first();
  // On the box's border as well as inside it, with one click or two.
  for (const [index, inset, clickCount] of [
    [0, 15, 1],
    [0, 15, 2],
    [1, 15, 1],
    [1, 1, 1],
  ] as const) {
    await pick(page, boxes);
    await page.mouse.click(right - inset, middle(boxes[index]!).y, { clickCount, delay: 40 });
    await expect(paragraphs(page)).toHaveText([...names]);
    await page.keyboard.type("!");
    await expect(paragraphs(page)).toHaveText(names.map((name, at) => (at === index ? `${name}!` : name)));
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-page-text-editor]")).toHaveCount(0);
  }
  await expect(undo).toBeDisabled();

  // A drag from the same place still draws a new box.
  await pick(page, boxes);
  await page.mouse.move(right - 15, middle(boxes[0]!).y);
  await page.mouse.down();
  await page.mouse.move(boxes[0]!.x + 5, middle(boxes[0]!).y + 1, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator("[data-text-line]")).toHaveCount(1);
  await expect(paragraphs(page)).toHaveCount(0);
  await toEditText(page);
  await expect.poll(() => texts(page)).toEqual(before);
});

test("typing over a paragraph picked with three clicks leaves the next one alone", async ({ page }) => {
  const { boxes } = await openLines(page);
  await pick(page, boxes);
  await page.keyboard.press("Enter");
  await expect(paragraphs(page)).toHaveText([...names]);
  const { x, y } = middle(boxes[1]!);
  await page.mouse.click(x, y, { clickCount: 3, delay: 40 });
  await page.keyboard.type("New");
  await expect(paragraphs(page)).toHaveText([names[0], "New", names[2]]);
});

test("Escape closes a box opened as one text without a change", async ({ page }) => {
  const { boxes, before } = await openLines(page);
  await pick(page, boxes);
  await page.keyboard.press("Enter");
  await expect(paragraphs(page)).toHaveText([...names]);
  const placed = await paragraphs(page).evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().y));
  for (const [index, top] of placed.entries()) expect(Math.abs(top - boxes[index]!.y)).toBeLessThan(8);
  await page.keyboard.type("x");
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-page-text-editor]")).toHaveCount(0);
  await toEditText(page);
  await expect.poll(() => texts(page)).toEqual(before);
  await expect(page.getByRole("button", { name: /^Undo/ }).first()).toBeDisabled();
});

test("a paragraph deleted inside the open box leaves the page", async ({ page }) => {
  const { boxes, before, left } = await openLines(page);
  await pick(page, boxes);
  await page.getByRole("button", { name: "Edit selected text" }).click();
  await expect(paragraphs(page)).toHaveText([...names]);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("One line");
  await pressPaper(page);
  await toEditText(page);
  await expect.poll(() => texts(page)).toEqual(["One line", ...left]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => texts(page)).toEqual(before);
});

for (const key of ["Delete", "Backspace"]) {
  test(`${key} removes everything in the box as one step`, async ({ page }) => {
    const { boxes, before, left } = await openLines(page);
    await pick(page, boxes);
    await page.keyboard.press(key);
    await expect(rangeOf(page)).toHaveCount(0);
    await toEditText(page);
    await expect.poll(() => texts(page)).toEqual(left);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => texts(page)).toEqual(before);
  });
}

test("copy takes the whole box with its look and changes nothing", async ({ page }) => {
  const { boxes } = await openLines(page);
  await pick(page, boxes);
  const copied = await clipboard(page, "copy");
  expect(copied.text).toBe(names.join("\n"));
  expect(copied.html).toContain("Courier");
  await expect(rangeOf(page)).toHaveCount(1);
  await toEditText(page);
  await expect.poll(() => texts(page)).toContain(names[0]);
});

test("a cut box can be pasted back where it was or at another place", async ({ page }) => {
  const { boxes, before } = await openLines(page);
  await pick(page, boxes);
  const cut = await clipboard(page, "cut");
  expect(cut.text).toBe(names.join("\n"));
  const paper = await bounds(page.getByRole("group", { name: "Page 1", exact: true }));
  const place = { x: paper.x + paper.width * 0.6, y: boxes[1]!.y };
  await page.mouse.click(place.x, place.y);
  await page.waitForTimeout(300);
  await clipboard(page, "paste", cut);
  await expect(paragraphs(page)).toHaveText([...names]);
  const open = await bounds(paragraphs(page).first());
  expect(Math.abs(open.x - place.x)).toBeLessThan(6);
  await pressPaper(page);
  await toEditText(page);
  await expect.poll(async () => (await texts(page)).toSorted()).toEqual(before.toSorted());
});

test("a paste puts the clipboard's text in place of the whole box", async ({ page }) => {
  const { boxes, before, left } = await openLines(page);
  await pick(page, boxes);
  await clipboard(page, "paste", { text: "First\nSecond" });
  await expect(paragraphs(page)).toHaveText(["First", "Second"]);
  await pressPaper(page);
  await toEditText(page);
  await expect.poll(async () => (await texts(page)).join(" ")).toBe(["First", "Second", ...left].join(" "));
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => texts(page)).toEqual(before);
});

test("a paste with nothing picked and no place pressed says what to do", async ({ page }) => {
  await openLines(page);
  await clipboard(page, "paste", { text: "Lost" });
  await expect(page.getByText("Click an empty place on the page, then paste")).toBeVisible();
  await expect(page.locator("[data-page-text-editor]")).toHaveCount(0);
});

test("a drag that starts on any line of the box moves all of it", async ({ page }) => {
  const { boxes } = await openLines(page);
  await pick(page, boxes);
  /** @returns The left edge of each line's frame. */
  const lefts = () =>
    Promise.all(names.map((name) => frame(page, name).evaluate((node) => node.getBoundingClientRect().x)));
  const before = await lefts();
  const { x, y } = middle(boxes[2]!);
  await page.keyboard.down("Alt");
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await expect
    .poll(async () => (await lefts()).map((left, index) => Math.round(left - before[index]!)))
    .toEqual([40, 40, 40]);
  await expect(rangeOf(page)).toHaveCount(1);
});

test("cells side by side open as one text, and an edit changes only its own cell", async ({ page }, info) => {
  await page.goto("/app");
  await openPdf(page, await singlePage(info, samples.invoice));
  await toEditText(page);
  await expect(frame(page, "INVOICE")).toBeAttached();
  /** @returns Each text and where it starts, in whole pixels. */
  const places = async () =>
    page.locator("[data-text-line]").evaluateAll((nodes) =>
      nodes.map((node) => {
        const { x, y } = node.getBoundingClientRect();
        return `${node.getAttribute("aria-label")!} ${Math.round(x)} ${Math.round(y)}`;
      }),
    );
  const before = await places();
  const [top, bottom] = [await bounds(frame(page, "INVOICE")), await bounds(frame(page, "$555.50"))];
  await palette(page, ">Select");
  await pick(page, [top, bottom]);
  await page.keyboard.press("Enter");
  await expect(paragraphs(page).last()).toHaveText("$555.50");
  await page.keyboard.type(" 7");
  await pressPaper(page);
  await toEditText(page);
  const edited = before.map((place) => place.replace("$555.50", "$555.50 7"));
  await expect.poll(async () => (await places()).toSorted()).toEqual(edited.toSorted());
});

test("columns that do not line up are edited one paragraph at a time", async ({ page }, info) => {
  await page.goto("/app");
  await openPdf(page, await singlePage(info, samples.paper));
  await toEditText(page);
  const [left, right] = [
    page.getByRole("button", { name: /^Edit text: The survey crew/ }).first(),
    page.getByRole("button", { name: /^Edit text: Volunteers kept/ }).first(),
  ];
  const [first, last] = [await bounds(left), await bounds(right)];
  await pick(page, [first, { ...last, width: 0 }]);
  await page.getByRole("button", { name: "Merge lines" }).click();
  await palette(page, ">Select");
  const paper = await bounds(page.getByRole("group", { name: "Page 1", exact: true }));
  await page.mouse.move(paper.x + paper.width - 6, first.y + 4);
  await page.mouse.down();
  await page.mouse.move(first.x + 40, last.y + last.height - 6, { steps: 8 });
  await page.mouse.up();
  await expect(rangeOf(page)).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page.getByText("These paragraphs stand side by side, so edit them one at a time")).toBeVisible();
  await page.mouse.click(paper.x + paper.width * 0.7, last.y + last.height / 2);
  await expect(paragraphs(page)).toHaveCount(1);
  await expect(paragraphs(page)).toContainText("Volunteers kept");
  await page.keyboard.press("Escape");
  await expect(paragraphs(page)).toHaveCount(0);

  // The space between the columns belongs to the one on its left.
  await page.mouse.move(paper.x + paper.width - 6, first.y + 4);
  await page.mouse.down();
  await page.mouse.move(first.x + 40, last.y + last.height - 6, { steps: 8 });
  await page.mouse.up();
  await expect(rangeOf(page)).toHaveCount(1);
  const columns = await page
    .locator("[data-text-line]")
    .evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().toJSON() as DOMRect).sort((a, b) => a.left - b.left),
    );
  const [one, two] = [columns[0]!, columns.at(-1)!];
  expect(one.right).toBeLessThan(two.left);
  await page.mouse.click((one.right + two.left) / 2, two.top + 20);
  await expect(paragraphs(page).first()).toContainText("The survey crew");
  await page.keyboard.type(" END");
  await expect(paragraphs(page).filter({ hasText: / END$/ })).toHaveCount(1);
  await expect(paragraphs(page).filter({ hasText: /^Volunteers kept/ })).toHaveCount(0);
});
