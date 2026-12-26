import { expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DraftBox } from "../text-format/DraftBox";
import { FOCUS_ZOOM_MIN_PX, focusZoomFactor } from "./focus-zoom";
import { REVEAL_MARGIN_PX, revealDelta } from "./reveal-line";

it("keeps the computed font size at the floor and leaves large text alone", () => {
  expect(focusZoomFactor(10, true) * 10).toBeCloseTo(FOCUS_ZOOM_MIN_PX);
  expect(focusZoomFactor(24, true)).toBe(1);
  expect(focusZoomFactor(10, false)).toBe(1);
  expect(focusZoomFactor(0, true)).toBe(1);
});

it("inflates the editable to >=16px while its painted box equals the line box", () => {
  const fontPx = 10;
  const inflate = focusZoomFactor(fontPx, true);
  const markup = renderToStaticMarkup(
    <DraftBox width={200} height={14} inflate={inflate} style={{ fontSize: fontPx * inflate }} />,
  );
  const size = Number(/font-size:([\d.]+)px/.exec(markup)?.[1]);
  const minWidth = Number(/min-width:([\d.]+)px/.exec(markup)?.[1]);
  const scale = Number(/scale\(([\d.]+)\)/.exec(markup)?.[1]);
  expect(size).toBeGreaterThanOrEqual(FOCUS_ZOOM_MIN_PX);
  expect(minWidth * scale).toBeCloseTo(200);
  expect(size * scale).toBeCloseTo(fontPx);
});

it("scrolls only a line that is covered, and only as far as needed", () => {
  const band = { top: 0, bottom: 400 };
  expect(revealDelta({ top: 100, bottom: 120 }, band)).toBe(0);
  expect(revealDelta({ top: 380, bottom: 400 }, band)).toBe(0);
  expect(revealDelta({ top: 390, bottom: 410 }, band)).toBe(10 + REVEAL_MARGIN_PX);
  expect(revealDelta({ top: -30, bottom: -10 }, band)).toBe(-30 - REVEAL_MARGIN_PX);
});
