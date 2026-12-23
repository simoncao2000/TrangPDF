import type { SpacingState } from "@pdf-editor/core";
import { AlignCenter, AlignLeft, AlignRight, Minus, Plus, type LucideIcon } from "lucide-react";
import { useParagraphControls, type ParagraphControlState } from "../../state/paragraph-store";

const ALIGNMENTS = [
  ["left", "Align left", AlignLeft],
  ["center", "Align centre", AlignCenter],
  ["right", "Align right", AlignRight],
] as const satisfies readonly (readonly [string, string, LucideIcon])[];

/** The line spacings offered as one-tap presets. */
const SPACING_PRESETS = [1, 1.15, 1.5, 2] as const;
const SPACING_STEP = 0.05;
const SPACING_MIN = 0.8;
const SPACING_MAX = 3;
const SPACING_DEFAULT = 1.15;
const EXTRA_STEP = 1;
const EXTRA_MAX = 72;
const HUNDREDTHS = 100;

const BUTTON = "grid min-h-9 min-w-9 place-items-center rounded-sm hover:bg-hover max-lg:min-h-11 max-lg:min-w-11";
const PRESSED = "aria-pressed:bg-pressed";
const GROUP = "rounded-xs bg-surface p-1";

interface StepperProps {
  readonly label: string;
  readonly value: string;
  readonly onStep: (direction: -1 | 1) => void;
  readonly atMin?: boolean;
  readonly atMax?: boolean;
  readonly compact?: boolean;
}

/**
 * A value with a minus and a plus button.
 * @param props The accessible label, the shown value and the step handler.
 * @returns The stepper.
 */
function Stepper({ label, value, onStep, atMin, atMax, compact }: StepperProps) {
  return (
    <div
      role="group"
      aria-label={label}
      className="grid grid-cols-[auto_1fr_auto] items-center rounded-xs border border-line"
    >
      <button
        type="button"
        className={compact ? `${BUTTON} min-h-11 min-w-11` : BUTTON}
        aria-label={`Decrease ${label.toLowerCase()}`}
        disabled={atMin}
        onClick={() => onStep(-1)}
      >
        <Minus className={compact ? "size-4.5" : "size-4"} aria-hidden="true" />
      </button>
      <span className="text-center text-sm whitespace-nowrap tabular-nums">{value}</span>
      <button
        type="button"
        className={compact ? `${BUTTON} min-h-11 min-w-11` : BUTTON}
        aria-label={`Increase ${label.toLowerCase()}`}
        disabled={atMax}
        onClick={() => onStep(1)}
      >
        <Plus className={compact ? "size-4.5" : "size-4"} aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * @param value A spacing ratio.
 * @returns Its display text.
 */
function ratioText(value: number | null): string {
  return value === null ? "Mixed" : String(value);
}

/**
 * @param value A ratio.
 * @param direction Which way to step.
 * @returns The stepped ratio, kept in range.
 */
function stepRatio(value: number | null, direction: -1 | 1): number {
  const next = (value ?? SPACING_DEFAULT) + direction * SPACING_STEP;
  return Math.min(SPACING_MAX, Math.max(SPACING_MIN, Math.round(next * HUNDREDTHS) / HUNDREDTHS));
}

/**
 * The alignment and spacing fields for the selected paragraph. Alignment moves each line inside the paragraph;
 * nothing is ever rewrapped.
 * @param props The paragraph's state.
 * @returns The fields.
 */
function Fields({ value, compact = false }: { readonly value: ParagraphControlState; readonly compact?: boolean }) {
  const { alignment, spacing, align, space, merge, split } = value;
  const button = compact ? `${BUTTON} min-h-11` : BUTTON;
  /** @param patch The changed spacing values. @returns Nothing. */
  const change = (patch: Partial<SpacingState>) => space({ ...spacing, ...patch });
  return (
    <>
      <div className={compact ? "col-span-full grid gap-1" : "grid gap-1"}>
        <span className="text-sm text-muted">{alignment === null ? "Alignment · Mixed" : "Alignment"}</span>
        <div role="group" aria-label="Alignment" className={`grid grid-cols-3 gap-1 ${GROUP}`}>
          {ALIGNMENTS.map(([name, label, Icon]) => (
            <button
              key={name}
              type="button"
              aria-label={label}
              aria-pressed={alignment === name}
              className={`${button} ${PRESSED}`}
              onClick={() => align(name)}
            >
              <Icon className="size-4" aria-hidden="true" />
            </button>
          ))}
        </div>
      </div>
      <div className={compact ? "col-span-full grid gap-1 min-[480px]:grid-cols-[1fr_8.25rem]" : "grid gap-1"}>
        <span className="col-span-full text-sm text-muted">Line spacing</span>
        <div
          role="group"
          aria-label="Line spacing presets"
          className={compact ? "grid grid-cols-4 rounded-xs bg-surface" : `grid grid-cols-4 gap-1 ${GROUP}`}
        >
          {SPACING_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              aria-pressed={spacing.lineSpacing === preset}
              className={`${button} text-sm tabular-nums ${PRESSED}`}
              onClick={() => change({ lineSpacing: preset })}
            >
              {preset.toFixed(preset === 1.15 ? 2 : 1)}
            </button>
          ))}
        </div>
        <Stepper
          compact={compact}
          label="Line spacing"
          value={ratioText(spacing.lineSpacing)}
          atMin={spacing.lineSpacing !== null && spacing.lineSpacing <= SPACING_MIN}
          atMax={spacing.lineSpacing !== null && spacing.lineSpacing >= SPACING_MAX}
          onStep={(direction) => change({ lineSpacing: stepRatio(spacing.lineSpacing, direction) })}
        />
      </div>
      <div className="grid gap-1">
        <span className="text-sm text-muted">Space before</span>
        <Stepper
          compact={compact}
          label="Space before"
          value={`${spacing.before} pt`}
          atMin={spacing.before <= 0}
          atMax={spacing.before >= EXTRA_MAX}
          onStep={(direction) =>
            change({ before: Math.min(EXTRA_MAX, Math.max(0, spacing.before + direction * EXTRA_STEP)) })
          }
        />
      </div>
      <div className="grid gap-1">
        <span className="text-sm text-muted">Space after</span>
        <Stepper
          compact={compact}
          label="Space after"
          value={`${spacing.after} pt`}
          atMin={spacing.after <= 0}
          atMax={spacing.after >= EXTRA_MAX}
          onStep={(direction) =>
            change({ after: Math.min(EXTRA_MAX, Math.max(0, spacing.after + direction * EXTRA_STEP)) })
          }
        />
      </div>
      {(merge || split) && (
        <div role="group" aria-label="Lines" className="col-span-full grid auto-cols-fr grid-flow-col gap-1">
          {merge && (
            <button type="button" className={`${BUTTON} border border-line px-3 text-sm`} onClick={merge}>
              Merge lines
            </button>
          )}
          {split && (
            <button type="button" className={`${BUTTON} border border-line px-3 text-sm`} onClick={split}>
              Split lines
            </button>
          )}
        </div>
      )}
    </>
  );
}

interface ParagraphControlsProps {
  /** The paragraph to control; defaults to the selected one. */
  readonly value?: ParagraphControlState;
  readonly hideHeading?: boolean;
}

/**
 * The Paragraph section of the Properties panel, shown while a paragraph is selected.
 * @param props An explicit state (for stories) and whether to hide the heading.
 * @returns The section, or nothing when no paragraph is selected.
 */
export function ParagraphSection({ value, hideHeading = false }: ParagraphControlsProps) {
  const selected = useParagraphControls((state) => state.selected);
  const current = value ?? selected;
  if (!current) return null;
  return (
    <section aria-label="Paragraph" className="grid gap-4">
      {!hideHeading && <h3 className="font-hand text-xl text-ink">Paragraph</h3>}
      <Fields value={current} />
    </section>
  );
}

/**
 * The small sheet the phone's format strip opens for the paragraph options.
 * @param props An explicit state (for stories) and the close handler.
 * @returns The sheet, or nothing when no paragraph is selected.
 */
export function ParagraphSheet({
  value,
  onClose,
  compact = false,
}: {
  readonly value?: ParagraphControlState;
  readonly compact?: boolean;
  onClose(): void;
}) {
  const selected = useParagraphControls((state) => state.selected);
  const current = value ?? selected;
  if (!current) return null;
  return (
    <div
      role="dialog"
      aria-label="Paragraph options"
      data-text-style-controls=""
      className="grid max-h-[60dvh] gap-3 overflow-y-auto rounded-t-sm border-t border-line bg-raised p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-3"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onClose();
      }}
    >
      {!compact && (
        <div className="flex items-center justify-between">
          <h3 className="font-hand text-xl text-ink">Paragraph</h3>
          <button
            type="button"
            className="min-h-11 min-w-11 rounded-sm px-3 text-sm font-semibold hover:bg-hover"
            onClick={onClose}
          >
            Done
          </button>
        </div>
      )}
      <div className={compact ? "grid grid-cols-2 gap-3" : "contents"}>
        <Fields value={current} compact={compact} />
        {compact && <p className="col-span-full text-xs text-muted">Applies to the whole paragraph.</p>}
      </div>
    </div>
  );
}
