import type { DocumentSession, TextRun } from "@pdf-editor/core";
import { useToast } from "../../state/toast-store";
import { bundledFontBytes, loadBundledFont } from "./font-model";

/**
 * Finds text its own face cannot write whole: many page fonts draw no space, or lack a letter that was typed. Placing
 * such a line's words one by one keeps the face for every word it can write.
 * @param session The active editing session.
 * @param pageId The edited page.
 * @param runs The edited runs.
 * @returns Whether any run needs that.
 */
export async function needsWords(session: DocumentSession, pageId: string, runs: readonly TextRun[]): Promise<boolean> {
  const own = runs.filter(({ font, text }) => font?.kind === "embedded" && font.documentFontId && text.trim());
  // A face is only asked about spaces once it is known to write a letter, so blanks go last.
  const checks = own.map((run) =>
    session.checkPageTextFont(pageId, {
      ...run,
      text: run.text.replace(/\s+/gu, "") + (/\s/.test(run.text) ? " " : ""),
    }),
  );
  return Promise.all(checks).then(
    (found) => found.some(({ missingCharacter }) => missingCharacter !== undefined),
    () => false,
  );
}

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
