import type { PasteChoice, PasteMode } from "./use-paste";

const CHOICES: readonly (readonly [PasteMode, string])[] = [
  ["source", "Keep formatting"],
  ["match", "Match document"],
  ["plain", "Plain text"],
];

/**
 * Offers the looks the text just pasted can have.
 * @param props The look it has now, and how to give it another.
 * @returns One pressed button among the choices; a press leaves the caret in the text.
 */
export function PasteOptions({ mode, choose }: PasteChoice) {
  return (
    <div
      role="group"
      aria-label="Paste options"
      onMouseDown={(event) => event.preventDefault()}
      className={
        "flex w-max gap-0.5 rounded-xs bg-raised p-1 text-sm leading-none text-ink shadow-3 ring-1 ring-line " +
        "select-none max-lg:grid max-lg:w-full max-lg:grid-cols-3 max-lg:rounded-none max-lg:border-t " +
        "max-lg:border-divider max-lg:bg-toolbar max-lg:p-0 max-lg:shadow-none max-lg:ring-0"
      }
    >
      {CHOICES.map(([value, label]) => (
        <button
          key={value}
          type="button"
          aria-pressed={mode === value}
          onClick={() => choose(value)}
          className={
            "h-8 touch-manipulation rounded-md px-2 whitespace-nowrap hover:bg-hover aria-pressed:bg-pressed " +
            "max-lg:h-11 max-lg:min-w-11 max-lg:px-1"
          }
        >
          {label}
        </button>
      ))}
    </div>
  );
}
