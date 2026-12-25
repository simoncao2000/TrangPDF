import { itemsForKeys, type BlockItem, type EditableBlock } from "@pdf-editor/core";
import type { EditorState, LexicalEditor } from "lexical";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { blockLeft, fitOriginalLines, itemStyle, originalHeight, showInk, type EditorView } from "./block-geometry";
import { paragraphKeys } from "./block-lexical";

/** The items the editor's paragraphs carry: by paragraph key, in paragraph order. */
export type KeyedItems = ReadonlyMap<string, BlockItem>;

/** Where the laid-out text ended up. */
interface BlockLayout {
  /** Where each paragraph starts, in layout pixels below the first. */
  readonly tops: ReadonlyMap<string, number>;
  /** How much taller than the original the text is, in layout pixels. */
  readonly growth: number;
  /** How many original lines still show page pixels, by item. */
  readonly kept: ReadonlyMap<BlockItem, number>;
  /** Each item's original top in points, measured before any edits. */
  readonly originalTops: ReadonlyMap<BlockItem, number>;
}

/** What the editor shows besides its text. */
export interface BlockItemsView extends BlockLayout {
  /** The item of each paragraph, for rendering. */
  readonly items: KeyedItems;
  /** The same items, always current. */
  readonly latest: RefObject<KeyedItems>;
}

/**
 * @param layout A layout.
 * @returns The same as plain data, to compare it by value.
 */
function plain({ tops, growth, kept }: BlockLayout) {
  return [[...tops], growth, [...kept.values()]];
}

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
  const originalTops = useRef(new Map<BlockItem, number>());
  const [layout, setLayout] = useState<BlockLayout>({
    tops: new Map(),
    growth: 0,
    kept: new Map(),
    originalTops: new Map(),
  });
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
      const edges = { ...view, left: blockLeft(block) };
      const tops = new Map<string, number>();
      const kept = new Map<BlockItem, number>();
      let previous: BlockItem | undefined;
      for (const [key, item] of latest.current) {
        const element = editor.getElementByKey(key);
        if (!element) continue;
        // An item split off by Enter is set like the one above it.
        const above = previous && view.fits.get(previous);
        if (above && !view.fits.has(item)) view.fits.set(item, above);
        element.style.cssText = itemStyle(item, previous, edges);
        const lines = fitOriginalLines(element, item, view);
        for (const words of lines) showInk(words, true);
        kept.set(item, view.ready ? lines.length : item.source.length);
        tops.set(key, element.offsetTop);
        if (originalTops.current.size < block.items.length && block.items.includes(item)) {
          if (!originalTops.current.has(item)) originalTops.current.set(item, element.offsetTop / view.scale);
        }
        previous = item;
      }
      const height = editor.getRootElement()?.offsetHeight ?? 0;
      const growth = Math.max(0, Math.round(height - originalHeight(block.items) * view.scale));
      const next = { tops, growth, kept, originalTops: originalTops.current };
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
