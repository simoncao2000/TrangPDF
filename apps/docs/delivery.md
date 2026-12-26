# Build, checks and release

> **TL;DR:** GitHub checks every push. Cloudflare builds `main` and publishes it. There is no server and no release step by hand.

## Why this matters to you

- A push to `main` changes the live site. Know what happens after you press Enter.
- The site has strict security headers. Something can work with `bun run dev` and be blocked on the real site.

## From a push to the live site

> **TL;DR:** Two systems look at the same push. They do not wait for each other.

```mermaid
flowchart TB
  push["Push to main"] -->|starts| checks["GitHub: checks"]
  checks -->|if they pass| e2e["GitHub: browser tests"]
  push -->|starts| build["Cloudflare: build"]
  build -->|publishes| site["trangpdf.pages.dev"]
  class push focus
```

> [!WARNING]
> Cloudflare does not wait for the GitHub checks. Broken code on `main` goes live even when the checks fail. So let a pull request or a branch go green first.

## What GitHub runs

> **TL;DR:** Two jobs: fast checks on Linux, then real browsers on macOS with the built site.

| Job      | Steps                                                                            |
| -------- | -------------------------------------------------------------------------------- |
| `checks` | Types, lint, format, build, unit tests. It keeps the built site for the next job |
| `e2e`    | Storybook check, then all browser tests with `E2E_PROD=1`                        |

The file is [ci.yml](../../.github/workflows/ci.yml). A new push to the same branch cancels the run that is still going. To read a result from the command line:

```bash
bun run trang ci main
```

It prints one line for each job, with the failing tests.

## What Cloudflare builds

> **TL;DR:** `bun run build`, and the folder `apps/web/dist`. Every branch gets its own preview address.

| Path on the site | Built from                                                           |
| ---------------- | -------------------------------------------------------------------- |
| `/`              | The landing page, [apps/web/index.html](../../apps/web/index.html)   |
| `/app`           | The editor, [apps/web/app/index.html](../../apps/web/app/index.html) |
| `/docs`          | This guide, [apps/docs](../../apps/docs)                             |

The build of the guide goes into `apps/web/dist/docs`, so both are one site. A Cloudflare build knows its commit, so links in the published guide point to exactly the code that is live.

### When only Cloudflare fails

> **TL;DR:** The code is the same, so compare the tools.

Cloudflare builds with Node 22. An API that only a newer Node has works on your machine and fails there. That is why GitHub's `checks` job uses Node 22 too. The log is in the Cloudflare dashboard. The failed check on the commit in GitHub links to it.

## Security headers

> **TL;DR:** No inline scripts, no foreign scripts, and the page may talk only to its own site.

They are in [_headers](../../apps/web/public/_headers). The important part:

```text apps/web/public/_headers
  Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob: data:; img-src 'self' data: blob:; font-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
```

- An analytics script or a font from another site will **not** load. That is on purpose: it is how the privacy promise is enforced.
- Files under `/assets` have a hash in their name and are cached for a year. HTML is always checked again.

The development server does not send these headers. Test with them like this:

```bash
bun run preview:prod
```

## Keeping the site fast

> **TL;DR:** PDFium is the big download, so it starts first, and everything heavy is loaded only when needed.

- The landing page is small and does not contain React. It warms up the editor in the background ([warm-editor.ts](../../apps/web/src/landing/warm-editor.ts)).
- The worker starts before the editor code arrives. See [Architecture](./architecture#what-happens-at-startup).
- The browser tests have time limits for the 1,000-page file, so a slow change fails a test.

## Check yourself

<Quiz />

Now say these in your own words, and then open the answer.

1. Why can the app not use a font directly from Google Fonts?

   ::: details Answer

   The security policy allows fonts only from the site itself. A request to another site would also break the privacy promise.

   :::

## Where to look next

- **Primary source:** [Content Security Policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CSP) on MDN, and [Headers](https://developers.cloudflare.com/pages/configuration/headers/) in the Cloudflare Pages docs.
- [Debugging and maintenance](./maintenance) for a test that fails only on GitHub.
- [Testing](./testing) for what each kind of test proves.
