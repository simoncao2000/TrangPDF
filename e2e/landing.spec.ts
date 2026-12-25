import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "playwright/test";
import { corpus } from "./helpers";

const sample = "text.pdf";

/** @param page Browser tab. @returns After the editor opens and draws the first page of the selected PDF. */
async function expectPdfOpen(page: Page) {
  await expect(page).toHaveURL(/\/app\/?(?:[?#].*)?$/);
  const canvas = page.locator('[data-page][aria-label="Page 1"] canvas[data-page-canvas]');
  await expect(canvas).toBeInViewport();
  await expect
    .poll(() =>
      canvas.evaluate((node: HTMLCanvasElement) => {
        const context = node.getContext("2d");
        return Boolean(context?.getImageData(Math.floor(node.width / 2), Math.floor(node.height / 2), 1, 1).data[3]);
      }),
    )
    .toBe(true);
  await expect(page.getByText(sample, { exact: false }).first()).toBeAttached();
}

test("landing renders the static FAQ and hero under the deployment headers", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  const response = await page.goto("/");
  if (process.env.E2E_PROD) expect(response?.headers()["content-security-policy"]).toContain("default-src 'self'");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Edit PDFs for free. Keep them yours.");
  await expect(page.getByRole("button", { name: "Open a PDF" }).first()).toBeInViewport();
  const faq = await page.locator("#faq details").evaluateAll((rows) =>
    rows.map((row) => ({
      "@type": "Question",
      name: (row.querySelector("summary")!.textContent || "").replace(/\s+/g, " ").trim(),
      acceptedAnswer: {
        "@type": "Answer",
        text: (row.querySelector("p")!.textContent || "").replace(/\s+/g, " ").trim(),
      },
    })),
  );
  expect(faq).toHaveLength(7);
  const schema = JSON.parse(await page.locator('script[type="application/ld+json"]').innerText());
  expect(schema["@graph"].find((entry: { "@type": string }) => entry["@type"] === "FAQPage").mainEntity).toEqual(faq);
  const firstFaq = page.locator("#faq details").first();
  await firstFaq.locator("summary").click();
  await expect(firstFaq).toHaveJSProperty("open", true);
  const answer = firstFaq.locator("p");
  await expect(answer).toBeVisible();
  await expect.poll(() => answer.evaluate((node) => getComputedStyle(node).opacity)).toBe("1");
  await expect
    .poll(() => firstFaq.locator("summary").evaluate((node) => getComputedStyle(node, "::after").transform))
    .toBe("matrix(0.707107, 0.707107, -0.707107, 0.707107, 0, 0)");
  await firstFaq.locator("summary").click();
  await expect(firstFaq).toHaveJSProperty("open", false);
  expect(errors).toEqual([]);
});

/** @param page Browser tab. @returns After verifying that every reveal target is fully opaque. */
async function expectContentVisible(page: Page) {
  const targets = page.locator("[data-reveal]");
  expect(await targets.count()).toBeGreaterThan(0);
  const visible = await targets.evaluateAll((nodes) =>
    nodes.every((node) => {
      const { opacity, transform, transitionDuration } = getComputedStyle(node);
      return opacity === "1" && transform === "none" && transitionDuration === "0s";
    }),
  );
  expect(visible).toBe(true);
}

test("landing FAQ hover has a transparent background in both themes", async ({ page }) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.goto("/#faq");
    const summary = page.locator("#faq summary").first();
    const color = await summary.evaluate((node) => getComputedStyle(node).color);
    await summary.hover();
    await expect(summary).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    if (await page.evaluate(() => matchMedia("(hover: hover)").matches)) {
      await expect(summary).not.toHaveCSS("color", color);
    }
    await summary.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(summary).toBeFocused();
    await expect(summary).toHaveCSS("outline-width", "2px");
  }
});

test("landing content remains opaque and FAQ toggles instantly with reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#faq");
  await expectContentVisible(page);
  const row = page.locator("#faq details").first();
  const heights = await row.evaluate((details) => {
    const summary = details.querySelector("summary")!;
    const before = details.getBoundingClientRect().height;
    summary.click();
    const open = details.getBoundingClientRect().height;
    summary.click();
    return { before, open, closed: details.getBoundingClientRect().height };
  });
  expect(heights.open).toBeGreaterThan(heights.before);
  expect(heights.closed).toBe(heights.before);
  await expect(row).toHaveJSProperty("open", false);
});

test("landing feature copy rises into view and settles", async ({ page }) => {
  await page.goto("/");
  const copy = page.locator('#features .feature:last-child [data-reveal="copy"]');
  await expect(copy).not.toBeInViewport();
  await expect(copy).toHaveCSS("opacity", "0");
  const rise = await copy.evaluate(async (node) => {
    node.scrollIntoView({ block: "center" });
    const deadline = performance.now() + 2000;
    do {
      await new Promise(requestAnimationFrame);
      const { opacity, transform } = getComputedStyle(node);
      if (Number(opacity) > 0 && Number(opacity) < 1) return new DOMMatrixReadOnly(transform).m42;
    } while (performance.now() < deadline);
    return 0;
  });
  expect(rise).toBeGreaterThan(0);
  expect(rise).toBeLessThan(40);
  await expect(copy).toHaveCSS("opacity", "1");
  await expect(copy).toHaveCSS("transform", "none");
});

test("landing content remains visible in print", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveClass(/reveal-ready/);
  await page.emulateMedia({ media: "print" });
  await expectContentVisible(page);
});

test("landing FAQ anchor leaves earlier sections visible on navigation and reload", async ({ page }) => {
  await page.goto("/");
  await page.locator(".mast").getByRole("link", { name: "FAQ" }).click();
  await expect(page).toHaveURL(/#faq$/);
  await expect(page.locator("#faq h2")).toBeInViewport();
  const content = page.locator("main .section:has(~ #faq) [data-reveal]");
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await expect(page.locator("#faq h2")).toBeInViewport();
    await expect(page.locator("html")).toHaveClass(/reveal-ready/);
    for (const target of await content.all()) {
      await expect(target).toHaveCSS("opacity", "1");
      await expect(target).toHaveCSS("transition-duration", "0s");
    }
  }
});

test("landing organise screenshot loads without layout shifts during content reveals", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveClass(/reveal-ready/);
  const cls = await page.evaluate(async () => {
    await document.fonts.ready;
    const shifts: PerformanceEntry[] = [];
    const observer = new PerformanceObserver((list) => shifts.push(...list.getEntries()));
    const measuresShifts = PerformanceObserver.supportedEntryTypes.includes("layout-shift");
    if (measuresShifts) observer.observe({ type: "layout-shift" });
    const root = document.documentElement;
    for (let top = 0; top < root.scrollHeight; top += innerHeight * 0.6) {
      scrollTo({ top });
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    }
    shifts.push(...observer.takeRecords());
    observer.disconnect();
    if (!measuresShifts) return null;
    return shifts.reduce((total, entry) => {
      const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
      return total + (shift.hadRecentInput ? 0 : shift.value);
    }, 0);
  });
  const screenshot = page.locator('img[src$="/organize-crop-1x.png"]');
  await expect.poll(() => screenshot.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  if (cls === null) test.info().annotations.push({ type: "CLS", description: "Layout Instability API unavailable." });
  else expect(cls).toBeLessThan(0.01);
});

test("landing picker opens a local PDF in the editor", async ({ page }) => {
  await page.goto("/");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Open a PDF" }).first().click();
  await (await chooser).setFiles(corpus(sample));
  await expectPdfOpen(page);
  await page.goBack();
  await expect(page.getByRole("button", { name: "Open a PDF" }).first()).toBeVisible();
  await page.locator("#file").setInputFiles(corpus(sample));
  await expectPdfOpen(page);
});

test("landing file drop opens a local PDF in the editor", async ({ page }) => {
  const bytes = (await readFile(corpus(sample))).toString("base64");
  await page.goto("/");
  await page.evaluate(
    ({ bytes, sample }) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], sample));
      for (const type of ["dragenter", "dragover", "drop"]) {
        document.body.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
      }
    },
    { bytes, sample },
  );
  await expectPdfOpen(page);
});

test("landing rejects a non-PDF", async ({ page }) => {
  await page.goto("/");
  await page.locator("#file").setInputFiles({
    name: "text.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("hi"),
  });
  await expect(page.getByRole("alert")).toContainText("not a PDF");
  await expect(page).toHaveURL(/\/$/);
});

test("landing direct editor visit opens the document picker", async ({ page }) => {
  await page.goto("/app");
  await expect(page.getByRole("heading", { name: "Drop a PDF here" })).toBeVisible();
});

for (const [file, title] of [
  ["damaged.pdf", /PDF is damaged/],
  ["encrypted.pdf", /is locked/],
] as const) {
  test(`landing handoff shows the editor dialog for ${file}`, async ({ page }) => {
    await page.goto("/");
    await page.locator("#file").setInputFiles(corpus(file));
    await expect(page.getByRole("dialog", { name: title })).toBeVisible();
  });
}

test("landing handoff asks to pick again when a ticket is missing", async ({ page }) => {
  await page.goto("/app?open=missing");
  await expect(page.getByRole("dialog", { name: "The file couldn’t be read" })).toBeVisible();
});

test("hero shot tilts at the top and settles after 70vh", async ({ page }) => {
  await page.goto("/");
  await expect.poll(() => page.locator("#tilt").evaluate((node) => getComputedStyle(node).transform)).not.toBe("none");
  await page.evaluate(() => scrollTo(0, innerHeight * 0.7));
  const settled = () =>
    page.locator("#tilt").evaluate((node) => {
      const transform = getComputedStyle(node).transform;
      if (transform === "none") return { angle: 0, scale: 1 };
      const matrix = new DOMMatrixReadOnly(transform);
      return { angle: Math.atan2(matrix.m32, matrix.m33) * (180 / Math.PI), scale: matrix.a };
    });
  await expect
    .poll(async () => {
      const state = await settled();
      return Math.abs(state.angle) < 0.5 && Math.abs(state.scale - 1) < 0.005;
    })
    .toBe(true);
  const result = await settled();
  expect(Math.abs(result.angle)).toBeLessThan(0.5);
  expect(Math.abs(result.scale - 1)).toBeLessThan(0.005);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => scrollTo(0, 0));
  await expect(page.locator("#tilt")).toHaveCSS("transform", "none");
});

test("landing sticky header uses a dark surface after scrolling in dark mode", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await page.evaluate(() => scrollTo({ top: 200 }));
  await expect
    .poll(() =>
      page.locator(".mast").evaluate((mast) => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const context = canvas.getContext("2d")!;
        context.fillStyle = getComputedStyle(mast).backgroundColor;
        context.fillRect(0, 0, 1, 1);
        const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
        if (alpha < 200) return 1;
        const [r, g, b] = [red, green, blue].map((channel) => {
          const value = channel / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }),
    )
    .toBeLessThan(0.12);
});

test("landing theme toggle applies and persists an explicit theme", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  const root = page.locator("html");
  const button = page.getByRole("button", { name: /^Theme:/ });
  const darkMeta = page.locator('meta[data-theme-color="dark"]');

  await expect(button).toHaveAccessibleName("Theme: Match system");
  await expect(button).toHaveCSS("width", "44px");
  await expect(button).toHaveCSS("height", "44px");
  await button.click();
  await expect(root).toHaveAttribute("data-theme", "light");
  await expect(button).toHaveAccessibleName("Theme: Light");
  await button.press("Enter");
  await expect(root).toHaveAttribute("data-theme", "dark");
  await expect(button).toHaveCSS("outline-style", "solid");
  await expect(button).toHaveCSS("outline-width", "3px");
  await expect(darkMeta).toHaveAttribute("media", "all");

  await page.reload();
  await expect(root).toHaveAttribute("data-theme", "dark");
  await expect(button).toHaveAccessibleName("Theme: Dark");
  await expect(darkMeta).toHaveAttribute("media", "all");
  await button.click();
  await expect(root).not.toHaveAttribute("data-theme");
  await expect(button).toHaveAccessibleName("Theme: Match system");
  await expect(darkMeta).toHaveAttribute("media", "(prefers-color-scheme: dark)");
  expect(await page.evaluate(() => localStorage.getItem("trangpdf-theme"))).toBeNull();
});

test.describe("landing with JavaScript disabled", () => {
  test.use({ javaScriptEnabled: false });
  test("keeps the feature copy, FAQ answers and editor link available", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("[data-theme-toggle]")).toBeHidden();
    await expect(page.getByRole("heading", { name: "Change the words, not just cover them." })).toBeVisible();
    await expectContentVisible(page);
    const row = page.locator("#faq details").first();
    await row.locator("summary").click();
    await expect(row.locator("p")).toContainText("no watermarks");
    await expect(page.getByRole("link", { name: "Open the editor" })).toHaveAttribute("href", "/app");
  });
});
