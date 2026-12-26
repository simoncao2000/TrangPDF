import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { pageTitle, quotedPath, resolveLink, resolveQuote } from "./source-refs";

const pages = [...new Bun.Glob("**/*.md").scanSync({ cwd: import.meta.dirname, absolute: true })]
  .filter((page) => !page.includes("node_modules"))
  .map((page) => ({ page, text: readFileSync(page, "utf8") }));

/** @param text A page. @returns The page without its code blocks, whose links are not links. */
const prose = (text: string) => text.replace(/^```[^]*?^```$/gm, "");

/** @param text A page. @returns The names its headings can be linked by, as VitePress makes them. */
function anchors(text: string) {
  return [...prose(text).matchAll(/^#+ (.+)$/gm)].map(([, title = ""]) => {
    const own = /\{#([\w-]+)\}$/.exec(title)?.[1];
    return (
      own ??
      title
        .toLowerCase()
        .replace(/[^\w\s-]+/g, "-")
        .replace(/[\s-]+/g, "-")
        .replace(/^-|-$/g, "")
    );
  });
}

test("every link and quote in the guide matches the code", () => {
  const problems: string[] = [];
  for (const { page, text } of pages) {
    const refs = [
      ...[...prose(text).matchAll(/\]\(([^)\s]+)\)/g)].map(([, href]) => resolveLink(page, href!)),
      ...[...text.matchAll(/^```(.*)\n([^]*?)^```$/gm)].map(([, info, code]) => {
        const path = quotedPath(info!);
        return path ? resolveQuote(path, code!) : undefined;
      }),
    ];
    for (const ref of refs)
      if (ref?.problem) problems.push(`${page.slice(import.meta.dirname.length + 1)}: ${ref.problem}`);
  }
  expect(pages.length).toBeGreaterThan(20);
  expect(problems).toEqual([]);
});

test("every link inside the guide leads to a page and a heading", () => {
  const problems: string[] = [];
  const headings = new Map(pages.map(({ page, text }) => [page, anchors(text)]));
  for (const { page, text } of pages) {
    for (const [, href = ""] of prose(text).matchAll(/\]\((\.\.?\/[^)\s]+)\)/g)) {
      if (resolveLink(page, href)) continue;
      const [target = "", name] = href.split("#");
      const found = headings.get(resolve(dirname(page), `${target}.md`));
      if (!found || (name && !found.includes(name)))
        problems.push(`${page.slice(import.meta.dirname.length + 1)}: ${href}`);
    }
  }
  expect(problems).toEqual([]);
});

test("a link that names a page uses the page's own title", () => {
  const problems: string[] = [];
  for (const { page, text } of pages) {
    for (const [, label = "", href = ""] of prose(text).matchAll(/\[([A-Z][^\]]*)\]\((\.\.?\/[^)\s#]+)\)/g)) {
      if (resolveLink(page, href)) continue;
      const title = pageTitle(relative(import.meta.dirname, resolve(dirname(page), href)));
      if (label !== title) problems.push(`${relative(import.meta.dirname, page)}: "${label}" is called "${title}"`);
    }
  }
  expect(problems).toEqual([]);
});
