import { useActions } from "../../actions/use-actions";
import { label as keyLabel } from "../../actions/keys";
import { Plus, SlidersHorizontal } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
} from "react";
import { activePhoneRecent, nextPhoneRecent, PHONE_FIXED, PHONE_MORE, phoneSlotId } from "../../editor/phone-slots";
import { TOOL_INFO, type PaletteSlot } from "../../editor/tool-catalog";
import { isDrawingTool, SWATCHES, useAnnotationUi, type MarkupTool, type Tool } from "../../state/annotation-store";
import { useOpenPanel, useViewMode } from "../../routing/hooks";
import { useSignatures } from "../../state/signature-store";
import { SelectedProperties, ToolProperties } from "../inspector/PropertiesPanel";
import { TOUCH_RANGE } from "../primitives/range-field-styles";
import { ColorSwatches } from "../primitives/ColorSwatches";
import { useSignatureDrag } from "../signatures/signature-pages";
import { useHasTextDraft } from "../text-format/use-text-style";
import { colorHex } from "../text-format/text-runs";
import {
  menuKeyAction,
  menuRowAction,
  phoneChromeHeight,
  PHONE_SURFACE_INITIAL,
  phoneSurfaceReducer,
} from "./phone-surface";
import { PhoneMenuScrim, PhoneToolMenu, type PhoneMenuRow } from "./PhoneToolMenu";

/** @returns Whether the signature pad or a signature drag owns the interaction. */
function signatureInUse() {
  return useSignatures.getState().drawing || useSignatureDrag.getState().dragging;
}

/** @param props The remembered markup tool. @returns Style controls for the next marks. */
function MarkupOptions({ tool }: { readonly tool: MarkupTool }) {
  const style = useAnnotationUi(
    /** @param state Annotation UI state. @returns The tool style. */ (state) => state.styles[tool],
  );
  const setStyle = useAnnotationUi(
    /** @param state Annotation UI state. @returns The style setter. */ (state) => state.setStyle,
  );
  const opacity = Math.round(style.opacity * 100);
  const sliderFill: CSSProperties & { "--fill": string } = { "--fill": `${opacity}%` };

  /** @param color The chosen swatch. @returns Nothing. */
  function changeColor(color: (typeof SWATCHES)[number]["color"]) {
    setStyle(tool, { color });
  }

  /** @param event The opacity slider change. @returns Nothing. */
  function changeOpacity(event: ChangeEvent<HTMLInputElement>) {
    setStyle(tool, { opacity: event.currentTarget.valueAsNumber / 100 });
  }

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <h3 className="font-hand text-lg">{TOOL_INFO[tool].label}</h3>
        <span className="text-xs text-muted">Applies to the next marks</span>
      </div>
      <ColorSwatches phone label="Colour" swatches={SWATCHES} value={style.color} onChange={changeColor} />
      <label className="grid grid-cols-[1fr_auto] items-center gap-x-2 text-sm">
        Opacity <output className="tabular-nums">{opacity}%</output>
        <input
          type="range"
          aria-label="Opacity"
          min={0}
          max={100}
          value={opacity}
          onChange={changeOpacity}
          className={`range-field col-span-2 ${TOUCH_RANGE}`}
          style={sliderFill}
        />
      </label>
    </div>
  );
}

const KEY_STYLE = [
  "relative grid size-[46px] shrink-0 touch-manipulation place-items-center",
  "transition-transform duration-(--duration-press) ease-out motion-safe:active:scale-94",
].join(" ");
const BAR_STYLE = [
  "absolute bottom-[max(--spacing(3),env(safe-area-inset-bottom))] left-1/2 z-6",
  "flex -translate-x-1/2 items-center gap-0.5",
  "rounded-[18px] bg-raised p-[5px] ring-1 ring-ink/9",
  "shadow-[0_10px_28px_-10px_rgb(var(--shadow-rgb)/38%),0_2px_6px_-2px_rgb(var(--shadow-rgb)/18%)]",
].join(" ");
const RECENT_STYLE = [
  "transition-[opacity,transform] duration-(--duration-enter) ease-out starting:opacity-0",
  "motion-safe:starting:transform-[scale(.9)] motion-reduce:transition-opacity",
].join(" ");
const ACTIVE_KEY = "bg-action text-on-action";
const MORE_ICON_STYLE = [
  "size-[22px] transition-transform duration-(--duration-enter) ease-out",
  "motion-reduce:transition-none",
].join(" ");
const GROUP_TICK = [
  "after:absolute after:right-[7px] after:bottom-2 after:border-[3px] after:border-transparent",
  "after:border-r-current after:border-b-current after:opacity-55 after:content-['']",
].join(" ");
/**
 * Keeps the recent tool across Read and Organize.
 * @returns The fixed tool dock in Read mode.
 */
export function PhoneTools() {
  const actions = useActions();
  const { mode } = useViewMode();
  const [recent, setRecent] = useState<PaletteSlot | null>(null);
  const editable = actions.find((action) => action.id === "tool-select")?.enabled ?? false;

  /**
   * Activates a tool and brings the page back into view.
   * @param next The tool to activate.
   * @returns Nothing.
   */
  function pick(next: Tool) {
    actions.find((action) => action.id === `tool-${next}`)?.run();
  }

  if (mode === "organize") return null;
  return <PhoneToolBar editable={editable} recent={recent} onPick={pick} onRecent={setRecent} />;
}

interface PhoneToolBarProps {
  readonly editable: boolean;
  readonly recent: PaletteSlot | null;
  onPick(tool: Tool): void;
  onRecent(slot: PaletteSlot | null): void;
}

/**
 * Shows the dock and its anchored tool options.
 * @param props Tool availability and selection callbacks.
 * @returns The phone tool dock.
 */
function PhoneToolBar({ editable, recent, onPick, onRecent }: PhoneToolBarProps) {
  const tool = useAnnotationUi((state) => state.tool);
  const selected = useAnnotationUi((state) => state.selected);
  const lastMarkup = useAnnotationUi((state) => state.lastMarkup);
  const lastShape = useAnnotationUi((state) => state.lastShape);
  const markupStyle = useAnnotationUi((state) => state.styles[state.lastMarkup]);
  const [phoneSurface, dispatchSurface] = useReducer(phoneSurfaceReducer, PHONE_SURFACE_INITIAL);
  const { panel, openPanel, closePanel } = useOpenPanel();
  const hasDraft = useHasTextDraft();
  const recentSlot = activePhoneRecent(tool, recent);
  const localMenu = phoneSurface.menuId;
  const lostOwner =
    localMenu !== null && !PHONE_FIXED.some(ownsLocalMenu) && !(recentSlot && ownsLocalMenu(recentSlot));
  const open = hasDraft ? null : panel === "tools" ? "more" : panel || lostOwner ? null : localMenu;
  if (lostOwner) dispatchSurface({ type: "close-menu" });

  const [previousPanel, setPreviousPanel] = useState(panel);
  if (panel !== previousPanel) {
    setPreviousPanel(panel);
    if (panel && localMenu) dispatchSurface({ type: "close-menu" });
  }

  /** @param slot A visible dock key. @returns Whether it still owns the local menu. */
  function ownsLocalMenu(slot: PaletteSlot) {
    if (phoneSlotId(slot) !== localMenu) return false;
    return localMenu !== "select" || (selected !== null && tool === "select");
  }
  const [previousDraft, setPreviousDraft] = useState(hasDraft);
  if (hasDraft !== previousDraft) {
    setPreviousDraft(hasDraft);
    if (hasDraft) dispatchSurface({ type: "draft-started" });
  }

  const toolbarId = useId();

  /**
   * Dismisses the column and restores focus to its trigger.
   * @param restoreFocus Whether to return focus to the dock key.
   * @returns Nothing.
   */
  const closeMenu = useCallback(
    (restoreFocus = true) => {
      dispatchSurface({ type: "close-menu" });
      if (panel === "tools") closePanel();
      if (restoreFocus) {
        document.getElementById(`${toolbarId}-${open}`)?.focus({ preventScroll: true });
      }
    },
    [closePanel, open, panel, toolbarId],
  );

  const barRef = useRef<HTMLDivElement>(null);
  const pointer = useRef<number | null>(null);

  useLayoutEffect(() => {
    const bar = barRef.current;
    const host = bar?.parentElement;
    if (!bar || !host) return;
    /**
     * Publishes layout bounds independently of entry transforms. The room stays while text is open and the dock is
     * away: without it the end of the document would move as the text opens.
     * @returns Nothing.
     */
    function measure() {
      if (!bar || !host) return;
      const height = phoneChromeHeight(host.clientHeight, bar.offsetTop);
      host.style.setProperty("--phone-chrome-bottom", `${height}px`);
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      host.style.removeProperty("--phone-chrome-bottom");
    };
  }, []);

  useEffect(() => {
    /** @param y Pointer position in viewport pixels. @returns Whether it overlaps the dock vertically. */
    function inBand(y: number) {
      const bar = barRef.current?.getBoundingClientRect();
      return !!bar && y >= bar.top && y <= bar.bottom;
    }
    /** @param event Page pointer details. @returns Nothing. */
    function start(event: Event) {
      const point = (event as CustomEvent<PointerEvent>).detail;
      pointer.current = point?.pointerId ?? null;
      dispatchSurface({ type: "page-gesture", inBand: !!point && inBand(point.clientY) });
    }
    /** @param event Moving pointer. @returns Nothing. */
    function move(event: PointerEvent) {
      if (event.pointerId === pointer.current) dispatchSurface({ type: "gesture-band", inBand: inBand(event.clientY) });
    }
    /** @param event Released pointer. @returns Nothing. */
    function end(event: PointerEvent) {
      if (event.pointerId !== pointer.current) return;
      pointer.current = null;
      dispatchSurface({ type: "gesture-end" });
    }
    window.addEventListener("phone-page-gesture", start);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", end, true);
    window.addEventListener("pointercancel", end, true);
    return () => {
      window.removeEventListener("phone-page-gesture", start);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", end, true);
      window.removeEventListener("pointercancel", end, true);
    };
  }, []);

  /**
   * Applies selection and menu changes for a dock key or row.
   * @param id The owning key.
   * @param action The tool and requested menu state.
   * @returns Nothing.
   */
  function applyMenuAction(id: string, action: ReturnType<typeof menuKeyAction>) {
    if (action.tool && action.tool !== tool) onPick(action.tool);
    if (!action.open) {
      if (open) closeMenu();
      return;
    }

    if (id === "more") {
      dispatchSurface({ type: "close-menu" });
      openPanel("tools");
      return;
    }
    /** @returns Nothing. */
    function openLocalMenu() {
      dispatchSurface({ type: "open-menu", id });
    }
    if (panel) closePanel(openLocalMenu);
    else openLocalMenu();
  }

  /**
   * Resolves a slot to the tool it currently represents.
   * @param slot A single tool or a remembered group.
   * @returns The represented tool.
   */
  function representedTool(slot: PaletteSlot): Tool {
    if (slot.kind === "tool") return slot.tool;
    return slot.name === "Markup" ? lastMarkup : lastShape;
  }

  /** @param slot The slot represented by a More row. @returns The row's presentation. */
  function moreRow(slot: PaletteSlot): PhoneMenuRow {
    const info = TOOL_INFO[representedTool(slot)];
    return {
      id: phoneSlotId(slot),
      icon: info.icon,
      label: slot.kind === "group" ? slot.name : info.label,
      checked: tool === info.tool,
    };
  }

  /** @param id The selected More row. @returns Nothing. */
  function pickMore(id: string) {
    const slot = PHONE_MORE.find(
      /** @param entry A More slot. @returns Whether it matches the selected row. */ (entry) =>
        phoneSlotId(entry) === id,
    );
    if (!slot) return;
    onRecent(nextPhoneRecent(recent, slot));
    applyMenuAction("more", menuRowAction(representedTool(slot)));
  }

  /**
   * Renders a tool key and its group column, when applicable.
   * @param slot The slot to render.
   * @param isRecent Whether it occupies the recent position.
   * @returns The key and optional menu.
   */
  function renderSlot(slot: PaletteSlot, isRecent = false) {
    const id = phoneSlotId(slot);
    const represented = representedTool(slot);
    const { icon: Icon, keys, label } = TOOL_INFO[represented];
    const group = slot.kind === "group" ? slot : null;
    const pressed = group ? group.tools.includes(tool) : represented === tool;
    const markup = group?.name === "Markup";
    const selectedOptions = represented === "select" && pressed && selected;
    const hasToolOptions = represented !== "textBox" && isDrawingTool(represented);
    const ownsMenu = Boolean(group || hasToolOptions || selectedOptions);
    const menuOpen = open === id && ownsMenu;
    const tone = pressed ? ACTIVE_KEY : "";
    const indicator = group ? GROUP_TICK : "";
    const name = group ? `${group.name}: ${label}` : label;
    const anchorId = `${toolbarId}-${id}`;
    const rows = group?.tools.map(groupRow) ?? [];

    /** @param member The tool represented by the row. @returns The row's presentation. */
    function groupRow(member: Tool): PhoneMenuRow {
      const info = TOOL_INFO[member];
      return { id: member, icon: info.icon, label: info.label, checked: member === tool };
    }

    /** @returns Nothing. */
    function pressKey() {
      if (ownsMenu) {
        applyMenuAction(id, menuKeyAction(menuOpen, represented));
      } else {
        onPick(represented);
        if (open) closeMenu(false);
      }
    }

    /** @param rowId The selected group row. @returns Nothing. */
    function pickGroupRow(rowId: string) {
      const member = group?.tools.find(
        /** @param entry A group tool. @returns Whether it matches the selected row. */ (entry) => entry === rowId,
      );
      if (member) applyMenuAction(id, menuRowAction(member));
    }

    return (
      <div key={id} className={isRecent ? `relative ${RECENT_STYLE}` : "relative"}>
        <button
          type="button"
          id={anchorId}
          aria-label={`${name}${isRecent ? " (last used)" : keys ? ` (${keyLabel(keys)})` : ""}`}
          data-phone-tool-key
          data-phone-menu-trigger={ownsMenu || undefined}
          aria-pressed={pressed}
          aria-haspopup={group ? "menu" : ownsMenu ? "dialog" : undefined}
          aria-description={selectedOptions ? "Open annotation properties" : undefined}
          aria-expanded={ownsMenu ? menuOpen : undefined}
          disabled={!editable}
          onClick={pressKey}
          className={`${KEY_STYLE} rounded-[13px] ${tone} ${indicator}`}
        >
          <Icon className="size-[22px]" aria-hidden="true" />
          {selectedOptions && (
            <SlidersHorizontal
              aria-hidden="true"
              className="absolute right-0.5 bottom-0.5 size-4 rounded-pill bg-action p-0.5"
            />
          )}
          {markup && pressed && (
            <span
              aria-hidden="true"
              className="absolute bottom-1 left-1/2 h-1 w-4 -translate-x-1/2 rounded-pill"
              style={{ backgroundColor: colorHex(markupStyle.color) }}
            />
          )}
        </button>
        {menuOpen && (
          <PhoneToolMenu
            anchorId={anchorId}
            label={group?.name ?? (selectedOptions ? "Properties" : `${label} options`)}
            alignEnd={isRecent}
            rows={rows}
            onDismiss={closeMenu}
            onPick={pickGroupRow}
            suspendDismiss={represented === "sign" ? signatureInUse : undefined}
            options={
              selectedOptions ? (
                <SelectedProperties key={selectedOptions.id} selected={selectedOptions} hideHeading={false} phone />
              ) : markup ? (
                <MarkupOptions tool={lastMarkup} />
              ) : hasToolOptions ? (
                <>
                  <h3 className="mb-2 font-hand text-lg">{label}</h3>
                  <ToolProperties tool={represented} hideHeading phone />
                </>
              ) : undefined
            }
          />
        )}
      </div>
    );
  }

  const fade = "motion-safe:transition-opacity duration-(--duration-exit)";
  const visibility = phoneSurface.seeThrough ? "pointer-events-none opacity-20" : "";
  const moreOpen = open === "more";
  const moreId = `${toolbarId}-more`;
  /** @returns Nothing. */
  function pressMore() {
    applyMenuAction("more", menuKeyAction(moreOpen));
  }

  return (
    <>
      {open && <PhoneMenuScrim />}
      <div
        ref={barRef}
        role="toolbar"
        aria-label="Tools"
        inert={hasDraft}
        className={`${BAR_STYLE} ${fade} ${visibility} ${hasDraft ? "pointer-events-none invisible opacity-0" : ""}`}
      >
        {PHONE_FIXED.map(
          /** @param slot A fixed toolbar slot. @returns Its key and menu. */ (slot) => renderSlot(slot),
        )}
        <span aria-hidden="true" className="mx-[3px] h-[26px] w-px shrink-0 bg-divider" />
        {recentSlot && renderSlot(recentSlot, true)}
        <div className="relative ms-0.5">
          <button
            type="button"
            id={moreId}
            data-phone-tool-key
            data-phone-menu-trigger
            aria-label={moreOpen ? "Close tools" : "More tools"}
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            disabled={!editable}
            onClick={pressMore}
            className={`${KEY_STYLE} rounded-full ${moreOpen ? ACTIVE_KEY : "bg-pressed"}`}
          >
            <Plus aria-hidden="true" className={`${MORE_ICON_STYLE} ${moreOpen ? "rotate-135" : ""}`} />
          </button>
          {moreOpen && (
            <PhoneToolMenu
              anchorId={moreId}
              label="More tools"
              alignEnd
              rows={PHONE_MORE.map(moreRow)}
              onDismiss={closeMenu}
              onPick={pickMore}
            />
          )}
        </div>
      </div>
    </>
  );
}
