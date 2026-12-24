import type { DocumentSession, TextRun } from "@pdf-editor/core";
import { useToast } from "../../state/toast-store";
import { bundledFontBytes, loadBundledFont } from "./font-model";

/**
 * Registers the fonts needed by changed runs before the edit goes to the worker.
 * @param session The active editing session.
 * @param pageId The destination page.
 * @param runs The changed runs.
 * @returns When their available font bytes have been registered.
 */
export async function registerEditFonts(
  session: DocumentSession,
  pageId: string,
  runs: readonly TextRun[],
): Promise<void> {
  const results = await Promise.allSettled(
    runs.map(async (run) => {
      const { font, fontFamily, italic } = run;
      const id = font?.kind === "embedded" ? font.fontId : "";
      const bytes = bundledFontBytes(id);
      if (bytes) {
        await session.registerTextFont(pageId, id, bytes);
        return;
      }
      if (id && !id.startsWith("document:") && !id.startsWith("bundled:")) return;
      if (!id.startsWith("bundled:")) {
        const { needsFallback } = await session.checkPageTextFont(pageId, run, true);
        if (!needsFallback) return;
      }
      const family = font?.kind === "standard" ? font.family : fontFamily;
      const bundled = id.startsWith("bundled:")
        ? id.split(":")[1]!
        : family === "Times"
          ? "lora"
          : family === "Courier"
            ? "jet-brains-mono"
            : "inter";
      const fallback = await loadBundledFont(bundled, italic);
      await session.registerTextFont(pageId, fallback.fontId, fallback.bytes);
    }),
  );
  if (results.some(({ status }) => status === "rejected")) {
    useToast.getState().show("Some fonts could not be loaded.", { tone: "error" });
  }
}
