/** Files open side by side in tabs: nothing found out about one may show in another. */
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { expect, test, type Page } from "playwright/test";
import { corpus, palette, rendered } from "./helpers";
import { openForEditing, otherFrames } from "./text-frames";

const NOTHING = /^$/;

/** @param page Browser tab. @param path A PDF. @returns When it shows in a tab of its own, in front. */
async function openBeside(page: Page, path: string) {
  const name = basename(path);
  const data = (await readFile(path)).toString("base64");
  await page.evaluate(
    ({ name, data }) => {
      const transfer = new DataTransfer();
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      transfer.items.add(new File([bytes], name, { type: "application/pdf" }));
      for (const type of ["dragenter", "dragover", "drop"]) {
        document.body.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
      }
    },
    { name, data },
  );
  await expect(page.getByRole("tab", { name: new RegExp(name) })).toHaveAttribute("aria-selected", "true");
  await rendered(page);
}

test("text in a second file is grouped as if it were the only one open", async ({ page, context }) => {
  const second = corpus("text-layouts.pdf");
  await openForEditing(page, second);
  const alone = await otherFrames(page, NOTHING);
  expect(alone.length).toBeGreaterThan(3);

  const both = await context.newPage();
  await openForEditing(both, corpus("text.pdf"));
  const first = await otherFrames(both, NOTHING);
  expect(first.length).toBeGreaterThan(1);
  await openBeside(both, second);
  await palette(both, ">Edit text");
  await expect.poll(() => otherFrames(both, NOTHING)).toEqual(alone);
  await both.getByRole("tab", { name: /text\.pdf/ }).click();
  await expect.poll(() => otherFrames(both, NOTHING)).toEqual(first);
});
