import { expect, test } from "bun:test";
import type { PageFrame, PageTextObject } from "@pdf-editor/core";
import { screenBoxOf, snapMove, textSnapBoxes } from "./snap-guides";

const frame: PageFrame = { cropBox: { x: 0, y: 0, width: 300, height: 450 }, rotation: 0, zoom: 1 };
const page = { width: 400, height: 600 };
const box = { left: 12, right: 52, top: 300, bottom: 324, baseline: 318 };

/** @param id The line id. @param y The bottom in PDF points. @returns A text line with a known baseline. */
function line(id: string, y: number): PageTextObject {
  const color = { r: 0, g: 0, b: 0 };
  return {
    id,
    text: id,
    bounds: { x: 75, y, width: 75, height: 18 },
    style: { family: "sans", bold: false, italic: false },
    color,
    fontSize: 18,
    runs: [
      { text: id, fontSize: 18, color, bold: false, italic: false, underline: false, baseline: { x: 75, y: y + 3 } },
    ],
  };
}

const lines = [line("first", 390), line("inner", 360)];
const delta = { x: 86, y: -201 };

/** @param skip The dragged frame's own lines. @param alt Whether Alt is held. @returns The drag result. */
function drag(skip: readonly string[] = [], alt = false) {
  return snapMove({
    box,
    delta,
    page,
    threshold: 6,
    disabled: alt,
    targets: textSnapBoxes({ lines, frame, skip }),
  });
}

test(
  "a frame snaps to the inner paragraph line baseline without any DOM outlines",
  /** @returns Nothing. */ () => {
    expect(drag()).toEqual({ offset: { x: 88, y: -202 }, guides: { x: 100, y: 116 } });
  },
);

test(
  "a frame skips every source line in its block",
  /** @returns Nothing. */ () => {
    expect(drag(["first", "inner"])).toEqual({ offset: delta, guides: {} });
  },
);

test(
  "Alt disables the guides and snap offered by neighbouring text",
  /** @returns Nothing. */ () => {
    expect(drag([], true)).toEqual({ offset: delta, guides: {} });
  },
);

test(
  "upright text offers its pen start and baseline",
  /** @returns Nothing. */ () => {
    expect(screenBoxOf(line("first", 390), frame)).toMatchObject({ left: 100, start: 100, baseline: 76 });
  },
);

test.each([90, 180, 270] as const)(
  "text turned %i degrees on screen offers only its box",
  /** @param rotation The page's rotation. @returns Nothing. */ (rotation) => {
    const box = screenBoxOf(line("first", 390), { ...frame, rotation });
    expect(box.start).toBeUndefined();
    expect(box.baseline).toBeUndefined();
  },
);
