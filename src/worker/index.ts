import { type Context, Hono, type MiddlewareHandler } from "hono";
import {
  canonicalBadgeParams,
  fetchOptionsForBadge,
  negotiateFormat,
  parseBadgeOptions,
  parseIncludeParam,
} from "../shared/options";
import { renderBadgeSvg } from "../shared/renderer";
import type { BadgeOptions, FetchOptions, ResponseFormat } from "../shared/types";
import { type CacheStore, createCloudflareCacheStore, InFlightGroup } from "./cache";
import { type Env, loadConfig, type WorkerConfig } from "./config";
import {
  AVATAR_CACHE_TTL_S,
  COVER_BASE_URL,
  COVER_CACHE_TTL_S,
  fetchImageDataUri,
  MAX_AVATAR_BYTES,
  MAX_COVER_BYTES,
} from "./images";
import { CDN_CACHE_HEADER, mapError, type SteamService, SteamTagService } from "./service";
import { type FetchFn, SteamClient, SteamError } from "./steam";

const APP_ID_RE = /^\d{1,12}$/;
const INTERNAL_RESPONSE_CACHE_PREFIX = "https://steamtag-internal.local/__cache/response";

export interface AppDeps {
  steam?: SteamService;
  cache?: CacheStore;
  fetchFn?: FetchFn;
  coverBaseUrl?: string;
}

function buildJsonResponseCacheKey(username: string, opts: FetchOptions): string {
  const params = new URLSearchParams();
  params.set("bans", opts.includeBans ? "1" : "0");
  params.set("games", opts.includeGames ? "1" : "0");
  params.set("level", opts.includeLevel ? "1" : "0");
  params.set("recent", opts.includeRecent ? "1" : "0");
  const cleanUser = encodeURIComponent(username.trim().toLowerCase());
  return `${INTERNAL_RESPONSE_CACHE_PREFIX}/json/${cleanUser}?${params.toString()}`;
}

function buildSvgResponseCacheKey(username: string, opts: BadgeOptions): string {
  const params = canonicalBadgeParams(opts);
  const cleanUser = encodeURIComponent(username.trim().toLowerCase());
  return `${INTERNAL_RESPONSE_CACHE_PREFIX}/svg/${cleanUser}?${params.toString()}`;
}

function missingConfigResponse(varyAccept = false): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  if (varyAccept) {
    headers.set("Vary", "Accept");
  }
  return new Response(JSON.stringify({ error: "STEAM_API_KEY is not configured" }), {
    status: 500,
    headers,
  });
}

function buildErrorResponse(err: unknown, format: ResponseFormat, varyAccept: boolean): Response {
  const { status, message } = mapError(err);
  const headers = new Headers({
    "Content-Type":
      format === "json" ? "application/json; charset=utf-8" : "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
  });
  if (varyAccept) {
    headers.set("Vary", "Accept");
  }
  const body = format === "json" ? JSON.stringify({ error: message }) : message;
  return new Response(body, { status, headers });
}

async function cachePut(
  c: Context<{ Bindings: Env }>,
  cache: CacheStore,
  key: string,
  res: Response,
): Promise<void> {
  const putPromise = cache.put(key, res);
  let ctx: { waitUntil(promise: Promise<unknown>): void } | undefined;
  try {
    ctx = c.executionCtx;
  } catch {
    ctx = undefined;
  }
  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(putPromise);
    return;
  }
  await putPromise;
}

/**
 * Constructs the Hono Worker router with CORS, fail-closed config validation,
 * content negotiation, and isolated JSON/SVG response caching.
 */
export function createApp(deps: AppDeps = {}): Hono<{ Bindings: Env }> {
  const app = new Hono<{ Bindings: Env }>();
  const cache = deps.cache ?? createCloudflareCacheStore();
  const imageInflight = new InFlightGroup();
  const coverBaseUrl = (deps.coverBaseUrl ?? COVER_BASE_URL).replace(/\/+$/, "");
  const services = new Map<string, SteamTagService>();
  const requestConfigs = new WeakMap<Request, WorkerConfig>();

  function getService(config: WorkerConfig): SteamTagService {
    const allowedKey = Array.from(config.allowedUsers).sort().join(",");
    const serviceKey = `${config.steamApiKey}\0${allowedKey}`;
    let service = services.get(serviceKey);
    if (!service) {
      const steam =
        deps.steam ??
        new SteamClient({
          apiKey: config.steamApiKey,
          fetchFn: deps.fetchFn,
        });
      service = new SteamTagService(steam, config.allowedUsers, cache);
      services.set(serviceKey, service);
    }
    return service;
  }

  const corsMiddleware: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
    if (c.req.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
        },
      });
    }

    await next();

    const headers = new Headers(c.res.headers);
    headers.set("Access-Control-Allow-Origin", "*");
    headers.set("Access-Control-Allow-Methods", "GET, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type");
    c.res = new Response(c.res.body, {
      status: c.res.status,
      statusText: c.res.statusText,
      headers,
    });
  };

  const configGuardMiddleware: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
    const config = loadConfig(c.env ?? {});
    if (!config) {
      return missingConfigResponse();
    }
    requestConfigs.set(c.req.raw, config);
    await next();
  };

  app.use("/health", corsMiddleware, configGuardMiddleware);
  app.use("/v1/*", corsMiddleware, configGuardMiddleware);

  app.get("/health", () => {
    return new Response("ok", {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  });

  app.get("/v1/:username", async (c) => {
    const url = new URL(c.req.url);
    const params = url.searchParams;

    let format: ResponseFormat;
    try {
      format = negotiateFormat(c.req.header("Accept") ?? null, params);
    } catch (err) {
      return buildErrorResponse(
        new SteamError("invalid_input", err instanceof Error ? err.message : String(err)),
        "json",
        true,
      );
    }

    const username = c.req.param("username");
    const config = requestConfigs.get(c.req.raw) ?? loadConfig(c.env ?? {});
    if (!config) {
      return missingConfigResponse(true);
    }
    const service = getService(config);

    if (format === "svg") {
      let badgeOpts: BadgeOptions;
      try {
        badgeOpts = parseBadgeOptions(params);
      } catch (err) {
        return buildErrorResponse(
          new SteamError("invalid_input", err instanceof Error ? err.message : String(err)),
          "svg",
          true,
        );
      }

      const responseCacheKey = buildSvgResponseCacheKey(username, badgeOpts);
      const cached = await cache.get(responseCacheKey);
      if (cached) {
        const headers = new Headers(cached.headers);
        headers.set("Content-Type", "image/svg+xml; charset=utf-8");
        headers.set("Cache-Control", CDN_CACHE_HEADER);
        headers.set("Vary", "Accept");
        return new Response(cached.body, { status: 200, headers });
      }

      try {
        const fetchOpts = fetchOptionsForBadge(badgeOpts);
        const profile = await service.fetchProfile(username, fetchOpts);

        const imageDeps = { cache, inflight: imageInflight, fetchFn: deps.fetchFn };
        const shouldFetchAvatar =
          badgeOpts.show.has("avatar") &&
          badgeOpts.style !== "shield" &&
          Boolean(profile.avatar_url);
        const gameId = profile.current_game_id ?? "";
        const shouldFetchCover =
          badgeOpts.style === "card" &&
          badgeOpts.show.has("status") &&
          profile.is_public &&
          Boolean(profile.current_game) &&
          APP_ID_RE.test(gameId);

        const [avatarDataUri, coverDataUri] = await Promise.all([
          shouldFetchAvatar
            ? fetchImageDataUri(
                profile.avatar_url,
                MAX_AVATAR_BYTES,
                AVATAR_CACHE_TTL_S,
                imageDeps,
              )
            : Promise.resolve(undefined),
          shouldFetchCover
            ? fetchImageDataUri(
                `${coverBaseUrl}/${gameId}/library_600x900.jpg`,
                MAX_COVER_BYTES,
                COVER_CACHE_TTL_S,
                imageDeps,
              )
            : Promise.resolve(undefined),
        ]);

        const svg = renderBadgeSvg(profile, badgeOpts, { avatarDataUri, coverDataUri });
        const res = new Response(svg, {
          status: 200,
          headers: {
            "Content-Type": "image/svg+xml; charset=utf-8",
            "Cache-Control": CDN_CACHE_HEADER,
            Vary: "Accept",
          },
        });
        await cachePut(c, cache, responseCacheKey, res.clone());
        return res;
      } catch (err) {
        return buildErrorResponse(err, "svg", true);
      }
    }

    let includeOpts: FetchOptions;
    try {
      includeOpts = parseIncludeParam(params.get("include"));
    } catch (err) {
      return buildErrorResponse(
        new SteamError("invalid_input", err instanceof Error ? err.message : String(err)),
        "json",
        true,
      );
    }

    const responseCacheKey = buildJsonResponseCacheKey(username, includeOpts);
    const cached = await cache.get(responseCacheKey);
    if (cached) {
      const headers = new Headers(cached.headers);
      headers.set("Content-Type", "application/json; charset=utf-8");
      headers.set("Cache-Control", CDN_CACHE_HEADER);
      headers.set("Vary", "Accept");
      return new Response(cached.body, { status: 200, headers });
    }

    try {
      const profile = await service.fetchProfile(username, includeOpts);
      const res = new Response(JSON.stringify(profile), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": CDN_CACHE_HEADER,
          Vary: "Accept",
        },
      });
      await cachePut(c, cache, responseCacheKey, res.clone());
      return res;
    } catch (err) {
      return buildErrorResponse(err, "json", true);
    }
  });

  return app;
}

const app = createApp();

export default {
  fetch: app.fetch,
};
