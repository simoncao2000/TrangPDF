import { useEffect, useEffectEvent } from "react";
import { isTyping } from "../../hooks/use-shortcut";
import { useAnnotationUi } from "../../state/annotation-store";
import type { ClipboardText } from "../text-format/copied-text";

/** What the keys do with picked paragraphs as one text. */
interface PickedText {
  /** @returns The text for the clipboard. */
  copied(): ClipboardText;
  /** Deletes it, and notes where it was so that it can be pasted back. @returns Nothing. */
  cut(): void;
  /** @returns Nothing. */
  remove(): void;
  /** Opens all of it in one editor. @returns Nothing. */
  edit(): void;
  /** @param copied Text to put in place of it, or at the empty place. @returns Nothing. */
  paste(copied: ClipboardText): void;
}

/** @returns Whether the keys are free for text on the page: no field, annotation or open menu has them. */
function areKeysFree(): boolean {
  const focused = document.activeElement;
  if (isTyping(focused) || useAnnotationUi.getState().selected) return false;
  return !document.querySelector("dialog[open]") && !focused?.closest('[role="dialog"], [role="menu"]');
}

/**
 * Makes the usual keys act on picked text: copy, cut, paste, Delete and Enter.
 * @param on Whether there is picked text, only an empty place to paste at, or neither.
 * @param picked What the keys do.
 * @returns Nothing.
 */
export function usePickedKeys(on: "text" | "place" | null, picked: PickedText): void {
  const onClipboard = useEffectEvent((event: ClipboardEvent) => {
    const { clipboardData: data, type } = event;
    if (!data || event.defaultPrevented || !areKeysFree()) return;
    if (type === "paste") {
      const copied = { text: data.getData("text/plain"), html: data.getData("text/html") };
      if (!copied.text.trim() && !copied.html) return;
      event.preventDefault();
      picked.paste(copied);
      return;
    }
    // Text selected elsewhere in the app is what the user means to copy.
    if (on !== "text" || !(window.getSelection()?.isCollapsed ?? true)) return;
    event.preventDefault();
    const { text, html } = picked.copied();
    data.setData("text/plain", text);
    if (html) data.setData("text/html", html);
    if (type === "cut") picked.cut();
  });
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (on !== "text" || event.defaultPrevented || event.repeat || !areKeysFree()) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const focused = document.activeElement;
    const onPage = !focused || focused === document.body || focused.matches("[data-page] rect");
    if (event.key === "Delete" || event.key === "Backspace") picked.remove();
    else if (event.key === "Enter" && onPage) picked.edit();
    else return;
    event.preventDefault();
  });
  const active = on !== null;
  useEffect(() => {
    if (!active) return;
    const stop = new AbortController();
    // Before the window's own listeners, which act on whatever is left.
    const first = { capture: true, signal: stop.signal };
    window.addEventListener("copy", (event) => onClipboard(event), first);
    window.addEventListener("cut", (event) => onClipboard(event), first);
    window.addEventListener("paste", (event) => onClipboard(event), first);
    window.addEventListener("keydown", (event) => onKeyDown(event), { signal: stop.signal });
    return () => stop.abort();
  }, [active]);
}
