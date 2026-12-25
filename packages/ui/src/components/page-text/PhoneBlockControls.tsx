import { ChevronLeft } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { FormatPanel } from "../text-format/FormatBar";
import { ParagraphSheet } from "../text-format/ParagraphControls";
import { PhoneColourPanel } from "../text-format/PhoneColourPanel";
import { PhoneFontPanel } from "../text-format/PhoneFontPanel";
import { PhoneFormatStrip } from "../text-format/PhoneFormatStrip";
import { colorHex, parseHex } from "../text-format/text-runs";
import { useTextPageColors } from "../text-format/use-text-page-colors";
import { useTextStyle } from "../text-format/use-text-style";

interface PhoneBlockControlsProps {
  readonly pageId: string;
  readonly revision: number;
  readonly paragraphOpenByDefault?: boolean;
  onDone(): void;
}

/**
 * Docks paragraph formatting to the phone's safe area.
 * @param props The page, its revision, the initial panel state and the selection dismissal callback.
 * @returns The paragraph format strip or its picker.
 */
export function PhoneBlockControls({ pageId, revision, paragraphOpenByDefault, onDone }: PhoneBlockControlsProps) {
  const { style, selectionText, blockText, setStyle } = useTextStyle();
  const pageColors = useTextPageColors(pageId, revision);
  const [panel, setPanel] = useState<FormatPanel | null>(null);
  const [paragraphOpen, setParagraphOpen] = useState(paragraphOpenByDefault ?? false);
  const back = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    if (panel) back.current?.focus({ preventScroll: true });
  }, [panel]);

  /** @returns Nothing. */
  const closePanel = () => setPanel(null);
  const title = panel === "font" ? "Font" : "Text colour";

  return createPortal(
    <div
      data-annotation=""
      data-text-style-controls=""
      className="fixed inset-x-0 bottom-0 z-30 bg-toolbar text-ink"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        if (panel) closePanel();
        else onDone();
      }}
    >
      {panel ? (
        <div
          role="dialog"
          aria-label={title}
          className="grid h-[min(24rem,65dvh)] grid-rows-[auto_minmax(0,1fr)] bg-raised pb-[env(safe-area-inset-bottom)]"
        >
          <div className="flex items-center gap-2 border-b border-divider">
            <button
              ref={back}
              type="button"
              aria-label="Back to paragraph formatting"
              onClick={closePanel}
              className="grid size-11 place-items-center rounded-md active:bg-hover"
            >
              <ChevronLeft aria-hidden="true" className="size-5" />
            </button>
            <h3 className="text-sm font-semibold">{title}</h3>
          </div>
          {panel === "font" ? (
            <PhoneFontPanel
              pageText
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
      ) : (
        <div className={paragraphOpen ? undefined : "pb-[env(safe-area-inset-bottom)]"}>
          <PhoneFormatStrip
            style={style}
            panel={null}
            onChange={setStyle}
            onPanel={setPanel}
            onDone={onDone}
            paragraphOpen={paragraphOpen}
            onParagraph={() => setParagraphOpen((open) => !open)}
          />
          {paragraphOpen && <ParagraphSheet compact onClose={() => setParagraphOpen(false)} />}
        </div>
      )}
    </div>,
    document.body,
  );
}
