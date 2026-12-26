import { expect, it } from "bun:test";
import type { TextRun } from "@pdf-editor/core";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $setSelection,
  createEditor,
} from "lexical";
import { editedPageTextRuns, type RunStyle } from "./text-runs";
import {
  $readTextStyle,
  connectTextStyleDraft,
  displayTextSize,
  getNextTextStyle,
  parseTextSize,
  setTextStyle,
  stepTextSize,
} from "./use-text-style";

it("resolves selection attributes and reports mixed values across runs", () => {
  const editor = createEditor();
  const base = getNextTextStyle();
  const styled: RunStyle = { ...base, fontFamily: "Times", fontSize: 20, bold: true, color: { r: 31, g: 78, b: 121 } };

  editor.update(
    () => {
      const first = $createTextNode("plain ");
      const second = $createTextNode("styled").toggleFormat("bold");
      second.setStyle("font-family: Times; font-size: calc(var(--pdf-text-scale) * 20); color: #1f4e79;");
      $getRoot().append($createParagraphNode().append(first, second));

      const selection = first.select(6, 6);
      selection.focus.set(second.getKey(), 6, "text");
      expect($readTextStyle(selection, base)).toEqual(styled);

      selection.anchor.set(first.getKey(), 0, "text");
      expect($readTextStyle(selection, base)).toEqual({
        ...base,
        fontFamily: null,
        fontSize: null,
        color: null,
        bold: null,
      });
    },
    { discrete: true },
  );
});

it("routes shared changes to a saved selection or to the next text typed", () => {
  const editor = createEditor();
  const base = getNextTextStyle();
  editor.update(
    () => {
      const text = $createTextNode("Low tide");
      $getRoot().append($createParagraphNode().append(text));
      text.select(4, 8);
    },
    { discrete: true },
  );

  const disconnect = connectTextStyleDraft(editor, "page", base);
  try {
    editor.update(() => $setSelection(null), { discrete: true });
    setTextStyle({ fontFamily: "Courier", bold: true });
    expect(getNextTextStyle()).toEqual(base);
    const styled: TextRun[] = [
      { ...base, text: "Low " },
      { ...base, text: "tide", fontFamily: "Courier", bold: true },
    ];
    expect(editedPageTextRuns(editor.getEditorState(), [], base)).toEqual(styled);

    editor.update(() => $getRoot().append($createParagraphNode()).selectEnd(), { discrete: true });
    setTextStyle({ fontSize: 28, italic: true, bold: false });
    editor.update(
      () => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) throw new Error("Expected typing range");
        selection.insertText("Next");
      },
      { discrete: true },
    );

    expect(editedPageTextRuns(editor.getEditorState(), [], base)).toEqual([
      ...styled,
      { ...base, text: "Next", fontSize: 28, italic: true },
    ]);
    expect(getNextTextStyle()).toEqual({ ...base, fontSize: 28, italic: true });
  } finally {
    disconnect();
    setTextStyle(base);
  }
});

it("types in the look of text that was deleted as a whole", () => {
  const editor = createEditor();
  const base = getNextTextStyle();
  editor.update(
    () => {
      const text = $createTextNode("Low tide").toggleFormat("bold");
      text.setStyle("font-family: Courier; font-size: calc(var(--pdf-text-scale) * 20); color: #1f4e79;");
      $getRoot().append($createParagraphNode().append(text));
      text.select(0, 8);
    },
    { discrete: true },
  );
  const disconnect = connectTextStyleDraft(editor, "page", base);
  try {
    // What the editor does when the selection covers all of the text.
    editor.update(() => void $getRoot().clear().append($createParagraphNode()).selectEnd(), { discrete: true });
    editor.update(() => void $getSelection()?.insertText("Ebb"), { discrete: true });
    expect(editedPageTextRuns(editor.getEditorState(), [], base)).toEqual([
      { ...base, text: "Ebb", fontFamily: "Courier", fontSize: 20, bold: true, color: { r: 31, g: 78, b: 121 } },
    ]);
  } finally {
    disconnect();
    setTextStyle(base);
  }
});

it("displays the nearest half point and steps to whole sizes within limits", () => {
  expect([9.962599754333496, 10.3, 10.25, 10.24, 8.5].map(displayTextSize)).toEqual([10, 10.5, 10.5, 10, 8.5]);
  expect([9.962599754333496, 10, 10.5].map((size) => stepTextSize(size, 1))).toEqual([11, 11, 11]);
  expect([9.962599754333496, 10, 10.5].map((size) => stepTextSize(size, -1))).toEqual([9, 9, 10]);
  expect([stepTextSize(6, -1), stepTextSize(96, 1)]).toEqual([6, 96]);
  expect(stepTextSize(null, 1)).toBe(Math.floor(displayTextSize(getNextTextStyle().fontSize)) + 1);
});

it("parses typed sizes, rounding and clamping, and ignores text with nothing to change", () => {
  expect(["18", " 18.4 ", "17.5", "2", "500"].map((text) => parseTextSize(text, 12))).toEqual([18, 18, 18, 6, 96]);
  expect(["", "  ", "abc", "12pt", "12", "12.2"].map((text) => parseTextSize(text, 12))).toEqual(Array(6).fill(null));
  expect(parseTextSize("10.5", 10.5)).toBeNull();
  expect(parseTextSize("11", 10.5)).toBe(11);
  expect(parseTextSize("14", null)).toBe(14);
});
