/** Which lines of a page belong together: as first detected, then as the user merged or split them. Not saved. */
import type { BlockChoices } from "@pdf-editor/core";
import { create } from "zustand";

const NONE: BlockChoices = { apart: new Set(), joined: [] };

const useStore = create<{ readonly pages: ReadonlyMap<string, BlockChoices> }>(() => ({ pages: new Map() }));

/**
 * @param pageId The page.
 * @returns The choices made on it.
 */
export function useTextGroups(pageId: string): BlockChoices {
  return useStore((state) => state.pages.get(pageId) ?? NONE);
}

/**
 * @param pageId The page.
 * @returns The choices made on it so far.
 */
export function textGroupsOf(pageId: string): BlockChoices {
  return useStore.getState().pages.get(pageId) ?? NONE;
}

/**
 * Keeps detected groups as they are, so moving or editing one text never regroups another.
 * @param pageId The page.
 * @param groups The fragments of each block; only those nothing is known about yet are recorded.
 * @param apart Fragments that stand alone, likewise.
 * @returns Nothing.
 */
export function keepGroups(pageId: string, groups: readonly (readonly string[])[], apart: readonly string[]): void {
  const known = textGroupsOf(pageId);
  const ids = new Set([...known.apart, ...known.joined.flat()]);
  const joined = groups.filter((group) => !group.some((id) => ids.has(id)));
  const alone = apart.filter((id) => !ids.has(id));
  if (!joined.length && !alone.length) return;
  const next: BlockChoices = { apart: new Set([...known.apart, ...alone]), joined: [...known.joined, ...joined] };
  useStore.setState(({ pages }) => ({ pages: new Map(pages).set(pageId, next) }));
}

/**
 * Lets the detector group some fragments anew.
 * @param pageId The page.
 * @param ids The fragments.
 * @returns Nothing.
 */
export function regroupText(pageId: string, ids: readonly string[]): void {
  const { apart, joined } = textGroupsOf(pageId);
  const freed = new Set(ids);
  const next: BlockChoices = {
    apart: new Set([...apart].filter((id) => !freed.has(id))),
    joined: joined.filter((group) => !group.some((id) => freed.has(id))),
  };
  useStore.setState(({ pages }) => ({ pages: new Map(pages).set(pageId, next) }));
}

/**
 * Replaces every earlier choice about some fragments.
 * @param pageId The page.
 * @param ids The fragments.
 * @param together Whether they form one block; otherwise each of their lines stands alone.
 * @returns Nothing.
 */
export function groupText(pageId: string, ids: readonly string[], together: boolean): void {
  const { apart, joined } = textGroupsOf(pageId);
  const chosen = new Set(ids);
  const next: BlockChoices = {
    apart: together ? new Set([...apart].filter((id) => !chosen.has(id))) : new Set([...apart, ...ids]),
    joined: [...joined.filter((group) => !group.some((id) => chosen.has(id))), ...(together ? [ids] : [])],
  };
  useStore.setState(({ pages }) => ({ pages: new Map(pages).set(pageId, next) }));
}
