import { useEffect, useRef, useState } from "react";
import { focusTextDraft, parseTextSize, useStyleApply, type DraftStyle } from "./use-text-style";

interface FontSizeInputProps {
  /** The shown point size, or null when the selection is mixed. */
  readonly size: number | null;
  readonly className?: string;
  readonly unitClassName?: string;
}

/** Text typed but not yet applied, bound to the selection it was typed for. */
interface Pending {
  readonly text: string;
  readonly from: number | null;
  readonly apply: DraftStyle["apply"];
}

/**
 * The font size box shared by every text control surface. Enter or leaving it applies the typed size once.
 * @param props The shown size and the classes of the box and its unit.
 * @returns A labelled numeric text input with its point unit.
 */
export function FontSizeInput({ size, className = "", unitClassName }: FontSizeInputProps) {
  const apply = useStyleApply();
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef<Pending | null>(null);
  const [typed, setTyped] = useState<Pending | null>(null);
  const shown = typed && typed.from === size && typed.apply === apply ? typed.text : (size ?? "");

  /** @returns Nothing. */
  const discard = () => {
    pending.current = null;
    setTyped(null);
  };

  /** @returns Nothing. */
  const commit = () => {
    const edit = pending.current;
    if (!edit) return;
    discard();
    const next = parseTextSize(edit.text, edit.from);
    if (next !== null) edit.apply({ fontSize: next });
  };

  /** @returns Nothing. */
  const leave = () => {
    focusTextDraft();
    // A selected paragraph has no text editor to return to.
    requestAnimationFrame(() => input.current?.blur());
  };

  useEffect(() => {
    // Capture on window runs before the handlers that close the draft or move the selection.
    /** @param event A press anywhere. @returns Nothing. */
    const press = (event: Event) => {
      if (event.target !== input.current) commit();
    };
    /** @param event A key press. @returns Nothing. */
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.target !== input.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      discard();
      leave();
    };
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("keydown", escape, true);
    };
  });

  return (
    <label
      className={`relative flex h-full min-h-8 items-center justify-center whitespace-nowrap tabular-nums max-lg:min-h-11 ${className}`}
      // The toolbars cancel mousedown to keep the text focused; this box must be able to take focus.
      onMouseDown={(event) => event.stopPropagation()}
    >
      <input
        ref={input}
        type="text"
        inputMode="numeric"
        aria-label="Font size"
        placeholder="Mixed"
        value={shown}
        // 17px on touch: below 16px iOS Safari zooms the page on focus.
        className={
          "h-8 max-w-full rounded-xs bg-transparent text-center placeholder:text-ink max-lg:h-11 max-lg:w-full " +
          `max-lg:text-md pointer-coarse:text-md ${size === null ? "w-14" : "w-7"}`
        }
        onFocus={(event) => event.target.select()}
        onMouseUp={(event) => event.preventDefault()}
        onChange={(event) => {
          pending.current = { text: event.target.value, from: size, apply };
          setTyped(pending.current);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          event.stopPropagation();
          commit();
          leave();
        }}
      />
      {size !== null && (
        // Below lg the box fills its cell, so the unit sits over it instead of taking width from the touch target.
        <span
          className={`max-lg:pointer-events-none max-lg:absolute max-lg:left-1/2 ${
            String(shown).length > 2 ? "max-lg:ml-4" : "max-lg:ml-2"
          } ${unitClassName ?? ""}`}
        >
          &nbsp;pt
        </span>
      )}
    </label>
  );
}
