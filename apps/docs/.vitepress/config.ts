import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { defineConfig, type MarkdownRenderer } from "vitepress";
import { quotedPath, resolveLink, resolveQuote, type SourceRef } from "../source-refs";

const base = "/docs/";
const repository = "https://github.com/simoncao2000/pdf-editor";
/** Cloudflare Pages names the commit it builds, so published line numbers always match the linked file. */
const commit = process.env.CF_PAGES_COMMIT_SHA;

/** @param ref A place in the code. @returns Its address on GitHub. */
function githubUrl(ref: SourceRef): string {
  return `${repository}/blob/${commit ?? "main"}/${ref.path}${ref.line ? `#L${ref.line}` : ""}`;
}

/**
 * Point links and quotes at the code on GitHub, with the current line number, and draw Mermaid blocks.
 * @param md VitePress's Markdown renderer.
 * @returns Nothing.
 */
function linkToSource(md: MarkdownRenderer): void {
  md.core.ruler.after("inline", "source-links", (state) => {
    for (const { children } of state.tokens) {
      for (const [index, token] of (children ?? []).entries()) {
        const ref = token.type === "link_open" && resolveLink(state.env.path, String(token.attrGet("href")));
        if (!ref) continue;
        token.attrSet("href", githubUrl(ref));
        token.attrSet("title", `${ref.path}${ref.line ? `:${ref.line}` : ""}`);
        if (!ref.line) continue;
        const file = ref.path.split("/").at(-1)!;
        const suffix = new state.Token("html_inline", "", 0);
        const label = children![index + 1]?.content.endsWith(file) ? "" : ` ${file}`;
        suffix.content = `<span class="source-line">${label}:${ref.line}</span>`;
        children!.splice(children!.indexOf(token) + 2, 0, suffix);
      }
    }
  });

  const fence = md.renderer.rules.fence!;
  md.renderer.rules.fence = (...rule) => {
    const { info, content } = rule[0][rule[1]]!;
    if (info.trim() === "mermaid") return `<Mermaid code="${encodeURIComponent(content)}" />`;
    const path = quotedPath(info);
    const block = fence(...rule);
    if (!path) return block;
    const ref = resolveQuote(path, content);
    const place = `${path}${ref.line ? `:${ref.line}` : ""}`;
    return `<p class="source-file"><a href="${githubUrl(ref)}" target="_blank" rel="noreferrer">${place}</a></p>${block}`;
  };
}

export default defineConfig({
  title: "TrangPDF docs",
  description: "How TrangPDF works, and how to change it.",
  lang: "en",
  base,
  outDir: resolve(import.meta.dirname, "../../web/dist/docs"),
  cleanUrls: true,
  metaChunk: true,
  head: [["link", { rel: "icon", href: `${base}favicon.svg`, type: "image/svg+xml" }]],
  markdown: { config: linkToSource },
  /**
   * Move inline scripts to files: the site's Content-Security-Policy (apps/web/public/_headers) blocks inline ones.
   * @param html The finished page.
   * @param _id The page's file.
   * @param context Build context.
   * @returns The page without inline scripts.
   */
  transformHtml(html, _id, { siteConfig }) {
    return html.replace(/<script id="([\w-]+)">([^]*?)<\/script>/g, (_tag, id: string, body: string) => {
      writeFileSync(join(siteConfig.outDir, `${id}.js`), body);
      return `<script id="${id}" src="${base}${id}.js"></script>`;
    });
  },
  themeConfig: {
    logo: "/favicon.svg",
    search: { provider: "local" },
    outline: [2, 3],
    nav: [
      { text: "Guide", link: "/" },
      { text: "Cheat sheet", link: "/cheat-sheet" },
      { text: "Open the app", link: "https://trangpdf.pages.dev/" },
    ],
    socialLinks: [{ icon: "github", link: repository }],
    editLink: { pattern: `${repository}/edit/main/apps/docs/:path`, text: "Edit this page" },
    footer: { message: commit ? `Built from commit ${commit.slice(0, 7)}.` : "Built from a local copy." },
    sidebar: [
      {
        text: "Start here",
        items: [
          { text: "About this guide", link: "/" },
          { text: "The product", link: "/product" },
          { text: "The technologies", link: "/technologies" },
          { text: "Architecture", link: "/architecture" },
          { text: "From open to save", link: "/walkthroughs" },
          { text: "Set up and daily work", link: "/workflow" },
        ],
      },
      {
        text: "The areas",
        items: [
          { text: "The engine", link: "/areas/engine" },
          { text: "Document and undo", link: "/areas/document" },
          { text: "Drawing pages", link: "/areas/rendering" },
          { text: "Page text: finding it", link: "/areas/text-reading" },
          { text: "Page text: editing it", link: "/areas/text-editing" },
          { text: "Annotations and comments", link: "/areas/annotations" },
          { text: "Forms and signatures", link: "/areas/forms-signatures" },
          { text: "Pages", link: "/areas/pages" },
          { text: "Saving and files", link: "/areas/saving" },
          { text: "The interface", link: "/areas/ui" },
        ],
      },
      {
        text: "Working on it",
        items: [
          { text: "Add a feature", link: "/add-a-feature" },
          { text: "Testing", link: "/testing" },
          { text: "Build, checks and release", link: "/delivery" },
          { text: "Debugging and maintenance", link: "/maintenance" },
        ],
      },
      {
        text: "Practice",
        items: [
          { text: "Exercises", link: "/exercises" },
          { text: "Answers", link: "/answers" },
          { text: "Cheat sheet", link: "/cheat-sheet" },
        ],
      },
    ],
  },
});
