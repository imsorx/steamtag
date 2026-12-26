# SteamTag Cloudflare Workers (TypeScript) & Astro Docs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rewrite SteamTag from Go/Vercel to a single-repo TypeScript Cloudflare Worker (Hono + `caches.default`) with an Astro static site featuring a badge-customizer-first homepage (`/`) and dedicated `/docs` API reference, using a modern web layout with a futuristic terminal vibe.

**Architecture:** One repository with `src/shared/` (pure, runtime-agnostic TypeScript: types, XML escaping, themes, option parsing, synchronous SVG renderer, sample profiles) imported directly by both `src/worker/` (Hono Cloudflare Worker with `caches.default`, concurrent Steam API client, Web Standard image base64 inliner) and `site/` (Astro static site with vanilla TS customizer script, dual-theme Shiki, no React). `wrangler.jsonc` deploys the Worker alongside Workers Static Assets (`./site/dist`) with `run_worker_first: ["/health", "/v1/*"]`.

**Tech Stack:** Bun 1.4.5 (package manager, script runner, and `bun:test` test runner — `node`/`npm` are not installed on this host), TypeScript, Hono, Cloudflare Workers + `wrangler`, Astro (no React), Shiki (built into Astro).

**Spec:** [2026-12-26-cloudflare-ts-rewrite-design.md](file:///home/dietpi/projects/steamtag/docs/superpowers/specs/2026-12-26-cloudflare-ts-rewrite-design.md)

## Global Constraints

- **Runtime:** Cloudflare Workers Web Standards only in `src/shared/` and `src/worker/` — no `fs`, `Buffer`, `http`, or other Node-only APIs.
- **No React / MDX frameworks / monorepo workspaces:** Astro static output (`./site/dist`) with vanilla TS `<script>` modules; single root `package.json` and single `wrangler.jsonc`.
- **Full API parity with Go branch `chore/logo-readme-endpoints`:**
  - `GET /health` → `200 OK`, `text/plain; charset=utf-8`, body `ok`, `Cache-Control: no-store`.
  - Missing `STEAM_API_KEY` fails closed **before routing** (including `GET /health`) with `500` JSON `{"error":"STEAM_API_KEY is not configured"}`.
  - `ALLOWED_USERS` stays unset in production (support implemented and tested).
  - `GET /v1/:username` → `Vary: Accept` always; CORS `Access-Control-Allow-Origin: *`, `Access-Control-Allow-Methods: GET, OPTIONS`, `Access-Control-Allow-Headers: Content-Type`, `204` on `OPTIONS`; `Cache-Control: public, s-maxage=300, stale-while-revalidate=60` on `200`, `no-store` on errors.
  - Exact SVG parity: `card` (`460x150`), `shield` (dynamic `x22`), `minimal` (`300x52`); themes `dark`, `light`, `steam`; `bg=grid|none`; sharp `0px` corners (no `rx=`); animations wrapped in `prefers-reduced-motion: no-preference`; `lastlogoff` relative offline headline.
- **No quota burn on preview tweaks:** Customizer never calls `/v1/:username` automatically while typing or toggling; only the explicit **Load live profile** button fetches `/v1/:username`.
- **No JSON/SVG cache collisions:** Synthetic internal cache keys separate format (`json`/`svg`), lowercased username, and canonical options in `caches.default`.
- **Strict SVG/XSS safety:** Explicit `escapeXml()`, XML 1.0 control-char stripping, and `<image href>` allowlist restricting to `data:image/(jpeg|png|gif|webp|avif);base64,...`.
- **Stop at dry-run + cutover docs:** Keep `routes` (`steamtag.sorx.space`, `custom_domain: true`) commented in `wrangler.jsonc`; do not modify DNS or delete Vercel deployment.
- **No baked-in analytics:** Drop `/_vercel/insights/script.js`.
- **Visual direction:** Modern web layout with futuristic terminal vibe (NOT ASCII box/shell chrome, scanlines, or glow soup). Obsidian dark (`#07090d` / `#0f1218` / `#161b24`, border `#222936`, accent `#60a5fa`/`#66c0f4`, live `#4ade80`); technical-paper light (`#f6f7f9` / `#ffffff` / `#eef1f5`, border `#d8dfe8`, ink `#0d1117`, accent `#0369a1`, live `#15803d`). Clean sans headings/prose + monospace metadata/routes/params/code.
- **Branch discipline:** Work on a new branch `feat/cloudflare-ts-rewrite` cut from `chore/logo-readme-endpoints`. Remove tracked Go/Vercel files (`api/`, `cmd/`, `internal/`, `pkg/`, `go.mod`, `vercel.json`, old `public/`) only in Task 9 after TS tests & builds pass.

## Review Focus

1. **Private profile leaking `current_game` or `last_logoff` in badges/shields** — when `is_public === false`, badge & shield must show `PRIVATE` / `Private profile` and never render `current_game`, cover image, or `last_logoff` (pinned in Task 3).
2. **HTML/XML injection & illegal control chars in `display_name`, `current_game`, `label`, and image `Content-Type`** — `<script>`, quotes, `\x00`/`\x07`/`\x1f`, `image/svg+xml`, and `image/png" onload="alert(1)` must be escaped, stripped, or rejected (pinned in Tasks 2, 3, 4).
3. **Malformed `Accept` `q` weights (`NaN`, `0`, `1.5`, `bad`) and empty/duplicate `show`/`include` commas (`show=status,,level`)** — malformed/out-of-range `q` ranges must be ignored (falling through to remaining ranges or fallback params), and empty comma tokens must be skipped rather than failing with `400` (pinned in Task 2).
4. **JSON/SVG cache collision & missing `caches.default` runtime** — two requests to `/v1/gaben` with `Accept: application/json` then `Accept: image/svg+xml` must never hit each other's cache entry, and missing/throwing `caches.default` must degrade to uncached live fetch without throwing `500` (pinned in Tasks 4 & 5).
5. **Special characters in customizer `username`/`label` breaking Markdown/HTML/`curl` snippets or XSS via preview** — URL-encode path/query params in generated snippets, escape HTML attribute quotes in generated `<img>`, and keep live preview safe when API returns `403`/`404`/`502` or invalid SVG (pinned in Task 7).

---

### File Structure

| Path | Responsibility |
| :--- | :--- |
| `package.json`, `tsconfig.json`, `wrangler.jsonc`, `.dev.vars.example`, `.gitignore` | Tooling, strict TS config, Workers Static Assets routing, env example |
| `site/astro.config.mjs`, `site/public/favicon.svg` | Astro static config (output `./dist`, dual-theme Shiki) & pixel ST favicon |
| `src/shared/types.ts` | `UserProfile`, `RecentGame`, `PlayerBans`, `FetchOptions`, `BadgeOptions`, `Theme`, `ResponseFormat` |
| `src/shared/escape.ts` | `stripXmlControlChars`, `escapeXml`, `isSafeImageDataUri`, `truncateRunes`, `runeLength`, `formatIntCommas` |
| `src/shared/themes.ts` | `DARK_THEME`, `LIGHT_THEME`, `STEAM_THEME`, `THEMES` lookup |
| `src/shared/options.ts` | `isSteamId64`, `isValidVanity`, `parseBadgeOptions`, `fetchOptionsForBadge`, `parseIncludeParam`, `negotiateFormat`, `parseAcceptPreferences`, `buildBadgeQuery` |
| `src/shared/samples.ts` | Static zero-quota sample profiles (`online`, `in-game`, `offline`, `private`) with placeholder avatar/cover URIs |
| `src/shared/renderer.ts` | Pure synchronous `renderBadgeSvg(profile, opts, assets?)` matching Go `card`/`shield`/`minimal` templates |
| `src/worker/config.ts` | `loadConfig(env)` validating `STEAM_API_KEY` & parsing `ALLOWED_USERS` |
| `src/worker/cache.ts` | `CacheStore` interface, `createCloudflareCacheStore()`, `createMemoryCacheStore()`, per-isolate promise coalescer |
| `src/worker/steam.ts` | `SteamClient` using Web `fetch`, `AbortSignal.timeout(5000)`, concurrent best-effort fetches, key redaction |
| `src/worker/images.ts` | `fetchImageDataUri()` with raster MIME allowlist, size cap (512KB / 1MB), 2s timeout, `Uint8Array` → `btoa` |
| `src/worker/service.ts` | Allowlist, vanity/profile caching, error mapping (`SteamError` → HTTP status) |
| `src/worker/index.ts` | Hono app entrypoint, fail-closed API key middleware, CORS, `/health`, `/v1/:username`, response cache |
| `site/src/styles/global.css` | Obsidian dark & technical-paper light tokens, grid stage, typography, controls |
| `site/src/layouts/BaseLayout.astro` | Head meta, no-flash theme script, header/footer shell |
| `site/src/components/{Header,Footer,ThemeToggle,CodeBlock,BadgeCustomizer}.astro` | Shared UI components |
| `site/src/scripts/customizer.ts` | Vanilla TS controller importing `src/shared/*` for instant SVG preview, snippet tabs, copy, and Load live |
| `site/src/pages/{index,docs,404}.astro` | Customizer-first homepage, full `/docs` reference with sticky TOC, 404 page |
| `tests/{options,renderer,steam,worker,customizer}.test.ts` | Unit & integration tests covering Go parity + Review Focus |
| `README.md` | Updated Cloudflare/Bun dev, test, deploy, and Vercel cutover guide |

---

### Task 1: Branch & Project Scaffolding

**Files:**
- Create: `package.json`, `tsconfig.json`, `wrangler.jsonc`, `.dev.vars.example`, `site/astro.config.mjs`, `site/src/env.d.ts`, `site/public/favicon.svg`
- Modify: `.gitignore`

**Interfaces:**
- Produces: runnable `bun run typecheck`, `bun test`, `bun run build:site`, `bun run check:worker` scripts; shared TS config covering `src/` and `site/src/`.

- [ ] **Step 1: Create branch `feat/cloudflare-ts-rewrite`**

Run: `git checkout -b feat/cloudflare-ts-rewrite`
Expected: switched to new branch `feat/cloudflare-ts-rewrite` from `chore/logo-readme-endpoints`.

- [ ] **Step 2: Create `package.json`, `tsconfig.json`, `wrangler.jsonc`, `.dev.vars.example`, and update `.gitignore`**

Install runtime deps: `hono`, `astro`; dev deps: `typescript`, `@cloudflare/workers-types`, `wrangler`.
Use `bun` scripts in `package.json`:
- `"dev": "bun run build:site && bunx wrangler dev"`
- `"dev:site": "bunx astro dev --root site"`
- `"build:site": "bunx astro build --root site"`
- `"build": "bun run build:site"`
- `"typecheck": "bunx tsc --noEmit"`
- `"test": "bun test"` (note: use `bun:test` imports — built into Bun 1.4.5, zero node dependency; fast and compatible with `describe`/`it`/`expect`/`vi.fn()`/`mock`)
- `"check:worker": "bunx wrangler deploy --dry-run"`
- `"deploy": "bun run build:site && bunx wrangler deploy"`

In `wrangler.jsonc`:
- `name: "steamtag"`, `main: "src/worker/index.ts"`, `compatibility_date: "2026-12-01"`, `compatibility_flags: []`
- `assets: { directory: "./site/dist", not_found_handling: "404-page", run_worker_first: ["/health", "/v1/*"] }`
- Commented `routes` block documenting `steamtag.sorx.space` (`custom_domain: true`) for post-smoke-test cutover.
- `.dev.vars.example` with `STEAM_API_KEY=` and commented `# ALLOWED_USERS=gaben,76561198000000000`.
- Add `node_modules/`, `site/dist/`, `site/.astro/`, `.wrangler/`, `.dev.vars` to `.gitignore` (preserving existing entries).

- [ ] **Step 3: Create `site/astro.config.mjs`, `site/src/env.d.ts`, and copy `public/favicon.svg` to `site/public/favicon.svg`**

Configure Astro: `output: "static"`, `outDir: "./dist"`, `site: "https://steamtag.sorx.space"`, `markdown: { shikiConfig: { themes: { dark: "github-dark-default", light: "github-light-default" }, defaultColor: false } }`. (Disable `devToolbar` if noisy.)

- [ ] **Step 4: Install dependencies and verify tooling**

Run: `bun install && bunx tsc --version && bunx wrangler --version && bunx astro --version`
Expected: installs cleanly with exit code 0 and prints versions for `tsc`, `wrangler`, and `astro`.

- [ ] **Step 5: Commit**

```bash
git add package.json bun.lock tsconfig.json wrangler.jsonc .dev.vars.example .gitignore site/astro.config.mjs site/src/env.d.ts site/public/favicon.svg
git commit -m "chore: scaffold Cloudflare Workers, Astro, and shared TypeScript config"
```

---

### Task 2: Shared Types, Escaping, Themes, Options & Sample Profiles

**Files:**
- Create: `src/shared/types.ts`
- Create: `src/shared/escape.ts`
- Create: `src/shared/themes.ts`
- Create: `src/shared/options.ts`
- Create: `src/shared/samples.ts`
- Test: `tests/options.test.ts`

**Interfaces:**
- Produces:
  - `src/shared/types.ts`: `FetchOptions`, `RecentGame`, `PlayerBans`, `UserProfile`, `BadgeStyle` (`"card" | "shield" | "minimal"`), `BadgeThemeName` (`"dark" | "light" | "steam"`), `BadgeBg` (`"grid" | "none"`), `ShowField` (`"status" | "level" | "games" | "recent" | "avatar"`), `BadgeOptions`, `Theme`, `ResponseFormat` (`"json" | "svg"`), `BadgeAssets` (`{ avatarDataUri?: string; coverDataUri?: string }`). `UserProfile` JSON keys match Go tags exactly (`steam_id`, `username`, `display_name`, `profile_url`, `avatar_url`, `status`, `status_code`, `current_game?`, `current_game_id?`, `country?`, `level?`, `games_count?`, `total_playtime_hours?`, `recent_games?`, `bans?`, `is_public`, `last_logoff?`, `fetched_at`).
  - `src/shared/escape.ts`: `stripXmlControlChars(s: string): string`, `escapeXml(s: string): string`, `isSafeImageDataUri(uri: string): boolean`, `runeLength(s: string): number`, `truncateRunes(s: string, maxRunes: number): string`, `firstRuneUpper(s: string): string`, `formatIntCommas(n: number): string`.
  - `src/shared/themes.ts`: `THEMES: Record<BadgeThemeName, Theme>` with exact hex/opacity values copied from `internal/badge/renderer.go`.
  - `src/shared/options.ts`: `isSteamId64(s: string): boolean`, `isValidVanity(s: string): boolean`, `defaultShowFields(style: BadgeStyle): Set<ShowField>`, `parseBadgeOptions(params: URLSearchParams): BadgeOptions` (throws `Error` on invalid values), `fetchOptionsForBadge(opts: BadgeOptions): FetchOptions`, `parseIncludeParam(raw: string | null): FetchOptions` (throws `Error` on unknown token), `parseAcceptPreferences(header: string | null): { jsonQ: number; hasJSON: boolean; svgQ: number; hasSVG: boolean }`, `negotiateFormat(acceptHeader: string | null, params: URLSearchParams): ResponseFormat` (throws `Error` on invalid fallback `badge` value), `canonicalBadgeParams(opts: BadgeOptions): URLSearchParams`, `buildBadgeQuery(opts: BadgeOptions, includeBadgeFlag: boolean): string`.
  - `src/shared/samples.ts`: `SAMPLE_PROFILES: Record<"online" | "in-game" | "offline" | "private", UserProfile>`, `SAMPLE_AVATAR_DATA_URI` (none or clean data URI — keep zero external network calls).

- [ ] **Step 1: Write failing tests in `tests/options.test.ts`**

Cover all cases from `internal/badge/renderer_test.go` (`TestParseOptions`) and `internal/handler/handlers_test.go` (`TestHandlers_ContentNegotiation`, `TestParseIncludeParam_None`), plus Review Focus #3:
- `parseBadgeOptions` defaults (`card`, `dark`, `grid`, `Steam`, default show sets per style)
- `parseBadgeOptions` rejects invalid `style`, `theme`, `accent` (non-6-hex, `#` prefix), `show`, `bg`
- `parseBadgeOptions` skips empty/duplicate commas (`show=status,,level,status`)
- `parseIncludeParam` handles `""` (`level+games`), `"none"` (all false), `"none,bans"` (only bans), `"games,,recent"`, and rejects `"bogus"`
- `negotiateFormat` handles wildcard `*/*`, browser nav `text/html`, browser `<img>` `image/svg+xml`, explicit JSON ignoring bogus badge params, explicit SVG ignoring bogus `include`, q-weight preferring SVG, tie breaking to JSON, `q=0` excluding JSON, `q=bad` / `q=NaN` / `q=1.5` ignored (falls through), multi-param media range, fallback `badge=true|false`, fallback styling param (`theme=steam`, `style=shield`), fallback `badge=maybe` throwing
- `escapeXml` escapes `& < > " '`; `stripXmlControlChars` strips `<0x20` except `\t\n\r` and `0xFFFE`/`0xFFFF`
- `isSafeImageDataUri` accepts `data:image/png;base64,...` and rejects `image/svg+xml`, injected quotes, and `javascript:`
- `truncateRunes` counts Unicode code points (not UTF-16 code units)
- `buildBadgeQuery` omits default values cleanly when unchanged (except `badge=true` when requested) and encodes `label` safely via `URLSearchParams`

- [ ] **Step 2: Run tests to verify failure**

Run: `bun test tests/options.test.ts`
Expected: FAIL with module-not-found errors.

- [ ] **Step 3: Implement `types.ts`, `escape.ts`, `themes.ts`, `options.ts`, and `samples.ts` in `src/shared/`**

Copy theme hex/opacity values verbatim from [renderer.go](file:///home/dietpi/projects/steamtag/internal/badge/renderer.go#L67-L119). Match Go's `parseAcceptPreferences` (`!(parsed > 0 && parsed <= 1)` skips that range) and `parseIncludeParam` exactly.

- [ ] **Step 4: Run tests and typecheck**

Run: `bun test tests/options.test.ts && bun run typecheck`
Expected: PASS, 0 TS errors.

- [ ] **Step 5: Commit**

```bash
git add src/shared/types.ts src/shared/escape.ts src/shared/themes.ts src/shared/options.ts src/shared/samples.ts tests/options.test.ts
git commit -m "feat: add shared types, escaping, themes, option parsing, and samples"
```

---

### Task 3: Shared Synchronous SVG Badge Renderer

**Files:**
- Create: `src/shared/renderer.ts`
- Test: `tests/renderer.test.ts`

**Interfaces:**
- Consumes: `src/shared/types.ts`, `src/shared/escape.ts`, `src/shared/themes.ts`
- Produces:
  - `renderBadgeSvg(profile: UserProfile, opts: BadgeOptions, assets?: BadgeAssets): string`
  - `formatLastOnline(lastLogoff: string | undefined, fetchedAt: string | undefined): string`

- [ ] **Step 1: Write failing tests in `tests/renderer.test.ts`**

Port every assertion from `internal/badge/renderer_test.go`:
- All 3 styles (`card`, `shield`, `minimal`) with XSS payloads (`<script>alert("xss")</script>`, `<img onerror=alert(1)>`, `<b>Steam</b>`), verifying `<svg ` prefix, no raw `<script>`/`<img`/`<b>`, no `rx=`, Steam glyph path `M11.979 0C5.678`, and embedded `data:image/png;base64,` when `avatarDataUri` is provided (except `shield`)
- `card` in-game state: `prefers-reduced-motion: no-preference`, `data:image/jpeg;base64,`, `id/sorx`, `st-card-grid`, `st-grid-scroll`, `st-b1`, `5,644h`, `39.7h`, `63`, divider `x1="360" y1="0" x2="360" y2="150"`, forbids `rx=`, `st-kenburns`, `st-sweep`, `st-glint`, `polygon`
- `card` offline state: `st-bg-drift`, `STATUS`, `OFFLINE`, no `class="st-b1"`
- `bg=none` omits grid pattern & scroll group
- Control characters (`\x00\x07\x0B\x1F`) stripped from output
- Long game name (`Counter-Strike: Global Offensive`) switches to `font-size="14"` and preserves >22 runes
- Private profile (`is_public: false`) on both `card` and `shield` hides `current_game`, omits `coverDataUri`, shows `PRIVATE` / `Private profile` (Review Focus #1)
- Unsafe `avatarDataUri`/`coverDataUri` (e.g., `data:image/svg+xml;base64,...` or quote injection) ignored safely (Review Focus #2)
- `formatLastOnline` / offline card covers: `undefined`, `<1m`, future clock skew, `15m`, `5h`, `3d`, `2w`, `4mo`, `2y`

- [ ] **Step 2: Run tests to verify failure**

Run: `bun test tests/renderer.test.ts`
Expected: FAIL with module-not-found error.

- [ ] **Step 3: Implement `src/shared/renderer.ts`**

Port `internal/badge/renderer.go` view-data math and the 3 templates (`card.svg.tmpl`, `shield.svg.tmpl`, `minimal.svg.tmpl`) verbatim into TypeScript template functions (`renderCard`, `renderShield`, `renderMinimal`). Apply `stripXmlControlChars` then `escapeXml` to every interpolated text/attribute value; validate `avatarDataUri`/`coverDataUri` with `isSafeImageDataUri` before embedding.

- [ ] **Step 4: Run tests and typecheck**

Run: `bun test tests/renderer.test.ts && bun run typecheck`
Expected: PASS, 0 TS errors.

- [ ] **Step 5: Commit**

```bash
git add src/shared/renderer.ts tests/renderer.test.ts
git commit -m "feat: port SVG badge renderer to pure synchronous TypeScript"
```

---

### Task 4: Worker Config, CacheStore, Steam Client & Image Inliner

**Files:**
- Create: `src/worker/config.ts`
- Create: `src/worker/cache.ts`
- Create: `src/worker/steam.ts`
- Create: `src/worker/images.ts`
- Test: `tests/steam.test.ts`

**Interfaces:**
- Consumes: `src/shared/types.ts`, `src/shared/options.ts`, `src/shared/escape.ts`
- Produces:
  - `src/worker/config.ts`: `Env = { STEAM_API_KEY?: string; ALLOWED_USERS?: string }`, `WorkerConfig = { steamApiKey: string; allowedUsers: Set<string> }`, `loadConfig(env: Env): WorkerConfig | null` (returns `null` if `STEAM_API_KEY` is missing/blank).
  - `src/worker/cache.ts`: `CacheStore` (`get(key: string): Promise<Response | undefined>`, `put(key: string, res: Response): Promise<void>`), `createCloudflareCacheStore(): CacheStore` (safely no-ops when `caches.default` is missing or throws), `createMemoryCacheStore(): CacheStore` (for unit tests), `InFlightGroup` (`do<T>(key: string, fn: () => Promise<T>): Promise<T>`).
  - `src/worker/steam.ts`: `SteamError` (`kind: "invalid_input" | "not_found" | "upstream"`), `SteamClient` class (`resolveSteamId(username: string): Promise<string>`, `getUserProfile(username: string, opts: FetchOptions): Promise<UserProfile>`), options `{ apiKey, baseUrl?, fetchFn?, now? }`.
  - `src/worker/images.ts`: `MAX_AVATAR_BYTES = 512 * 1024`, `MAX_COVER_BYTES = 1024 * 1024`, `AVATAR_CACHE_TTL_S = 3600`, `COVER_CACHE_TTL_S = 21600`, `COVER_BASE_URL`, `uint8ToBase64(bytes: Uint8Array): string`, `fetchImageDataUri(url: string, maxBytes: number, ttlSeconds: number, deps: { cache: CacheStore; inflight: InFlightGroup; fetchFn?: typeof fetch }): Promise<string | undefined>`.

- [ ] **Step 1: Write failing tests in `tests/steam.test.ts`**

Port all scenarios from `internal/steam/client_test.go` plus image inliner & cache fallback tests (Review Focus #2 & #4):
- Vanity + all includes (`games`, `recent`, `bans`, `level`, `lastlogoff` ISO UTC, `fetched_at` fixed clock, `roundHours` matching Go `11.6` and `12.4`)
- Direct SteamID64 skips `ResolveVanityURL`, private profile falls back to small avatar & `level: undefined`
- Best-effort degradation when optional endpoints return 500
- Error kinds: `invalid_input` (`bad!user`), `not_found` (`success: 42`), `upstream` (502)
- API key redaction when `fetchFn` rejects with a URL containing `STEAM_API_KEY` or returns non-2xx body containing key
- `fetchImageDataUri` rejects `image/svg+xml`, injected `Content-Type` (`image/png" onload="alert(1)`), and oversized bodies (>512KB, never cached); encodes valid PNG bytes to `data:image/png;base64,...` and caches on second call
- `createCloudflareCacheStore` degrades cleanly (returns `undefined` on `get`, ignores `put`) when `globalThis.caches` is undefined or throws

- [ ] **Step 2: Run tests to verify failure**

Run: `bun test tests/steam.test.ts`
Expected: FAIL with module-not-found error.

- [ ] **Step 3: Implement `config.ts`, `cache.ts`, `steam.ts`, and `images.ts` in `src/worker/`**

Key details:
- Use `AbortSignal.timeout(5000)` for Steam fetches and `AbortSignal.timeout(2000)` for images.
- Stream/limit image body reading to `maxBytes + 1` bytes so huge responses abort before buffering.
- Convert `Uint8Array` → binary string in 32KB chunks → `btoa` (no `Buffer`).
- Internal cache key URLs use origin `https://steamtag-internal.local/__cache/...`.
- Redact `apiKey` with `[REDACTED]` in all error messages.

- [ ] **Step 4: Run tests and typecheck**

Run: `bun test tests/steam.test.ts && bun run typecheck`
Expected: PASS, 0 TS errors.

- [ ] **Step 5: Commit**

```bash
git add src/worker/config.ts src/worker/cache.ts src/worker/steam.ts src/worker/images.ts tests/steam.test.ts
git commit -m "feat: add Worker config, Cache API wrapper, Steam client, and image inliner"
```

---

### Task 5: Worker Service Orchestration & Hono App

**Files:**
- Create: `src/worker/service.ts`
- Create: `src/worker/index.ts`
- Test: `tests/worker.test.ts`

**Interfaces:**
- Consumes: `src/shared/*`, `src/worker/{config,cache,steam,images}.ts`
- Produces:
  - `src/worker/service.ts`: `CDN_CACHE_HEADER = "public, s-maxage=300, stale-while-revalidate=60"`, `SteamService` interface, `SteamTagService` (`fetchProfile(username: string, opts: FetchOptions): Promise<UserProfile>`), `mapError(err: unknown): { status: number; message: string }`, `ForbiddenError`.
  - `src/worker/index.ts`: `createApp(deps?: AppDeps): Hono<{ Bindings: Env }>` and default export `{ fetch: app.fetch }` for Cloudflare Workers.

- [ ] **Step 1: Write failing tests in `tests/worker.test.ts`**

Port `internal/handler/handlers_test.go` & `internal/server/server_test.go`:
- Missing `STEAM_API_KEY` returns `500` JSON `{"error":"STEAM_API_KEY is not configured"}` on **both** `GET /health` and `GET /v1/gaben` (fail-closed)
- `GET /health` returns `200`, `text/plain; charset=utf-8`, body `ok`, `Cache-Control: no-store`, `Access-Control-Allow-Origin: *`
- `OPTIONS /v1/gaben` returns `204`, `Access-Control-Allow-Methods: GET, OPTIONS`, `Access-Control-Allow-Headers: Content-Type`, `Access-Control-Allow-Origin: *`
- `ALLOWED_USERS=gaben`: `/v1/other` returns `403` JSON (with `Vary: Accept`, `Cache-Control: no-store`) for JSON requests and `403` `text/plain` for SVG requests; `/v1/gaben` succeeds and caches
- Same URL `/v1/gaben` requested with `Accept: application/json` then `Accept: image/svg+xml` serves JSON then SVG without cache collision (Review Focus #4)
- Cache hit prevents duplicate `steam.getUserProfile` and `steam.resolveSteamId` calls
- Invalid fallback `badge=maybe` returns `400` JSON; invalid SVG `style=nope` returns `400` `text/plain`; invalid `include=bogus` returns `400` JSON
- Unmatched API routes `/v1/user/gaben`, `/v1/badge/gaben` return `404`
- `card` SVG live request omits cover fetch when `is_public === false` or `show=level`

- [ ] **Step 2: Run tests to verify failure**

Run: `bun test tests/worker.test.ts`
Expected: FAIL with module-not-found error.

- [ ] **Step 3: Implement `src/worker/service.ts` and `src/worker/index.ts`**

Key details:
- Apply CORS middleware on `/health` and `/v1/*`.
- Check `loadConfig(c.env)` before routing inside middleware so missing `STEAM_API_KEY` returns `500` JSON `{"error":"STEAM_API_KEY is not configured"}` on both `/health` and `/v1/:username`.
- Set `Vary: Accept` on every `/v1/:username` response (success and error).
- Build explicit synthetic response cache key URL including format (`json` vs `svg`), lowercased `username`, and sorted canonical query params (`include` flags for JSON; `style`, `theme`, `bg`, sorted `show`, lowercased `accent`, `label` for SVG).
- Store/read cached `200` responses with `executionCtx.waitUntil(cache.put(...))` when `c.executionCtx` is present (and `await` gracefully in unit tests when absent).
- Vanity TTL: `86400s`, Profile TTL: `45s`, HTTP response TTL: `300s` (with `stale-while-revalidate=60`).

- [ ] **Step 4: Run tests and typecheck**

Run: `bun test tests/worker.test.ts && bun run typecheck`
Expected: PASS, 0 TS errors.

- [ ] **Step 5: Commit**

```bash
git add src/worker/service.ts src/worker/index.ts tests/worker.test.ts
git commit -m "feat: implement Hono Worker router, service orchestration, and cache separation"
```

---

### Task 6: Astro Site Foundation & Futuristic-Terminal Design System

**Files:**
- Create: `site/src/styles/global.css`
- Create: `site/src/layouts/BaseLayout.astro`
- Create: `site/src/components/Header.astro`
- Create: `site/src/components/Footer.astro`
- Create: `site/src/components/ThemeToggle.astro`
- Create: `site/src/components/CodeBlock.astro`
- Create: `site/src/pages/404.astro`

**Interfaces:**
- Produces:
  - `BaseLayout.astro` props: `{ title: string; description?: string; activeNav?: "home" | "docs" }`
  - `CodeBlock.astro` props: `{ label: string; lang: "bash" | "ts" | "js" | "json" | "html" | "md" | "text"; code: string }` using Astro's built-in `<Code />` component with dual themes (`github-dark-default` / `github-light-default`) + copy button + accessible live-region announcement.
  - Global CSS tokens (`--bg`, `--surface`, `--surface-elevated`, `--border`, `--text`, `--text-secondary`, `--text-muted`, `--accent`, `--live`, `--sans`, `--mono`) matching the spec's obsidian dark and technical-paper light palettes, subtle dot/grid backdrop helper `.stage-grid`, sharp `4px`/`6px` radii, accessible focus-visible rings, and responsive layout rules.

- [ ] **Step 1: Write `site/src/styles/global.css`**

Implement exact palette values from the spec:
- Dark (`:root`, `:root[data-theme="dark"]`): `#07090d` / `#0f1218` / `#161b24`, border `#222936`, text `#f3f6fa` / `#a8b3c4` / `#8390a4`, accent `#60a5fa`, accent-bright `#66c0f4`, live `#4ade80`.
- Light (`:root[data-theme="light"]`): `#f6f7f9` / `#ffffff` / `#eef1f5`, border `#d8dfe8`, text `#0d1117` / `#3e4856` / `#5a6575`, accent `#0369a1`, live `#15803d`.
- Shiki dual-theme CSS rules (`:root[data-theme="dark"] .astro-code` vs `light` using `--shiki-dark` / `--shiki-light`).
- Zero scanlines, zero Matrix glow soup, zero literal ASCII window chrome.
- Clean typography: system sans stack for headings/prose, crisp monospace stack for eyebrows, status dots/chips, route tags, params, and code.

- [ ] **Step 2: Create `BaseLayout.astro`, `Header.astro`, `Footer.astro`, `ThemeToggle.astro`, `CodeBlock.astro`, and `404.astro`**

- `BaseLayout.astro`: inline no-flash theme bootstrap (`localStorage.getItem("steamtag-theme")` with `prefers-color-scheme: light` fallback), favicon, meta description, skip link, shared copy-button handler script with `#copy-status` `aria-live="polite"`.
- `Header.astro`: sticky translucent/hairline top bar with pixel `ST` mark + `SteamTag`, clean `Customizer` (`/`) and `Docs` (`/docs`) nav links with active indicator, and `ThemeToggle`.
- `Footer.astro`: concise clean footer noting Cloudflare Workers & self-contained base64 SVG embeds, linking to `/docs` and GitHub.
- `404.astro`: sharp, minimal 404 linking back to `/` and `/docs`.

- [ ] **Step 3: Check Astro build parses foundation cleanly**

Note: add a minimal placeholder `index.astro` only if needed to test — better to commit the foundation components right after checking TypeScript (`bun run typecheck`).

Run: `bun run typecheck`
Expected: 0 TS errors.

- [ ] **Step 4: Commit**

```bash
git add site/src/styles/global.css site/src/layouts/BaseLayout.astro site/src/components/Header.astro site/src/components/Footer.astro site/src/components/ThemeToggle.astro site/src/components/CodeBlock.astro site/src/pages/404.astro
git commit -m "feat: add Astro layout shell and futuristic terminal design system"
```

---

### Task 7: Homepage `/` with Interactive Badge Customizer

**Files:**
- Create: `site/src/components/BadgeCustomizer.astro`
- Create: `site/src/scripts/customizer.ts`
- Create: `site/src/pages/index.astro`
- Test: `tests/customizer.test.ts`

**Interfaces:**
- Consumes: `src/shared/{types,options,renderer,samples}.ts`, `BaseLayout.astro`, `CodeBlock.astro`
- Produces: pure helper functions exported from `site/src/scripts/customizer-helpers.ts` (or `customizer.ts`) for snippet generation (`buildSnippets(origin: string, username: string, opts: BadgeOptions)` → `{ markdown, html, curlSvg, curlJson, url }`) and `parseCustomAccent(raw: string): string | undefined`, fully unit-tested.

- [ ] **Step 1: Write failing tests in `tests/customizer.test.ts`**

Test Review Focus #5:
- `buildSnippets` URL-encodes spaces/special chars in `username` and `label` across `url`, `markdown`, `html`, `curlSvg`, `curlJson`
- `buildSnippets` escapes HTML attribute quotes (`"` → `&quot;`) in `html` `<img>` snippet
- `buildSnippets` keeps `badge=true` in `markdown` and `url`, explicit `Accept: image/svg+xml` in `curlSvg`, explicit `Accept: application/json` in `curlJson`
- `buildSnippets` safely falls back to `gaben` when `username` is blank
- `parseCustomAccent` strips optional leading `#`, accepts valid 6-hex case-insensitively, rejects invalid strings (returns `undefined` so renderer falls back to theme default)

- [ ] **Step 2: Run test to verify failure**

Run: `bun test tests/customizer.test.ts`
Expected: FAIL with module-not-found error.

- [ ] **Step 3: Implement `site/src/scripts/customizer-helpers.ts`, `site/src/scripts/customizer.ts`, `site/src/components/BadgeCustomizer.astro`, and `site/src/pages/index.astro`**

Key UX details:
- **`/` above the fold:** Compact crisp hero headline (`Steam profile JSON & SVG badges`) with subtle status line (`● Edge API · Accept: JSON | SVG`) directly flowing into the 2-column **Badge Customizer** (responsive single-column stack on mobile):
  - **Left controls panel:** Username/SteamID64 input, segmented `style` (`card`/`shield`/`minimal`), segmented `theme` (`dark`/`light`/`steam`), segmented `bg` (`grid`/`none`), chip toggles for `show` (`status`, `level`, `games`, `recent`, `avatar`), preset accent swatches (`#66c0f4`, `#60a5fa`, `#4ade80`, `#f59e0b`, `#f43f5e`, plus Reset) + 6-hex input, `label` input (shown/enabled cleanly for `style=shield`).
  - **Right preview stage (`.stage-grid`):** Sample state pills (`In-Game`, `Online`, `Offline`, `Private`) driving instant zero-quota `renderBadgeSvg()` preview, plus an explicit **Load live profile** button (and **Reset to sample** when showing live SVG) that fetches `/v1/{encodedUsername}?...` with `Accept: image/svg+xml` and displays inline errors gracefully on `400`/`403`/`404`/`502` or non-SVG response.
  - **Live SVG safety:** render live fetched SVG inside an `<img src={blobOrDataUrl}>` (not raw `innerHTML`) so untrusted responses can never execute script in the docs origin; sample SVGs from our own trusted `renderBadgeSvg()` can also be rendered via `<img>` (`data:image/svg+xml;charset=utf-8,...` or safe container — note `<img>` guarantees exact real-world browser embed rendering including CSS animation behavior!).
  - **Embed bar beneath:** Tab selector (`Markdown`, `HTML`, `curl SVG`, `curl JSON`, `URL`) + live monospace snippet + one-click Copy button.
- **Below customizer on `/`:** Tight 3-part overview:
  1. 2-endpoint API snapshot (`GET /health`, `GET /v1/{username}`)
  2. Shiki-highlighted sample JSON response (using `SAMPLE_PROFILES["in-game"]` or formatted example)
  3. Clear CTA link to **`/docs`** (`Read full API reference →`).
- Update base URL from `https://steamtag.sorx.space` to `window.location.origin` dynamically on HTTP(S) just like the original docs.

- [ ] **Step 4: Run tests, typecheck, and Astro build**

Run: `bun test tests/customizer.test.ts && bun run typecheck && bun run build:site`
Expected: PASS, 0 TS errors, Astro builds `site/dist/index.html` and `site/dist/404.html`.

- [ ] **Step 5: Commit**

```bash
git add site/src/scripts/customizer-helpers.ts site/src/scripts/customizer.ts site/src/components/BadgeCustomizer.astro site/src/pages/index.astro tests/customizer.test.ts
git commit -m "feat: build customizer-first homepage with zero-quota shared SVG preview"
```

---

### Task 8: Dedicated `/docs` API Reference Page

**Files:**
- Create: `site/src/pages/docs.astro`

**Interfaces:**
- Consumes: `BaseLayout.astro`, `CodeBlock.astro`, `src/shared/samples.ts` (for consistent sample JSON)
- Produces: static `/docs` page (`site/dist/docs/index.html`) with sticky desktop TOC and all reference sections.

- [ ] **Step 1: Implement `site/src/pages/docs.astro`**

Include all sections from the original [index.html](file:///home/dietpi/projects/steamtag/public/index.html) plus Cloudflare self-hosting/deployment reference:
- Sticky desktop sidebar TOC (`Overview`, `Endpoints`, `Content Negotiation`, `Query Parameters`, `JSON Response`, `Examples`, `Errors & Caching`, `Self-Hosting`).
- Endpoints table (`GET /health`, `GET /v1/{username}`, `Cache-Control`, `Vary: Accept`, `{username}` format rules).
- `Accept` content negotiation 3-rule list + 6-row negotiation matrix.
- JSON mode (`include`) and SVG badge mode (`badge`, `style`, `theme`, `bg`, `show`, `accent`, `label`) parameter tables with default `show` sets per style.
- Sample normalized JSON response rendered via `CodeBlock.astro`.
- Copyable `curl (JSON)`, `curl (SVG)`, `fetch` (JS/TS), Markdown README embed, and HTML `<img>` embed examples rendered via `CodeBlock.astro`.
- Error status table (`400`, `403`, `404`, `500` missing `STEAM_API_KEY`, `502`) and Cloudflare cache layers (`Edge Cache API`: response `300s` + SWR `60s`, vanity `24h`, profile `45s`, avatars `1h` / 512 KB, game posters `6h` / 1 MB).
- Self-hosting / Cloudflare Workers section (`STEAM_API_KEY`, optional `ALLOWED_USERS`, `.dev.vars`, `bun run deploy`, `custom_domain` route note).
- Dynamic origin replacement for `https://steamtag.sorx.space` on HTTP(S) inside rendered code blocks.

- [ ] **Step 2: Run full Astro build and verify output**

Run: `bun run build:site && ls -la site/dist site/dist/docs`
Expected: `site/dist/index.html`, `site/dist/docs/index.html`, `site/dist/404.html`, and `site/dist/favicon.svg` exist.

- [ ] **Step 3: Commit**

```bash
git add site/src/pages/docs.astro
git commit -m "feat: add dedicated /docs API reference page with sticky TOC and Shiki blocks"
```

---

### Task 9: Remove Go/Vercel Files, Update README & Final Verification

**Files:**
- Delete: `api/`, `cmd/`, `internal/`, `pkg/`, `go.mod`, `vercel.json`, `public/` (old static docs)
- Modify: `README.md`

- [ ] **Step 1: Remove tracked Go/Vercel files**

Run: `git rm -r api cmd internal pkg go.mod vercel.json public`
Expected: removes tracked Go/Vercel files cleanly (local gitignored `steamtag` binary stays untouched on disk or can be noted).

- [ ] **Step 2: Rewrite `README.md`**

Keep concise and accurate for the new stack:
- Pixel-art banner + link to `https://steamtag.sorx.space` and `/docs`
- Configuration table (`STEAM_API_KEY`, optional `ALLOWED_USERS`, note that missing key fails closed with `500` including `/health`)
- Local development with Bun (`bun install`, `.dev.vars`, `bun run dev`, `bun run dev:site`, `bun test`, `bun run typecheck`, `bun run check:worker`)
- Cloudflare deployment & Vercel cutover steps:
  1. `bun run deploy` (deploys to `*.workers.dev` first)
  2. `bunx wrangler secret put STEAM_API_KEY`
  3. Smoke-test `/health`, `/v1/gaben` (JSON & SVG), `/`, and `/docs` on `*.workers.dev`
  4. Uncomment `routes` (`steamtag.sorx.space`, `custom_domain: true`) in `wrangler.jsonc` and redeploy
  5. Retire Vercel project once DNS resolves cleanly
- Updated project structure tree (`src/shared/`, `src/worker/`, `site/`, `tests/`).

- [ ] **Step 3: Run full automated verification suite**

Run: `bun test && bun run typecheck && bun run build:site && bun run check:worker`
Expected: all tests PASS, 0 TS errors, Astro static build succeeds, `wrangler deploy --dry-run` succeeds cleanly with zero Node-API compatibility errors.

- [ ] **Step 4: Local visual/runtime smoke test**

Start `bunx wrangler dev --port 8787` (with a dummy or `.env` `STEAM_API_KEY` if testing `/health`) in background or verify via `curl`:
- `/` serves `200 text/html` containing the Badge Customizer
- `/docs` serves `200 text/html` containing the API Reference
- `/health` serves `500` JSON when key unset (or `200 ok` when set)
- `/v1/gaben` respects `Accept` & `Vary: Accept`
- Inspect rendered HTML/assets and check no references to `/_vercel/insights/script.js` remain.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "chore: remove Go/Vercel implementation and update README for Cloudflare"
```

---

## Verification Checklist (Before Calling Done)

- [ ] All tests pass (`bun test`)
- [ ] TypeScript strict check passes (`bun run typecheck`)
- [ ] Astro static site builds cleanly (`bun run build:site`)
- [ ] Wrangler dry-run bundles cleanly (`bun run check:worker`)
- [ ] No `/_vercel/insights/script.js`, `vercel.json`, or Go files remain tracked
- [ ] No React or Node-only APIs in `src/shared/` or `src/worker/`
- [ ] `routes` for `steamtag.sorx.space` remains commented in `wrangler.jsonc` with cutover instructions in `README.md`
