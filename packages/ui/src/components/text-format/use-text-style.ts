import type { DocumentSession } from "@pdf-editor/core";
import {
  $addUpdateTag,
  $caretRangeFromSelection,
  $getRoot,
  $getSelection,
  $getTextPointCaretSliceForNode,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  $setTextFormat,
  ParagraphNode,
  SKIP_DOM_SELECTION_TAG,
  type EditorState,
  type LexicalEditor,
  type RangeSelection,
} from "lexical";
import { useLayoutEffect } from "react";
import { create } from "zustand";
import { DEFAULT_STYLES } from "../../state/annotation-store";
import { chosenFont, fontChoiceOnPage, releaseDocumentFont } from "./font-model";
import { $patchStyleText, colorHex, FAMILIES, readRunStyle, type RunStyle } from "./text-runs";

export type TextStyle = { [Key in keyof RunStyle]: RunStyle[Key] | null };
export type FormatToggle = "bold" | "italic" | "underline";

export const TEXT_STYLE_TOGGLES = [
  ["bold", "B", "font-extrabold"],
  ["italic", "I", "font-serif italic"],
  ["underline", "U", "underline underline-offset-3"],
] as const;

const defaults: RunStyle = {
  fontFamily: "Helvetica",
  fontSize: DEFAULT_STYLES.textBox.fontSize,
  color: DEFAULT_STYLES.textBox.color,
  bold: false,
  italic: false,
  underline: false,
};

export interface DraftStyle {
  readonly pageId: string;
  readonly pageText: boolean;
  readonly text: string;
  readonly blockText: string;
  readonly style: TextStyle;
  apply(patch: Partial<RunStyle>): void;
  focus(): void;
}

/** How the next text starts. It takes its colour from the page until the user picks one. */
type NextStyle = Omit<RunStyle, "color"> & Pick<TextStyle, "color">;

const useStyleStore = create<{ next: NextStyle; draft: DraftStyle | null }>(() => ({
  next: { ...defaults, color: null },
  draft: null,
}));

/**
 * Resolves all selected runs, excluding nodes touched only at a selection boundary.
 * @param selection The active range.
 * @param base The draft's initial style.
 * @returns Each common value, or null for a mixed value.
 */
export function $readTextStyle(selection: RangeSelection, base: RunStyle): TextStyle {
  const typing = readRunStyle(selection.style, selection, base);
  if (selection.isCollapsed()) return typing;
  const slices = $caretRangeFromSelection(selection).getTextSlices();
  const styles = selection
    .getNodes()
    .flatMap((node) =>
      $isTextNode(node) && node.getTextContentSize() && $getTextPointCaretSliceForNode(slices, node)?.distance !== 0
        ? [readRunStyle(node.getStyle(), node, base)]
        : [],
    );
  const first = styles[0] ?? typing;

  /** @param key The attribute to compare. @returns Its common value, or null when mixed. */
  const common = <Key extends Exclude<keyof RunStyle, "color">>(key: Key): TextStyle[Key] =>
    styles.every((style) => style[key] === first[key]) ? first[key] : null;

  return {
    fontFamily: common("fontFamily"),
    fontChoice: common("fontChoice"),
    fontFallback: common("fontFallback"),
    fontSize: common("fontSize"),
    color: styles.every((style) => colorHex(style.color) === colorHex(first.color)) ? first.color : null,
    bold: common("bold"),
    italic: common("italic"),
    underline: common("underline"),
  };
}

/**
 * Applies style attributes to the selection or to subsequent typing.
 * @param selection The live selection.
 * @param patch The changed attributes.
 * @returns Nothing.
 */
export function $applyTextStyle(selection: RangeSelection, patch: Partial<RunStyle>): void {
  const picked = chosenFont(patch.fontChoice);
  if (picked) {
    const fallback = chosenFont(patch.fontFallback);
    const family = fallback?.css ?? (patch.fontFamily && FAMILIES[patch.fontFamily].css);
    $patchStyleText(selection, "font-family", family ? `${picked.css}, ${family}` : picked.css);
  } else if (patch.fontFamily) $patchStyleText(selection, "font-family", FAMILIES[patch.fontFamily].css);
  if (patch.fontSize !== undefined) {
    $patchStyleText(selection, "font-size", `calc(var(--pdf-text-scale) * ${patch.fontSize})`);
  }
  if (patch.color) $patchStyleText(selection, "color", colorHex(patch.color));
  $setTextFormat(selection, { bold: patch.bold, italic: patch.italic, underline: patch.underline });
  if (selection.isCollapsed()) {
    const node = selection.anchor.getNode();
    if ($isElementNode(node) && node.isEmpty()) node.setTextFormat(selection.format);
  }
}

/**
 * Gives the blank paragraph the editor puts in place of text that is deleted as a whole that text's look, for what is
 * typed next.
 * @param paragraph A changed paragraph.
 * @param before The text before the change.
 * @returns Nothing.
 */
function $keepLookOfDeleted(paragraph: ParagraphNode, before: EditorState): void {
  if (!paragraph.isEmpty() || paragraph.getTextStyle() || $getRoot().getChildrenSize() !== 1) return;
  const look = before.read(() => {
    const first = $getRoot().getFirstDescendant();
    return $isTextNode(first) && { style: first.getStyle(), format: first.getFormat() };
  });
  if (!look) return;
  paragraph.setTextStyle(look.style).setTextFormat(look.format);
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) return;
  selection.setStyle(look.style);
  selection.setFormat(look.format);
}

/**
 * Connects both formatting surfaces to this editor until the draft closes.
 * @param editor The text editor.
 * @param pageId The draft's page.
 * @param base The fixed defaults for this draft.
 * @param pageText Whether this draft edits an existing PDF line.
 * @returns The draft cleanup.
 */
export function connectTextStyleDraft(
  editor: LexicalEditor,
  pageId: string,
  base: RunStyle,
  pageText = false,
): () => void {
  let saved: RangeSelection | null = null;

  /** @param patch The requested changes. @returns Nothing. */
  const apply = (patch: Partial<RunStyle>) => {
    editor.update(
      () => {
        const current = $getSelection();
        const selection = $isRangeSelection(current) ? current : saved?.clone();
        if (!selection) return;
        if (!editor.getRootElement()?.contains(document.activeElement)) $addUpdateTag(SKIP_DOM_SELECTION_TAG);
        $setSelection(selection);
        $applyTextStyle(selection, patch);
        if (!pageText && selection.isCollapsed()) setNextStyle(patch);
      },
      { discrete: true },
    );
  };

  /** @returns Nothing. */
  const focus = () => {
    editor.update(() => {
      if (saved) $setSelection(saved.clone());
    });
    editor.focus();
  };

  /** @returns Nothing. */
  const publish = () => {
    const selection = $getSelection();
    if ($isRangeSelection(selection)) saved = selection.clone();
    const style = saved ? $readTextStyle(saved, base) : base;
    useStyleStore.setState({
      draft: {
        pageId,
        pageText,
        style,
        text: saved?.getTextContent() ?? "",
        blockText: $getRoot().getTextContent(),
        apply,
        focus,
      },
    });
  };

  editor.getEditorState().read(publish);
  const stops = [
    editor.registerUpdateListener(({ editorState }) => editorState.read(publish)),
    editor.registerNodeTransform(ParagraphNode, (node) => $keepLookOfDeleted(node, editor.getEditorState())),
  ];
  return () => {
    stops.forEach((stop) => stop());
    if (useStyleStore.getState().draft?.apply === apply) useStyleStore.setState({ draft: null });
  };
}

/**
 * Registers the editor as the source for both control surfaces.
 * @param editor The text editor.
 * @param pageId The draft's page.
 * @param base The fixed defaults for this draft.
 * @param pageText Whether this draft edits an existing PDF line.
 * @returns Nothing.
 */
export function useTextStyleDraft(editor: LexicalEditor, pageId: string, base: RunStyle, pageText = false): void {
  useLayoutEffect(() => connectTextStyleDraft(editor, pageId, base, pageText), [editor, pageId, base, pageText]);
}

/**
 * Publishes a style source that is not a text editor (a selected paragraph) to the format controls.
 * @param draft The source, or null to remove it.
 * @returns Nothing.
 */
export function setStyleDraft(draft: DraftStyle | null): void {
  useStyleStore.setState({ draft });
}

/**
 * Removes a published style source, unless another has replaced it.
 * @param apply The source's apply function, which identifies it.
 * @returns Nothing.
 */
export function clearStyleDraft(apply: DraftStyle["apply"]): void {
  if (useStyleStore.getState().draft?.apply === apply) useStyleStore.setState({ draft: null });
}

/** @param patch The changed tool defaults. @returns Nothing. */
function setNextStyle(patch: Partial<RunStyle>): void {
  useStyleStore.setState(({ next }) => {
    const changed = { ...next, ...(patch.fontFamily && { fontChoice: undefined }), ...patch };
    if (next.fontChoice !== changed.fontChoice) releaseDocumentFont(next.fontChoice);
    return { next: changed };
  });
}

/** @param patch The requested changes. @returns Nothing. */
export function setTextStyle(patch: Partial<RunStyle>): void {
  const { draft } = useStyleStore.getState();
  (draft?.apply ?? setNextStyle)(patch);
}

/** @returns The style and page shared by the toolbar and Properties. Without a page, no colour means the page's own. */
export function useTextStyle() {
  const draft = useStyleStore((state) => state.draft);
  const next = useStyleStore((state) => state.next);
  return {
    style: draft?.style ?? next,
    pageId: draft?.pageId,
    pageText: draft?.pageText ?? false,
    selectionText: draft?.text ?? "",
    blockText: draft?.blockText ?? "",
    setStyle: setTextStyle,
  };
}

/** @returns Whether either editor has an active draft for the Properties controls. */
export function useHasTextDraft(): boolean {
  return useStyleStore((state) => !!state.draft);
}

/** @returns Nothing. */
export function refreshTextStyle(): void {
  const { draft } = useStyleStore.getState();
  if (draft) useStyleStore.setState({ draft: { ...draft } });
}

/** @returns Nothing. */
export function focusPageTextDraft(): void {
  useStyleStore.getState().draft?.focus();
}

/**
 * Reads the defaults to capture when a new draft opens.
 * @param pageId The draft's destination page when known.
 * @param session The editor tab that owns that page.
 * @param pageColor The colour to start with when the user has not picked one.
 * @returns The default run style.
 */
export function getNextTextStyle(pageId?: string, session?: DocumentSession, pageColor = defaults.color): RunStyle {
  const { next: chosen } = useStyleStore.getState();
  const next = { ...chosen, color: chosen.color ?? pageColor };
  if (!pageId || !session || !next.fontChoice) return next;
  return { ...next, fontChoice: fontChoiceOnPage(next.fontChoice, pageId, session) };
}

/**
 * Rounds a PDF size for display in point-size controls.
 * @param size The exact size in points.
 * @returns The nearest half point, rounded up at the midpoint.
 */
export function displayTextSize(size: number): number {
  return Math.round(size * 2) / 2;
}

/**
 * Steps a point size within the supported range, starting at the tool size for mixed text.
 * @param size The current point size, if uniform.
 * @param delta The step direction.
 * @returns The next whole size from the shown one, between 6 and 96 points.
 */
export function stepTextSize(size: number | null, delta: -1 | 1): number {
  const shown = displayTextSize(size ?? getNextTextStyle().fontSize);
  return clampTextSize(delta > 0 ? Math.floor(shown) + 1 : Math.ceil(shown) - 1);
}

/**
 * Reads a size typed into the size box.
 * @param text The box's text.
 * @param shown The size the box showed before typing, or null when mixed.
 * @returns The whole size to apply, or null when there is nothing to change.
 */
export function parseTextSize(text: string, shown: number | null): number | null {
  const typed = text.trim();
  const value = Number(typed);
  if (!typed || typed === String(shown) || !Number.isFinite(value)) return null;
  const size = clampTextSize(Math.round(value));
  return size === shown ? null : size;
}

/** @param size A point size. @returns It, held between 6 and 96. */
function clampTextSize(size: number): number {
  return Math.max(6, Math.min(96, size));
}

/** @returns The apply function of the open draft or, without one, of the tool defaults. */
export function useStyleApply(): DraftStyle["apply"] {
  return useStyleStore((state) => state.draft?.apply ?? setNextStyle);
}

/** @returns Nothing. */
export function focusTextDraft(): void {
  useStyleStore.getState().draft?.focus();
}
