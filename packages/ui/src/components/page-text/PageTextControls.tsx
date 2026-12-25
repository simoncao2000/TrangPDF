import type { LexicalEditor } from "lexical";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useMediaQuery, WIDE_LAYOUT_QUERY } from "../../hooks/use-media-query";
import { useOpenDraft } from "../../state/open-draft";
import { anchorOf, type Anchor } from "../text-format/draft-geometry";
import { FormatBar, type FormatPanel } from "../text-format/FormatBar";
import { PhoneColourPanel } from "../text-format/PhoneColourPanel";
import { PhoneFontPanel } from "../text-format/PhoneFontPanel";
import { PhoneFormatStrip } from "../text-format/PhoneFormatStrip";
import { phoneFormatDock, showPhoneFormatStrip } from "../text-format/phone-format-dock";
import { colorHex, parseHex } from "../text-format/text-runs";
import { TextStyleMenu } from "../text-format/TextStyleMenu";
import { useMenuPresence } from "../text-format/use-menu-presence";
import { useTextPageColors } from "../text-format/use-text-page-colors";
import { focusPageTextDraft, useTextStyle, type FormatToggle } from "../text-format/use-text-style";
import { PasteOptions } from "./PasteOptions";
import type { PasteChoice } from "./use-paste";

/** A press this far (in pixels) from the box still puts the caret in its text. */
const CARET_REACH = 24;
/** The least room above the box for the bar, and for the bar with the paste options over it. */
const BAR_ROOM = { alone: 54, withPaste: 98 };

/**
 * The editable column is wider than its text, so a press in it may be well outside the box the user sees.
 * @param event An interaction.
 * @param root The editable text.
 * @returns Whether it is a press on the empty part of the column.
 */
function isBesideBox(event: Event, root: HTMLElement | null): boolean {
  if (!(event instanceof PointerEvent) || !root?.contains(event.target as Node)) return false;
  const outline = root.closest("[data-page-text-editor]")?.querySelector("[data-text-editor-outline]");
  if (!outline) return false;
  const { left, right, top, bottom } = outline.getBoundingClientRect();
  const { clientX: x, clientY: y } = event;
  return x < left - CARET_REACH || x > right + CARET_REACH || y < top - CARET_REACH || y > bottom + CARET_REACH;
}

/**
 * Positions the shared text controls and keeps interactions with them inside the draft.
 * @param props The editor, page, revision, the last paste and the completion callback.
 * @returns A floating bar on desktop or keyboard dock on phones.
 */
export function PageTextControls({
  editor,
  pageId,
  revision,
  paste,
  finish,
  box,
}: {
  /** Changes whenever the text box moves or changes size. */
  readonly box: string;
  readonly editor: LexicalEditor;
  readonly pageId: string;
  readonly revision: number;
  /** The text just pasted, while its look can still be chosen. */
  readonly paste: PasteChoice | null;
  finish(keep: boolean): void;
}) {
  const wide = useMediaQuery(WIDE_LAYOUT_QUERY);
  const { style, pageText, selectionText, blockText, setStyle } = useTextStyle();
  const pageColors = useTextPageColors(pageId, revision);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [panel, setPanel] = useState<FormatPanel | null>(null);
  const [panelHeight, setPanelHeight] = useState<number | null>(null);
  const [panelInputFocused, setPanelInputFocused] = useState(false);
  const phonePanel = useRef<HTMLDivElement>(null);
  const mountedPanel = useMenuPresence(panel, wide);
  const controls = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const editorFocused = useRef(false);

  useLayoutEffect(() => {
    /** @returns Nothing. */
    const position = () => {
      const root = editor.getRootElement();
      if (!root) return;
      const next = anchorOf(root);
      const focused = document.activeElement?.closest("[data-text-style-controls]");
      setAnchor((previous) => (previous && focused ? { ...previous, dock: next.dock } : next));
    };
    position();
    const stop = editor.registerUpdateListener(position);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    document.addEventListener("selectionchange", position);
    window.visualViewport?.addEventListener("resize", position);
    window.visualViewport?.addEventListener("scroll", position);
    return () => {
      stop();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      document.removeEventListener("selectionchange", position);
      window.visualViewport?.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("scroll", position);
    };
  }, [editor, box]);

  useEffect(() => {
    /** @param event The outside interaction. @returns Nothing. */
    const outside = (event: Event) => {
      if (!(event.target instanceof Element) || controls.current?.contains(event.target)) return;
      const inside = event.target.closest("[data-text-style-controls], [data-page-text-editor]");
      if (inside && !isBesideBox(event, editor.getRootElement())) {
        if (event.type === "pointerdown") {
          setPanel(null);
          setPanelHeight(null);
          setPanelInputFocused(false);
        }
        return;
      }
      finish(true);
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
    };
  }, [editor, finish]);
  useOpenDraft(editor, finish);

  useLayoutEffect(() => {
    if (!wide && panel) phonePanel.current?.focus({ preventScroll: true });
  }, [panel, wide]);

  /** @returns Nothing. */
  const closePhonePanel = () => {
    setPanel(null);
    setPanelHeight(null);
    setPanelInputFocused(false);
    focusPageTextDraft();
  };

  /** @returns Nothing. */
  const close = () => {
    setPanel(null);
    if (editorFocused.current) requestAnimationFrame(focusPageTextDraft);
    else trigger.current?.focus({ preventScroll: true });
  };

  /** @param format The style toggle. @returns Nothing. */
  const toggle = (format: FormatToggle) => setStyle({ [format]: style[format] !== true });

  if (showPhoneFormatStrip(wide, anchor !== null) && anchor) {
    const inputViewport = panelInputFocused ? window.visualViewport : null;
    return createPortal(
      <div
        ref={controls}
        data-annotation=""
        data-text-style-controls=""
        className="fixed inset-x-0 z-30 bg-toolbar"
        style={{
          bottom: phoneFormatDock(anchor.dock, panelHeight, panelInputFocused),
          paddingBottom: !panel && anchor.dock === 0 ? "env(safe-area-inset-bottom)" : undefined,
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          if (panel) closePhonePanel();
          else finish(false);
        }}
      >
        {paste && !panel && <PasteOptions {...paste} />}
        <PhoneFormatStrip
          style={style}
          panel={panel}
          onChange={setStyle}
          onPanel={(next) => {
            if (panel === next) {
              closePhonePanel();
              return;
            }
            const viewport = window.visualViewport;
            setPanelHeight(panelHeight ?? anchor.dock);
            setPanelInputFocused(false);
            if (viewport && viewport.height < window.innerHeight) editor.getRootElement()?.blur();
            setPanel(next);
          }}
          onDone={() => {
            if (panel) closePhonePanel();
            else finish(true);
          }}
        />
        {panel && (
          <div
            ref={phonePanel}
            role="dialog"
            aria-label={panel === "font" ? "Font" : "Text colour"}
            tabIndex={-1}
            onFocus={(event) => {
              setPanelInputFocused(event.target.matches('input:not([type="range"]):not([type="file"])'));
            }}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setPanelInputFocused(false);
            }}
            className="h-(--phone-panel-height) overflow-hidden bg-raised pb-[env(safe-area-inset-bottom)] outline-none"
            style={
              {
                "--phone-panel-height": panelHeight ? `${panelHeight}px` : "min(320px, 55dvh)",
                maxHeight: inputViewport ? Math.max(0, inputViewport.height - 48) : undefined,
              } as CSSProperties
            }
          >
            {panel === "font" ? (
              <PhoneFontPanel
                pageText={pageText}
                pageId={pageId}
                selectionText={selectionText}
                blockText={blockText}
                style={style}
                onChange={setStyle}
              />
            ) : (
              <PhoneColourPanel
                color={style.color ? colorHex(style.color) : null}
                pageColors={pageColors}
                onChange={(value) => {
                  const color = parseHex(value);
                  if (color) setStyle({ color });
                }}
              />
            )}
          </div>
        )}
      </div>,
      document.body,
    );
  }

  if (!anchor) return null;
  const above = anchor.top >= (paste ? BAR_ROOM.withPaste : BAR_ROOM.alone);
  const left = Math.max(8, anchor.left);
  const top = above ? anchor.top - 10 : anchor.bottom + 10;
  return createPortal(
    <div
      ref={controls}
      data-annotation=""
      data-text-style-controls=""
      className="fixed z-30"
      style={{
        left,
        top,
        transform: `translateX(min(0px, calc(100vw - ${left + 8}px - 100%))) translateY(${above ? "-100%" : "0"})`,
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        if (panel) close();
        else finish(false);
      }}
    >
      {paste && (
        <div className={`absolute left-0 ${above ? "bottom-full mb-1" : "top-full mt-1"}`}>
          <PasteOptions {...paste} />
        </div>
      )}
      <FormatBar
        style={style}
        panel={panel}
        onToggle={toggle}
        onSize={(fontSize) => setStyle({ fontSize })}
        onPanel={(next, button) => {
          if (panel === next) {
            close();
            return;
          }
          trigger.current = button;
          editorFocused.current = !!editor.getRootElement()?.contains(document.activeElement);
          setPanel(next);
        }}
      />
      {mountedPanel && (
        <TextStyleMenu
          panel={mountedPanel}
          trigger={trigger}
          closing={!panel}
          pageId={pageId}
          hasDraft
          pageText={pageText}
          selectionText={selectionText}
          blockText={blockText}
          style={style}
          pageColors={pageColors}
          wide
          onChange={setStyle}
          onDismiss={close}
        />
      )}
    </div>,
    document.body,
  );
}
