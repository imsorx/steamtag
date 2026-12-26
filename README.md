# SteamTag

```text
███ ███
█    █   SteamTag
███  █   Steam profile JSON & SVG badges
  █  █   https://steamtag.sorx.space
███  █
```

Steam profile JSON and self-contained SVG badges from `GET /v1/{username}`, built on Cloudflare Workers and Astro.

- **Customizer:** [steamtag.sorx.space](https://steamtag.sorx.space)
- **API Reference:** [steamtag.sorx.space/docs](https://steamtag.sorx.space/docs)

## Configuration

| Variable | Required | Notes |
| :--- | :--- | :--- |
| `STEAM_API_KEY` | Yes | From `steamcommunity.com/dev/apikey` |
| `ALLOWED_USERS` | No | Comma-separated vanity names / SteamID64s |

## Development

```bash
bun install
cp .dev.vars.example .dev.vars   # set STEAM_API_KEY
bun run dev                       # Worker + site (requires Node.js for Wrangler proxy)
bun run dev:site                  # Astro UI only
```

```bash
bun test
bun run typecheck
bun run check:worker
```

## Deploy

```bash
bunx wrangler secret put STEAM_API_KEY
bun run deploy
```

## Structure

- `src/shared/` — types, option parsing, `Accept` negotiation, themes, SVG renderer
- `src/worker/` — Hono router, Steam API client, Cache API wrapper, image inliner
- `site/` — Astro customizer (`/`) and API reference (`/docs`)
- `tests/` — `bun:test` suite
