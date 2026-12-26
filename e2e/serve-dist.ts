import { resolve, sep } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";

const root = resolve("apps/web/dist");
const compressedWasm = new Map<string, Uint8Array<ArrayBuffer>>();
for await (const asset of new Bun.Glob("assets/pdfium-*.wasm").scan({ cwd: root })) {
  const binary = Bun.file(resolve(root, asset));
  const compressed = brotliCompressSync(await binary.arrayBuffer(), {
    params: { [constants.BROTLI_PARAM_QUALITY]: 9 },
  });
  compressedWasm.set(`/${asset}`, new Uint8Array(compressed));
}

/** @param value The Accept-Encoding header. @returns Whether Brotli is explicitly accepted. */
function acceptsBrotli(value: string | null): boolean {
  return (value ?? "").split(",").some((encoding) => {
    const [name, quality] = encoding
      .trim()
      .toLowerCase()
      .split(/\s*;\s*/, 2);
    return name === "br" && (!quality || Number(quality.slice(2)) > 0);
  });
}

/**
 * Compile a `_headers` path pattern, treating everything except the wildcard literally.
 * @param pattern Path from the `_headers` file.
 * @returns Anchored matcher for the request pathname.
 */
function matcher(pattern: string): RegExp {
  return new RegExp("^" + pattern.split("*").map(RegExp.escape).join(".*") + "$");
}

const rules: { path: RegExp; headers: Headers }[] = [];
for (const line of (await Bun.file(resolve(root, "_headers")).text()).split(/\r?\n/)) {
  const value = line.trim();
  if (!value || value.startsWith("#")) continue;
  if (value.startsWith("/")) {
    rules.push({ path: matcher(value), headers: new Headers() });
  } else {
    const colon = value.indexOf(":");
    rules.at(-1)!.headers.append(value.slice(0, colon), value.slice(colon + 1).trim());
  }
}

Bun.serve({
  hostname: "localhost",
  port: Number(process.env.PORT ?? 5199),
  /**
   * Serve existing assets, falling back to index.html like Cloudflare Pages' single-page fallback. The guide under
   * /docs has a page per file and its own 404 page.
   * @param request Incoming browser request.
   * @returns Static response with all matching `_headers` rules.
   */
  async fetch(request) {
    if (!["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 405 });
    let path: string;
    try {
      path = decodeURIComponent(new URL(request.url).pathname);
    } catch {
      return new Response(null, { status: 400 });
    }
    if (path.includes("\0") || path.split("/").includes("..") || path.includes("\\")) {
      return new Response(null, { status: 400 });
    }
    if (["/_headers", "/_redirects"].includes(path.replace(/\/{2,}/g, "/"))) {
      return new Response(null, { status: 404 });
    }
    if (path === "/docs") return Response.redirect("/docs/", 308);
    let status = 200;
    let served = path === "/app" ? "/app/index.html" : path.endsWith("/") ? path + "index.html" : path;
    let file = Bun.file(resolve(root, "." + served));
    if (path.startsWith("/docs/") && !(await file.exists())) {
      served = `${path}.html`;
      file = Bun.file(resolve(root, "." + served));
      if (!(await file.exists())) {
        status = 404;
        served = "/docs/404.html";
        file = Bun.file(resolve(root, "." + served));
      }
    }
    if (!(await file.exists())) {
      if (/\.[a-z0-9]+$/i.test(path)) return new Response(null, { status: 404 });
      served = path.startsWith("/app/") ? "/app/index.html" : "/index.html";
      file = Bun.file(resolve(root, "." + served));
    }
    if (!file.name?.startsWith(root + sep) || !(await file.exists())) return new Response(null, { status: 404 });
    const headers = new Headers();
    for (const rule of rules) {
      if (rule.path.test(path) || (served !== path && rule.path.test(served))) {
        for (const [name, value] of rule.headers) {
          if (headers.get(name) !== value) headers.append(name, value);
        }
      }
    }
    headers.set("Content-Type", served.endsWith(".wasm") ? "application/wasm" : file.type);
    const compressed = compressedWasm.get(served);
    if (compressed) {
      headers.append("Vary", "Accept-Encoding");
      if (acceptsBrotli(request.headers.get("Accept-Encoding"))) {
        headers.set("Content-Encoding", "br");
        headers.set("Content-Length", String(compressed.length));
        return new Response(request.method === "HEAD" ? null : compressed, { headers });
      }
    }
    return new Response(request.method === "HEAD" ? null : file, { headers, status });
  },
});
