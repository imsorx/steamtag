# SteamTag Cloudflare Workers (TypeScript) & Astro Docs Design

**Date:** 2026-12-26  
**Status:** Approved

## Intent & Why

Cloudflare Workers has issues running the existing Go Worker build, and every other service in the user's stack has already moved to Cloudflare. SteamTag needs to be rewritten in TypeScript to run natively on Cloudflare Workers.

Since the rewrite removes the previous single-file dependency-less HTML constraint, this is also the right time to upgrade the homepage from a static reference doc into a polished, Astro-powered site where visitors can immediately customize and grab a SteamTag badge, backed by full API documentation on `/docs`.

## Goals

- **Full API parity** with the current Go implementation on branch `chore/logo-readme-endpoints`:
  - `GET /health` → `200 OK`, `text/plain` body `ok`, `Cache-Control: no-store` (or `500` JSON if `STEAM_API_KEY` is missing).
  - `GET /v1/{username}` → `Accept`-priority content negotiation between normalized profile JSON and self-contained SVG badges (`card`, `shield`, `minimal`).
  - Identical `Vary: Accept`, CORS (`GET, OPTIONS`, `*`), `ALLOWED_USERS` allowlist, query parameter validation, error status mapping, and `Cache-Control` semantics (`public, s-maxage=300, stale-while-revalidate=60` on `200`; `no-store` on errors).
  - Exact visual and behavioral parity for all 3 SVG templates, 3 themes (`dark`, `light`, `steam`), `bg=grid|none`, custom `accent`, `label`, `show` flags, base64-inlined avatars/game posters, and `lastlogoff` offline status headlines.
- **Single-repo Cloudflare deployment** via `wrangler.jsonc` with Workers Static Assets serving Astro's built output on the same domain (`steamtag.sorx.space`) as `/health` and `/v1/*`.
- **Customizer-first homepage (`/`)** built with Astro (no React), allowing users to customize and copy Markdown, HTML `<img>`, `curl`, and raw URL snippets immediately upon landing.
- **Zero-quota instant preview** in the browser customizer by sharing the exact pure TypeScript SVG renderer between the Worker and the Astro client script, with an optional live-fetch action for testing real Steam profiles.
- **Dedicated `/docs` page** containing the full API reference with sticky desktop TOC, Shiki syntax highlighting, negotiation matrix, parameter tables, copyable examples, error codes, cache layers, and Cloudflare deployment guide.
- **Futuristic terminal aesthetic (modern web layout)** — keeping the SVG badges as-is while giving `/` and `/docs` a crisp, modern developer-tool layout infused with subtle terminal cues (obsidian surfaces, subtle grid backdrop, clean sans prose paired with monospace metadata/controls, ice-blue & signal-green accents, sharp geometry, and a paired technical-paper light mode).

## Non-Goals

- Adding user accounts, API keys per caller, rate-limiting databases, or analytics dashboards.
- Publishing the SVG renderer as a standalone npm package.
- Introducing React, MDX doc frameworks (Starlight/Fumadocs), or a multi-package workspace monorepo.
- Keeping Vercel deployment files (`vercel.json`, Go serverless wrapper `api/index.go`, or `/_vercel/insights/script.js`).
- Changing the public `/v1/{username}` JSON schema or query parameter names/defaults.

## Anti-Goals (Failure Modes to Avoid)

- **Burning Steam API quota on preview tweaks:** The customizer must never hit `/v1/{username}` automatically while typing or toggling options.
- **Format cache collisions:** JSON and SVG responses from the same `/v1/{username}` URL must never be served to the wrong `Accept` client out of Cloudflare's cache.
- **Divergent badge output:** Live Worker badges and browser customizer previews must render from the exact same renderer code — no duplicated SVG templates.
- **XSS / SVG injection:** Because Go's `html/template` auto-escaping is replaced with TypeScript string templating, every interpolated text and attribute value must be strictly XML-escaped, XML control characters stripped, and `<image href>` restricted to validated raster `data:` URIs.
- **Over-engineered chrome:** `/docs` should stay fast, readable, and tailored to a 2-endpoint API rather than feeling like an empty multi-product documentation shell.

## Constraints

- **Runtime:** Cloudflare Workers (Web Standards only — no Node-only APIs such as `fs`, `Buffer`, or `http` in Worker or shared code).
- **Frontend framework:** Astro (user preference; no React). Interactive behavior uses lightweight vanilla TypeScript `<script>` modules.
- **Secrets & config:**
  - `STEAM_API_KEY` (required Worker secret; local dev via `.dev.vars`). Missing key fails closed before routing (including `/health`, matching `api/index.go`), returning `500` JSON `{"error":"STEAM_API_KEY is not configured"}`.
  - `ALLOWED_USERS` (optional comma-separated Worker env var; remains **unset** in production so all public Steam profiles work, while keeping allowlist enforcement implemented and tested).
- **Edge caching:** Go's in-memory `TTLCache` + `singleflight` do not share state across Worker isolates or cold starts. Use Cloudflare's `caches.default` (Cache API) as the caching layer with zero extra KV bindings required.
- **Static assets:** `public/` files served via Cloudflare Workers Static Assets with `/health` and `/v1/*` explicitly routed to the Worker.

## Approaches Considered

1. **Approach A — Single-repo shared TypeScript (`src/shared/` + `src/worker/` + `site/` Astro)** *(Selected)*
   - One `package.json`, one `wrangler.jsonc`, Vitest for tests.
   - `src/shared/` holds pure, runtime-agnostic TypeScript (types, query option parsers, themes, XML escaping, SVG badge templates/renderer, sample profile fixtures) imported by both the Hono Worker (`src/worker/`) and the Astro customizer (`site/`).
   - *Trade-off:* Zero monorepo friction, single `wrangler deploy`, guaranteed parity between Worker and browser preview. Requires keeping `src/shared/` strictly free of Worker/Node globals.
2. **Approach B — Workspace monorepo (`packages/core`, `apps/worker`, `apps/docs`)**
   - Separate `package.json` per package.
   - *Trade-off:* Useful only if publishing `@steamtag/renderer` to npm; adds unnecessary boilerplate for a 2-endpoint service.
3. **Approach C — Decoupled Worker + Astro (no shared renderer)**
   - Astro previews via live API calls or static pre-rendered SVGs.
   - *Trade-off:* Either burns Steam API quota with latency on every toggle, or cannot reflect custom `accent`, `label`, and `show` combinations.

## Architecture & Key Decisions

### Decided with User
- Rewrite from Go/Vercel to TypeScript on Cloudflare Workers.
- Use **Astro** (no React) for the site.
- Lead **`/`** with the interactive badge customizer & quick snippet copy.
- Place full API documentation on **`/docs`**, with a concise overview + CTA below the customizer on `/`.
- **Modern web layout, futuristic terminal vibe** (not a literal shell/ASCII terminal layout) for `/` and `/docs`, leaving all 3 SVG badge designs (`card`, `shield`, `minimal`) unchanged.
- Use **Approach A** (single-repo shared TS + Hono Worker + Astro static assets).
- Keep `ALLOWED_USERS` **unset** in production (support retained in code/tests).
- Fail closed (`500` JSON) when `STEAM_API_KEY` is missing, including on `GET /health`.

### Proposed Calls (Defaults for Review)
- **Deployment & cutover scope:** Stop implementation at code, tests, `wrangler deploy --dry-run`, and step-by-step cutover instructions in `README.md`. Keep `routes` (`steamtag.sorx.space`, `custom_domain: true`) documented/commented in `wrangler.jsonc` rather than enabled immediately so the Worker can be smoke-tested on `*.workers.dev` before flipping DNS off Vercel.
- **Router framework:** **Hono** for `src/worker/` (minimal, Web-Standard, clean route params and CORS middleware).
- **Caching via `caches.default`:**
  - Use explicit synthetic cache-key URLs (internal only, never sent to clients) so JSON vs SVG and normalized query params never collide regardless of `Vary` quirks:
    - HTTP response cache: keyed by format (`json`/`svg`) + lowercased username + canonicalized options, TTL `300s` (`stale-while-revalidate=60` response header).
    - Vanity resolution cache: keyed by internal synthetic URL `/__cache/vanity/{lowercase-username}`, TTL `24h`.
    - Profile cache: keyed by internal synthetic URL `/__cache/profile/{steamId}?l=&g=&r=&b=`, TTL `45s`.
    - Image data-URI cache: keyed by internal synthetic URL `/__cache/image/{encoded-url}`, TTL `1h` (avatars, max 512 KB) / `6h` (game posters, max 1 MB).
  - Note: in-memory isolate `singleflight` is dropped in favor of `caches.default`; a simple per-isolate in-flight `Map<string, Promise<...>>` coalesces burst duplicates within a single isolate as a lightweight bonus.
  - Because `caches.default` is unavailable in some unit test runtimes (and no-ops on `*.workers.dev` without a custom domain/route in some contexts), wrap cache access behind a small `CacheStore` interface with graceful fallback if `caches.default` is missing.
- **Directory layout:**
  ```text
  steamtag/
  ├── src/
  │   ├── shared/
  │   │   ├── types.ts            # UserProfile, FetchOptions, RecentGame, PlayerBans, BadgeOptions
  │   │   ├── options.ts          # Parse badge options, include param, format negotiation helpers
  │   │   ├── themes.ts           # dark, light, steam WCAG palettes
  │   │   ├── escape.ts           # XML control-char stripping, escapeXml, safe data-URI check
  │   │   ├── renderer.ts         # Pure SVG render functions (card, shield, minimal) + formatting
  │   │   └── samples.ts          # Static placeholder profiles (online, in-game, offline, private)
  │   └── worker/
  │       ├── index.ts            # Hono app entrypoint, CORS, /health, /v1/:username
  │       ├── config.ts           # Env parsing & validation (STEAM_API_KEY, ALLOWED_USERS)
  │       ├── steam.ts            # Steam Web API fetch client (Promise.allSettled best-effort)
  │       ├── images.ts           # Fetch + raster MIME check + size cap + base64 data-URI encoding
  │       ├── cache.ts            # CacheStore wrapping caches.default + per-isolate coalescing
  │       └── service.ts          # Orchestration: allowlist, vanity/profile caching, error mapping
  ├── site/
  │   ├── astro.config.mjs        # Static output -> ./dist, Shiki dual dark/light config
  │   ├── public/
  │   │   └── favicon.svg         # Pixel ST favicon
  │   └── src/
  │       ├── layouts/BaseLayout.astro
  │       ├── components/         # Header, Footer, ThemeToggle, CodeBlock, BadgeCustomizer
  │       ├── styles/global.css   # Polished dark/light tokens, grid texture, sharp-edged controls
  │       ├── scripts/customizer.ts # Imports src/shared/* directly for instant SVG previews
  │       └── pages/
  │           ├── index.astro     # Customizer-first hero + overview + CTA to /docs
  │           ├── docs.astro      # Full API reference with sticky TOC & Shiki examples
  │           └── 404.astro       # Clean sharp-edged 404 page
  ├── tests/                      # Vitest tests mirroring Go test coverage
  ├── wrangler.jsonc              # Workers Static Assets (./site/dist), run_worker_first
  ├── tsconfig.json
  ├── package.json
  ├── .dev.vars.example
  └── README.md
  ```
- **SVG template porting:** Convert the 3 Go `.svg.tmpl` templates into typed TypeScript template functions in `src/shared/renderer.ts` returning identical SVG markup, dimensions, CSS keyframe animations, and `prefers-reduced-motion` handling. Keep `renderer.ts` synchronous (taking pre-inlined `avatarDataUri` and `coverDataUri` strings) so the browser customizer renders instantaneously with zero async overhead; `src/worker/images.ts` handles fetching/caching those data URIs for live Worker responses.
- **Image base64 encoding:** Use pure Web Standard `Uint8Array` → chunked `btoa` (no Node `Buffer`).
- **Steam API fetching:**
  - `ResolveVanityURL` checks `vanityRe` (`^[a-zA-Z0-9_-]{2,64}$`) and `steamID64Re` (`^\d{17}$`).
  - `GetPlayerSummaries` is required (5s timeout via `AbortSignal.timeout(5000)`); `GetSteamLevel`, `GetOwnedGames`, `GetRecentlyPlayedGames`, and `GetPlayerBans` run concurrently and degrade silently on failure/private profile.
  - Redact `STEAM_API_KEY` from any upstream error message logged or returned internally.
  - Ignore media ranges with malformed or out-of-range `q` values (including `NaN`, `q <= 0`, and `q > 1`) during `Accept` negotiation, matching Go's `parseAcceptPreferences` and existing tests.
- **Base URL in snippets:** Default to `https://steamtag.sorx.space` in static HTML, dynamically updating to `window.location.origin` on HTTP(S) just like the current site does.
- **Live preview UX on `/`:**
  - Sample state pills (`Online`, `In-Game`, `Offline`, `Private`) drive instant zero-quota previews.
  - Username input defaults to `gaben` (or placeholder) and updates all embed snippets immediately as you type.
  - Optional **"Load live"** button calls `GET /v1/{username}?...` (explicit `Accept: application/json`? No — fetch with `Accept: image/svg+xml` to show the exact Worker-rendered SVG including real avatar/poster, or display a clean inline error message on `400`/`403`/`404`/`502`).
  - Snippet output tabs: `Markdown`, `HTML <img>`, `curl (SVG)`, `curl (JSON)`, and `URL`, with one-click copy + live-region announcement.
  - Note: keep `badge=true` in Markdown and raw-URL snippets where clients like GitHub Camo or plain links may send ambiguous `Accept` headers, and include `Accept: application/json` / `Accept: image/svg+xml` explicitly in `curl` snippets.
- **Replacing Go files:** Work on a new feature branch and remove the tracked Go/Vercel files (`api/`, `cmd/`, `internal/`, `pkg/`, `go.mod`, `vercel.json`, old `public/`) once the TypeScript port and parity tests pass. Git history preserves the Go implementation. (The local `steamtag` binary is already gitignored.)
- **Analytics:** Drop `/_vercel/insights/script.js` completely (no third-party analytics script baked in; Cloudflare Web Analytics can be enabled at the dashboard level without code changes if wanted later).

### Visual Direction (Modern Web Layout, Futuristic Terminal Vibe)
- **Layout & tone:** Spacious, modern web layout (no literal shell windows, ASCII box chrome, scanlines, Matrix effects, or heavy glow soup) — closer to modern developer tooling (Zed / Warp / Cloudflare aesthetic) than a retro CRT. The SVG badges (`card`, `shield`, `minimal`) remain visually unchanged.
- **Brand & theme toggle:** Preserve the pixel `ST` brand mark, crisp sharp-edged geometry (`0px` on badges, `4px`/`6px` on controls), and dark/light toggle (persisted in `localStorage` with `prefers-color-scheme` fallback and no flash of wrong theme).
- **Dark mode palette (obsidian / precision HUD):**
  - 3-tier surfaces: canvas `#07090d` → panel `#0f1218` → elevated bar/control `#161b24`, crisp 1px hairlines (`#222936`).
  - Subtle low-opacity grid/dot texture behind the hero & badge preview stage.
  - Ice-blue / Steam-blue accent (`#60a5fa` / `#66c0f4`); signal green (`#4ade80`) reserved strictly for live/ready/copied status indicators.
- **Light mode palette (technical paper):**
  - 3-tier surfaces: canvas `#f6f7f9` → panel `#ffffff` → elevated bar/control `#eef1f5`, crisp 1px hairlines (`#d8dfe8`).
  - High-contrast ink (`#0d1117`), steel-blue accent (`#0369a1`), deep green status (`#15803d`).
- **Typography:** Clean sans-serif for headings and `/docs` prose (fast, comfortable reading) paired with crisp monospace for eyebrows, status dots/chips, route badges, query params, and the live URL/snippet bar.
- **Code & controls:**
  - Dual-theme Shiki syntax highlighting for JSON, bash/`curl`, JS/TS, HTML, and Markdown blocks.
  - Clean segmented controls for `style`, `theme`, and `bg`; crisp chip toggles for `show` fields; preset accent swatches (`#66c0f4`, `#60a5fa`, `#4ade80`, `#f59e0b`, `#f43f5e`) plus custom 6-hex input; `shield` `label` input enabled cleanly when `style=shield`.

## Testing & Verification Strategy

- **Vitest** unit & integration tests porting every scenario from existing Go tests:
  - `options.test.ts`: `Accept` negotiation (q-weights, ties, `q=0`, `q=NaN`, case insensitivity, multi-param ranges, fallback `badge=true|false`, styling params triggering SVG, invalid values), `include` parsing (`none`, `games`, `recent`, `bans`), badge option parsing & defaults.
  - `renderer.test.ts`: `card`/`shield`/`minimal` rendering across all 3 themes, `bg=grid|none`, custom `accent`, `label`, `show` toggles, `lastlogoff` relative formatting, offline/private states, XML escaping, control-char stripping, safe data-URI validation, exact dimensions.
  - `steam.test.ts`: mocked `fetch` for vanity resolution, SteamID64 bypass, concurrent best-effort calls, private games, API key redaction, error mapping.
  - `worker.test.ts`: Hono app tests covering `/health`, `/v1/:username`, `Vary: Accept`, CORS `OPTIONS`, `ALLOWED_USERS`, missing `STEAM_API_KEY` (`500` on both `/health` and `/v1/:username`), cache hit/miss separation between JSON and SVG via mock `CacheStore`.
- **Build verification:** `npx tsc --noEmit`, `npm test`, `npm run build` (Astro build + Wrangler dry-run bundle check `wrangler deploy --dry-run`), and visual/interactive verification of `/` and `/docs` in both dark & light themes and mobile width.

## What's Left to the Builder

- Exact Astro version, Hono version, Tailwind vs structured CSS (lean toward clean custom CSS matching the token system unless Tailwind saves clear effort).
- Exact `site/public` sample assets (none required beyond `favicon.svg` since Astro imports `src/shared/renderer.ts` directly, though an `og-image.svg`/meta tags can be added cleanly).
- Exact npm scripts (`dev`, `build`, `test`, `typecheck`, `deploy`) and `wrangler.jsonc` compatibility date.
- Exact `404.astro` copy and responsive breakpoint fine-tuning.
- Exact formatting of the `/` overview strip below the customizer.
