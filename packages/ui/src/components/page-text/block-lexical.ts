/** A block of page text as editor paragraphs. */
import { itemLines, type BlockItem, type EditableBlock, type TextRun } from "@pdf-editor/core";
import {
  $addUpdateTag,
  $createParagraphNode,
  $getNodeByKey,
  $getRoot,
  $isElementNode,
  $isTextNode,
  getStyleObjectFromCSS,
  ParagraphNode,
  SKIP_SCROLL_INTO_VIEW_TAG,
  TextNode,
  type EditorState,
  type ElementNode,
  type LexicalEditor,
  type LexicalNode,
} from "lexical";
import { $createRunNode, $readPageTextRuns, readRunStyle, runsForText, type RunStyle } from "../text-format/text-runs";
import { $applyTextStyle } from "../text-format/use-text-style";

/** Names the original line a node belongs to while that line is untouched. */
export const KEPT_LINE = "--pdf-line";
/** Marks the blank an original line ends with. */
export const LINE_END = "--pdf-line-end";
/** Everything that holds a node on its original line. */
export const KEPT_STYLES = [KEPT_LINE, LINE_END, "white-space"];

/** What the nodes of each original line looked like when the editor opened, by paragraph key. */
type LoadedLines = ReadonlyMap<string, readonly (readonly string[])[]>;

/**
 * @param node An editor node.
 * @returns A string equal for nodes with the same text and look.
 */
function signature(node: LexicalNode): string {
  return $isTextNode(node) ? JSON.stringify([node.getTextContent(), node.getStyle(), node.getFormat()]) : "";
}

/**
 * Splits an original line into its words and the blank it ends with.
 * @param line The line's runs.
 * @returns The runs, each flagged when it is the final blank.
 */
function withLineEnd(line: readonly TextRun[]): { run: TextRun; end: boolean }[] {
  const last = line.at(-1);
  const blank = /\s+$/.exec(last?.text ?? "")?.[0];
  if (!last || !blank) return line.map((run) => ({ run, end: false }));
  const words = last.text.slice(0, -blank.length);
  return [
    ...line.slice(0, -1).map((run) => ({ run, end: false })),
    ...(words ? [{ run: { ...last, text: words }, end: false }] : []),
    { run: { ...last, text: blank }, end: true },
  ];
}

/** One editor node to be: a run, its item and original line, and whether it is the blank that line ends with. */
interface BlockPiece {
  readonly run: TextRun;
  readonly item: number;
  readonly line: number;
  readonly end: boolean;
}

/**
 * Cuts a block so that every original line gets its own nodes and can keep its place.
 * @param block The block.
 * @returns The pieces in reading order.
 */
export function blockPieces(block: EditableBlock): BlockPiece[] {
  return block.items.flatMap((source, item) =>
    itemLines(source).flatMap((runs, line, lines) =>
      (line < lines.length - 1 ? withLineEnd(runs) : runs.map((run) => ({ run, end: false }))).map((piece) => ({
        ...piece,
        item,
        line,
      })),
    ),
  );
}

/**
 * Fills the editor with one paragraph per item, or with an empty one for new text.
 * @param pieces The block's pieces; each node refers to its piece by index.
 * @param faceId Resolves a PDF font id to its browser preview family id.
 * @param defaults The style new text starts with.
 * @returns Nothing.
 */
export function $loadBlock(pieces: readonly BlockPiece[], faceId: (id: string) => string, defaults: RunStyle): void {
  // The caret goes where the text was pressed, so the end of the text is nothing to scroll to.
  $addUpdateTag(SKIP_SCROLL_INTO_VIEW_TAG);
  const paragraphs: ParagraphNode[] = [];
  for (const [index, { run, item, line, end }] of pieces.entries()) {
    const paragraph = (paragraphs[item] ??= $createParagraphNode());
    const node = $createRunNode(run, index, faceId);
    const kept = end ? `${LINE_END}: 1;` : "white-space: pre;";
    paragraph.append(node.setStyle(`${node.getStyle()} ${KEPT_LINE}: ${line}; ${kept}`));
  }
  if (!paragraphs.length) {
    const paragraph = $createParagraphNode();
    $getRoot().append(paragraph);
    $applyTextStyle(paragraph.select(), defaults);
    return;
  }
  $getRoot().append(...paragraphs);
  const last = $getRoot().getLastDescendant();
  if (!$isTextNode(last)) return;
  const selection = last.selectEnd();
  selection.setStyle(last.getStyle());
  selection.setFormat(last.getFormat());
}

/**
 * Lets a paragraph's lines flow again from the first edited one down; the lines above it stay as they were.
 * @param paragraph The paragraph.
 * @param lines Its original lines.
 * @returns Nothing.
 */
function $releaseEditedLines(paragraph: ElementNode, lines: readonly (readonly string[])[]): void {
  const children = paragraph.getChildren();
  let start = 0;
  for (const [number, line] of lines.entries()) {
    const same = line.every((expected, index) => {
      const child = children[start + index];
      return child && signature(child) === expected;
    });
    // Text added after the last line continues that line.
    const continued = number === lines.length - 1 && children.length > start + line.length;
    if (!same || continued) break;
    start += line.length;
  }
  for (const node of children.slice(start)) {
    if (!$isTextNode(node)) continue;
    const css = node.getStyle();
    // Each changed node comes here for its whole paragraph, so after a long paste parsing every style takes seconds.
    if (!css.includes(KEPT_LINE)) continue;
    const style = getStyleObjectFromCSS(css);
    const rest = Object.entries(style).filter(([name]) => !KEPT_STYLES.includes(name));
    node.setStyle(rest.map(([name, value]) => `${name}: ${value};`).join(" "));
  }
}

/**
 * Keeps original lines in place until they are edited.
 * @param editor The editor, already seeded.
 * @returns Stops watching.
 */
export function keepOriginalLines(editor: LexicalEditor): () => void {
  const loaded: LoadedLines = editor.getEditorState().read(
    () =>
      new Map(
        $getRoot()
          .getChildren()
          .filter($isElementNode)
          .map((paragraph) => {
            const lines: string[][] = [];
            for (const node of paragraph.getChildren()) {
              const line = $isTextNode(node) ? Number(getStyleObjectFromCSS(node.getStyle())[KEPT_LINE]) : 0;
              (lines[line] ??= []).push(signature(node));
            }
            return [paragraph.getKey(), lines.filter(Boolean)] as const;
          }),
      ),
  );
  /** @param paragraph A changed paragraph. @returns Nothing. */
  const release = (paragraph: LexicalNode | null) => {
    if ($isElementNode(paragraph)) $releaseEditedLines(paragraph, loaded.get(paragraph.getKey()) ?? []);
  };
  const stops = [
    editor.registerNodeTransform(TextNode, (node) => release(node.getParent())),
    editor.registerNodeTransform(ParagraphNode, release),
  ];
  return () => stops.forEach((stop) => stop());
}

/**
 * Lists the editor's paragraph keys, top to bottom.
 * @param state An editor snapshot.
 * @returns The keys.
 */
export function paragraphKeys(state: EditorState): string[] {
  return state.read(() => $getRoot().getChildrenKeys());
}

/**
 * @param paragraph A paragraph without text.
 * @param defaults The draft's base style.
 * @returns An empty run in the style chosen for its next letter, if one was.
 */
function $emptyRuns(paragraph: ElementNode, defaults: RunStyle): TextRun[] {
  const css = paragraph.getTextStyle();
  if (!getStyleObjectFromCSS(css)["font-size"]) return [];
  return runsForText(readRunStyle(css, { hasFormat: (format) => paragraph.hasTextFormat(format) }, defaults), "");
}

/**
 * Reads the edited block back.
 * @param state The editor snapshot.
 * @param items The item of each paragraph, by paragraph key.
 * @param original The runs the editor was seeded with and the draft's base style.
 * @returns The items with the text they have now. One without text has at most an empty run, for its size.
 */
export function editedItems(
  state: EditorState,
  items: ReadonlyMap<string, BlockItem>,
  original: { readonly source: readonly TextRun[]; readonly defaults: RunStyle },
): BlockItem[] {
  return state.read(() =>
    [...items].flatMap(([key, item]) => {
      const paragraph = $getNodeByKey(key);
      if (!$isElementNode(paragraph)) return [];
      const runs = $readPageTextRuns(paragraph, original.source, original.defaults);
      return [{ ...item, runs: runs.length ? runs : $emptyRuns(paragraph, original.defaults) }];
    }),
  );
}
