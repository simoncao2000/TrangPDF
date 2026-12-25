import { FontPicker } from "./FontPicker";
import type { RunStyle } from "./text-runs";
import type { TextStyle } from "./use-text-style";

interface PhoneFontPanelProps {
  readonly pageId: string;
  /** Whether the text is on the page already, so that its fonts are the page's own. */
  readonly pageText: boolean;
  readonly selectionText: string;
  readonly blockText: string;
  readonly style: TextStyle;
  onChange(patch: Partial<RunStyle>): void;
}

/**
 * Shows a line's underline control and the shared font library.
 * @param props The text context and formatting callback.
 * @returns The keyboard-height font panel content.
 */
export function PhoneFontPanel(props: PhoneFontPanelProps) {
  const { pageId, pageText, selectionText, blockText, style, onChange } = props;
  return (
    <div className="grid h-full min-h-0 grid-rows-[auto_minmax(0,1fr)]">
      <button
        type="button"
        aria-pressed={style.underline ?? "mixed"}
        onClick={() => onChange({ underline: style.underline !== true })}
        className="min-h-11 border-b border-divider px-3 text-left text-sm underline aria-pressed:bg-pressed"
      >
        Underline
      </button>
      <FontPicker
        pageId={pageId}
        hasDraft
        pageText={pageText}
        phonePanel
        text={selectionText}
        blockText={blockText}
        style={style}
        wide={false}
        onPick={onChange}
      />
    </div>
  );
}
