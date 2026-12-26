import { useEffect } from "react";
import { isTyping } from "../../hooks/use-shortcut";
import { useAnnotationUi } from "../../state/annotation-store";
import { useTextSelection } from "../../state/text-selection-store";
import { useToast } from "../../state/toast-store";

/**
 * Copying selected page text with Ctrl/Cmd+C (and Edit › Copy): the browser's copy event takes the
 * page selection when nothing else is selected and no field is being typed in. Escape or another
 * tool clears the selection. A paste that no page takes says what to do first.
 */
export function useCopySelection(): void {
  const tool = useAnnotationUi((state) => state.tool);
  const clear = useTextSelection((state) => state.select);
  useEffect(() => clear(null), [tool, clear]);

  useEffect(() => {
    const onCopy = (event: ClipboardEvent) => {
      const { selection, html } = useTextSelection.getState();
      if (!selection || isTyping(document.activeElement) || !(window.getSelection()?.isCollapsed ?? true)) return;
      event.clipboardData?.setData("text/plain", selection.text);
      const formatted = html?.();
      if (formatted) event.clipboardData?.setData("text/html", formatted);
      event.preventDefault();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isTyping(event.target)) clear(null);
    };
    const onPaste = (event: ClipboardEvent) => {
      if (event.defaultPrevented || isTyping(document.activeElement) || document.querySelector("dialog[open]")) return;
      const { tool, selected } = useAnnotationUi.getState();
      if (tool !== "select" || selected || !event.clipboardData?.getData("text/plain").trim()) return;
      useToast.getState().show("Click an empty place on the page, then paste");
    };
    window.addEventListener("copy", onCopy);
    window.addEventListener("paste", onPaste);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("copy", onCopy);
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [clear]);
}
