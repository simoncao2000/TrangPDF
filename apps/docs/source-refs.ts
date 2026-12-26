/**
 * Ties the guide to the code it describes. A page points at code in two ways, and both are checked:
 *   [`execute`](../../packages/core/src/document/history.ts#execute)   the file and the declaration must exist
 *   ```ts packages/core/src/document/history.ts                        every quoted line must be in that file
 * The site shows the current line number and links to GitHub. `source-refs.test.ts` fails when a page is out of date.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

export const repoRoot = resolve(import.meta.dirname, "../..");
export const repository = "https://github.com/simoncao2000/pdf-editor";
/** Cloudflare Pages names the commit it builds, so published line numbers always match the linked file. */
export const commit = process.env.CF_PAGES_COMMIT_SHA;

/** A place in the code that a page points at. `problem` says what is wrong with the reference. */
export interface SourceRef {
  path: string;
  line?: number;
  problem?: string;
}

/** @param page A page of this guide, without `.md`. @returns Its title. */
export function pageTitle(page: string): string {
  return /^# (.+)$/m.exec(readFileSync(resolve(import.meta.dirname, `${page}.md`), "utf8"))![1]!;
}

/** @param ref A place in the code. @returns Its address on GitHub. */
export function githubUrl(ref: SourceRef): string {
  return `${repository}/blob/${commit ?? "main"}/${ref.path}${ref.line ? `#L${ref.line}` : ""}`;
}

/**
 * Find where a name is declared: at the top level, then inside a function, then as a member of a class or type.
 * @param text The file's text.
 * @param name The declared name.
 * @returns The 1-based line, or undefined when nothing declares it.
 */
function declarationLine(text: string, name: string): number | undefined {
  const escaped = name.replaceAll("$", "\\$");
  const kinds = "function\\*?|const|let|class|interface|type|enum|def";
  const declaration = `(?:export )?(?:default )?(?:abstract )?(?:async )?(?:${kinds}) ${escaped}\\b`;
  const member = `(?:(?:private|public|static|override|readonly|async|get|set) )*${escaped}\\??(?: = |[(<:,])`;
  const index = [`^${declaration}`, `^[ \\t]+${declaration}`, `^[ \\t]+${member}`]
    .map((pattern) => text.match(new RegExp(pattern, "m"))?.index)
    .find((found) => found !== undefined);
  return index === undefined ? undefined : text.slice(0, index).split("\n").length;
}

/**
 * Resolve a link from a page to a file of the repository.
 * @param page Absolute path of the Markdown page.
 * @param href The link as written.
 * @returns The place in the code, or undefined for a link to another page of the guide.
 */
export function resolveLink(page: string, href: string): SourceRef | undefined {
  if (!/^\.\.?\//.test(href)) return undefined;
  const [target = "", name] = href.split("#");
  const file = resolve(dirname(page), target);
  const path = relative(repoRoot, file);
  if (path.startsWith("apps/docs/") && !target.endsWith(".ts")) return undefined;
  if (!existsSync(file)) return { path, problem: `${path} does not exist` };
  if (!name || statSync(file).isDirectory()) return { path };
  const line = declarationLine(readFileSync(file, "utf8"), name);
  return line ? { path, line } : { path, problem: `${path} does not declare ${name}` };
}

/**
 * Check a quoted piece of code against its file. Lines may be left out, but the ones shown must appear in order.
 * @param path The file, relative to the repository.
 * @param quote The quoted code. Blank lines and lines that only say `…` are skipped.
 * @returns The place where the quote starts.
 */
export function resolveQuote(path: string, quote: string): SourceRef {
  const file = resolve(repoRoot, path);
  if (!existsSync(file)) return { path, problem: `${path} does not exist` };
  const source = readFileSync(file, "utf8")
    .split("\n")
    .map((line) => line.trim());
  const quoted = quote.split("\n").map((line) => line.trim());
  const wanted = quoted.filter((line) => line && !/^(\/\/|#|\{\/\*)? ?…/.test(line));
  let best: SourceRef = { path, problem: `${path} no longer contains: ${wanted[0]}` };
  for (let start = source.indexOf(wanted[0] ?? ""); start >= 0; start = source.indexOf(wanted[0]!, start + 1)) {
    let at = start;
    const missing = wanted.find((line) => {
      const found = source.indexOf(line, at);
      at = found + 1;
      return found < 0;
    });
    if (!missing) return { path, line: start + 1 };
    best = { path, line: start + 1, problem: `${path} no longer contains: ${missing}` };
  }
  return best;
}

/**
 * Read the file a code block quotes.
 * @param info The text after the opening fence, such as `ts packages/core/src/index.ts`.
 * @returns The path, or undefined for a block that quotes nothing.
 */
export function quotedPath(info: string): string | undefined {
  return info.trim().split(/\s+/)[1];
}
