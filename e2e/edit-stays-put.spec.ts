/** Opening a text never moves the page under the finger that pressed it. */
import { expect, test, type Page } from "playwright/test";
import { samples } from "../packages/core/src/testing/corpus-pages";
import { bounds, palette, singlePage } from "./helpers";
import { openForEditing, painted, paper } from "./text-frames";

/** Longer than the editor waits for the on-screen keyboard. */
const SETTLED_MS = 450;
/** How tall the pretended keyboard is. */
const KEYBOARD = 300;

/** @param page Browser tab. @returns The open text. */
const editorOf = (page: Page) => page.getByRole("textbox", { name: /^(Page|Paragraph) text$/ });

/** @param page Browser tab. @param width How wide the first page has to be, in pixels. @returns Once it is. */
async function zoomTo(page: Page, width: number) {
  while ((await paper(page)).width < width - 1) {
    const before = (await paper(page)).width;
    await palette(page, ">Zoom in");
    await expect.poll(async () => (await paper(page)).width).toBeGreaterThan(before);
  }
  await palette(page, ">Edit text");
}

/**
 * Scrolls to the middle of the page and finds a text that shows.
 * @param page Browser tab.
 * @param near Where to look, as shares of the visible part.
 * @returns A place in the text nearest to it.
 */
async function textNear(page: Page, near: { x: number; y: number }) {
  await page.getByLabel("Document pages").evaluate((view) => {
    view.scrollTo((view.scrollWidth - view.clientWidth) / 2, Math.min(300, view.scrollHeight / 4));
  });
  await painted(page);
  const view = await bounds(page.getByLabel("Document pages"));
  const at = await page.evaluate(
    ({ x, y }) => {
      const places = [...document.querySelectorAll('[data-page] [aria-label^="Edit text: "]')].flatMap((frame) => {
        const { left, right, top, bottom } = frame.getBoundingClientRect();
        const place = { x: Math.max(left + 6, Math.min(x, right - 6)), y: Math.max(top + 6, Math.min(y, bottom - 6)) };
        return document.elementFromPoint(place.x, place.y) === frame ? [place] : [];
      });
      const far = (place: { x: number; y: number }) => Math.hypot(place.x - x, place.y - y);
      return places.sort((a, b) => far(a) - far(b))[0];
    },
    { x: view.x + view.width * near.x, y: view.y + view.height * near.y },
  );
  return at!;
}

/** @param page Browser tab. @param at Where to press. @returns Once the text there is open and nothing moves. */
async function openAt(page: Page, at: { x: number; y: number }) {
  await page.touchscreen.tap(at.x, at.y);
  await expect(editorOf(page)).toBeFocused();
  await page.waitForTimeout(SETTLED_MS);
}

/** @param page Browser tab. @returns Where the caret is. */
const caret = (page: Page) =>
  page.evaluate(() => {
    const { left, top, bottom } = getSelection()!.getRangeAt(0).getClientRects()[0]!;
    return { left, top, bottom };
  });

const PLACES = [
  { x: 0.5, y: 0.35 },
  { x: 0.8, y: 0.8 },
  { x: 0.2, y: 0.5 },
];

for (const where of ["desktop", "phone gestures"]) {
  for (const [name, sample] of [
    ["one column", samples.letter],
    ["two columns", samples.paper],
  ] as const) {
    test(`${where}: opening and closing text zoomed in leaves the page where it is, ${name}`, async ({
      page,
    }, info) => {
      await openForEditing(page, await singlePage(info, sample));
      for (const width of [816, 1632, 2448]) {
        await zoomTo(page, width);
        for (const near of PLACES) {
          const at = await textNear(page, near);
          const home = await paper(page);
          await openAt(page, at);
          expect(await paper(page), `open at ${width} px, ${JSON.stringify(near)}`).toEqual(home);
          const { left, top, bottom } = await caret(page);
          // A press past the end of a line goes to its end.
          expect(left).toBeLessThan(at.x + width / 40);
          expect(at.y).toBeGreaterThan(top - 12);
          expect(at.y).toBeLessThan(bottom + 12);
          await page.keyboard.press("Escape");
          await expect(editorOf(page)).toHaveCount(0);
          await page.waitForTimeout(100);
          expect(await paper(page), `closed at ${width} px, ${JSON.stringify(near)}`).toEqual(home);
        }
      }
    });
  }
}

for (const where of ["desktop", "phone gestures"]) {
  test(`${where}: editing zoomed in leaves the page where it is`, async ({ page }, info) => {
    await openForEditing(page, await singlePage(info, samples.letter));
    for (const width of [816, 1632, 2448]) {
      await zoomTo(page, width);
      const at = await textNear(page, { x: 0.5, y: 0.35 });
      const home = await paper(page);
      /** @param what What was done. @returns Once the page is seen to be where it was. */
      const still = async (what: string) => {
        await page.waitForTimeout(SETTLED_MS);
        expect(await paper(page), `${what} at ${width} px`).toEqual(home);
      };
      await openAt(page, at);
      const box = await bounds(editorOf(page));
      const from = Math.max(box.x, 0);
      const across = Math.min(box.x + box.width, page.viewportSize()!.width) - from;
      const line = (await caret(page)).top + 4;
      await page.touchscreen.tap(from + across * 0.4, line);
      await still("another place in the text");
      await page.keyboard.type("abc");
      await expect(editorOf(page)).toContainText("abc");
      await still("typing");
      for (const _ of "abc") await page.keyboard.press("Backspace");
      await still("deleting");
      for (const _ of "ab") await page.keyboard.press("Shift+ArrowLeft");
      await page
        .getByRole("toolbar", { name: "Text formatting" })
        .getByRole("button", { name: "Bold", exact: true })
        .tap();
      await still("bold");
      await page.keyboard.type("new");
      await expect(editorOf(page)).toContainText("new");
      await still("typing over");
      await openAt(page, await textNear(page, { x: 0.5, y: 0.7 }));
      await still("another text");
      await page.keyboard.press("Escape");
      await expect(editorOf(page)).toHaveCount(0);
      await still("closing");
    }
  });
}

test("phone gestures: opening text at the end of the document leaves the page where it is", async ({ page }, info) => {
  await openForEditing(page, await singlePage(info, samples.paper));
  await zoomTo(page, 612);
  const view = page.getByLabel("Document pages");
  await view.evaluate((element) => element.scrollTo(0, element.scrollHeight));
  await painted(page);
  const home = await paper(page);
  const at = await page.evaluate(() => {
    for (let y = innerHeight / 2; y > 100; y -= 6)
      for (let x = 20; x < innerWidth; x += 40) {
        const label = document.elementFromPoint(x, y)?.getAttribute("aria-label");
        if (label?.startsWith("Edit text: ")) return { x, y };
      }
    return null;
  });
  await openAt(page, at!);
  expect(await paper(page)).toEqual(home);
  await page.keyboard.press("Escape");
  await expect(editorOf(page)).toHaveCount(0);
  await page.waitForTimeout(100);
  expect(await paper(page)).toEqual(home);
});

test("phone gestures: opening text low on the screen does not press the bar that comes up there", async ({
  page,
}, info) => {
  await openForEditing(page, await singlePage(info, samples.paper));
  await zoomTo(page, 1632);
  await openAt(page, await textNear(page, { x: 0.5, y: 0.35 }));
  const strip = await bounds(page.getByRole("toolbar", { name: "Text formatting" }));
  await page.keyboard.press("Escape");
  await expect(editorOf(page)).toHaveCount(0);
  const at = { x: 20, y: strip.y + 20 };
  const view = page.getByLabel("Document pages");
  await expect
    .poll(async () => {
      await view.evaluate((element) => element.scrollBy(0, 5));
      return page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.getAttribute("aria-label"), at);
    })
    .toMatch(/^Edit text: /);
  await openAt(page, at);
  await expect(page.getByRole("dialog", { name: "Font" })).toHaveCount(0);
  await page.getByRole("button", { name: /^Font: / }).tap();
  await expect(page.getByRole("dialog", { name: "Font" })).toBeVisible();
});

test("phone gestures: the keyboard moves the page only when it covers the line, and only up", async ({
  page,
}, info) => {
  await page.addInitScript((keyboard) => {
    const viewport = window.visualViewport!;
    const height = Object.getOwnPropertyDescriptor(VisualViewport.prototype, "height")!;
    Object.defineProperty(viewport, "height", {
      get: () =>
        height.get!.call(viewport) - (document.activeElement?.closest("[contenteditable=true]") ? keyboard : 0),
    });
    document.addEventListener("focusin", () => setTimeout(() => viewport.dispatchEvent(new Event("resize")), 150));
  }, KEYBOARD);
  await openForEditing(page, await singlePage(info, samples.paper));
  await zoomTo(page, 1632);
  const free = page.viewportSize()!.height - KEYBOARD;

  const high = await textNear(page, { x: 0.3, y: 0.2 });
  const home = await paper(page);
  await openAt(page, high);
  expect(await paper(page)).toEqual(home);
  await page.keyboard.press("Escape");
  await expect(editorOf(page)).toHaveCount(0);

  const low = await textNear(page, { x: 0.7, y: 0.8 });
  expect(low.y).toBeGreaterThan(free);
  await openAt(page, low);
  const moved = await paper(page);
  expect(moved.x).toBe(home.x);
  const strip = await bounds(page.getByRole("toolbar", { name: "Text formatting" }));
  const { top, bottom } = await caret(page);
  expect(bottom).toBeLessThanOrEqual(strip.y);
  // No further than it takes.
  expect(strip.y - bottom).toBeLessThan(bottom - top);
});
