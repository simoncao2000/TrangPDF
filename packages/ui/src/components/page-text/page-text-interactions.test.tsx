import { expect, mock, test } from "bun:test";
import {
  composeCommands,
  createDocumentSession,
  movePageText,
  pdfRectToScreen,
  type PageFrame,
} from "@pdf-editor/core";
import { corpusFile, createTestEngine } from "../../../../core/src/testing/fixtures";
import type { PointerEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DrawingSurface } from "../annotations/DrawingSurface";
import { commitPageDraft } from "./draft-commands";
import { activateLine, isEditClick, openTextHit, pageHit } from "./page-hit";
import { useAnnotationUi } from "../../state/annotation-store";
import { EditorContext, type EditorContextValue } from "../../editor/context";
import { PageTextEditor } from "./PageTextEditor";
import { ParagraphFrame } from "./ParagraphFrame";
import { useTextDrag, type TextDrag } from "./use-text-drag";

/** @returns The fixture page and a session with real hit testing and undo. */
async function openPage() {
  const session = createDocumentSession(await createTestEngine());
  await session.load({ name: "text.pdf", bytes: corpusFile("text.pdf") });
  return { session, page: session.store.getState().pages[0]!.id };
}

test("only a stationary click or short touch tap edits", () => {
  expect(isEditClick("mouse", 3, 800, false)).toBe(true);
  expect(isEditClick("mouse", 4, 80, false)).toBe(false);
  expect(isEditClick("mouse", 0, 80, true)).toBe(false);
  expect(isEditClick("touch", 1, 100, false)).toBe(true);
  expect(isEditClick("touch", 1, 500, false)).toBe(false);
  expect(isEditClick("touch", 5, 100, false)).toBe(false);
});

test("switching lines opens the clicked line after the current edit commits", async () => {
  const { session, page } = await openPage();
  const edit = mock();
  const insert = mock();
  const first = { x: 100, y: 708 };
  const hit = await pageHit(session, page, first);
  if (!hit || hit === "occupied") throw new Error("Missing first line");
  openTextHit(hit, "line", edit, insert);
  expect(edit).toHaveBeenCalledWith(hit);
  const pendingCommit = Promise.resolve().then(() =>
    commitPageDraft(session, page, hit, { runs: [{ ...hit.runs![0]!, text: "Changed line" }], delta: { x: 0, y: 0 } }),
  );
  const second = await pageHit(session, page, { x: 100, y: 680 }, { tool: "select", pendingCommit });
  if (!second || second === "occupied") throw new Error("Missing second line");
  openTextHit(second, "line", edit, insert);
  expect(edit).toHaveBeenLastCalledWith(second);
  expect((await session.textObjectAt(page, first))?.text).toBe("Changed line");
  openTextHit(second, "paper", edit, insert);
  openTextHit("occupied", "line", edit, insert);
  openTextHit(null, "line", edit, insert);
  expect(insert).not.toHaveBeenCalled();
  openTextHit(null, "paper", edit, insert);
  expect(insert).toHaveBeenCalledTimes(1);
  expect(edit).toHaveBeenCalledTimes(2);
});

test(
  "an assistive click activates the line once and a pointer click does not activate it again",
  /** @returns Nothing. */
  () => {
    const open = mock();
    activateLine({ detail: 1 }, open);
    expect(open).not.toHaveBeenCalled();
    activateLine({ detail: 0 }, open);
    expect(open).toHaveBeenCalledTimes(1);
  },
);

test("a short line press allows editing and a drag moves the line", async () => {
  const { session, page } = await openPage();
  const from = { x: 100, y: 708 };
  const object = (await session.textObjectAt(page, from))!;
  const frame: PageFrame = { cropBox: { x: 0, y: 0, width: 612, height: 792 }, zoom: 1, rotation: 0 };
  const box = pdfRectToScreen(object.bounds, frame);
  const center = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  let drag!: TextDrag;
  /** @returns An empty render that initializes the pointer handlers. */
  function Harness() {
    drag = useTextDrag(frame, (lines, dx, dy) =>
      session.dispatch((content) =>
        composeCommands(
          "Move text",
          lines.map((line) => movePageText(content, page, line, { dx, dy })),
        ),
      ),
    );
    return null;
  }
  renderToStaticMarkup(<Harness />);
  const press = {
    clientX: box.left,
    clientY: center.y,
    pointerId: 1,
    button: 0,
    currentTarget: { setPointerCapture: mock() },
    stopPropagation: mock(),
  } as unknown as PointerEvent<SVGElement>;
  const click = { ...press, clientX: press.clientX + 1 };
  drag.onPointerDown(press, object);
  drag.onPointerMove(click);
  expect(drag.onPointerUp(click)).toBe(true);
  await session.settled();
  expect((await session.textObjectAt(page, from))?.bounds).toEqual(object.bounds);
  const penPress: PointerEvent<SVGElement> = { ...press, pointerType: "pen" };
  const penTap = { ...penPress, clientX: penPress.clientX + 4 };
  drag.onPointerDown(penPress, object);
  drag.onPointerMove(penTap);
  expect(drag.onPointerUp(penTap)).toBe(true);
  await session.settled();
  expect((await session.textObjectAt(page, from))?.bounds).toEqual(object.bounds);

  const modified = { ...press, altKey: true };
  drag.onPointerDown(modified, object);
  expect(drag.onPointerUp(modified)).toBe(false);
  const release = { ...press, clientY: center.y + 100 };
  drag.onPointerDown(press, object);
  expect(drag.onPointerUp(release)).toBe(false);
  drag.onPointerDown(press, object);
  drag.onPointerMove(release);
  expect(drag.onPointerUp(release)).toBe(false);
  await session.settled();
  expect(await session.textObjectAt(page, from)).toBeNull();
  session.undo();
  expect((await session.textObjectAt(page, from))?.bounds).toEqual(object.bounds);
});

test.each([
  { group: false, dx: 72, expected: 72 },
  { group: true, dx: 72, expected: 75 },
  { group: true, dx: 4, expected: 4 },
])("drag with group=$group and dx=$dx commits a displacement of $expected", ({ group, dx, expected }) => {
  const frame: PageFrame = { cropBox: { x: 0, y: 0, width: 400, height: 600 }, zoom: 0.75, rotation: 0 };
  const template = {
    text: "Line",
    fontSize: 10,
    color: { r: 0, g: 0, b: 0 },
    style: { family: "sans" as const, bold: false, italic: false },
  };
  const first = { ...template, id: "first", bounds: { x: 40, y: 400, width: 40, height: 10 } };
  const second = { ...template, id: "second", bounds: { x: 45, y: 385, width: 75, height: 10 } };
  const other = { ...template, id: "other", bounds: { x: 175, y: 340, width: 20, height: 10 } };
  const move = mock();
  let drag!: TextDrag;
  /** @returns An empty render that initializes the pointer handlers. */
  function Harness() {
    drag = useTextDrag(frame, move, [first, second, other]);
    return null;
  }
  renderToStaticMarkup(<Harness />);
  const start = {
    clientX: 50,
    clientY: 195,
    pointerId: 1,
    pointerType: "mouse",
    button: 0,
    currentTarget: { setPointerCapture: mock() },
    stopPropagation: mock(),
  } as unknown as PointerEvent<SVGElement>;
  const end = { ...start, clientX: start.clientX + dx };
  const lines = group ? [first, second] : [first];
  drag.onPointerDown(start, first, lines);
  drag.onPointerMove(end);
  drag.onPointerUp(end);
  expect(move).toHaveBeenCalledTimes(1);
  expect(move.mock.calls[0]?.slice(0, 2)).toEqual([lines, expected]);
});

test.each(["ink", "highlight"] as const)("%s cursor uses a fine 14px nib", (tool) => {
  const frame: PageFrame = { cropBox: { x: 0, y: 0, width: 100, height: 100 }, rotation: 0, zoom: 1 };
  const markup = renderToStaticMarkup(
    <EditorContext.Provider value={{} as EditorContextValue}>
      <svg>
        <DrawingSurface
          pageId="page"
          tool={tool}
          style={useAnnotationUi.getState().styles[tool]}
          frame={frame}
          width={100}
          height={100}
          onCreate={mock()}
          onTextAt={mock()}
        />
      </svg>
    </EditorContext.Provider>,
  );
  const svg = decodeURIComponent(markup);
  expect(svg).toContain('width="14"');
  expect(svg).toContain('stroke-width="2"');
  expect(svg).toContain('stroke-width="1"');
  expect(svg).toContain('fill="#2a2a26"');
  expect(svg).not.toContain("M12 19h8");
});

test("the draft uses the same outline geometry as the idle line", async () => {
  const { session, page } = await openPage();
  const object = await session.textObjectAt(page, { x: 100, y: 708 });
  if (!object) throw new Error("Missing fixture line");
  const frame: PageFrame = { cropBox: { x: 0, y: 0, width: 612, height: 792 }, zoom: 1.25, rotation: 0 };
  const idle = renderToStaticMarkup(
    <svg>
      <ParagraphFrame frame={frame} bounds={object.bounds} text={object.text} />
    </svg>,
  );
  const draft = renderToStaticMarkup(
    <EditorContext.Provider value={{ session } as EditorContextValue}>
      <PageTextEditor frame={frame} object={object} pageId={page} revision={0} onDone={mock()} />
    </EditorContext.Provider>,
  );
  expect(draft).toContain(`left:${idle.match(/ x="([^"]+)"/)?.[1]}px;top:${idle.match(/ y="([^"]+)"/)?.[1]}px`);
  const outline = draft.split('data-text-editor-outline=""')[1];
  for (const attr of ["width", "height", "rx", "stroke-width", "stroke-dasharray"]) {
    const idleAttr = idle.match(new RegExp(` ${attr}="([^"]+)"`))?.[0];
    if (!idleAttr) throw new Error(`Missing attribute ${attr}`);
    expect(outline).toContain(idleAttr);
  }
  await session.close();
});
