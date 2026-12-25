import { unionBounds } from "./line-range";
import {
  buildVisualLines,
  composeCommands,
  detectAlignment,
  detectSpacing,
  formatPageTextGroup,
  layoutLines,
  movePageTextLines,
  planAlignment,
  planGroupEdits,
  planSizeGuard,
  planSpacing,
  type PageTextObject,
  type ParagraphAlign,
  type SpacingState,
} from "@pdf-editor/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEditorServices } from "../../editor/hooks";
import { setParagraphControls, useParagraphControls } from "../../state/paragraph-store";
import { groupText, textGroupsOf } from "../../state/text-group-store";
import { useToast } from "../../state/toast-store";
import { registerEditFonts } from "../text-format/register-edit-fonts";
import type { RunStyle } from "../text-format/text-runs";
import { clearStyleDraft, setStyleDraft } from "../text-format/use-text-style";
import { runChangeOf, sharedBlockStyle } from "./block-style";
import type { TextUnit } from "./text-units";

/** Extra spacing differing by less than this many points counts as the value the user set. */
const EXTRA_TOLERANCE = 0.5;

interface BlockSelectionInput {
  readonly pageId: string;
  readonly objects: readonly PageTextObject[];
  /** The same text as it is framed: paragraphs and single lines. */
  readonly units: readonly TextUnit[];
  readonly editing: boolean;
  /** Whether the layer is in Edit text mode; leaving it clears the selection. */
  readonly active: boolean;
}

export interface BlockSelection {
  readonly ids: readonly string[];
  readonly range: {
    readonly id: string;
    readonly bounds: ReturnType<typeof unionBounds>;
    readonly members: readonly [PageTextObject, ...PageTextObject[]];
  } | null;
  /** @param ids The selected lines. @param minimum The minimum size for formatting. @returns Nothing. */
  select(ids: readonly string[], minimum?: number): void;
}

const EMPTY_IDS: readonly string[] = [];

/** Does nothing; a selected range has no text editor to focus. @returns Nothing. */
const noFocus = (): void => undefined;

/**
 * Keeps an explicit range selected and connects it to the format controls: the format bar and Text section act on
 * all its lines, the Paragraph section aligns and spaces them. Every change is one undo step.
 * @param input The page's text, whether a line is being edited, and whether Edit text is active.
 * @returns The selection and how to change it.
 */
export function useBlockSelection({ pageId, objects, units, editing, active }: BlockSelectionInput): BlockSelection {
  const { session } = useEditorServices();
  const [selection, setSelection] = useState<{ ids: readonly string[]; minimum: number }>({
    ids: EMPTY_IDS,
    minimum: 2,
  });
  /** @param ids The selected lines. @param minimum The minimum size for formatting. @returns Nothing. */
  const select = useCallback((ids: readonly string[], minimum = 2) => setSelection({ ids, minimum }), []);
  const byId = useMemo(() => new Map(objects.map((object) => [object.id, object])), [objects]);
  const { joined } = textGroupsOf(pageId);
  const surviving = [
    ...new Set(
      selection.ids.flatMap((id) =>
        byId.has(id) ? [id] : (joined.find((group) => group.includes(id)) ?? []).filter((alias) => byId.has(alias)),
      ),
    ),
  ];
  if (!active && selection.ids.length) select(EMPTY_IDS);
  else if (surviving.length !== selection.ids.length || surviving.some((id, index) => id !== selection.ids[index])) {
    select(surviving.length >= selection.minimum ? surviving : EMPTY_IDS, selection.minimum);
  }
  const ids = active && !editing ? selection.ids : EMPTY_IDS;
  const extras = useRef<{ id: string; before: number; after: number } | null>(null);
  const paragraph = useMemo(() => {
    if (ids.length < selection.minimum) return null;
    const [first, ...rest] = ids.flatMap((id) => byId.get(id) ?? []);
    if (!first || rest.length + 1 < selection.minimum) return null;
    const members: [PageTextObject, ...PageTextObject[]] = [first, ...rest];
    return {
      id: JSON.stringify([pageId, ...members.map(({ id }) => id).sort()]),
      bounds: unionBounds(members),
      members,
    };
  }, [byId, ids, pageId, selection.minimum]);
  const members = useMemo(() => paragraph?.members ?? [], [paragraph]);
  const rows = useMemo(() => buildVisualLines(members), [members]);
  const lines = useMemo(() => layoutLines(rows, members), [rows, members]);
  const markerIds = useMemo(() => rows.flatMap(({ marker }) => (marker ? [marker.lineId] : [])), [rows]);

  /** @param message What went wrong. @param error The failure. @returns Nothing. */
  const fail = useCallback((message: string, error: unknown) => {
    useToast.getState().show(`${message}${error instanceof Error ? `: ${error.message}` : ""}`, { tone: "error" });
  }, []);

  const applyStyle = useCallback(
    (patch: Partial<RunStyle>) => {
      if (!paragraph) return;
      const change = runChangeOf(patch, sharedBlockStyle(members, markerIds), markerIds);
      const edits = planGroupEdits(members, change);
      if (!edits.length) return;
      /** @returns Completion of the font registration and format dispatch. */
      const run = async () => {
        if (patch.fontFamily || patch.fontChoice)
          await registerEditFonts(
            session,
            pageId,
            edits.flatMap(({ runs }) => runs),
          );
        const selectedIds = new Set(members.map(({ id }) => id));
        // The worker owns page text. Retry if the document changes while its lines are being read.
        for (;;) {
          const snapshot = session.store.getState();
          await session.settled();
          const current = (await session.readTextObjects(pageId)).filter(({ id }) => selectedIds.has(id));
          if (session.store.getState() !== snapshot) continue;
          const [first, ...rest] = current;
          if (!first || current.length < selection.minimum) return;
          session.dispatch((content) => {
            const rows = buildVisualLines(current);
            const liveMarkers = rows.flatMap(({ marker }) => (marker ? [marker.lineId] : []));
            const liveChange = runChangeOf(patch, sharedBlockStyle(current, liveMarkers), liveMarkers);
            const liveLines = layoutLines(rows, current);
            const size = patch.fontSize;
            const bounds = unionBounds([first, ...rest]);
            const guard =
              size === undefined
                ? { moves: [], overflow: false }
                : planSizeGuard(
                    liveLines,
                    liveLines.map((line) => size / line.fontSize),
                    bounds.x + bounds.width,
                  );
            if (guard.overflow) useToast.getState().show("Some lines run past the paragraph edge");
            return composeCommands("Format paragraph", [
              ...(guard.moves.length ? [movePageTextLines(content, pageId, guard.moves)] : []),
              formatPageTextGroup(content, pageId, current, liveChange),
            ]);
          });
          return;
        }
      };
      session.prepareEdit(undefined, run).catch((error: unknown) => fail("Could not format the paragraph", error));
    },
    [fail, markerIds, members, pageId, paragraph, selection.minimum, session],
  );

  const align = useCallback(
    (alignment: ParagraphAlign) => {
      const moves = planAlignment(lines, alignment);
      if (moves.length) session.dispatch((content) => movePageTextLines(content, pageId, moves));
    },
    [lines, pageId, session],
  );

  const space = useCallback(
    (target: SpacingState) => {
      if (!paragraph) return;
      extras.current = { id: paragraph.id, before: target.before, after: target.after };
      const moves = planSpacing(lines, target, detectSpacing(lines));
      if (moves.length) session.dispatch((content) => movePageTextLines(content, pageId, moves));
    },
    [lines, pageId, paragraph, session],
  );

  useEffect(() => {
    if (!paragraph) return;
    const text = members.map((object) => object.text).join(" ");
    setStyleDraft({
      pageId,
      pageText: true,
      text,
      blockText: text,
      style: sharedBlockStyle(members, markerIds),
      apply: applyStyle,
      focus: noFocus,
    });
    const detected = detectSpacing(lines);
    const kept = extras.current;
    const remembered =
      kept?.id === paragraph.id &&
      Math.abs(kept.before + kept.after - detected.before - detected.after) < EXTRA_TOLERANCE;
    const selectedIds = members.map(({ id }) => id);
    const touched = units.filter((unit) => unit.members.some(({ id }) => selectedIds.includes(id)));
    setParagraphControls({
      ...(touched.length > 1 && { merge: () => groupText(pageId, selectedIds, true) }),
      ...(touched.some(({ block }) => block) && { split: () => groupText(pageId, selectedIds, false) }),
      owner: pageId,
      alignment: detectAlignment(lines),
      spacing: remembered ? { ...detected, before: kept.before, after: kept.after } : detected,
      align,
      space,
    });
    return () => {
      clearStyleDraft(applyStyle);
      if (useParagraphControls.getState().selected?.owner === pageId) setParagraphControls(null);
    };
  }, [align, applyStyle, lines, markerIds, members, pageId, paragraph, space, units]);

  const owner = useParagraphControls((state) => state.selected?.owner);
  const [seenOwner, setSeenOwner] = useState(owner);
  if (owner !== seenOwner) {
    // Another page took the selection: this page lets go of its own.
    setSeenOwner(owner);
    if (owner !== undefined && owner !== pageId) select(EMPTY_IDS);
  }

  return { ids, range: paragraph, select };
}
