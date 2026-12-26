import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { defineConfig, type MarkdownRenderer } from "vitepress";
import { commit, githubUrl, pageTitle, quotedPath, repository, resolveLink, resolveQuote } from "../source-refs";

const base = "/docs/";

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

/** @param pages Pages of the guide. @returns Sidebar entries that carry the pages' own titles. */
const links = (...pages: string[]) => pages.map((page) => ({ text: pageTitle(page), link: `/${page}` }));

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
      { text: "Mixed review", link: "/review" },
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
          ...links("first-change", "product", "technologies", "architecture", "walkthroughs", "workflow"),
        ],
      },
      {
        text: "The areas",
        items: [
          ...links("areas/engine", "areas/document", "areas/rendering", "areas/text-reading", "areas/text-editing"),
          ...links("areas/annotations", "areas/forms-signatures", "areas/pages", "areas/saving", "areas/ui"),
        ],
      },
      { text: "Working on it", items: links("add-a-feature", "testing", "delivery", "maintenance") },
      { text: "Practice", items: links("review", "exercises") },
      { text: "Look it up", items: links("cheat-sheet", "glossary") },
    ],
  },
});
