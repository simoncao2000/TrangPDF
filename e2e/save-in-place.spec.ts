import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "playwright/test";
import { corpus, rendered } from "./helpers";

/** What the browser's file pickers should do, and what they were asked. */
interface Pickers {
  /** The file each picker hands out, or null when the user closes it. */
  choice: string | null;
  /** How often the save picker was shown. */
  saves: number;
}

type PickerWindow = Window & { __pickers: Pickers };

const SOURCE = "three-pages.pdf";

test.beforeEach(async ({ page }) => {
  // Real, writable file handles from the browser's private file system stand in for the system dialogs.
  await page.addInitScript(() => {
    const pickers: Pickers = { choice: null, saves: 0 };
    Object.defineProperty(window, "__pickers", { value: pickers });
    /** @returns The chosen file's handle; closing the dialog throws as the browser does. */
    const pick = async () => {
      if (!pickers.choice) throw new DOMException("The user aborted a request.", "AbortError");
      return (await navigator.storage.getDirectory()).getFileHandle(pickers.choice, { create: true });
    };
    Object.defineProperty(window, "showOpenFilePicker", { value: async () => [await pick()] });
    Object.defineProperty(window, "showSaveFilePicker", {
      value: () => {
        pickers.saves += 1;
        return pick();
      },
    });
  });
  await page.goto("/app");
});

/** @param page Browser tab. @param choice The file the next dialog returns, or null to close it. @returns When set. */
function choose(page: Page, choice: string | null) {
  return page.evaluate((name) => {
    (window as unknown as PickerWindow).__pickers.choice = name;
  }, choice);
}

/** @param page Browser tab. @returns How often a save dialog was shown. */
function saveDialogs(page: Page) {
  return page.evaluate(() => (window as unknown as PickerWindow).__pickers.saves);
}

/** @param page Browser tab. @param name A file. @returns Its bytes on disk as Latin-1 text. */
function onDisk(page: Page, name: string) {
  return page.evaluate(async (wanted) => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle(wanted);
    const bytes = new Uint8Array(await (await handle.getFile()).arrayBuffer());
    return Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
  }, name);
}

/** @param pdf A whole PDF as Latin-1 text. @returns How many pages it has; throws unless the file is complete. */
function pagesIn(pdf: string): number {
  expect(pdf).toMatch(/^%PDF-/);
  expect(pdf.trimEnd()).toMatch(/%%EOF$/);
  return pdf.match(/\/Type\s*\/Page\b/g)?.length ?? 0;
}

/** @param page Browser tab. @returns The bytes it was opened from, after the document shows. */
async function openFromDisk(page: Page) {
  const source = await readFile(corpus(SOURCE));
  await page.evaluate(
    async ({ name, data }) => {
      const handle = await (await navigator.storage.getDirectory()).getFileHandle(name, { create: true });
      const writable = await handle.createWritable();
      await writable.write(Uint8Array.from(atob(data), (char) => char.charCodeAt(0)));
      await writable.close();
    },
    { name: SOURCE, data: source.toString("base64") },
  );
  await choose(page, SOURCE);
  await page.getByRole("button", { name: /^Choose a file/ }).click();
  await rendered(page);
  return source.toString("latin1");
}

/** @param page Browser tab. @returns The mark on a tab with unsaved changes. */
const unsaved = (page: Page) => page.getByTitle(/\(unsaved changes\)$/);

/** @param page Browser tab. @returns After the first page was deleted and the file counts as changed. */
async function change(page: Page) {
  const rail = page.getByRole("navigation", { name: "Pages" });
  await rail.getByRole("button", { name: "Page 1", exact: true }).hover();
  await rail.getByRole("button", { name: "Delete page 1" }).click();
  await expect(unsaved(page)).toHaveCount(1);
}

test("Save writes the change back to the file that was opened, without asking where", async ({ page }) => {
  const before = await openFromDisk(page);
  await change(page);
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText(`Saved ${SOURCE}`)).toBeVisible();
  await expect(unsaved(page)).toHaveCount(0);
  expect(await saveDialogs(page)).toBe(0);
  expect(pagesIn(before)).toBe(3);
  expect(pagesIn(await onDisk(page, SOURCE))).toBe(2);
});

test("Save as leaves the original alone, and later saves go to the new file", async ({ page }) => {
  const before = await openFromDisk(page);
  await change(page);
  await choose(page, "copy.pdf");
  await page.keyboard.press("ControlOrMeta+Shift+s");
  await expect(page.getByText("Saved copy.pdf")).toBeVisible();
  expect(await onDisk(page, SOURCE)).toBe(before);
  expect(pagesIn(await onDisk(page, "copy.pdf"))).toBe(2);

  await change(page);
  await page.keyboard.press("ControlOrMeta+s");
  await expect(unsaved(page)).toHaveCount(0);
  expect(await saveDialogs(page)).toBe(1);
  expect(pagesIn(await onDisk(page, "copy.pdf"))).toBe(1);
  expect(await onDisk(page, SOURCE)).toBe(before);
});

test("closing the Save as dialog writes nothing and keeps the changes", async ({ page }) => {
  const before = await openFromDisk(page);
  await change(page);
  await choose(page, null);
  await page.keyboard.press("ControlOrMeta+Shift+s");
  await expect.poll(() => saveDialogs(page)).toBe(1);
  await expect(unsaved(page)).toHaveCount(1);
  expect(await onDisk(page, SOURCE)).toBe(before);
});

test("a failed write says so, keeps the changes and leaves the file whole", async ({ page }) => {
  const before = await openFromDisk(page);
  await change(page);
  await page.evaluate(() => {
    const write = FileSystemWritableFileStream.prototype.write;
    // The first write breaks off partway, as when the disk fills up: a command the browser refuses fails the stream.
    FileSystemWritableFileStream.prototype.write = async function (this: FileSystemWritableFileStream, data) {
      FileSystemWritableFileStream.prototype.write = write;
      await write.call(this, (data as ArrayBuffer).slice(0, 100));
      await write.call(this, { type: "truncate" } as WriteParams);
    };
  });
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("Couldn’t write the file.")).toBeVisible();
  await expect(unsaved(page)).toHaveCount(1);
  expect(await onDisk(page, SOURCE)).toBe(before);

  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText(`Saved ${SOURCE}`)).toBeVisible();
  await expect(unsaved(page)).toHaveCount(0);
});

test("a recent file opens again after a reload and still saves in place", async ({ page }) => {
  await openFromDisk(page);
  await page.goto("/app");
  await page.getByRole("button", { name: new RegExp(SOURCE.replace(".", "\\.")) }).click();
  await rendered(page);
  await change(page);
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText(`Saved ${SOURCE}`)).toBeVisible();
  expect(await saveDialogs(page)).toBe(0);
  expect(pagesIn(await onDisk(page, SOURCE))).toBe(2);
});
