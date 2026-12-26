import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMediaQuery, WIDE_LAYOUT_QUERY } from "../../hooks/use-media-query";
import { useParagraphControls } from "../../state/paragraph-store";
import { FormatBar, type FormatPanel, type TextActions } from "../text-format/FormatBar";
import { ParagraphSheet } from "../text-format/ParagraphControls";
import { TextStyleMenu } from "../text-format/TextStyleMenu";
import { useMenuPresence } from "../text-format/use-menu-presence";
import { useTextPageColors } from "../text-format/use-text-page-colors";
import { useTextStyle, type FormatToggle } from "../text-format/use-text-style";

/** Space between the selected frame and the floating bar, in CSS pixels. */
const BAR_GAP = 10;
/** The bar flips below the frame when there is less than this much room above it. */
const BAR_ROOM = 54;
/** Keeps the bar this far from the viewport's left edge. */
const EDGE_GAP = 8;

interface BlockControlsProps {
  /** The selected paragraph's id, to find its frame on screen. */
  readonly paragraphId: string;
  readonly pageId: string;
  readonly revision: number;
  readonly paragraphOpenByDefault?: boolean;
  /** What the bar can do with the text itself. */
  readonly actions?: TextActions | undefined;
}

/**
 * The format bar for a selected paragraph: floating over the frame on wide screens, docked to the bottom on
 * phones, where a Paragraph button opens the alignment and spacing sheet. Changes apply to every line.
 * @param props The paragraph, its page and the page's revision.
 * @returns The bar, its menus and the phone sheet, in a portal.
 */
export function BlockControls({
  paragraphId,
  pageId,
  revision,
  paragraphOpenByDefault = false,
  actions,
}: BlockControlsProps) {
  const wide = useMediaQuery(WIDE_LAYOUT_QUERY);
  const { style, selectionText, blockText, setStyle } = useTextStyle();
  const pageColors = useTextPageColors(pageId, revision);
  const hasParagraph = useParagraphControls((state) => state.selected !== null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [panel, setPanel] = useState<FormatPanel | null>(null);
  const [sheet, setSheet] = useState(paragraphOpenByDefault);
  const mountedPanel = useMenuPresence(panel, wide);
  const trigger = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    /** @returns Nothing. */
    const measure = () => {
      const frame = document.querySelector(`[data-text-range="${CSS.escape(paragraphId)}"]`);
      setRect(frame?.getBoundingClientRect() ?? null);
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [paragraphId, revision]);

  /** @param format The style toggle. @returns Nothing. */
  const toggle = (format: FormatToggle) => setStyle({ [format]: style[format] !== true });
  /** @returns Nothing. */
  const closePanel = () => {
    setPanel(null);
    trigger.current?.focus({ preventScroll: true });
  };

  if (!rect) return null;
  const above = rect.top >= BAR_ROOM;
  const left = Math.max(EDGE_GAP, rect.left);
  return createPortal(
    <div
      data-annotation=""
      data-text-style-controls=""
      className="fixed z-30 max-lg:inset-x-0 max-lg:bottom-0 max-lg:pb-[env(safe-area-inset-bottom)]"
      style={
        wide
          ? {
              left,
              top: above ? rect.top - BAR_GAP : rect.bottom + BAR_GAP,
              transform: `translateX(min(0px, calc(100vw - ${left + EDGE_GAP}px - 100%))) translateY(${above ? "-100%" : "0"})`,
            }
          : undefined
      }
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !panel) return;
        event.preventDefault();
        event.stopPropagation();
        closePanel();
      }}
    >
      {sheet && hasParagraph && (
        <div className={wide ? "absolute top-0 left-full ml-2 w-64" : undefined}>
          <ParagraphSheet onClose={() => setSheet(false)} />
        </div>
      )}
      <FormatBar
        style={style}
        panel={panel}
        actions={actions}
        onToggle={toggle}
        onSize={(fontSize) => setStyle({ fontSize })}
        showDesktopParagraph={paragraphOpenByDefault}
        onParagraph={hasParagraph ? () => setSheet((open) => !open) : undefined}
        onPanel={(next, button) => {
          if (panel === next) {
            closePanel();
            return;
          }
          trigger.current = button;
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
          pageText
          selectionText={selectionText}
          blockText={blockText}
          style={style}
          pageColors={pageColors}
          wide={wide}
          onChange={setStyle}
          onDismiss={closePanel}
        />
      )}
    </div>,
    document.body,
  );
}
