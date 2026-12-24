/** Annotation commands through a real session and a real engine: undo, redo, save. */
import { beforeAll, describe, expect, it } from "bun:test";
import { createDocumentSession, type DocumentSession } from "../document/document-session";
import { pageAddressOf } from "../document/document-state";
import type { EngineClient } from "../engine/engine-client";
import { corpusFile, createTestEngine } from "../testing/fixtures";
import { moveAnnotation, resizeAnnotation, type SquareAnnotation } from "./annotation";
import { addAnnotation, deleteAnnotations, editAnnotation, moveAnnotationToPage } from "./annotation-commands";
import { plainComment } from "./comment";
import { replyTo } from "./comment-commands";

let engine: EngineClient;

beforeAll(async () => {
  engine = await createTestEngine();
});

const square: SquareAnnotation = {
  kind: "square",
  id: "sq",
  rect: { x: 100, y: 100, width: 50, height: 50 },
  color: { r: 0, g: 0, b: 255 },
  opacity: 1,
  lineWidth: 2,
};

/**
 * Ids of the annotations on a page, as the engine has them now.
 * @param session The session.
 * @param pageId The page.
 * @returns Annotation ids.
 */
async function idsOn(session: DocumentSession, pageId: string): Promise<string[]> {
  const at = pageAddressOf(session.store.getState(), pageId)!;
  return (await engine.call("getAnnotations", at).promise).map((annotation) => annotation.id);
}

/**
 * Opens a corpus file in a new session.
 * @param name Corpus file name.
 * @returns The session and its first page id.
 */
async function openSession(name: string): Promise<{ session: DocumentSession; firstPage: string }> {
  const session = createDocumentSession(engine);
  await session.load({ name, bytes: corpusFile(name) });
  return { session, firstPage: session.store.getState().pages[0]!.id };
}

describe("annotations in a session", () => {
  it("adds, undoes and redoes an annotation, with the dirty state following", async () => {
    const { session, firstPage } = await openSession("three-pages.pdf");

    session.dispatch((content) => addAnnotation(content, firstPage, square));
    expect(session.store.getState()).toMatchObject({ status: "dirty", undoLabel: "Add rectangle" });
    expect(await idsOn(session, firstPage)).toEqual(["sq"]);

    session.undo();
    expect(session.store.getState().status).toBe("clean");
    expect(await idsOn(session, firstPage)).toEqual([]);

    session.redo();
    expect(await idsOn(session, firstPage)).toEqual(["sq"]);
  });

  it("undoes deleting an annotation made by another app", async () => {
    const { session, firstPage } = await openSession("annotated.pdf");
    const at = pageAddressOf(session.store.getState(), firstPage)!;
    const before = await engine.call("getAnnotations", at).promise;

    session.dispatch((content) => deleteAnnotations(content, firstPage, before));
    expect(await idsOn(session, firstPage)).toEqual([]);

    session.undo();
    expect(await engine.call("getAnnotations", at).promise).toEqual(before);
  });

  it("saves annotations into the file", async () => {
    const { session, firstPage } = await openSession("three-pages.pdf");
    session.dispatch((content) => addAnnotation(content, firstPage, square));

    let written: ArrayBuffer | null = null;
    const result = await session.save(async (bytes) => {
      written = bytes;
      return { name: "Saved.pdf" };
    });
    expect(result.saved).toBe(true);
    expect(session.store.getState().status).toBe("clean");

    const reopened = await engine.call("open", { source: { bytes: written! } }).promise;
    const saved = await engine.call("getAnnotations", { docId: reopened.docId, pageIndex: 0 }).promise;
    expect(saved).toMatchObject([{ kind: "square", id: "sq", color: { r: 0, g: 0, b: 255 } }]);
  });

  it("preserves image and ink signature markers through edits, history and reopening", async () => {
    const { session, firstPage } = await openSession("three-pages.pdf");
    const at = pageAddressOf(session.store.getState(), firstPage)!;
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAEklEQVR4nGO4IyLyHx9mGBkKAFrGgMFixwLpAAAAAElFTkSuQmCC";
    const bytes = Uint8Array.from(atob(png), (character) => character.charCodeAt(0)).buffer;
    const picture = {
      kind: "image",
      id: "picture",
      rect: square.rect,
      color: square.color,
      opacity: 1,
      image: { bytes, format: "png" },
    } as const;
    const typed = { ...picture, id: "typed", signature: true } as const;
    const drawn = {
      kind: "ink",
      id: "drawn",
      rect: square.rect,
      color: square.color,
      opacity: 1,
      lineWidth: 2,
      strokes: [
        [
          { x: 105, y: 105 },
          { x: 140, y: 140 },
        ],
      ],
      signature: true,
    } as const;
    const markers = [{ id: "picture" }, { id: "typed", signature: true }, { id: "drawn", signature: true }];

    for (const annotation of [picture, typed, drawn]) {
      session.dispatch((content) => addAnnotation(content, firstPage, annotation));
    }
    expect(session.store.getState().undoLabel).toBe("Add signature");
    const original = await engine.call("getAnnotations", at).promise;
    expect(original).toMatchObject(markers);
    expect(original[0]).not.toHaveProperty("signature");

    for (const before of original) {
      if (before.kind !== "image" && before.kind !== "ink") throw new Error("Expected image or ink");
      const after =
        before.kind === "image"
          ? resizeAnnotation(moveAnnotation(before, 50, 0), { ...before.rect, x: 150, width: 70 })
          : { ...before, color: { r: 100, g: 0, b: 0 }, lineWidth: 4 };
      session.dispatch((content) => editAnnotation(content, firstPage, before, after));
    }
    expect(session.store.getState().undoLabel).toBe("Edit signature");
    session.undo();
    expect(await engine.call("getAnnotations", at).promise).toMatchObject(markers);
    session.redo();
    const edited = await engine.call("getAnnotations", at).promise;
    expect(edited).toMatchObject(markers);
    expect(edited[1]).toMatchObject({ rect: { x: 150, width: 70 } });
    expect(edited[2]).toMatchObject({ lineWidth: 4, color: { r: 100, g: 0, b: 0 } });

    session.dispatch((content) => deleteAnnotations(content, firstPage, edited.slice(1, 2)));
    expect(session.store.getState().undoLabel).toBe("Delete signature");
    session.dispatch((content) => deleteAnnotations(content, firstPage, edited.slice(2)));
    expect(await idsOn(session, firstPage)).toEqual(["picture"]);
    session.undo();
    session.undo();
    expect(await engine.call("getAnnotations", at).promise).toEqual(edited);

    let written: ArrayBuffer | null = null;
    await session.save(async (saved) => {
      written = saved;
      return { name: "Signed.pdf" };
    });
    const reopened = await engine.call("open", { source: { bytes: written! } }).promise;
    const saved = await engine.call("getAnnotations", { docId: reopened.docId, pageIndex: 0 }).promise;
    expect(saved).toMatchObject(markers);
    expect(saved[0]).not.toHaveProperty("signature");
  });

  it("reports an edit the engine could not do", async () => {
    const { session, firstPage } = await openSession("three-pages.pdf");
    // Deleting an annotation that does not exist fails in the engine.
    session.dispatch((content) => deleteAnnotations(content, firstPage, [square]));
    await session.settled();
    expect(session.store.getState().failedEdit?.label).toBe("Delete rectangle");
  });

  it("reads a page's annotations, once per revision", async () => {
    const { session, firstPage } = await openSession("three-pages.pdf");
    const first = await session.readAnnotations(firstPage);
    expect(first).toEqual([]);
    expect(await session.readAnnotations(firstPage)).toBe(first); // cached

    session.dispatch((content) => addAnnotation(content, firstPage, square));
    const after = await session.readAnnotations(firstPage);
    expect(after.map((annotation) => annotation.id)).toEqual(["sq"]);

    session.undo();
    expect(await session.readAnnotations(firstPage)).toBe(first); // the old revision is still cached
  });

  it("reads nothing for an unknown page", async () => {
    const { session } = await openSession("three-pages.pdf");
    expect(await session.readAnnotations("nope")).toEqual([]);
  });

  it("finds the text between two points for a highlight", async () => {
    const { session, firstPage } = await openSession("text.pdf");
    const lines = await session.textRects(firstPage, { x: 73, y: 708 }, { x: 150, y: 678 });
    expect(lines).toHaveLength(2);
    expect(await session.textRects("nope", { x: 0, y: 0 }, { x: 1, y: 1 })).toEqual([]);
  });

  it("moves an annotation between pages with its comment and replies, through undo and redo", async () => {
    const { session, firstPage } = await openSession("three-pages.pdf");
    const secondPage = session.store.getState().pages[1]!.id;
    const read = async (pageId: string) =>
      (await engine.call("getAnnotations", pageAddressOf(session.store.getState(), pageId)!).promise)[0];
    const note = { body: plainComment("Sign here"), author: "Ada", modified: null };
    const reply = { id: "reply", body: plainComment("Done"), author: "Bo", modified: null };
    session.dispatch((content) => addAnnotation(content, firstPage, { ...square, comment: note }));
    session.dispatch((content) => replyTo(content, firstPage, "sq", reply));

    const placed = (await read(firstPage)) as SquareAnnotation;
    const there = { ...moveAnnotation(placed, 30, 40), id: "there" };
    session.dispatch((content) =>
      moveAnnotationToPage(
        content,
        { pageId: firstPage, annotation: placed },
        { pageId: secondPage, annotation: there },
      ),
    );
    const landed = (await read(secondPage)) as SquareAnnotation;
    expect(await idsOn(session, firstPage)).toEqual([]);
    expect(landed).toMatchObject({ id: "there", rect: there.rect, comment: { author: "Ada" } });
    expect(landed.replies).toMatchObject([{ author: "Bo" }]);

    // And back again: the original left behind for undo does not get in the way.
    const back = { ...moveAnnotation(landed, 5, 5), id: "back" };
    session.dispatch((content) =>
      moveAnnotationToPage(
        content,
        { pageId: secondPage, annotation: landed },
        { pageId: firstPage, annotation: back },
      ),
    );
    expect(await idsOn(session, secondPage)).toEqual([]);
    expect(await read(firstPage)).toMatchObject({ rect: back.rect, comment: { author: "Ada" } });

    session.undo();
    session.undo();
    expect(session.store.getState().undoLabel).toBe("Reply");
    expect(await read(firstPage)).toEqual(placed);
    expect(await idsOn(session, secondPage)).toEqual([]);
    session.redo();
    expect(await idsOn(session, firstPage)).toEqual([]);
    expect(await read(secondPage)).toEqual(landed);
  });

  it("keeps the annotation where it was when the move fails", async () => {
    const { session, firstPage } = await openSession("three-pages.pdf");
    const at = pageAddressOf(session.store.getState(), firstPage)!;
    session.dispatch((content) => addAnnotation(content, firstPage, square));
    const to = { ...at, pageIndex: 1 };
    const missingPicture = { ...square, kind: "image", id: "there" } as const;
    const move = engine.call("moveAnnotation", { ...at, ids: ["sq"], to, annotation: missingPicture });
    expect(move.promise).rejects.toThrow();
    await move.promise.catch(() => {});
    expect(await idsOn(session, firstPage)).toEqual(["sq"]);
    expect(await engine.call("getAnnotations", to).promise).toEqual([]);
  });
});
