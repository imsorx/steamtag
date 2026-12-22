# SteamTag

```text
███ ███
█    █   SteamTag
███  █   Steam profile JSON & SVG badges
  █  █   https://steamtag.sorx.space
███  █
```

Zero-dependency Go web service that turns a Steam vanity URL or 17-digit SteamID64 into normalized profile JSON or self-contained SVG badges from `GET /v1/{username}`.

## API Reference

Endpoints, `Accept` content negotiation rules, query parameters, embed examples, error codes, and cache TTLs live on the documentation site: [https://steamtag.sorx.space](https://steamtag.sorx.space).

The static docs sit in `public/` and are served directly from Vercel's CDN at `/` without invoking the Go function.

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

## Deployment (Vercel)

`vercel.json` sets `"framework": null` and `"outputDirectory": "public"` so Vercel's CDN serves `/` and static docs assets without invoking the Go function:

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
│   ├── styles.css                # Docs stylesheet (dark/light themes)
│   ├── favicon.svg               # Pixel ST favicon
│   └── sample-*.svg              # Pre-rendered dark/light badge samples
├── go.mod
├── vercel.json                   # Static public/ output + /api/index rewrites + CORS
├── .env.example
├── .gitignore
└── README.md
```
