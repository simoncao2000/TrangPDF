import { samples } from "../packages/core/src/testing/corpus-pages";
import { expect, test, type Page } from "playwright/test";
import { bounds, corpus, download, palette, rendered, singlePage } from "./helpers";
import { frameOf, openForEditing, painted } from "./text-frames";

/** How a piece of open text looks. */
interface Look {
  text: string;
  size: number;
  color: string;
  family: string;
  style: string;
}

/** @param page Browser tab. @returns The open box's text. */
const box = (page: Page) => page.getByRole("textbox", { name: /^(New|Page|Paragraph) text$/ });

/** @param page Browser tab. @param name A choice. @returns The button that sets a paste that way. */
const choice = (page: Page, name: string) =>
  page.getByRole("group", { name: "Paste options" }).getByRole("button", { name, exact: true });

/** @param page Browser tab. @returns How the open text looks, one list per paragraph, equal neighbours joined. */
async function looks(page: Page): Promise<Look[][]> {
  return box(page).evaluate((root) =>
    [...root.children].map((paragraph) => {
      const found: Look[] = [];
      for (const node of paragraph.querySelectorAll<HTMLElement>("[data-lexical-text]")) {
        const { fontWeight, fontStyle, textDecorationLine, color } = getComputedStyle(node);
        const [red = 0, green = 0, blue = 0] = color.match(/\d+/g)!.map(Number);
        const look = {
          text: node.textContent!,
          size: Number(/\* ([\d.]+)\)/.exec(node.style.fontSize)?.[1]),
          color: "#" + [red, green, blue].map((channel) => channel.toString(16).padStart(2, "0")).join(""),
          family: node.style.fontFamily.replaceAll('"', ""),
          style: [
            Number(fontWeight) >= 600 && "bold",
            fontStyle === "italic" && "italic",
            textDecorationLine.includes("underline") && "underline",
          ]
            .filter(Boolean)
            .join(" "),
        };
        const last = found.at(-1);
        const same = last && JSON.stringify({ ...last, text: "" }) === JSON.stringify({ ...look, text: "" });
        if (same) last.text += look.text;
        else found.push(look);
      }
      return found;
    }),
  );
}

/** @param page Browser tab. @returns The open text, one line per paragraph. */
const words = async (page: Page) => (await looks(page)).map((line) => line.map(({ text }) => text).join(""));

/**
 * Pastes what another app would have put on the clipboard.
 * @param page Browser tab.
 * @param html The formatted text.
 * @param plain The same without its format.
 * @returns After the paste.
 */
async function paste(page: Page, html: string, plain: string) {
  await box(page).evaluate(
    (root, data) => {
      const clipboardData = new DataTransfer();
      if (data.html) clipboardData.setData("text/html", data.html);
      clipboardData.setData("text/plain", data.plain);
      root.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    },
    { html, plain },
  );
}

/**
 * Opens a box for new text.
 * @param page Browser tab.
 * @param y Where, as a share of the page's height.
 * @param number The page.
 * @returns Once it can be typed in.
 */
async function startText(page: Page, y = 0.5, number = 1) {
  const sheet = await bounds(await rendered(page, number));
  await palette(page, ">Add text");
  await page.mouse.click(sheet.x + sheet.width * 0.15, sheet.y + sheet.height * y);
  await expect(box(page)).toBeFocused();
}

/** @param page Browser tab. @returns Once the open text is on the page. */
async function finish(page: Page) {
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(box(page)).toHaveCount(0);
  await palette(page, ">Edit text");
}

/** The font's file, whose name has a hash in a built site. */
const SLOW_FONT = /\/playpen-sans[^/]*\.ttf$/;

/** @param page Browser tab. @returns Lets the slow font load once it was asked for, which it does not before. */
async function holdFont(page: Page) {
  const held = Promise.withResolvers<void>();
  let asked = false;
  await page.route(SLOW_FONT, async (route) => {
    asked = true;
    await held.promise;
    await route.continue();
  });
  return async () => {
    await expect.poll(() => asked).toBe(true);
    held.resolve();
  };
}

/** @param page Browser tab. @returns What was copied last. */
const clipboard = (page: Page) =>
  page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const read = async (type: string) =>
      item!.types.includes(type) ? await (await item!.getType(type)).text() : undefined;
    return { html: await read("text/html"), plain: await read("text/plain") };
  });

const RICH =
  '<meta charset="utf-8"><p style="font-family: Georgia, serif; font-size: 24px; color: rgb(192, 0, 0)">' +
  'One <b>bold</b> and <i>slanted</i></p><p style="font-family: Arial; font-size: 10pt"><u>Second</u> line</p>';
const RICH_PLAIN = "One bold and slanted\nSecond line";
const RED = { size: 18, color: "#c00000" };
const SMALL = { size: 10, color: "#000000" };

test("a formatted paste keeps its look, and can match the document or be plain instead", async ({ page }, info) => {
  await openForEditing(page, corpus("text.pdf"));
  await startText(page);
  await page.keyboard.type("Before ");
  const [[typed]] = (await looks(page)) as [[Look]];
  await paste(page, RICH, RICH_PLAIN);

  const kept = [
    [
      { text: "Before ", style: "" },
      { text: "One ", style: "", ...RED },
      { text: "bold", style: "bold", ...RED },
      { text: " and ", style: "", ...RED },
      { text: "slanted", style: "italic", ...RED },
    ],
    [
      { text: "Second", style: "underline", ...SMALL },
      { text: " line", style: "", ...SMALL },
    ],
  ];
  expect(await looks(page)).toMatchObject(kept);
  expect((await looks(page))[0]![1]!.family).toContain("Times");
  expect((await looks(page))[1]![1]!.family).toContain("Helvetica");
  await expect(choice(page, "Keep formatting")).toHaveAttribute("aria-pressed", "true");

  await choice(page, "Match document").click();
  await expect(choice(page, "Match document")).toHaveAttribute("aria-pressed", "true");
  expect(await looks(page)).toEqual([
    [
      { ...typed, text: "Before One " },
      { ...typed, text: "bold", style: "bold" },
      { ...typed, text: " and " },
      { ...typed, text: "slanted", style: "italic" },
    ],
    [
      { ...typed, text: "Second", style: "underline" },
      { ...typed, text: " line" },
    ],
  ]);

  await choice(page, "Plain text").click();
  expect(await looks(page)).toEqual([
    [{ ...typed, text: "Before One bold and slanted" }],
    [{ ...typed, text: "Second line" }],
  ]);

  await choice(page, "Keep formatting").click();
  await expect(box(page)).toBeFocused();
  expect(await looks(page)).toMatchObject(kept);
  await page.keyboard.type("s");
  await expect(choice(page, "Keep formatting")).toHaveCount(0);
  expect((await looks(page))[1]!.at(-1)).toMatchObject({ text: " lines", ...SMALL });

  await finish(page);
  const frame = frameOf(page, "Before One bold and slanted");
  await expect(frame).toBeVisible();
  await expect(frameOf(page, "Second lines")).toBeVisible();
  await palette(page, ">Undo");
  await expect(frame).toHaveCount(0);
  await palette(page, ">Redo");
  await expect(frame).toBeVisible();

  const saved = info.outputPath("pasted.pdf");
  await download(page, saved);
  await openForEditing(page, saved);
  await frame.dblclick();
  await expect(box(page)).toBeFocused();
  const reopened = await looks(page);
  expect(reopened[0]!.map(({ text, style }) => [text.trim(), style])).toEqual([
    ["Before", ""],
    ["One", ""],
    ["bold", "bold"],
    ["and", ""],
    ["slanted", "italic"],
  ]);
  expect(reopened[0]!.slice(1).every(({ color, size }) => color === RED.color && Math.abs(size - 18) < 0.01)).toBe(
    true,
  );
});

test("text without a format of its own pastes as it is typed", async ({ page }) => {
  await openForEditing(page, corpus("text.pdf"));
  await startText(page);
  await page.keyboard.type("Before ");
  await paste(page, '<meta charset="utf-8"><p>one</p><p>two</p>', "one\n\ntwo");
  expect(await words(page)).toEqual(["Before one", "", "two"]);
  await paste(page, "", " three\nfour\n");
  expect(await words(page)).toEqual(["Before one", "", "two three", "four"]);
  await expect(page.getByRole("group", { name: "Paste options" })).toHaveCount(0);
});

test("Shift with the paste keys pastes the text alone", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openForEditing(page, corpus("text.pdf"));
  await startText(page);
  await page.keyboard.type("Before ");
  await page.evaluate(
    ([html, plain]) =>
      navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html!], { type: "text/html" }),
          "text/plain": new Blob([plain!], { type: "text/plain" }),
        }),
      ]),
    [RICH, RICH_PLAIN],
  );
  // What the browser makes of those keys; the test driver leaves it out.
  const browser = await context.newCDPSession(page);
  const key = { key: "v", code: "KeyV", windowsVirtualKeyCode: 86, commands: ["pasteAndMatchStyle"] };
  await browser.send("Input.dispatchKeyEvent", { type: "keyDown", ...key });
  await browser.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
  await expect.poll(() => words(page)).toEqual(["Before One bold and slanted", "Second line"]);
  expect((await looks(page)).map(({ length }) => length)).toEqual([1, 1]);
});

const CLIPBOARDS: { app: string; html: string; plain: string; lines: string[]; look: Partial<Look>; at?: string }[] = [
  {
    app: "Google Docs",
    html:
      '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr" ' +
      'style="margin:0pt"><span style="font-size:11pt;font-family:\'Times New Roman\',serif;color:#1155cc;' +
      'font-weight:400;font-style:normal;text-decoration:none;white-space:pre-wrap;">Plain </span><span ' +
      "style=\"font-size:11pt;font-family:'Times New Roman',serif;color:#1155cc;font-weight:700;" +
      'white-space:pre-wrap;">heavy</span></p><br><p dir="ltr"><span style="font-size:11pt">after</span></p></b>' +
      '<br class="Apple-interchange-newline">',
    plain: "Plain heavy\n\nafter",
    lines: ["Plain heavy", "", "after"],
    look: { size: 11, color: "#1155cc", style: "bold" },
    at: "heavy",
  },
  {
    app: "Word",
    html:
      '<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>@namespace o url("urn:o"); ' +
      "o|p {color: red}</style><style><!-- @font-face {font-family:Cambria;} " +
      'p.MsoNormal, li.MsoNormal {margin:0in; font-size:12.0pt; font-family:"Cambria",serif; color:#2E74B5;} ' +
      "--></style></head><body><!--StartFragment--><p class=MsoNormal>Body\r\ntext<o:p></o:p></p>" +
      "<p class=MsoNormal><o:p>&nbsp;</o:p></p>" +
      "<p class=MsoNormal style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'>" +
      "<span style='mso-list:Ignore'>·<span style='font:7.0pt \"Times New Roman\"'>&nbsp;&nbsp;&nbsp; </span>" +
      "</span></span><![endif]><b>Item</b></p><!--EndFragment--></body></html>",
    plain: "Body text\r\n\r\n•\tItem\r\n",
    lines: ["Body text", "", "• Item"],
    look: { size: 12, color: "#2e74b5", style: "bold" },
    at: "Item",
  },
  {
    app: "TextEdit",
    html:
      '<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.01//EN"><html><head><meta name="Generator" ' +
      'content="Cocoa HTML Writer"><style type="text/css">p.p1 {margin: 0.0px; font: 14.0px Courier; color: #ff2600} ' +
      'span.s1 {text-decoration: underline}</style></head><body><p class="p1">Typed <span class="s1">line</span></p>' +
      "</body></html>",
    plain: "Typed line",
    lines: ["Typed line"],
    look: { size: 14, color: "#ff2600", style: "underline" },
    at: "line",
  },
  {
    app: "a dark web page",
    html:
      '<meta charset="utf-8"><span style="color: rgb(236, 236, 236); background-color: rgb(33, 33, 33); ' +
      'font-size: 16px; font-weight: 600; display: inline !important">Bright</span>',
    plain: "Bright",
    lines: ["Bright"],
    look: { size: 12, color: "#000000", style: "bold" },
  },
  {
    app: "a table",
    html:
      "<table><tr><td style='color:blue'><p>a1</p></td><td>b1</td></tr>" +
      "<tr><td style='color:blue'>a2</td><td>b2</td></tr></table>",
    plain: "a1\tb1\na2\tb2",
    lines: ["a1 b1", "a2 b2"],
    look: { color: "#0000ff" },
    at: "a1",
  },
  {
    app: "a page with a formula",
    html:
      "<p><b>so </b><math><semantics><mrow><mi>x</mi><mo>=</mo><mn>2</mn></mrow>" +
      "<annotation>x{=}2</annotation></semantics></math><b> holds</b> <svg><title>Icon</title><text>ok</text></svg></p>",
    plain: "so x=2 holds ok",
    lines: ["so x=2 holds ok"],
    look: { style: "bold" },
    at: "holds",
  },
];

test("reads the clipboards of other apps", async ({ page }) => {
  await openForEditing(page, corpus("text.pdf"));
  for (const { app, html, plain, lines, look, at = lines[0]! } of CLIPBOARDS) {
    await startText(page);
    await paste(page, html, plain);
    expect(await words(page), app).toEqual(lines);
    const found = (await looks(page)).flat().find(({ text }) => text.trim() === at || text.trim().endsWith(` ${at}`));
    expect(found, app).toMatchObject(look);
    await box(page).press("ControlOrMeta+a");
    await page.keyboard.press("Delete");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(box(page)).toHaveCount(0);
  }
});

test("a line of the page takes a formatted paste as one line", async ({ page }) => {
  await openForEditing(page, corpus("text.pdf"));
  await frameOf(page, "Check before you walk").dblclick();
  await expect(box(page)).toBeFocused();
  await page.keyboard.press("End");
  await paste(page, RICH, RICH_PLAIN);
  expect(await words(page)).toEqual(["Check before you walkOne bold and slanted Second line"]);
  await choice(page, "Plain text").click();
  expect((await looks(page))[0]).toHaveLength(1);
  await page.keyboard.press("Enter");
  await expect(frameOf(page, "Check before you walkOne bold and slanted Second line")).toBeVisible();
});

test("text copied from a box looks the same in another box", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openForEditing(page, corpus(samples.paper.file), samples.paper.pageIndex);
  await frameOf(page, "2 Methods").dblclick();
  await expect(box(page)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  const [[source]] = (await looks(page)) as [[Look]];
  await page.keyboard.press("ControlOrMeta+c");
  const copied = await clipboard(page);
  expect(copied.plain).toBe("2 Methods");
  expect(copied.html).not.toContain("pdf-");
  expect(copied.html).toContain(`font-size: ${source.size}pt`);
  await page.keyboard.press("Escape");

  await startText(page, 0.03);
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(() => looks(page)).toEqual([[source]]);
});

test("copying page text keeps its look and joins the lines of a paragraph", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openForEditing(page, corpus(samples.letter.file), samples.letter.pageIndex);
  const target = page.getByRole("button", { name: /^Edit text: The survey crew/ });
  const paragraph = await bounds(target);
  await palette(page, ">Select");
  await page.mouse.move(paragraph.x + 7, paragraph.y + 12);
  await page.mouse.down();
  await page.mouse.move(paragraph.x + 60, paragraph.y + paragraph.height - 12, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole("toolbar", { name: "Selected text" })).toBeVisible();

  for (const copy of ["keyboard", "menu"]) {
    await page.evaluate(() => navigator.clipboard.writeText(""));
    if (copy === "keyboard") await page.keyboard.press("ControlOrMeta+c");
    else await page.getByRole("toolbar", { name: "Selected text" }).getByRole("button", { name: "Copy" }).click();
    await expect.poll(async () => (await clipboard(page)).plain, copy).toMatch(/^The survey crew/);
    const { html } = await clipboard(page);
    const text = await page.evaluate(
      (value) => new DOMParser().parseFromString(value!, "text/html").body.textContent,
      html,
    );
    expect(text, copy).toMatch(
      /^The survey crew .* every species between the tide marks\. .* placed a new stake and note/,
    );
    expect(html, copy).toMatch(/font-size: [\d.]+pt/);
  }

  await startText(page, 0.03, samples.letter.pageIndex + 1);
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(async () => (await words(page)).length).toBe(1);
  const [[pasted]] = (await looks(page)) as [[Look]];
  expect(pasted).toMatchObject({ size: 12, color: "#000000", style: "" });
  expect(pasted.family).toMatch(/^pdf-face-document-/);
});

test("moving words inside a box by cut and paste changes nothing about them", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openForEditing(page, corpus(samples.paper.file), samples.paper.pageIndex);
  await frameOf(page, "2 Methods").dblclick();
  await expect(box(page)).toBeFocused();
  const before = await looks(page);
  await page.keyboard.press("End");
  for (const _ of "Methods") await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("ControlOrMeta+x");
  await expect.poll(() => words(page)).toEqual(["2 "]);
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(() => looks(page)).toEqual(before);
  await page.keyboard.press("Enter");
  await expect(frameOf(page, "2 Methods")).toBeVisible();
});

for (const [where, sample] of [
  ["in a new box", undefined],
  ["in a spaced-out line", samples.spacing],
  ["in a line with wide word gaps", samples.embedded],
] as const) {
  test(`pasted text is as wide while it is open as on the page, ${where}`, async ({ page }, info) => {
    await openForEditing(page, sample ? await singlePage(info, sample) : corpus("text.pdf"));
    if (sample)
      await page
        .getByRole("button", { name: /^Edit text: / })
        .first()
        .dblclick();
    else await startText(page);
    await expect(box(page)).toBeFocused();
    await page.keyboard.press("End");
    await paste(
      page,
      '<p style="font: 12pt Lora"><span style="letter-spacing: 3pt">Wide apart</span> <b>and three more words</b></p>',
      "Wide apart and three more words",
    );
    const outline = page.locator("[data-text-editor-outline]");
    await expect.poll(async () => (await looks(page))[0]!.at(-1)!.family).toContain("lora");
    // The box has its final width in the frame after its font arrives.
    await page.waitForFunction(() => [...document.fonts].some(({ family }) => family === "pdf-face-lora"));
    await painted(page);
    const open = await bounds(outline);
    if (sample) await page.keyboard.press("Enter");
    else await finish(page);
    const written = await bounds(page.getByRole("button", { name: /^Edit text: .*Wide apart/ }));
    expect(Math.abs(written.width - open.width)).toBeLessThan(2);
  });
}

test("a box closed before its pasted font has loaded is still written in that font", async ({ page }) => {
  const release = await holdFont(page);
  await openForEditing(page, corpus("text.pdf"));
  await startText(page);
  await paste(page, '<p style="font: 20pt Playpen Sans">Kind regards</p>', "Kind regards");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(box(page)).toHaveCount(0);
  await release();
  await palette(page, ">Edit text");
  await frameOf(page, "Kind regards").dblclick();
  await expect(page.getByRole("button", { name: /^Font: Playpen ?Sans/ }).first()).toBeVisible();
});

test("a font that loads late leaves the look chosen in the meantime", async ({ page }) => {
  const release = await holdFont(page);
  await openForEditing(page, corpus("text.pdf"));
  await startText(page);
  await page.keyboard.type("Before ");
  const [[typed]] = (await looks(page)) as [[Look]];
  const style = `font: ${typed.size}pt Playpen Sans; color: ${typed.color}`;
  await paste(page, `<p style="${style}">Kind regards</p>`, "Kind regards");
  await choice(page, "Match document").click();
  const chosen = await looks(page);
  expect(chosen[0]).toHaveLength(1);
  const loaded = page.waitForResponse(SLOW_FONT);
  await release();
  await loaded;
  await page.waitForTimeout(300);
  expect(await looks(page)).toEqual(chosen);
  await choice(page, "Keep formatting").click();
  expect((await looks(page))[0]!.at(-1)).toMatchObject({ text: "Kind regards", size: typed.size });
  expect((await looks(page))[0]!.at(-1)!.family).toContain("playpen-sans");
});

test("a font that loads late leaves the focus where it is", async ({ page }) => {
  const release = await holdFont(page);
  await openForEditing(page, corpus("text.pdf"));
  await startText(page);
  await paste(page, '<p style="font: 20pt Playpen Sans">Kind regards</p>', "Kind regards");
  const size = page.getByRole("toolbar", { name: "Text formatting" }).getByRole("textbox", { name: "Font size" });
  await size.click();
  await expect(size).toBeFocused();
  const loaded = page.waitForResponse(SLOW_FONT);
  await release();
  await loaded;
  await page.waitForTimeout(300);
  await expect(size).toBeFocused();
});

test("many formatted pastes in one line are still written", async ({ page }) => {
  await openForEditing(page, corpus("text.pdf"));
  await frameOf(page, "Check before you walk").dblclick();
  await expect(box(page)).toBeFocused();
  await page.keyboard.press("End");
  const letters = Array.from({ length: 100 }, (_, index) => String.fromCharCode(97 + (index % 26)));
  const html = letters.map((letter, index) => `<span style="font-size:${8 + (index % 2)}pt">${letter}</span>`).join("");
  for (let count = 0; count < 3; count++) await paste(page, html, letters.join(""));
  await page.keyboard.press("Enter");
  await expect(box(page)).toHaveCount(0);
  await page.getByRole("button", { name: /^Edit text: Check before you walkabc/ }).dblclick();
  await expect(box(page)).toHaveText("Check before you walk" + letters.join("").repeat(3));
});

test("a paste with more styles than a page can take comes in plain, with every word", async ({ page }) => {
  await openForEditing(page, corpus("text.pdf"));
  await startText(page);
  const list = Array.from({ length: 2100 }, (_, index) => `w${index}`);
  const html = list.map((word, index) => `<span style="font-size:${8 + (index % 2)}pt">${word}</span>`).join(" ");
  await paste(page, html, list.join(" "));
  expect(await words(page)).toEqual([list.join(" ")]);
  await expect(page.getByRole("group", { name: "Paste options" })).toHaveCount(0);
});

test("phone gestures: the paste options stand on the format strip", async ({ page }) => {
  await openForEditing(page, corpus("text.pdf"));
  const sheet = await bounds(await rendered(page));
  await palette(page, ">Add text");
  await page.touchscreen.tap(sheet.x + sheet.width * 0.15, sheet.y + sheet.height * 0.5);
  await expect(box(page)).toBeFocused();
  await paste(page, RICH, RICH_PLAIN);
  expect((await looks(page))[0]![0]).toMatchObject({ text: "One ", ...RED });
  const options = await bounds(page.getByRole("group", { name: "Paste options" }));
  const strip = await bounds(page.getByRole("toolbar", { name: "Text formatting" }));
  expect(Math.abs(options.y + options.height - strip.y)).toBeLessThanOrEqual(1);
  expect(options.width).toBe(strip.width);
  await choice(page, "Plain text").tap();
  await expect(box(page)).toBeFocused();
  expect((await looks(page)).map(({ length }) => length)).toEqual([1, 1]);
  await page.getByRole("button", { name: "Done" }).tap();
  await expect(box(page)).toHaveCount(0);
  await palette(page, ">Edit text");
  await expect(frameOf(page, "One bold and slanted")).toBeVisible();
});

test("the pasted look is there from the first frame", async ({ page }) => {
  await openForEditing(page, corpus(samples.paper.file), samples.paper.pageIndex);
  const title = frameOf(page, "2 Methods");
  await title.dblclick();
  await expect(box(page)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  const html = await box(page).evaluate((root) => {
    const clipboardData = new DataTransfer();
    root.dispatchEvent(new ClipboardEvent("copy", { clipboardData, bubbles: true, cancelable: true }));
    return clipboardData.getData("text/html");
  });
  await page.keyboard.press("Escape");
  await startText(page, 0.03);
  await page.evaluate(() => {
    const seen = new Set<string>();
    (window as unknown as { seen: Set<string> }).seen = seen;
    const sample = () => {
      const node = document.querySelector<HTMLElement>("[contenteditable] [data-lexical-text]");
      if (node) seen.add(`${node.style.fontFamily} ${node.getBoundingClientRect().width.toFixed(1)}`);
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await paste(page, html, "2 Methods");
  await page.waitForTimeout(500);
  const seen = await page.evaluate(() => [...(window as unknown as { seen: Set<string> }).seen]);
  expect(seen).toHaveLength(1);
});
