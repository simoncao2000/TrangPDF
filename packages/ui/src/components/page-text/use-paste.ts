/** Pasting into an open text box: the text keeps its own look, takes the document's, or comes in plain. */
import type { DocumentSession } from "@pdf-editor/core";
import {
  $addUpdateTag,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
  $selectAll,
  COMMAND_PRIORITY_HIGH,
  getStyleObjectFromCSS,
  IS_BOLD,
  IS_ITALIC,
  IS_UNDERLINE,
  mergeRegister,
  PASTE_COMMAND,
  SKIP_DOM_SELECTION_TAG,
  type LexicalEditor,
} from "lexical";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ClipboardText } from "../text-format/copied-text";
import { standardFamily } from "../text-format/font-names";
import { likelyFamily, pastedFamily } from "../text-format/pasted-fonts";
import { readPastedText, type PastedRun } from "../text-format/pasted-text";
import { colorHex, LETTER_SPACING, SOURCE_RUN } from "../text-format/text-runs";
import { KEPT_STYLES } from "./block-lexical";

/** Whether pasted text looks as it did, as the text around it but for its emphasis, or just as the text around it. */
export type PasteMode = "source" | "match" | "plain";

/** The look of the last paste, open to change until something else is edited. */
export interface PasteChoice {
  readonly mode: PasteMode;
  /** @param mode The look to give the pasted text. @returns Nothing. */
  choose(mode: PasteMode): void;
}

/** One formatted paste. */
interface Paste {
  readonly id: number;
  /** The look of text typed at the caret. */
  readonly around: { readonly css: Readonly<Record<string, string>>; readonly format: number };
  readonly runs: readonly PastedRun[];
  /** The CSS font list of each run that asked for a font. */
  fonts: (string | undefined)[];
}

/** Names the paste and the run an editor node came from, and the look it was given. */
const PASTED_RUN = "--pdf-pasted-run";
const PASTE_TAG = "paste-look";
/** Beyond this many runs, its own or all in the box, a paste is plain: the writer takes 4096, or 256 in a line. */
const MAX_RUNS = { block: { own: 2048, all: 4000 }, line: { own: 128, all: 240 } };

let nextPaste = 0;

/**
 * @param paste A paste.
 * @param index One of its runs.
 * @param mode The look it was given.
 * @returns The Lexical style and format of its text.
 */
function lookOf({ id, around, runs, fonts }: Paste, index: number, mode: PasteMode): { css: string; format: number } {
  const { look } = runs[index]!;
  const emphasis = (look.bold ? IS_BOLD : 0) | (look.italic ? IS_ITALIC : 0) | (look.underline ? IS_UNDERLINE : 0);
  const css: Record<string, string> = { ...around.css };
  if (mode === "source") {
    const spacing = look.letterSpacing ? String(look.letterSpacing) : undefined;
    const family = fonts[index] ?? css["font-family"];
    // The page's own run stands for its font and spacing together.
    if (family !== css["font-family"] || spacing !== css[LETTER_SPACING]) delete css[SOURCE_RUN];
    if (family) css["font-family"] = family;
    if (look.fontSize) css["font-size"] = `calc(var(--pdf-text-scale) * ${look.fontSize})`;
    if (look.color) css.color = colorHex(look.color);
    delete css[LETTER_SPACING];
    if (spacing) css[LETTER_SPACING] = spacing;
  }
  css[PASTED_RUN] = `${id}-${index}-${mode}`;
  return {
    css: Object.entries(css)
      .map(([name, value]) => `${name}: ${value};`)
      .join(" "),
    format: mode === "source" ? emphasis : mode === "match" ? around.format | emphasis : around.format,
  };
}

/**
 * Gives a paste's text another look, and the caret and empty lines that carry it on.
 * @param paste The paste.
 * @param next Finds the new look by the run's index and its style now; undefined leaves it.
 * @returns Nothing.
 */
function $restyle(paste: Paste, next: (index: number, css: string) => { css: string; format?: number } | undefined) {
  /** @param css The style now. @returns The new look, or undefined for text that was not in this paste. */
  const lookFor = (css: string) => {
    const [id, index] = (getStyleObjectFromCSS(css)[PASTED_RUN] ?? "").split("-").map(Number);
    return id === paste.id && index !== undefined ? next(index, css) : undefined;
  };
  for (const node of [...$getRoot().getChildren(), ...$getRoot().getAllTextNodes()]) {
    if ($isTextNode(node)) {
      const look = lookFor(node.getStyle());
      if (look) node.setStyle(look.css).setFormat(look.format ?? node.getFormat());
    } else if ($isElementNode(node)) {
      const look = lookFor(node.getTextStyle());
      if (look) node.setTextStyle(look.css).setTextFormat(look.format ?? node.getTextFormat());
    }
  }
  const selection = $getSelection();
  const look = $isRangeSelection(selection) && lookFor(selection.style);
  if (!look) return;
  selection.setStyle(look.css);
  selection.setFormat(look.format ?? selection.format);
}

/** @param editor The editor, which gets a new look but no new text. @returns Nothing; the focus stays where it is. */
function $tagRestyle(editor: LexicalEditor): void {
  $addUpdateTag(PASTE_TAG);
  if (!editor.getRootElement()?.contains(document.activeElement)) $addUpdateTag(SKIP_DOM_SELECTION_TAG);
}

/**
 * Puts lines of text in place of the selection, each in a paragraph of its own.
 * @param lines The lines.
 * @param insert Puts one line in at the caret.
 * @returns Nothing.
 */
function $insertLines<Line>(lines: readonly Line[], insert: (line: Line) => void): void {
  for (const [index, line] of lines.entries()) {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) return;
    if (index) selection.insertParagraph();
    insert(line);
  }
}

/** @param text Plain text. @param oneLine Whether line breaks become blanks. @returns Nothing. */
function $insertPlain(text: string, oneLine: boolean): void {
  const lines = oneLine ? [text.replace(/\r\n?|\n/g, " ")] : text.trimEnd().split(/\r\n?|\n/);
  $insertLines(lines, (line) => $getSelection()?.insertText(line));
}

/** @returns The style and format of text typed at the caret or over the selection. */
function $lookAround(): Paste["around"] {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) return { css: {}, format: 0 };
  const node = selection.getNodes().find($isTextNode);
  const typed = !node || (selection.isCollapsed() && selection.style !== "");
  const css = Object.entries(getStyleObjectFromCSS(typed ? selection.style : node.getStyle()));
  return {
    css: Object.fromEntries(css.filter(([name]) => !KEPT_STYLES.includes(name))),
    format: typed ? selection.format : node.getFormat(),
  };
}

/** @param lines Pasted lines. @returns Them as one line, with a blank between any two. */
function joined(lines: readonly PastedRun[][]): PastedRun[] {
  const filled = lines.filter(({ length }) => length);
  return filled.flatMap((line, index) =>
    index < filled.length - 1 ? line.with(-1, { ...line.at(-1)!, text: `${line.at(-1)!.text} ` }) : line,
  );
}

/**
 * Pastes into an open text box, with the look the text had where it came from unless another one is chosen.
 * @param editor The text editor.
 * @param target The page, whether the box holds a single line, and text to put in place of all of it at once.
 * @returns The look of the last paste, while it can still be changed.
 */
export function usePaste(
  editor: LexicalEditor,
  {
    session,
    pageId,
    oneLine,
    paste,
  }: { session: DocumentSession; pageId: string; oneLine: boolean; paste?: ClipboardText | undefined },
): PasteChoice | null {
  const [last, setLast] = useState<{ paste: Paste; mode: PasteMode } | null>(null);
  const waiting = useRef(paste);
  useEffect(() => {
    const ended = new AbortController();
    // Read ahead, so that a paste shows in its own font at once.
    void session.readPageFonts(pageId).catch(() => undefined);
    /** @param paste A paste. @returns Once its text shows in the best fonts there are for it. */
    const findFonts = async (paste: Paste) => {
      const fonts = await session.readPageFonts(pageId).catch(() => []);
      const target = { session, pageId, fonts, signal: ended.signal };
      const found: Paste["fonts"] = [];
      // One by one, so that runs in the same font share it instead of each loading it.
      for (const run of paste.runs) {
        const names = run.look.families;
        found.push(names && (await pastedFamily(run, names, target).catch(() => standardFamily(names))));
        if (ended.signal.aborted) return;
      }
      const before = paste.runs.map((_, index) => lookOf(paste, index, "source").css);
      paste.fonts = found;
      editor.update(
        () => {
          $tagRestyle(editor);
          // Text that got another look in the meantime keeps that one.
          $restyle(paste, (index, css) =>
            css === before[index] ? { css: lookOf(paste, index, "source").css } : undefined,
          );
        },
        { discrete: true },
      );
    };
    /** @param copied The clipboard's text. @returns Nothing. */
    const $paste = ({ text, html }: ClipboardText) => {
      const plain = text.replaceAll("\0", "");
      const read = readPastedText(html ?? "", plain);
      const lines = read && oneLine ? [joined(read)] : read;
      const runs = lines?.flat() ?? [];
      const most = oneLine ? MAX_RUNS.line : MAX_RUNS.block;
      const all = runs.length + $getRoot().getAllTextNodes().length;
      if (!lines || runs.length > most.own || all > most.all) {
        $insertPlain(plain, oneLine);
        return;
      }
      const paste: Paste = {
        id: nextPaste++,
        around: $lookAround(),
        runs,
        fonts: runs.map(({ look }) => look.families && likelyFamily(look.families)),
      };
      let index = 0;
      $insertLines(lines, (line) => {
        const nodes = line.map(({ text }) => {
          const { css, format } = lookOf(paste, index++, "source");
          return $createTextNode(text).setStyle(css).setFormat(format);
        });
        const selection = $getSelection();
        if ($isRangeSelection(selection)) selection.insertNodes(nodes);
        const end = nodes.at(-1)?.selectEnd();
        end?.setStyle(nodes.at(-1)!.getStyle());
        end?.setFormat(nodes.at(-1)!.getFormat());
      });
      $addUpdateTag(PASTE_TAG);
      setLast({ paste, mode: "source" });
      void findFonts(paste);
    };
    const stop = mergeRegister(
      editor.registerCommand(
        PASTE_COMMAND,
        (event) => {
          if (!$isRangeSelection($getSelection()) || !("clipboardData" in event) || !event.clipboardData) return false;
          event.preventDefault();
          const { clipboardData } = event;
          $paste({ text: clipboardData.getData("text/plain"), html: clipboardData.getData("text/html") });
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerUpdateListener(({ dirtyElements, dirtyLeaves, tags }) => {
        if ((dirtyElements.size || dirtyLeaves.size) && !tags.has(PASTE_TAG)) setLast(null);
      }),
    );
    queueMicrotask(() => {
      const copied = waiting.current;
      if (!copied || ended.signal.aborted) return;
      waiting.current = undefined;
      editor.update(() => {
        $selectAll();
        $paste(copied);
      });
    });
    return () => {
      ended.abort();
      stop();
    };
  }, [editor, oneLine, pageId, session]);
  const choose = useCallback(
    (mode: PasteMode) => {
      if (!last) return;
      editor.update(
        () => {
          $tagRestyle(editor);
          $restyle(last.paste, (index) => lookOf(last.paste, index, mode));
        },
        { discrete: true },
      );
      setLast({ ...last, mode });
    },
    [editor, last],
  );
  return last && { mode: last.mode, choose };
}
