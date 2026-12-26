import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

const startupTimeout = 20_000;
let port: number;
let origin: string;
let server: ReturnType<typeof Bun.spawn>;

beforeAll(async () => {
  const exited = new AbortController();
  const signal = AbortSignal.any([AbortSignal.timeout(startupTimeout), exited.signal]);
  const reservation = createServer();
  await new Promise<void>((resolve) => reservation.listen(0, "127.0.0.1", resolve));
  port = (reservation.address() as { port: number }).port;
  await new Promise<void>((resolve, reject) => reservation.close((error) => (error ? reject(error) : resolve())));
  origin = `http://localhost:${port}`;
  server = Bun.spawn(["bun", "e2e/serve-dist.ts"], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port) },
    stdout: "ignore",
    stderr: "ignore",
    /** @param _process The static server. @param code Exit code. @param signal Terminating signal.
     * @param error Spawn error. @returns Nothing.
     */
    onExit(_process, code, signal, error) {
      exited.abort(error ?? new Error(`serve-dist exited before startup (${signal ?? code})`));
    },
  });
  while (true) {
    signal.throwIfAborted();
    try {
      const response = await fetch(origin, { signal });
      if (response.ok) return;
    } catch {
      signal.throwIfAborted();
    }
    try {
      await delay(50, undefined, { signal });
    } catch {
      signal.throwIfAborted();
    }
  }
}, startupTimeout);

afterAll(() => server?.kill());

describe("production static server", () => {
  test("merges wildcard and exact path headers", async () => {
    const root = await fetch(origin);
    expect(root.headers.get("Content-Security-Policy")).toContain("default-src 'self'");
    expect(root.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(root.headers.get("Cache-Control")).toBe("no-cache");

    const index = await fetch(`${origin}/index.html`);
    expect(index.headers.get("Cache-Control")).toBe("no-cache");
    expect(index.headers.get("Content-Security-Policy")).toContain("default-src 'self'");

    const asset = await fetch(`${origin}/assets/pdfium-BJ2Yip8Q.wasm`, { method: "HEAD" });
    expect(asset.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(asset.headers.get("Content-Type")).toBe("application/wasm");
  });

  test("negotiates Brotli for PDFium and preserves its Wasm content type", async () => {
    const url = `${origin}/assets/pdfium-BJ2Yip8Q.wasm`;
    const compressed = await fetch(url, { headers: { "Accept-Encoding": "gzip, br" } });
    const plain = await fetch(url, { headers: { "Accept-Encoding": "gzip, br;q=0" } });
    expect(compressed.headers.get("Content-Encoding")).toBe("br");
    expect(compressed.headers.get("Content-Type")).toBe("application/wasm");
    expect(compressed.headers.get("Vary")).toBe("Accept-Encoding");
    expect(plain.headers.get("Content-Encoding")).toBeNull();
    expect(plain.headers.get("Vary")).toBe("Accept-Encoding");
    expect(Number(compressed.headers.get("Content-Length"))).toBeLessThan(2_400_000);
    expect(await compressed.arrayBuffer()).toEqual(await plain.arrayBuffer());
  });

  test("serves the guide's pages without their extension and gives it a 404 page of its own", async () => {
    const home = await fetch(`${origin}/docs`);
    expect(home.url).toBe(`${origin}/docs/`);
    expect(await home.text()).toContain("TrangPDF docs");
    const page = await fetch(`${origin}/docs/architecture`);
    expect(page.status).toBe(200);
    expect(page.headers.get("Content-Type")).toContain("text/html");
    const missing = await fetch(`${origin}/docs/no-such-page`);
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain("TrangPDF docs");
  });

  test("serves real files before applying the SPA fallback", async () => {
    const asset = await fetch(`${origin}/favicon.svg`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get("Content-Type")).toContain("image/svg+xml");

    expect(await (await fetch(origin)).text()).toContain('id="headline"');
    for (const entry of ["/app", "/app/"]) {
      const html = await (await fetch(origin + entry)).text();
      expect(html).toContain('<meta name="robots" content="noindex"');
    }
    const route = await fetch(`${origin}/app/document`);
    expect(route.status).toBe(200);
    expect(await route.text()).toContain('<div id="root">');

    const missing = await fetch(`${origin}/assets/not-present.js`);
    expect(missing.status).toBe(404);
  });
});
