/** Commands that format or lay out a whole paragraph of page text as one history step. */
import type { Command, CommandEngine } from "../document/commands";
import type { DocumentContent } from "../document/document-state";
import { pageEditCommand } from "../document/page-edit-command";
import type { PageAddress } from "../engine/protocol";
import type { Rgb } from "@pdf-editor/shared";
import { sameRunStyle, type PageTextObject, type TextRun, type TextRunFamily, type TextRunFont } from "./page-text";
import { editPageText } from "./page-text-commands";
import type { TextMove } from "./paragraph-layout";

/** A style change applied to every run; omitted attributes stay as they are. */
export interface RunChange {
  readonly fontFamily?: TextRunFamily;
  /** The face for the family; without it the runs fall back to the family's standard face. */
  readonly font?: TextRunFont;
  readonly fontSize?: number;
  readonly color?: Rgb;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
  /** Fragments holding list markers: they keep their glyph and face and take only the colour and size. */
  readonly markerIds?: readonly string[];
}

const FAMILY_NAMES = { serif: "Times", mono: "Courier", sans: "Helvetica" } as const;

/**
 * The runs of a text object, synthesised from its single style when the engine reported none.
 * @param line The text object.
 * @returns Its runs.
 */
export function objectRuns(line: PageTextObject): readonly TextRun[] {
  if (line.runs?.length) return line.runs;
  return [
    {
      text: line.text,
      fontFamily: FAMILY_NAMES[line.style.family],
      fontSize: line.fontSize,
      color: line.color,
      bold: line.style.bold,
      italic: line.style.italic,
      underline: false,
    },
  ];
}

/**
 * @param run A run.
 * @returns The run without its face, so the family decides it.
 */
function withoutFont(run: TextRun): TextRun {
  const copy: { -readonly [Key in keyof TextRun]: TextRun[Key] } = { ...run };
  delete copy.font;
  return copy;
}

/**
 * Applies a style change to runs.
 * @param runs The runs.
 * @param change The change.
 * @param marker Whether the runs are a list marker (only colour and size change).
 * @returns The changed runs; the same objects when nothing differs.
 */
export function applyRunChange(runs: readonly TextRun[], change: RunChange, marker: boolean): TextRun[] {
  return runs.map((run) => {
    const next: TextRun = {
      ...run,
      ...(change.fontSize !== undefined && { fontSize: change.fontSize }),
      ...(change.color && { color: change.color }),
    };
    if (marker) return sameRunStyle(run, next) ? run : next;
    const base = change.fontFamily || change.font ? withoutFont(next) : next;
    const styled: TextRun = {
      ...base,
      ...(change.fontFamily && { fontFamily: change.fontFamily }),
      ...(change.font && { font: change.font }),
      ...(change.bold !== undefined && { bold: change.bold }),
      ...(change.italic !== undefined && { italic: change.italic }),
      ...(change.underline !== undefined && { underline: change.underline }),
    };
    return sameRunStyle(run, styled) ? run : styled;
  });
}

/**
 * Sends engine work in order without waiting between requests: the worker handles requests one at a time in the
 * order they arrive, so later reads see every step.
 * @param steps The work to send, each returning its own promise.
 * @returns Completion of all of them.
 */
function inOrder(steps: readonly (() => Promise<unknown>)[]): Promise<unknown> {
  return Promise.all(steps.map((step) => step()));
}

/**
 * Combines commands into one history step: applied in order, undone in reverse order. When a part fails
 * in the engine, the parts the engine did apply are undone in reverse order and the first error is thrown.
 * @param label Shown in toasts and the undo tooltip.
 * @param commands The commands.
 * @returns The combined command.
 */
export function composeCommands(label: string, commands: readonly Command[]): Command {
  const backwards = [...commands].reverse();
  return {
    label,
    apply: (content) => commands.reduce((state, command) => command.apply(state), content),
    undo: (content) => backwards.reduce((state, command) => command.undo(state), content),
    /**
     * @param engine The serialized engine requests.
     * @returns Completion of every part, after all were sent in order.
     */
    async applyInEngine(engine) {
      const results = await Promise.allSettled(commands.map(async (c) => c.applyInEngine?.(engine)));
      const failed = results.find((result) => result.status === "rejected");
      if (!failed) return;
      const applied = backwards.filter((c) => results[commands.indexOf(c)]!.status === "fulfilled");
      // The first failure is the one to report, whatever taking the others back does.
      await Promise.allSettled(applied.map(async (c) => c.undoInEngine?.(engine)));
      throw failed.reason;
    },
    undoInEngine: (engine) => inOrder(backwards.map((c) => () => c.undoInEngine?.(engine) ?? Promise.resolve())),
    dropInEngine: (engine) => inOrder(commands.map((c) => () => c.dropInEngine?.(engine) ?? Promise.resolve())),
    // Nothing of a failed command stays applied, so keeping its history entry would undo what never happened.
    discardOnApplyFailure: true,
  };
}

/** A line whose runs a change alters. */
export interface GroupEdit {
  readonly object: PageTextObject;
  readonly runs: readonly TextRun[];
}

/**
 * Works out which lines of a paragraph a style change alters.
 * @param objects The paragraph's text fragments.
 * @param change The style change.
 * @returns The altered lines with their new runs; empty when the change alters nothing.
 */
export function planGroupEdits(objects: readonly PageTextObject[], change: RunChange): GroupEdit[] {
  const markers = new Set(change.markerIds);
  return objects.flatMap((object) => {
    if (!object.text.trim()) return [];
    const source = objectRuns(object);
    const runs = applyRunChange(source, change, markers.has(object.id));
    return runs.every((run, index) => run === source[index]) ? [] : [{ object, runs }];
  });
}

/**
 * Applies a run style change to every line of a paragraph as one history step. Lines are edited one after
 * another through {@link editPageText}; lines the change would not alter are left alone.
 * @param content The current content.
 * @param pageId The page.
 * @param objects The paragraph's text fragments.
 * @param change The style change.
 * @returns The command.
 */
export function formatPageTextGroup(
  content: DocumentContent,
  pageId: string,
  objects: readonly PageTextObject[],
  change: RunChange,
): Command {
  const edits = planGroupEdits(objects, change).map(({ object, runs }) => editPageText(content, pageId, object, runs));
  return composeCommands("Format paragraph", edits);
}

/**
 * Moves text objects by their own offsets as one history step. Undo moves them all back.
 * @param content The current content.
 * @param pageId The page.
 * @param moves The objects and how far each moves.
 * @returns The command.
 */
export function movePageTextLines(content: DocumentContent, pageId: string, moves: readonly TextMove[]): Command {
  /**
   * @param engine Sends the request to the engine.
   * @param at The page address.
   * @param order The moves, in the order to run them.
   * @param sign 1 to move forward, -1 to move back.
   * @returns Completion of the last move.
   */
  const run = (engine: CommandEngine, at: PageAddress, order: readonly TextMove[], sign: 1 | -1) =>
    inOrder(
      order.map(
        ({ id, dx, dy }) =>
          () =>
            engine("movePageText", { ...at, id, dx: sign * dx, dy: sign * dy }),
      ),
    );
  return pageEditCommand(content, pageId, "Arrange paragraph", {
    apply: (engine, at) => run(engine, at, moves, 1),
    undo: (engine, at) => run(engine, at, [...moves].reverse(), -1),
  });
}
