import { expect, it } from "bun:test";
import { measureSource, runFitRatio } from "./run-fit";

it("expands and contracts a browser run to its PDF width", () => {
  expect(runFitRatio(72, 60)).toBe(1.2);
  expect(runFitRatio(72, 90)).toBe(0.8);
  expect(runFitRatio(72, 72)).toBe(1);
  expect(runFitRatio(72, 0)).toBe(1);
});

it("fits each source run to its own original width", () => {
  let next = 0;
  const ctx = {
    font: "",
    measureText: () => {
      const width = [6, 24][next++]!;
      return { width, actualBoundingBoxLeft: 1, actualBoundingBoxRight: width - 1 } as TextMetrics;
    },
  } as unknown as CanvasRenderingContext2D;
  const source = measureSource(ctx, [
    { text: "ab", font: "12px serif", originalWidth: 14 },
    { text: "cd", font: "12px sans-serif", originalWidth: 46 },
  ]);

  expect(source.map(({ ratio }) => ratio)).toEqual([2, 2]);
});

it("keeps an edited run's original ratio when its text length changes", () => {
  const ratio = runFitRatio(36, 18);
  expect(18 * ratio).toBe(36);
  expect(45 * ratio).toBe(90);
});

it("adds positive or negative word spacing only in the loaded source face", () => {
  const ctx = {
    font: "",
    measureText: () => ({ width: 42, actualBoundingBoxLeft: -1, actualBoundingBoxRight: 41 }),
  } as unknown as CanvasRenderingContext2D;
  const run = { text: "a b\u00a0c", font: "12px fixture", loadedFace: "fixture" };

  expect(measureSource(ctx, [{ ...run, originalWidth: 60 }])).toEqual([
    { ratio: 1, spacing: { face: "fixture", pixels: 10 } },
  ]);
  expect(measureSource(ctx, [{ ...run, originalWidth: 30 }])[0]?.spacing?.pixels).toBe(-5);
  expect(measureSource(ctx, [{ ...run, loadedFace: undefined, originalWidth: 60 }])[0]?.ratio).toBe(1.5);
  expect(measureSource(ctx, [{ ...run, text: "abc", originalWidth: 60 }])[0]?.ratio).toBe(1.5);
});

it("fits edge spaces between runs and preserves the line's outer bearings", () => {
  const ctx = {
    font: "",
    measureText: () => ({ width: 40, actualBoundingBoxLeft: -2, actualBoundingBoxRight: 35 }),
  } as unknown as CanvasRenderingContext2D;
  const run = { text: " ab ", font: "12px fixture", loadedFace: "fixture", originalWidth: 48 };
  const source = measureSource(ctx, [run, run]);

  expect(source.map((fit) => fit.spacing?.pixels)).toEqual([10, 13]);
});

it("counts the gap the page leaves before the next run", () => {
  const ctx = {
    font: "",
    measureText: () => ({ width: 40, actualBoundingBoxLeft: -2, actualBoundingBoxRight: 35 }),
  } as unknown as CanvasRenderingContext2D;
  const run = { text: "ab ", font: "12px fixture", originalWidth: 30 };
  const [first, second] = measureSource(ctx, [{ ...run, advance: 42 }, run], 2);

  expect(first!.ratio).toBe((42 * 2) / 40);
  expect(second!.ratio).toBe(60 / 35);
});

it("keeps the page's width for a space that starts the line in its own run", () => {
  const ctx = {
    font: "",
    measureText: () => ({ width: 3, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 0 }),
  } as unknown as CanvasRenderingContext2D;
  const run = { font: "12px fixture", loadedFace: "fixture" };
  const [blank, word] = measureSource(ctx, [
    { ...run, text: " ", advance: 5.5 },
    { ...run, text: "E", originalWidth: 3 },
  ]);

  expect(blank).toEqual({ ratio: 1, spacing: { face: "fixture", pixels: 2.5 }, blankStart: true });
  expect(word!.blankStart).toBeUndefined();
});

it("fits the letters after a blank to what the blank leaves of the page's box", () => {
  /** @param text Text. @returns Ten pixels for each character, with a pixel of bearing at both ends. */
  const measureText = (text: string) => ({
    width: text.length * 10,
    actualBoundingBoxLeft: -1,
    actualBoundingBoxRight: text.length * 10 - 1,
  });
  const ctx = { font: "", measureText } as unknown as CanvasRenderingContext2D;
  const run = { text: "  ab c", font: "12px fixture", originalWidth: 89, lead: 50 };

  expect(measureSource(ctx, [run])).toEqual([{ ratio: 1, blank: 25 }]);
  expect(measureSource(ctx, [{ ...run, originalWidth: 94, loadedFace: "fixture" }])).toEqual([
    { ratio: 1, spacing: { face: "fixture", pixels: 5 }, blank: 25 },
  ]);
});
