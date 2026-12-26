import { firstBaselineOf, itemsForKeys, pitchOf, type BlockItem, type EditableBlock } from "@pdf-editor/core";
import type { EditorState, LexicalEditor } from "lexical";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  blockLeft,
  fitOriginalLines,
  itemStyle,
  ItemStack,
  localRect,
  originalHeight,
  showInk,
  type EditorView,
} from "./block-geometry";
import { editedItems, paragraphKeys } from "./block-lexical";

/** The items the editor's paragraphs carry: by paragraph key, in paragraph order. */
export type KeyedItems = ReadonlyMap<string, BlockItem>;

/** Where the laid-out text ended up. */
interface BlockLayout {
  /** Where each paragraph's first line starts, in layout pixels below the first, were it as tall as that one. */
  readonly tops: ReadonlyMap<string, number>;
  /** The first line's baseline, and how tall the lines of its paragraph are now, in points. */
  readonly baseline: number;
  readonly pitch: number;
  /** The size of the letter that starts the first paragraph next, while it is empty. */
  readonly emptySize: number | undefined;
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
function plain({ tops, baseline, pitch, emptySize, growth, kept }: BlockLayout) {
  return [[...tops], baseline, pitch, emptySize, growth, [...kept.values()]];
}

/**
 * @param item An item as it is now.
 * @returns The size chosen for its next letter, while it has none.
 */
function emptySizeOf({ runs }: BlockItem): number | undefined {
  return runs[0]?.text === "" ? runs[0].fontSize : undefined;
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
    baseline: block.baseline,
    pitch: block.items[0]!.pitch,
    emptySize: undefined,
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
      const edited = editedItems(state, latest.current, view);
      const pitches = edited.map(pitchOf);
      const kept = new Map<BlockItem, number>();
      let previous: BlockItem | undefined;
      const stack = new ItemStack(view.scale);
      /** Where the last paragraph that is not beside another ends. */
      let flowed = 0;
      for (const [index, [key, item]] of [...latest.current].entries()) {
        const element = editor.getElementByKey(key);
        if (!element) continue;
        // An item split off by Enter is set like the one above it.
        const above = previous && view.fits.get(previous);
        if (above && !view.fits.has(item)) view.fits.set(item, above);
        const pitch = pitches[index]!;
        const start = stack.topOf(item);
        const beside = stack.isBeside(item);
        element.style.cssText = itemStyle(item, beside ? { top: start } : { gap: start - flowed }, edges, pitch);
        const emptySize = emptySizeOf(edited[index]!);
        // The caret is as tall as the letter that comes next.
        if (emptySize) element.style.fontSize = `${emptySize * view.scale}px`;
        const lines = fitOriginalLines(element, item, view, pitch);
        for (const words of lines) showInk(words, true);
        kept.set(item, view.ready ? lines.length : item.source.length);
        const top = element.offsetTop + ((pitch - pitches[0]!) * view.scale) / 2;
        tops.set(key, top);
        if (originalTops.current.size < block.items.length && block.items.includes(item)) {
          if (!originalTops.current.has(item)) originalTops.current.set(item, top / view.scale);
        }
        previous = item;
        const { y, height } = localRect(element, element.parentElement!, view);
        stack.add({ item, top: y, bottom: y + height });
        if (!beside) flowed = y + height;
      }
      const height = Math.max(editor.getRootElement()?.offsetHeight ?? 0, stack.bottom);
      const growth = Math.max(0, Math.round(height - originalHeight(block.items) * view.scale));
      const next = {
        tops,
        baseline: firstBaselineOf({ ...block, items: edited }),
        pitch: pitches[0]!,
        emptySize: emptySizeOf(edited[0]!),
        growth,
        kept,
        originalTops: originalTops.current,
      };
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
