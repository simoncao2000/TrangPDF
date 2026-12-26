/**
 * What the labs on the pages show, and their goals. They run the app's own functions, so they behave like the app.
 * `labs.test.ts` checks that every goal can still be reached.
 */
import { EMPTY_HISTORY, isDirty, type Step } from "../../packages/core/src/document/history";
import type { Rotation } from "../../packages/core/src/engine/protocol";
import type { PageTextObject } from "../../packages/core/src/page-text/page-text";
import { detectTextBlocks } from "../../packages/core/src/page-text/text-blocks";

/** Where the dot of the coordinates lab is, in points, and how its page is shown. */
export interface Place {
  x: number;
  y: number;
  rotation: Rotation;
  zoom: number;
}

export const PAPER = { width: 200, height: 140 };
export const START_PLACE: Place = { x: 50, y: 100, rotation: 0, zoom: 1 };

export const placeGoals: readonly { text: string; done(place: Place): boolean }[] = [
  {
    text: "Do not turn the page. Put the dot on the corner where both numbers of the PDF are 0.",
    done: ({ x, y, rotation }) => rotation === 0 && x === 0 && y === 0,
  },
  {
    text: "Turn the page until that corner is at the top left.",
    done: ({ rotation }) => rotation === 90,
  },
  { text: "Zoom until one point is exactly two pixels.", done: ({ zoom }) => zoom === 1.5 },
];

export const START_STEP: Step = {
  content: {
    pages: ["1", "2", "3", "4"].map((id, sourceIndex) => ({ id, source: "file", sourceIndex, rotation: 0 as const })),
    sources: {},
    annotationRevisions: {},
  },
  history: EMPTY_HISTORY,
};

/** Each goal looks at the last action: the document before it and after it. */
export const undoGoals: readonly { text: string; done(before: Step, after: Step): boolean }[] = [
  {
    text: "Make the document `dirty` while the undo stack is empty.",
    done: (_before, { history }) => isDirty(history) && !history.undoStack.length,
  },
  {
    text: "Lose a command from the redo stack for good.",
    done: ({ history: before }, { history: after }) =>
      before.redoStack.length > 0 && !after.redoStack.length && after.undoStack.at(-1) !== before.redoStack.at(-1),
  },
  {
    text: "Get to a point where neither undo nor redo can ever make it `clean` again.",
    done: (_before, { history: { savedTop, undoStack, redoStack } }) =>
      savedTop !== null && !undoStack.includes(savedTop) && !redoStack.includes(savedTop),
  },
];

/** What the reader can change about the last line of the sample paragraph. Lengths are in ems. */
export interface LastLine {
  distance: number;
  edge: number;
  size: number;
  font: boolean;
  bold: boolean;
  color: boolean;
  sentence: boolean;
}

/** The last line as the paragraph has it. */
export const PLAIN: LastLine = {
  distance: 1.2,
  edge: 0,
  size: 1,
  font: false,
  bold: false,
  color: false,
  sentence: false,
};

const EM = 12;
const BLACK = { r: 41, g: 41, b: 39 };
const BLUE = { r: 39, g: 100, b: 148 };

/**
 * Build a paragraph of three lines as the worker would describe it.
 * @param last The look of its last line.
 * @returns Its lines, in PDF space.
 */
export function paragraph(last: LastLine): PageTextObject[] {
  const texts = [
    "The survey crew walked the northern transect twice",
    "in the first week of spring and counted every nest",
    last.sentence ? "Rain stopped them on the third day" : "that they could see from the path",
  ];
  const second = 90 - PLAIN.distance * EM;
  const heights = [90, second, second - last.distance * EM];
  return texts.map((text, index) => {
    const { edge, size, font, bold, color } = index === 2 ? last : PLAIN;
    const look = { fontSize: EM * size, bold, italic: false, color: color ? BLUE : BLACK } as const;
    const width = (index === 2 ? 190 : 300) * size;
    return {
      id: String(index),
      text,
      bounds: { x: 20 + edge * EM, y: heights[index]!, width, height: EM * size },
      fontSize: look.fontSize,
      color: look.color,
      style: { family: font ? "serif" : "sans", bold, italic: false },
      runs: [{ text, ...look, underline: false, fontFamily: font ? "Times" : "Helvetica" }],
    };
  });
}

/** @param last The look of the last line. @returns Whether the app gives it a box of its own. */
const splits = (last: LastLine) => detectTextBlocks(paragraph(last)).length > 1;
/** @param last The look of the last line. @returns What the reader has changed. */
const changes = (last: LastLine) =>
  (Object.keys(PLAIN) as (keyof LastLine)[]).filter((name) => last[name] !== PLAIN[name]);
/** @param last The look of the last line. @returns Whether two check boxes are ticked and nothing else is changed. */
const twoTicks = (last: LastLine) =>
  changes(last).length === 2 && changes(last).every((name) => typeof PLAIN[name] === "boolean");

export const joinGoals: readonly { text: string; done(last: LastLine): boolean }[] = [
  {
    text: "Move one slider, and nothing else, until the last line gets its own box.",
    done: (last) => splits(last) && changes(last).length === 1 && typeof last[changes(last)[0]!] === "number",
  },
  {
    text: "Put the slider back. Tick two boxes that split the line off together, though neither does it alone.",
    done: (last) => twoTicks(last) && splits(last) && !changes(last).some((name) => splits({ ...PLAIN, [name]: true })),
  },
  {
    text: "Now tick two boxes and keep the line in the paragraph.",
    done: (last) => twoTicks(last) && !splits(last),
  },
];
