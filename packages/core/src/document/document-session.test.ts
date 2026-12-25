import { beforeAll, describe, expect, it } from "bun:test";
import { EngineCallError, type EngineClient } from "../engine/engine-client";
import { corpusFile, createTestEngine } from "../testing/fixtures";
import { blankPagePdf } from "./blank-page";
import { deletePages, insertPages, movePages, rotatePages } from "./commands";
import { createDocumentSession, type DocumentSession, type SessionEngine } from "./document-session";
import { displayedPageSize } from "./document-state";

let engine: EngineClient;

/** @returns An encrypted file, as it is picked from disk. */
const lockedFile = () => ({ name: "Locked.pdf", bytes: corpusFile("encrypted.pdf") });

/** @returns A file that opens without a password. */
const plainFile = () => ({ name: "Three.pdf", bytes: corpusFile("three-pages.pdf") });

/**
 * Waits until a file has been sent to the engine.
 * @param session The session that opens it.
 * @returns Nothing.
 */
const opening = (session: DocumentSession) =>
  new Promise<void>((resolve) => {
    const stop = session.store.subscribe(({ status }) => {
      if (status !== "loading") return;
      stop();
      resolve();
    });
  });

/** Ways to leave a locked file without its password. */
const WITHOUT_PASSWORD: readonly (readonly [string, (session: DocumentSession) => Promise<unknown>])[] = [
  ["closed at the prompt", (session) => session.load(lockedFile()).then(() => session.close())],
  [
    "closed while it opens",
    async (session) => {
      const started = opening(session);
      const loaded = session.load(lockedFile());
      await started;
      await Promise.all([session.close(), loaded]);
    },
  ],
  [
    "closed while a password is checked",
    async (session) => {
      await session.load(lockedFile());
      await Promise.all([session.submitPassword("nope"), session.close()]);
    },
  ],
  ["replaced at the prompt", (session) => session.load(lockedFile()).then(() => session.load(plainFile()))],
  ["replaced while it opens", (session) => Promise.all([session.load(lockedFile()), session.load(plainFile())])],
  ["refused as pages to insert", (session) => session.importSource(lockedFile())],
];

beforeAll(async () => {
  engine = await createTestEngine();
});

describe("DocumentSession", () => {
  it("goes from empty to loading to clean, with one page reference per page", async () => {
    const session = createDocumentSession(engine);
    const statuses: string[] = [];
    session.store.subscribe((state) => statuses.push(state.status));

    await session.load({ name: "Three.pdf", bytes: corpusFile("three-pages.pdf") });

    const state = session.store.getState();
    expect(statuses).toEqual(["loading", "clean"]);
    expect(state.fileName).toBe("Three.pdf");
    expect(state.pages.map((page) => page.sourceIndex)).toEqual([0, 1, 2]);
    expect(new Set(state.pages.map((page) => page.id)).size).toBe(3);
  });

  it("fails without contacting the engine when the file is not a PDF", async () => {
    const session = createDocumentSession(engine);
    await session.load({ name: "photo.pdf", bytes: Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10).buffer });
    expect(session.store.getState()).toMatchObject({ status: "failed", error: "not-pdf" });
  });

  it("fails with damaged for a broken file", async () => {
    const session = createDocumentSession(engine);
    await session.load({ name: "broken.pdf", bytes: corpusFile("damaged.pdf") });
    expect(session.store.getState()).toMatchObject({ status: "failed", error: "damaged" });
  });

  it("asks for a password, flags a wrong one, then opens", async () => {
    const session = createDocumentSession(engine);
    await session.load({ name: "Locked.pdf", bytes: corpusFile("encrypted.pdf") });
    expect(session.store.getState()).toMatchObject({ status: "needsPassword", error: null });

    await session.submitPassword("nope");
    expect(session.store.getState()).toMatchObject({ status: "needsPassword", error: "wrong-password" });

    await session.submitPassword("harbour");
    expect(session.store.getState()).toMatchObject({ status: "clean", fileName: "Locked.pdf" });
  });

  it("opens with the right password when a wrong one is still being checked", async () => {
    const session = createDocumentSession(engine);
    await session.load(lockedFile());
    await Promise.all([session.submitPassword("nope"), session.submitPassword("harbour")]);
    expect(session.store.getState()).toMatchObject({ status: "clean", fileName: "Locked.pdf" });
  });

  it.each(WITHOUT_PASSWORD)("lets the worker forget a locked file %s", async (_, leave) => {
    const held = new Set<string>();
    const watched: SessionEngine = {
      call(method, params, transfer) {
        const work = engine.call(method, params, transfer);
        work.promise.catch((error: unknown) => {
          if (error instanceof EngineCallError && error.detail.lockedId) held.add(error.detail.lockedId);
        });
        return work;
      },
    };
    await leave(createDocumentSession(watched));

    expect(held.size).toBe(1);
    const [lockedId] = [...held];
    const retry = engine.call("open", { source: { lockedId: lockedId! }, password: "harbour" }).promise;
    await expect(retry).rejects.toMatchObject({ detail: { code: "unknown-document" } });
  });

  it("returns to empty on close", async () => {
    const session = createDocumentSession(engine);
    await session.load({ name: "Three.pdf", bytes: corpusFile("three-pages.pdf") });
    await session.close();
    expect(session.store.getState()).toMatchObject({ status: "empty", pages: [], fileName: null });
  });

  it("keeps only the newest of two overlapping loads", async () => {
    const session = createDocumentSession(engine);
    const slow = session.load({ name: "First.pdf", bytes: corpusFile("three-pages.pdf") });
    const fast = session.load({ name: "Second.pdf", bytes: corpusFile("three-pages.pdf") });
    await Promise.all([slow, fast]);
    expect(session.store.getState().fileName).toBe("Second.pdf");
  });
});

describe("DocumentSession editing and saving", () => {
  /**
   * A session with three-pages.pdf open.
   * @returns The session.
   */
  async function openSession() {
    const session = createDocumentSession(engine);
    await session.load({ name: "Three.pdf", bytes: corpusFile("three-pages.pdf"), fileId: "file-1" });
    return session;
  }

  const ids = (session: Awaited<ReturnType<typeof openSession>>) =>
    session.store.getState().pages.map((page) => page.sourceIndex);

  it("becomes dirty after an edit and clean after undo", async () => {
    const session = await openSession();
    const [first] = session.store.getState().pages;
    session.dispatch(rotatePages([first!.id], 90));
    expect(session.store.getState()).toMatchObject({ status: "dirty", undoLabel: "Rotate 1 page", redoLabel: null });
    session.undo();
    expect(session.store.getState()).toMatchObject({ status: "clean", undoLabel: null, redoLabel: "Rotate 1 page" });
    session.redo();
    expect(session.store.getState().pages[0]!.rotation).toBe(90);
  });

  it("builds commands that need the current content from a function", async () => {
    const session = await openSession();
    const last = session.store.getState().pages[2]!.id;
    session.dispatch((content) => movePages(content, [last], 0));
    expect(ids(session)).toEqual([2, 0, 1]);
  });

  it("drops deleted pages from the selection", async () => {
    const session = await openSession();
    const [a, b] = session.store.getState().pages;
    session.select([b!.id, a!.id]);
    expect(session.store.getState().selection).toEqual([a!.id, b!.id]);
    session.dispatch((content) => deletePages(content, [a!.id]));
    expect(session.store.getState().selection).toEqual([b!.id]);
  });

  it("merges another file's pages", async () => {
    const session = await openSession();
    const imported = await session.importSource({ name: "Other.pdf", bytes: corpusFile("three-pages.pdf") });
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    session.dispatch(insertPages(imported.value, 1));
    expect(session.store.getState().pages).toHaveLength(6);
    expect(Object.keys(session.store.getState().sources)).toHaveLength(2);
  });

  it.each([
    { width: 612, height: 792 },
    { width: 792, height: 612 },
    { width: 400.25, height: 300.125 },
  ])(
    "opens a blank $width × $height page in PDFium",
    /** @param size Expected page dimensions. @returns After the dimensions are checked in PDFium. */
    async (size) => {
      const session = createDocumentSession(engine);
      await session.load({ name: "Blank.pdf", bytes: blankPagePdf(size) });
      const state = session.store.getState();
      expect(state.pages).toHaveLength(1);
      expect(displayedPageSize(state, state.pages[0]!)).toEqual(size);
      await session.close();
    },
  );

  it(
    "undoes, redoes and builds an appended blank page at the rotated size",
    /** @returns After the appended page survives edits and a PDF round trip. */
    async () => {
      const session = await openSession();
      const first = session.store.getState().pages[0]!;
      session.dispatch(
        /** @param content Current document. @returns The command to move the first page to the end. */
        (content) => movePages(content, [first.id], 2),
      );
      session.dispatch(rotatePages([first.id], 90));
      const rotated = session.store.getState();
      const size = displayedPageSize(rotated, rotated.pages.at(-1)!);
      expect(size.width).toBeGreaterThan(size.height);

      const imported = await session.importSource({ name: "Blank.pdf", bytes: blankPagePdf(size) });
      if (!imported.ok) throw new Error(imported.error);
      session.dispatch(insertPages(imported.value, rotated.pages.length));
      const appended = session.store.getState().pages.at(-1);
      expect(session.store.getState().pages).toHaveLength(4);
      session.undo();
      expect(session.store.getState().pages).toHaveLength(3);
      session.redo();
      expect(session.store.getState().pages.at(-1)).toEqual(appended);

      const reopened = createDocumentSession(engine);
      await reopened.load({ name: "Merged.pdf", bytes: await session.buildPdf() });
      const state = reopened.store.getState();
      expect(state.pages).toHaveLength(4);
      expect(displayedPageSize(state, state.pages.at(-1)!)).toEqual(size);
      await reopened.close();
      await session.close();
    },
  );

  it("refuses to import a file that is not a PDF", async () => {
    const session = await openSession();
    const imported = await session.importSource({
      name: "photo.pdf",
      bytes: Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10).buffer,
    });
    expect(imported).toEqual({ ok: false, error: "not-pdf" });
  });

  it("saves the edited document, verified, and becomes clean", async () => {
    const session = await openSession();
    session.dispatch((content) => deletePages(content, [content.pages[1]!.id]));
    let written: ArrayBuffer | null = null;
    const result = await session.save(async (bytes) => {
      written = bytes;
      return { name: "Three (edited).pdf", fileId: "file-2" };
    });
    expect(result).toEqual({ saved: true, file: { name: "Three (edited).pdf", fileId: "file-2" } });
    expect(session.store.getState()).toMatchObject({
      status: "clean",
      fileName: "Three (edited).pdf",
      fileId: "file-2",
    });
    const reopened = createDocumentSession(engine);
    await reopened.load({ name: "check.pdf", bytes: written! });
    expect(reopened.store.getState().pages).toHaveLength(2);
  });

  it("stays dirty when the user cancels or the write fails", async () => {
    const session = await openSession();
    session.dispatch(rotatePages([session.store.getState().pages[0]!.id], 90));
    expect(await session.save(async () => null)).toEqual({ saved: false, reason: "cancelled" });
    expect(session.store.getState().status).toBe("dirty");
    expect(
      await session.save(async () => {
        throw new Error("disk full");
      }),
    ).toEqual({ saved: false, reason: "write-failed" });
    expect(session.store.getState().status).toBe("dirty");
  });

  /** @param session An open document. @returns A font that is on its way and the edit that needs it. */
  const waitingEdit = (session: Awaited<ReturnType<typeof openSession>>) => {
    const font = Promise.withResolvers<void>();
    const first = session.store.getState().pages[0]!.id;
    const edit = session.prepareEdit(font.promise, () => session.dispatch((content) => deletePages(content, [first])));
    return { font, edit };
  };

  it("counts an edit that waits for a font as unsaved, and saves and exports only with it", async () => {
    const session = await openSession();
    const { font, edit } = waitingEdit(session);
    expect(session.store.getState().status).toBe("dirty");
    const written: ArrayBuffer[] = [];
    const save = session.save(async (bytes) => {
      written.push(bytes);
      return { name: "Three.pdf" };
    });
    const exported = session.buildPdf();
    await Promise.resolve();
    expect(written).toEqual([]);
    font.resolve();
    await edit;
    expect(await save).toMatchObject({ saved: true });
    expect(session.store.getState().status).toBe("clean");
    for (const bytes of [written[0]!, await exported]) {
      const reopened = createDocumentSession(engine);
      await reopened.load({ name: "check.pdf", bytes });
      expect(reopened.store.getState().pages).toHaveLength(2);
    }
  });

  it("makes an edit that is ready during a save right after it", async () => {
    const session = await openSession();
    const { font, edit } = waitingEdit(session);
    font.resolve();
    await edit;
    const target = Promise.withResolvers<{ name: string }>();
    const save = session.save(() => target.promise);
    expect(session.store.getState().status).toBe("saving");
    const late = waitingEdit(session);
    late.font.resolve();
    await Promise.resolve();
    expect(session.store.getState().pages).toHaveLength(2);
    target.resolve({ name: "Three.pdf" });
    expect(await save).toMatchObject({ saved: true });
    await late.edit;
    expect(session.store.getState()).toMatchObject({ status: "dirty", pages: [expect.anything()] });
  });

  it("is clean again when a waiting edit fails, and drops one whose document was closed", async () => {
    const session = await openSession();
    const failing = waitingEdit(session);
    failing.font.reject(new Error("No such font"));
    expect(failing.edit).rejects.toThrow("No such font");
    await session.prepared();
    await Promise.resolve();
    expect(session.store.getState().status).toBe("clean");

    const closing = waitingEdit(session);
    await session.close();
    closing.font.resolve();
    await closing.edit;
    expect(session.store.getState().status).toBe("empty");
    expect(session.store.getState().undoLabel).toBeNull();
  });

  it("builds a PDF of selected pages only (extract)", async () => {
    const session = await openSession();
    const [, second, third] = session.store.getState().pages;
    const bytes = await session.buildPdf([third!.id, second!.id]);
    const check = createDocumentSession(engine);
    await check.load({ name: "extract.pdf", bytes });
    expect(check.store.getState().pages).toHaveLength(2);
    expect(session.store.getState().status).toBe("clean");
  });
});
