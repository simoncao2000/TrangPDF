import { objectRuns, type PageTextObject } from "@pdf-editor/core";
import type { Rgb } from "@pdf-editor/shared";
import { useMemo } from "react";
import { DEFAULT_STYLES } from "../../state/annotation-store";
import { usePageTextObjects } from "../annotations/use-page-annotations";
import { colorHex, parseHex } from "./text-runs";

/**
 * Lists colours already used in the page's text.
 * @param pageId The page to read.
 * @param revision The page's revision.
 * @returns Unique colours in page order.
 */
export function useTextPageColors(pageId: string, revision: number): readonly string[] {
  const records = usePageTextObjects(pageId, revision, !!pageId);
  return useMemo(() => [...new Set(records.map((record) => colorHex(record.color)))], [records]);
}

/**
 * @param objects A page's text.
 * @returns The colour most of its letters have, or the text tool's own on a page without text, such as a scan.
 */
export function pageTextColor(objects: readonly PageTextObject[]): Rgb {
  const letters = new Map<string, number>();
  for (const { text, color } of objects.flatMap(objectRuns)) {
    const hex = colorHex(color);
    letters.set(hex, (letters.get(hex) ?? 0) + text.trim().length);
  }
  const [most] = [...letters].sort(([, a], [, b]) => b - a);
  return (most && parseHex(most[0])) ?? DEFAULT_STYLES.textBox.color;
}

/**
 * Reads the colour that new text on a page starts with.
 * @param pageId The page to read.
 * @param revision The page's revision.
 * @returns The colour most of the page's letters have.
 */
export function usePageTextColor(pageId: string, revision: number): Rgb {
  const records = usePageTextObjects(pageId, revision, !!pageId);
  return useMemo(() => pageTextColor(records), [records]);
}
