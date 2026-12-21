# SteamTag

Lightweight Go web service (zero external dependencies) that turns a Steam vanity URL or 17-digit SteamID64 into normalized profile JSON and self-contained, sharp-edged SVG badges ready for GitHub READMEs, portfolios, and `<img>` embeds.

## Features

- **Normalized JSON API** (`GET /v1/user/{username}`) with optional `include=games,recent,bans,none`
- **Dynamic SVG badges** (`GET /v1/badge/{username}`) in three sharp (`0px` radius), monospace styles:
  - `card` (`460x150`): avatar, display name, real `id/<vanity>` handle, framed `[Steam icon] LVL` badge, inline metrics, `12x12` animated grid background, 3-bar equalizer while in-game, exact 2:3 Steam store poster (`library_600x900.jpg`) on the right when in-game, and animated diagonal bands when offline or without cover art
  - `shield` (compact `22px` height): Steam glyph label block, status/game/level readout, `2px` status accent bar, and animated equalizer while in-game
  - `minimal` (`300x52`): avatar, display name, status/game readout, quiet Steam glyph, and optional `12x12` drifting grid background
- **Base64-inlined images** (avatars and game posters) so badges work inside `<img>` tags and GitHub Camo
- **Pure CSS animations** gated behind `@media (prefers-reduced-motion: no-preference)` with zero JavaScript
- **WCAG AA contrast palettes** across `dark`, `light`, and `steam` themes
- **Built-in caching** with `Cache-Control: public, s-maxage=300, stale-while-revalidate=60` on `200 OK` responses (`no-store` on errors), plus an in-memory TTL cache and singleflight request deduplication

## Endpoints

### `GET /health`

Returns `200 OK` (`text/plain`): `ok`

### `GET /v1/user/{username}`

`username` may be a Steam vanity URL name (e.g. `gaben`) or a 17-digit `SteamID64`.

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

### `GET /v1/badge/{username}`

Returns a self-contained SVG (`200 OK`, `image/svg+xml`).

| Query Param | Values | Default |
| :--- | :--- | :--- |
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

Example Markdown embed:

```markdown
![Steam Profile](https://your-steamtag-domain.vercel.app/v1/badge/your_username?style=card&theme=steam)
![Steam Shield](https://your-steamtag-domain.vercel.app/v1/badge/your_username?style=shield&theme=steam)
```

Error status codes across `/v1/user` and `/v1/badge`:
- `400 Bad Request`: invalid username format or query parameter
- `403 Forbidden`: user is not listed in `ALLOWED_USERS` (when configured)
- `404 Not Found`: vanity URL could not be resolved or user does not exist
- `502 Bad Gateway`: upstream Steam Web API error or timeout

## Configuration

| Variable | Required | Default | Notes |
| :--- | :--- | :--- | :--- |
| `STEAM_API_KEY` | Yes | None | Get one at `https://steamcommunity.com/dev/apikey` |
| `PORT` | No | `8080` | HTTP listen port |
| `ALLOWED_USERS` | No | Unset (allow all) | Comma-separated vanity names or SteamID64s |

`main.go` reads environment variables directly via `os.Getenv` and does not auto-load `.env` files. Copy `.env.example` to `.env` if convenient, then source it before starting.

## Local Development

Requires Go 1.23+.

```bash
cp .env.example .env
# Edit .env and set STEAM_API_KEY

set -a && . ./.env && set +a
go run .
```

Run tests and vet:

```bash
go test -v ./...
go vet ./...
go build -o steamtag .
```

Quick checks against a running local server:

```bash
curl http://localhost:8080/health
curl "http://localhost:8080/v1/user/gaben?include=games,recent,bans"
curl "http://localhost:8080/v1/badge/gaben?style=card&theme=steam" -o badge.svg
```

## Caching

- **HTTP / Edge CDN:** `Cache-Control: public, s-maxage=300, stale-while-revalidate=60` on `200 OK`; `no-store` on `/health` and error responses.
- **In-memory TTL cache + singleflight dedup:** vanity resolutions (`24h`), user profiles (`45s`), avatars (`1h`, max `512 KB`), and game posters (`6h`, max `1 MB`).

## Deployment (Vercel)

This repository includes `vercel.json` configured for the Go runtime (`GO_BUILD_FLAGS="-ldflags '-s -w'"`) and CORS headers.

1. Push the repository to GitHub.
2. Import the repository in Vercel.
3. Add `STEAM_API_KEY` (and optionally `ALLOWED_USERS`) under **Project Settings -> Environment Variables**.
4. Optionally add a custom subdomain (for example `steamtag.yourdomain.com`) under **Project Settings -> Domains**.

## Project Structure

```text
steamtag/
├── go.mod
├── main.go                       # HTTP server, routes, CORS, env config, graceful shutdown
├── vercel.json                   # Vercel Go runtime and CORS header config
├── .env.example
├── .gitignore
├── README.md
└── internal/
    ├── cache/
    │   ├── memory.go             # Thread-safe TTL cache with max-entries eviction
    │   └── singleflight.go       # Concurrent request deduplication
    ├── steam/
    │   ├── client.go             # Steam Web API client (concurrent stdlib fetcher)
    │   └── models.go             # Raw Steam API structs and normalized UserProfile
    ├── badge/
    │   ├── renderer.go           # Query option parser, themes, image inliner, SVG renderer
    │   └── templates/
    │       ├── card.svg.tmpl
    │       ├── shield.svg.tmpl
    │       └── minimal.svg.tmpl
    └── handler/
        ├── common.go             # Shared service, caching, allowlist, error mapping
        ├── user.go               # GET /health and GET /v1/user/{username}
        └── badge.go              # GET /v1/badge/{username}
```
