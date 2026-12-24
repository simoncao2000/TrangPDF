import { itemsForKeys, type BlockItem, type EditableBlock } from "@pdf-editor/core";
import type { EditorState, LexicalEditor } from "lexical";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  blockLeft,
  firstChange,
  fitOriginalLines,
  itemStyle,
  originalHeight,
  showInk,
  type BlockPlace,
  type EditorView,
} from "./block-geometry";
import { paragraphKeys } from "./block-lexical";

/** The items the editor's paragraphs carry: by paragraph key, in paragraph order. */
export type KeyedItems = ReadonlyMap<string, BlockItem>;

/** Where the laid-out text ended up. */
interface BlockLayout {
  /** Where each paragraph starts, in layout pixels below the first. */
  readonly tops: ReadonlyMap<string, number>;
  /** How much taller than the original the text is, in layout pixels. */
  readonly growth: number;
  /** The first line the editor draws itself; everything above it is still the page's own ink. */
  readonly change: BlockPlace | null;
}

/** What the editor shows besides its text. */
interface BlockItemsView extends BlockLayout {
  /** The item of each paragraph, for rendering. */
  readonly items: KeyedItems;
  /** The same items, always current. */
  readonly latest: RefObject<KeyedItems>;
}

/**
 * @param layout A layout.
 * @returns The same as plain data, to compare it by value.
 */
function plain({ tops, growth, change }: BlockLayout) {
  return [[...tops], growth, change];
}

const START: BlockPlace = { item: 0, line: 0 };

/**
 * Keeps track of which item each editor paragraph carries as Enter splits paragraphs and Backspace merges them, and
 * keeps every paragraph and untouched line where its item says.
 * @param editor The editor, already seeded with one paragraph per item.
 * @param block The block it was seeded with.
 * @param view The editor's scale and turn; a new object lays everything out again.
 * @returns The items and the measurements that follow from them.
 */
export function useBlockItems(editor: LexicalEditor, block: EditableBlock, view: EditorView): BlockItemsView {
  const [items, setItems] = useState<KeyedItems>(new Map());
  const [layout, setLayout] = useState<BlockLayout>({ tops: new Map(), growth: 0, change: null });
  const latest = useRef(items);
  useLayoutEffect(() => {
    /** @param state The editor snapshot. @returns Nothing. */
    const reconcile = (state: EditorState) => {
      const keys = paragraphKeys(state);
      const known = [...latest.current.keys()];
      if (!known.length) {
        latest.current = new Map(keys.map((key, index) => [key, block.items[index]!]));
        setItems(latest.current);
      } else if (keys.length !== known.length || keys.some((key, index) => key !== known[index])) {
        latest.current = itemsForKeys(latest.current, keys);
        setItems(latest.current);
      }
      const edges = { left: blockLeft(block), right: view.right, scale: view.scale, fixed: view.fixed };
      const tops = new Map<string, number>();
      const rows: (readonly HTMLElement[])[][] = [];
      let previous: BlockItem | undefined;
      for (const [key, item] of latest.current) {
        const element = editor.getElementByKey(key);
        if (!element) continue;
        element.style.cssText = itemStyle(item, previous, edges);
        rows.push(fitOriginalLines(element, item, view));
        tops.set(key, element.offsetTop);
        previous = item;
      }
      const kept = rows.map((lines) => lines.length);
      const change = view.redrawn ? START : firstChange(block, [...latest.current.values()], kept);
      for (const [index, lines] of rows.entries()) {
        for (const [line, elements] of lines.entries()) {
          showInk(elements, !change || index < change.item || (index === change.item && line < change.line));
        }
      }
      const height = editor.getRootElement()?.offsetHeight ?? 0;
      const growth = Math.max(0, Math.round(height - originalHeight(block.items) * view.scale));
      const next = { tops, growth, change };
      setLayout((before) => (JSON.stringify(plain(before)) === JSON.stringify(plain(next)) ? before : next));
    };
    reconcile(editor.getEditorState());
    // A selection move changes no text, so it must not touch the DOM the browser is selecting in.
    return editor.registerUpdateListener(({ editorState, dirtyElements, dirtyLeaves }) => {
      if (dirtyElements.size || dirtyLeaves.size) reconcile(editorState);
    });
  }, [editor, block, view]);
  return { items, latest, ...layout };
}
