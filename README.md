# SteamTag

Lightweight Go web service (zero external dependencies) that turns a Steam vanity URL or 17-digit SteamID64 into normalized profile JSON or self-contained, sharp-edged SVG badges from a single resource endpoint.

Live deployment: `https://steamtag.sorx.space`

## Features

- **Unified resource endpoint** (`GET /v1/{username}`) using HTTP `Accept` content negotiation (`Vary: Accept`) to return JSON or SVG
- **Zero-billing static API docs** served at `/` directly from Vercel's CDN (`public/`)
- **Dynamic SVG badges** in three sharp (`0px` radius), monospace styles:
  - `card` (`460x150`): avatar, display name, real `id/<vanity>` handle, framed `[Steam icon] LVL` badge, inline metrics, `12x12` animated grid background, 3-bar equalizer while in-game, exact 2:3 Steam store poster (`library_600x900.jpg`) on the right when in-game, and animated diagonal bands when offline or without cover art
  - `shield` (compact `22px` height): Steam glyph label block, status/game/level readout, `2px` status accent bar, and animated equalizer while in-game
  - `minimal` (`300x52`): avatar, display name, status/game readout, quiet Steam glyph, and optional `12x12` drifting grid background
- **Base64-inlined images** (avatars and game posters) so badges work inside `<img>` tags and GitHub Camo
- **Pure CSS animations** gated behind `@media (prefers-reduced-motion: no-preference)` with zero JavaScript
- **WCAG AA contrast palettes** across `dark`, `light`, and `steam` themes
- **Built-in caching** with `Cache-Control: public, s-maxage=300, stale-while-revalidate=60` and `Vary: Accept` on `200 OK` responses (`no-store` on `/health` and errors), plus in-memory TTL caches and singleflight request deduplication

## Endpoints

### `GET /`

Serves the static API documentation homepage from `public/index.html` directly via Vercel's CDN (no Go function invocation).

### `GET /health`

Returns `200 OK` (`text/plain`, `Cache-Control: no-store`): `ok`

### `GET /v1/{username}`

`username` may be a Steam vanity URL name (e.g. `gaben`) or a 17-digit `SteamID64`.

Every response (success and error) includes `Vary: Accept` so CDNs and browsers cache JSON and SVG variants independently.

#### Content Negotiation Priority

1. **Explicit `Accept` header (`q > 0`):** `application/json` selects JSON (ignoring badge params and `badge`); `image/svg+xml` selects SVG (ignoring `include`). If both are present, the higher `q` weight wins (tie breaks to JSON).
2. **Fallback when `Accept` is missing or ambiguous** (`*/*`, `text/html`, or `image/*` without explicit `image/svg+xml`):
   - `?badge=false` forces JSON (even if styling params are present)
   - `?badge=true` forces SVG
   - Any badge styling param (`style`, `theme`, `bg`, `show`, `accent`, `label`) selects SVG
   - Otherwise defaults to JSON

| Client / Request | `Accept` Header | Selected Format |
| :--- | :--- | :--- |
| `fetch` / HTTP client | `application/json` | JSON |
| Explicit SVG request | `image/svg+xml` | SVG |
| Browser `<img>` tag | `image/avif,image/webp,...,image/svg+xml,*/*` | SVG automatically |
| `curl` / browser address bar | `*/*` or `text/html,...` (no badge params) | JSON |
| Fallback with `?badge=true` or `?theme=steam` | `*/*` or missing | SVG |
| Fallback with `?badge=false&style=shield` | `*/*` or missing | JSON |

#### JSON Query Parameters

| Query Param | Values | Default |
| :--- | :--- | :--- |
| `include` | Comma-separated: `games`, `recent`, `bans`, `none` | `games` |

Example response (`200 OK`, `application/json`):

```json
{
  "steam_id": "76561198000000000",
  "username": "your_username",
  "display_name": "Your Name",
  "profile_url": "https://steamcommunity.com/id/your_username/",
  "avatar_url": "https://avatars.steamstatic.com/...",
  "status": "online",
  "status_code": 1,
  "current_game": "THE FINALS",
  "current_game_id": "2073850",
  "country": "US",
  "level": 40,
  "games_count": 63,
  "total_playtime_hours": 5644.5,
  "recent_games": [
    {
      "app_id": 2073850,
      "name": "THE FINALS",
      "playtime_2weeks_hours": 39.7
    }
  ],
  "is_public": true,
  "fetched_at": "2026-12-21T14:00:00Z"
}
```

#### SVG Badge Query Parameters

| Query Param | Values | Default |
| :--- | :--- | :--- |
| `badge` | `true`, `false` (fallback format selector only) | Unset |
| `style` | `card`, `shield`, `minimal` | `card` |
| `theme` | `dark`, `light`, `steam` | `dark` |
| `bg` | `grid`, `none` | `grid` |
| `show` | Comma-separated: `status`, `level`, `games`, `recent`, `avatar` | Style default |
| `accent` | 6-character hex color without `#` (e.g. `66c0f4`) | Theme default |
| `label` | Custom left-side text for `shield` style | `Steam` |

Default `show` fields by style:
- `card`: `status,level,games,recent,avatar`
- `shield`: `status,level`
- `minimal`: `status,avatar`

Example Markdown embeds:

```markdown
![Steam Profile](https://steamtag.sorx.space/v1/your_username?badge=true&style=card&theme=steam)
![Steam Shield](https://steamtag.sorx.space/v1/your_username?badge=true&style=shield&theme=steam)
```

Error status codes on `/v1/{username}`:
- `400 Bad Request`: invalid username format or query parameter
- `403 Forbidden`: user is not listed in `ALLOWED_USERS` (when configured)
- `404 Not Found`: vanity URL could not be resolved or user does not exist
- `502 Bad Gateway`: upstream Steam Web API error or timeout

Error bodies match the negotiated format (`application/json` for JSON requests and invalid `badge` fallback values; `text/plain` for SVG requests) with `Cache-Control: no-store` and `Vary: Accept`.

## Configuration

| Variable | Required | Default | Notes |
| :--- | :--- | :--- | :--- |
| `STEAM_API_KEY` | Yes | None | Get one at `https://steamcommunity.com/dev/apikey` |
| `PORT` | No | `8080` | HTTP listen port for local standalone server |
| `ALLOWED_USERS` | No | Unset (allow all) | Comma-separated allowlist; include vanity names alongside SteamID64s to avoid uncached `ResolveVanityURL` quota usage |

`internal/config` reads environment variables directly via `os.Getenv` and does not auto-load `.env` files. Copy `.env.example` to `.env` if convenient, then source it before starting.

## Local Development

Requires Go 1.23+.

```bash
cp .env.example .env
# Edit .env and set STEAM_API_KEY

set -a && . ./.env && set +a
go run ./cmd/server
```

Run tests, vet, and build:

```bash
go test -v ./...
go vet ./...
go build -o steamtag ./cmd/server
```

Quick checks against a running local server:

```bash
curl http://localhost:8080/health
curl -H "Accept: application/json" "http://localhost:8080/v1/gaben?include=games,recent,bans"
curl -H "Accept: image/svg+xml" "http://localhost:8080/v1/gaben?style=card&theme=steam" -o badge.svg
```

## Caching

- **HTTP / Edge CDN:** `Cache-Control: public, s-maxage=300, stale-while-revalidate=60` and `Vary: Accept` on `200 OK`; `no-store` on `/health` and error responses.
- **In-memory TTL cache + singleflight dedup:** vanity resolutions (`24h`), user profiles (`45s`), avatars (`1h`, max `512 KB`), and game posters (`6h`, max `1 MB`).

## Deployment (Vercel)

`vercel.json` sets `"framework": null` and `"outputDirectory": "public"` so Vercel's CDN serves `/` and static docs assets with zero Go function invocations:

- `/health` rewrites to `/api/index?__path=/health`
- `/v1/:username` rewrites to `/api/index?__path=/v1/:username`
- `api/index.go` restores the original `r.URL.Path` (stripping `__path`), initializes the shared handler once via `sync.Once`, and returns `500` JSON if `STEAM_API_KEY` is missing.
- CORS headers (`Access-Control-Allow-Origin: *`) are scoped to `/v1/(.*)` and `/health`.

Setup steps:
1. Push the repository to GitHub.
2. Import the repository in Vercel.
3. Add `STEAM_API_KEY` (and optionally `ALLOWED_USERS`) under **Project Settings -> Environment Variables**.
4. Configure your custom domain (`steamtag.sorx.space`) under **Project Settings -> Domains**.

## Project Structure

```text
steamtag/
├── api/
│   ├── index.go                  # Vercel Go Serverless Function entrypoint
│   └── index_test.go
├── cmd/
│   └── server/
│       ├── main.go               # Standalone local server (public/ + API routes)
│       └── main_test.go
├── pkg/
│   └── app/
│       └── app.go                # Public wiring entrypoint (for Vercel handler/api wrapper)
├── internal/
│   ├── config/
│   │   ├── config.go             # Shared env loading & validation
│   │   └── config_test.go
│   ├── server/
│   │   ├── server.go             # Shared ServeMux routes & CORS middleware
│   │   └── server_test.go
│   ├── handler/
│   │   ├── common.go             # Shared service, caching, allowlist, error mapping
│   │   ├── health.go             # GET /health
│   │   ├── user.go               # GET /v1/{username} (Accept negotiation + JSON)
│   │   ├── badge.go              # SVG badge response rendering
│   │   └── handlers_test.go
│   ├── badge/
│   │   ├── renderer.go           # Query option parser, themes, image inliner, SVG renderer
│   │   ├── renderer_test.go
│   │   └── templates/
│   │       ├── card.svg.tmpl
│   │       ├── shield.svg.tmpl
│   │       └── minimal.svg.tmpl
│   ├── steam/
│   │   ├── client.go             # Steam Web API client (concurrent stdlib fetcher)
│   │   ├── client_test.go
│   │   └── models.go             # Raw Steam API structs and normalized UserProfile
│   └── cache/
│       ├── memory.go             # Thread-safe TTL cache with max-entries eviction
│       ├── memory_test.go
│       └── singleflight.go       # Concurrent request deduplication
├── public/
│   ├── index.html                # Static API docs homepage (CDN-served)
│   └── styles.css                # Sharp, dark monospace stylesheet
├── go.mod
├── vercel.json                   # Static public/ output + /api/index rewrites + CORS
├── .env.example
├── .gitignore
└── README.md
```
