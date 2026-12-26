# SteamTag

```text
███ ███
█    █   SteamTag
███  █   Steam profile JSON & SVG badges
  █  █   https://steamtag.sorx.space
███  █
```

TypeScript service on Cloudflare Workers (Hono) with an Astro static site that turns a Steam vanity URL or 17-digit SteamID64 into normalized profile JSON or self-contained SVG badges from `GET /v1/{username}`.

## Badge Customizer & API Reference

- **Badge Customizer (`/`)**: Interactive live SVG preview, sample status switcher, and embed snippet generator at [https://steamtag.sorx.space](https://steamtag.sorx.space).
- **API Reference (`/docs`)**: Endpoints, `Accept` content negotiation rules, query parameters, JSON schema, error codes, and cache TTLs at [https://steamtag.sorx.space/docs](https://steamtag.sorx.space/docs).

The Astro static site builds to `site/dist/` and is served via Cloudflare Workers Static Assets, with `run_worker_first` handling `/health` and `/v1/*`.

## Configuration

| Variable | Required | Default | Notes |
| :--- | :--- | :--- | :--- |
| `STEAM_API_KEY` | Yes | None | Get one at `https://steamcommunity.com/dev/apikey`. Missing/blank key fails closed with `500` on all API routes, including `/health`. |
| `ALLOWED_USERS` | No | Unset (allow all) | Unset by default in production. Optional comma-separated allowlist; include vanity names alongside SteamID64s to avoid uncached `ResolveVanityURL` quota usage. |

## Local Development

Requires [Bun](https://bun.sh/).

```bash
bun install
cp .dev.vars.example .dev.vars
# Edit .dev.vars and set STEAM_API_KEY
```

Run the Worker (builds `site/` first and starts Wrangler dev; requires Node.js on `PATH` for Wrangler's local Miniflare HTTP proxy):

```bash
bun run dev
```

Run the Astro dev server by itself while iterating on UI/docs:

```bash
bun run dev:site
```

Run tests, typechecks, and Worker bundle verification:

```bash
bun test
bun run typecheck
bun run check:worker
```

## Deployment (Cloudflare Workers) & Vercel Cutover

`wrangler.jsonc` keeps the `steamtag.sorx.space` custom domain `routes` commented out by default so you can verify everything on `*.workers.dev` before switching DNS:

1. Deploy to your `*.workers.dev` subdomain first:
   ```bash
   bun run deploy
   ```
2. Set your Steam Web API key as a Worker secret (and optionally `ALLOWED_USERS` if you want an allowlist):
   ```bash
   bunx wrangler secret put STEAM_API_KEY
   ```
3. Smoke-test `/health`, `/v1/gaben` (both JSON and SVG), `/`, and `/docs` against your `*.workers.dev` URL.
4. Uncomment `routes` (`steamtag.sorx.space`, `"custom_domain": true`) in `wrangler.jsonc` and redeploy:
   ```bash
   bun run deploy
   ```
5. Retire the old Vercel project once `https://steamtag.sorx.space` resolves cleanly.

## Project Structure

```text
steamtag/
├── src/
│   ├── shared/                   # Pure TS badge logic shared by Worker & Astro
│   │   ├── escape.ts             # XML/SVG escaping helpers
│   │   ├── options.ts            # Query parsing, canonicalization & Accept negotiation
│   │   ├── renderer.ts           # Card, shield & minimal SVG badge renderer
│   │   ├── samples.ts            # Sample profiles for docs & live customizer
│   │   ├── themes.ts             # Dark, light & Steam palette definitions
│   │   └── types.ts              # Shared profile, badge & option types
│   └── worker/                   # Cloudflare Worker runtime (Hono)
│       ├── cache.ts              # Cache API wrapper & in-flight deduplication
│       ├── config.ts             # Env validation (STEAM_API_KEY, ALLOWED_USERS)
│       ├── images.ts             # Avatar & game cover fetching / base64 data URI inlining
│       ├── index.ts              # Hono app, CORS, fail-closed guard & routes
│       ├── service.ts            # SteamTagService orchestration & error mapping
│       └── steam.ts              # Steam Web API client
├── site/                         # Astro static site (/ customizer + /docs)
│   ├── astro.config.mjs
│   ├── public/
│   │   └── favicon.svg           # Pixel ST favicon
│   └── src/
│       ├── components/           # BadgeCustomizer, CodeBlock, Header, Footer, ThemeToggle
│       ├── layouts/              # BaseLayout
│       ├── pages/                # index.astro (/), docs.astro (/docs), 404.astro
│       ├── scripts/              # Client-side customizer state & SVG preview wiring
│       └── styles/               # Global theme & layout stylesheet
├── tests/                        # Bun test suite (options, renderer, steam, customizer, worker)
├── .dev.vars.example             # Local Wrangler secrets template
├── package.json
├── tsconfig.json
└── wrangler.jsonc                # Cloudflare Workers & Static Assets config
```
