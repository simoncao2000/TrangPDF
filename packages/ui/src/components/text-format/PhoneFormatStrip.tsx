import { Check, ChevronDown, List, Minus, Plus } from "lucide-react";
import { useEffect, useRef } from "react";
import { FontSizeInput } from "./FontSizeInput";
import type { FormatPanel } from "./FormatBar";
import { colorHex, displayFont, type RunStyle } from "./text-runs";
import { displayTextSize, stepTextSize, TEXT_STYLE_TOGGLES, type TextStyle } from "./use-text-style";

interface PhoneFormatStripProps {
  readonly style: TextStyle;
  readonly panel: FormatPanel | null;
  onPanel(panel: FormatPanel): void;
  onChange(patch: Partial<RunStyle>): void;
  onDone(): void;
  readonly paragraphOpen?: boolean;
  onParagraph?(): void;
}

const BUTTON =
  "grid h-11 min-w-11 touch-manipulation place-items-center rounded-md " +
  "active:bg-hover aria-pressed:bg-pressed aria-expanded:bg-pressed disabled:text-disabled";

/**
 * Shows the line formatting controls above the keyboard or replacement panel.
 * @param props Active formatting and actions for the edited text.
 * @returns The phone formatting toolbar.
 */
export function PhoneFormatStrip({
  style,
  panel,
  onPanel,
  onChange,
  onDone,
  paragraphOpen,
  onParagraph,
}: PhoneFormatStripProps) {
  const font = displayFont(style);
  const size = style.fontSize === null ? null : displayTextSize(style.fontSize);
  // The strip can come up under the finger that opened the text, before the browser sends that press's click.
  const pressed = useRef(false);
  useEffect(() => {
    /** @returns Nothing. */
    const press = () => {
      pressed.current = true;
    };
    window.addEventListener("pointerdown", press, { capture: true, once: true });
    return () => window.removeEventListener("pointerdown", press, true);
  }, []);
  return (
    <div
      role="toolbar"
      aria-label="Text formatting"
      onMouseDown={(event) => event.preventDefault()}
      onClickCapture={(event) => {
        // A keyboard or screen reader clicks without a press, and then the detail is 0.
        if (!pressed.current && event.detail) event.stopPropagation();
      }}
      className="grid grid-cols-[repeat(6,minmax(--spacing(11),1fr))] border-y border-divider bg-toolbar text-sm text-ink"
    >
      <button
        type="button"
        aria-label={`Font: ${font?.name ?? "Mixed"}`}
        aria-haspopup="dialog"
        aria-expanded={panel === "font"}
        onClick={() => onPanel("font")}
        className="col-span-3 flex h-11 min-w-11 items-center gap-0.5 rounded-md pr-1 pl-2 text-left aria-expanded:bg-pressed"
      >
        <span className="min-w-0 flex-1 truncate" style={{ fontFamily: font?.css }}>
          {font?.name ?? "Mixed"}
        </span>
        <ChevronDown aria-hidden="true" className="size-3 shrink-0 text-muted" />
      </button>
      <div role="group" aria-label="Font size" className="col-span-3 grid grid-cols-3">
        <button
          type="button"
          className={BUTTON}
          aria-label="Decrease font size"
          disabled={size === 6}
          onClick={() => onChange({ fontSize: stepTextSize(style.fontSize, -1) })}
        >
          <Minus aria-hidden="true" className="size-4" />
        </button>
        <FontSizeInput size={size} className="text-xs font-semibold" />
        <button
          type="button"
          className={BUTTON}
          aria-label="Increase font size"
          disabled={size === 96}
          onClick={() => onChange({ fontSize: stepTextSize(style.fontSize, 1) })}
        >
          <Plus aria-hidden="true" className="size-4" />
        </button>
      </div>
      {TEXT_STYLE_TOGGLES.map(
        /** @param toggle The text style toggle and its display. @returns Its toolbar button. */
        ([format, label, classes]) => (
          <button
            key={format}
            type="button"
            aria-label={format[0]!.toUpperCase() + format.slice(1)}
            aria-pressed={style[format] ?? "mixed"}
            onClick={() => onChange({ [format]: style[format] !== true })}
            className={`${BUTTON} ${classes}`}
          >
            {label}
          </button>
        ),
      )}
      <button
        type="button"
        aria-label="Text colour"
        aria-haspopup="dialog"
        aria-expanded={panel === "colour"}
        onClick={() => onPanel("colour")}
        className={`${BUTTON} content-center gap-0.5 font-semibold`}
      >
        <span aria-hidden="true">A</span>
        <span
          aria-hidden="true"
          className="h-1 w-4 rounded-pill bg-divider ring-1 ring-line"
          style={{ backgroundColor: style.color ? colorHex(style.color) : undefined }}
        />
      </button>
      {onParagraph && (
        <button
          type="button"
          aria-label="Paragraph options"
          aria-haspopup="dialog"
          aria-expanded={paragraphOpen}
          onClick={onParagraph}
          className={BUTTON}
        >
          <List aria-hidden="true" className="size-5" />
        </button>
      )}
      <button type="button" aria-label="Done" onClick={onDone} className={`${BUTTON} text-signal`}>
        <Check aria-hidden="true" className="size-5" />
      </button>
    </div>
  );
}
