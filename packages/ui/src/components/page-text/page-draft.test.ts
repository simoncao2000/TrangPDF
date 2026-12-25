import { samples } from "../../../../core/src/testing/corpus-pages";
import { expect, test } from "bun:test";
import { createDocumentSession, detectTextBlocks, editableBlock } from "@pdf-editor/core";
import { addedText } from "../../../../core/src/testing/added-text";
import { corpusFile, createTestEngine } from "../../../../core/src/testing/fixtures";
import { commitBlockDraft, commitPageDraft } from "./draft-commands";
import { mark, textObject } from "../../../stories/sample-data";
import { annotationTakesHit, pageHit } from "./page-hit";
import { selectWord } from "./select-word";

/** @param name The corpus document. @param pageIndex Source page. @returns An open session and its selected page. */
async function openPage(name: string, pageIndex = 0) {
  const session = createDocumentSession(await createTestEngine());
  await session.load({ name, bytes: corpusFile(name) });
  return { session, page: session.store.getState().pages[pageIndex]!.id };
}

test("Select distinguishes empty paper from text and selects the clicked word", async () => {
  const { session, page } = await openPage("text.pdf");
  const point = { x: 100, y: 708 };
  expect(await pageHit(session, page, { x: 10, y: 10 })).toBeNull();
  const hit = await pageHit(session, page, point);
  if (!hit || hit === "occupied") throw new Error("Expected a page text hit");
  expect((await selectWord(session, page, point, hit)).text).toBe("Tide");
});

test("a field or annotation occupies its page rectangle", async () => {
  for (const name of ["form.pdf", "annotated.pdf"]) {
    const { session, page } = await openPage(name);
    const items = name === "form.pdf" ? await session.readFormFields(page) : await session.readAnnotations(page);
    const { x, y, width, height } = items[0]!.rect;
    expect(await pageHit(session, page, { x: x + width / 2, y: y + height / 2 })).toBe("occupied");
  }
});

test("new text goes where its box was dragged, in one undo step", async () => {
  const { session, page } = await openPage("text.pdf");
  const before = await session.readTextObjects(page);
  await commitBlockDraft(session, page, [], {
    block: addedText(["Low tide"], { x: 72, y: 500 }),
    delta: { x: 30, y: -40 },
  });
  const added = (await session.readTextObjects(page)).at(-1)!;
  expect(added.text).toBe("Low tide");
  expect(added.runs![0]!.baseline).toEqual({ x: 102, y: 460 });
  expect(session.store.getState().undoLabel).toBe("Add text");
  session.undo();
  expect(await session.readTextObjects(page)).toEqual(before);
  expect(session.store.getState().undoLabel).toBeNull();
});

test("undo restores the text at its moved position before restoring the original position", async () => {
  const { session, page } = await openPage("text.pdf");
  const from = { x: 100, y: 708 };
  const to = { x: 100, y: 608 };
  const object = (await session.textObjectAt(page, from))!;
  const runs = [{ ...object.runs![0]!, text: "Changed line" }];
  commitPageDraft(session, page, object, { delta: { x: 0, y: -100 }, runs });
  await session.settled();
  expect((await session.textObjectAt(page, to))?.text).toBe("Changed line");
  session.undo();
  expect((await session.textObjectAt(page, to))?.text).toBe(object.text);
  session.undo();
  expect((await session.textObjectAt(page, from))?.bounds).toEqual(object.bounds);
});

test("Edit text reaches a line through highlight markup while Select targets the annotation", () => {
  expect(annotationTakesHit("editText", mark, textObject)).toBe(false);
  expect(annotationTakesHit("select", mark, textObject)).toBe(true);
  expect(annotationTakesHit("highlight", mark, textObject)).toBe(true);
  expect(annotationTakesHit("editText", mark, null)).toBe(true);
});

test("shifts an untouched line when typing and dragging a paragraph", async () => {
  const { session, page } = await openPage(samples.tagged.file, samples.tagged.pageIndex);
  try {
    const before = await session.readTextObjects(page);
    const group = detectTextBlocks(before).find(({ lines }) => lines.length === 2)!;
    const block = editableBlock(group, before);
    const item = block.items.at(-1)!;
    const runs = [...item.runs];
    runs[runs.length - 1] = { ...runs.at(-1)!, text: runs.at(-1)!.text + " again" };
    const edited = { ...block, items: [...block.items.slice(0, -1), { ...item, runs }] };
    const delta = { x: 9, y: 14 };
    const first = before.find(({ id }) => id === group.lineIds[0])!;
    commitBlockDraft(session, page, group.lineIds, { block: edited, delta });
    const after = await session.readTextObjects(page);
    expect(after.find(({ id }) => id === first.id)?.text).toBe(first.text);
    session.undo();
    expect(session.store.getState().undoLabel).toBeNull();
    expect(await session.readTextObjects(page)).toEqual(before);
    session.redo();
    expect(await session.readTextObjects(page)).toEqual(after);
  } finally {
    await session.close();
  }
});
