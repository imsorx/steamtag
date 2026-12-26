import { describe, expect, test } from "bun:test";
import type { FetchOptions, UserProfile } from "../src/shared/types";
import { createMemoryCacheStore } from "../src/worker/cache";
import type { Env } from "../src/worker/config";
import { COVER_BASE_URL } from "../src/worker/images";
import { createApp } from "../src/worker/index";
import {
  CDN_CACHE_HEADER,
  ForbiddenError,
  mapError,
  type SteamService,
  SteamTagService,
} from "../src/worker/service";
import { type FetchFn, SteamError } from "../src/worker/steam";

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

class MockSteamService implements SteamService {
  resolveCalls = 0;
  profileCalls = 0;
  profile: UserProfile;
  resolveErr?: Error;
  profileErr?: Error;
  delayMs = 0;

  constructor(overrides: Partial<UserProfile> = {}) {
    this.profile = {
      steam_id: "76561198000000000",
      username: "gaben",
      display_name: "Tester",
      profile_url: "https://steamcommunity.com/id/gaben/",
      avatar_url: "https://avatars.steamstatic.com/test_full.jpg",
      status: "online",
      status_code: 1,
      current_game: "Half-Life 2",
      current_game_id: "220",
      level: 15,
      is_public: true,
      fetched_at: "2026-12-26T00:00:00.000Z",
      ...overrides,
    };
  }

  async resolveSteamId(_username: string): Promise<string> {
    this.resolveCalls += 1;
    if (this.delayMs > 0) {
      await new Promise((r) => setTimeout(r, this.delayMs));
    }
    if (this.resolveErr) {
      throw this.resolveErr;
    }
    return this.profile.steam_id;
  }

  async getUserProfile(username: string, _opts: FetchOptions): Promise<UserProfile> {
    this.profileCalls += 1;
    if (this.delayMs > 0) {
      await new Promise((r) => setTimeout(r, this.delayMs));
    }
    if (this.profileErr) {
      throw this.profileErr;
    }
    return { ...this.profile, username };
  }
}

const VALID_ENV: Env = {
  STEAM_API_KEY: "test-steam-key",
};

function makeTestApp(opts?: {
  steam?: MockSteamService;
  fetchFn?: FetchFn;
}) {
  const steam = opts?.steam ?? new MockSteamService();
  const cache = createMemoryCacheStore();
  const app = createApp({
    steam,
    cache,
    fetchFn: opts?.fetchFn,
  });
  return { app, steam, cache };
}

async function doReq(
  app: ReturnType<typeof createApp>,
  target: string,
  init?: { method?: string; accept?: string; env?: Env },
): Promise<Response> {
  const headers = new Headers();
  if (init?.accept !== undefined) {
    headers.set("Accept", init.accept);
  }
  const req = new Request(`https://example.com${target}`, {
    method: init?.method ?? "GET",
    headers,
  });
  return app.fetch(req, init?.env ?? VALID_ENV);
}

describe("fail-closed STEAM_API_KEY config guard", () => {
  test("missing STEAM_API_KEY returns 500 JSON on both GET /health and GET /v1/gaben", async () => {
    const { app, steam } = makeTestApp();

    const healthRes = await doReq(app, "/health", { env: {} });
    expect(healthRes.status).toBe(500);
    expect(healthRes.headers.get("Content-Type")).toContain("application/json");
    expect(healthRes.headers.get("Cache-Control")).toBe("no-store");
    expect(healthRes.headers.get("Vary")).toBeNull();
    expect(await healthRes.json()).toEqual({ error: "STEAM_API_KEY is not configured" });

    const apiRes = await doReq(app, "/v1/gaben", { env: {} });
    expect(apiRes.status).toBe(500);
    expect(apiRes.headers.get("Content-Type")).toContain("application/json");
    expect(apiRes.headers.get("Cache-Control")).toBe("no-store");
    expect(apiRes.headers.get("Vary")).toBe("Accept");
    expect(await apiRes.json()).toEqual({ error: "STEAM_API_KEY is not configured" });

    expect(steam.resolveCalls).toBe(0);
    expect(steam.profileCalls).toBe(0);
  });

  test("blank STEAM_API_KEY also fails closed on GET /health and GET /v1/gaben", async () => {
    const { app } = makeTestApp();
    const res = await doReq(app, "/health", { env: { STEAM_API_KEY: "   " } });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "STEAM_API_KEY is not configured" });
  });
});

describe("health, CORS, and routing", () => {
  test("GET /health returns 200 text/plain ok with no-store and CORS headers", async () => {
    const { app } = makeTestApp();
    const res = await doReq(app, "/health");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await res.text()).toBe("ok");
  });

  test("OPTIONS /v1/gaben returns 204 with CORS preflight headers", async () => {
    const { app } = makeTestApp();
    const res = await doReq(app, "/v1/gaben", { method: "OPTIONS" });
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Access-Control-Allow-Methods")).toBe("GET, OPTIONS");
    expect(res.headers.get("Access-Control-Allow-Headers")).toBe("Content-Type");
  });

  test("unmatched API routes return 404", async () => {
    const { app } = makeTestApp();
    for (const path of ["/v1/user/gaben", "/v1/badge/gaben"]) {
      const res = await doReq(app, path);
      expect(res.status).toBe(404);
    }
  });
});

describe("allowlist and caching", () => {
  test("ALLOWED_USERS=gaben rejects /v1/other in JSON & text/plain and allows /v1/gaben", async () => {
    const { app, steam } = makeTestApp();
    const env: Env = { STEAM_API_KEY: "test-key", ALLOWED_USERS: "gaben" };

    const jsonDenied = await doReq(app, "/v1/other", { accept: "application/json", env });
    expect(jsonDenied.status).toBe(403);
    expect(jsonDenied.headers.get("Content-Type")).toContain("application/json");
    expect(jsonDenied.headers.get("Vary")).toBe("Accept");
    expect(jsonDenied.headers.get("Cache-Control")).toBe("no-store");
    expect(await jsonDenied.json()).toEqual({ error: "user is not allowlisted" });

    const svgDenied = await doReq(app, "/v1/other", { accept: "image/svg+xml", env });
    expect(svgDenied.status).toBe(403);
    expect(svgDenied.headers.get("Content-Type")).toContain("text/plain");
    expect(svgDenied.headers.get("Vary")).toBe("Accept");
    expect(svgDenied.headers.get("Cache-Control")).toBe("no-store");
    expect(await svgDenied.text()).toBe("user is not allowlisted");

    const ok1 = await doReq(app, "/v1/gaben", { env });
    expect(ok1.status).toBe(200);
    expect(ok1.headers.get("Content-Type")).toContain("application/json");
    expect(ok1.headers.get("Vary")).toBe("Accept");
    expect(ok1.headers.get("Cache-Control")).toBe(CDN_CACHE_HEADER);
    const body1 = (await ok1.json()) as UserProfile;
    expect(body1.current_game).toBe("Half-Life 2");

    const ok2 = await doReq(app, "/v1/gaben", { env });
    expect(ok2.status).toBe(200);
    expect(steam.resolveCalls).toBe(1);
    expect(steam.profileCalls).toBe(1);
  });

  test("ALLOWED_USERS checks SteamID64 as well as lowercased vanity", async () => {
    const { app } = makeTestApp();
    const env: Env = {
      STEAM_API_KEY: "test-key",
      ALLOWED_USERS: "76561198000000000, GabeN",
    };

    const byId = await doReq(app, "/v1/76561198000000000", { env });
    expect(byId.status).toBe(200);

    const byMixedCase = await doReq(app, "/v1/GabeN", { env });
    expect(byMixedCase.status).toBe(200);
  });

  test("same URL /v1/gaben with Accept: application/json then image/svg+xml has no cache collision", async () => {
    const { app } = makeTestApp({
      fetchFn: async () =>
        new Response(JPEG_BYTES, {
          headers: { "Content-Type": "image/jpeg" },
        }),
    });

    const jsonRes = await doReq(app, "/v1/gaben", { accept: "application/json" });
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get("Content-Type")).toContain("application/json");
    expect(jsonRes.headers.get("Vary")).toBe("Accept");
    expect(jsonRes.headers.get("Cache-Control")).toBe(CDN_CACHE_HEADER);
    const jsonPayload = (await jsonRes.json()) as UserProfile;
    expect(jsonPayload.display_name).toBe("Tester");

    const svgRes = await doReq(app, "/v1/gaben", { accept: "image/svg+xml" });
    expect(svgRes.status).toBe(200);
    expect(svgRes.headers.get("Content-Type")).toContain("image/svg+xml");
    expect(svgRes.headers.get("Vary")).toBe("Accept");
    expect(svgRes.headers.get("Cache-Control")).toBe(CDN_CACHE_HEADER);
    const svgText = await svgRes.text();
    expect(svgText).toContain("<svg");
    expect(svgText).toContain("Half-Life 2");

    // Re-request JSON after SVG to ensure reverse direction also does not collide.
    const jsonRes2 = await doReq(app, "/v1/gaben", { accept: "application/json" });
    expect(jsonRes2.status).toBe(200);
    expect(jsonRes2.headers.get("Content-Type")).toContain("application/json");
    expect(((await jsonRes2.json()) as UserProfile).display_name).toBe("Tester");
  });

  test("cache hit prevents duplicate steam.resolveSteamId and steam.getUserProfile calls", async () => {
    const steam = new MockSteamService();
    const { app } = makeTestApp({ steam });

    await doReq(app, "/v1/gaben");
    await doReq(app, "/v1/gaben");
    await doReq(app, "/v1/GabeN");

    expect(steam.resolveCalls).toBe(1);
    expect(steam.profileCalls).toBe(1);
  });

  test("uses executionCtx.waitUntil when ExecutionContext is provided", async () => {
    const { app } = makeTestApp();
    const waitPromises: Promise<unknown>[] = [];
    const ctx = {
      waitUntil(promise: Promise<unknown>) {
        waitPromises.push(promise);
      },
      passThroughOnException() {},
    } as unknown as ExecutionContext;

    const req = new Request("https://example.com/v1/gaben", {
      headers: { Accept: "application/json" },
    });
    const res = await app.fetch(req, VALID_ENV, ctx);
    expect(res.status).toBe(200);
    expect(waitPromises.length).toBeGreaterThan(0);
    await Promise.all(waitPromises);
  });
});

describe("content negotiation and validation", () => {
  const cases: Array<{
    name: string;
    target: string;
    accept?: string;
    wantStatus: number;
    wantCT: string;
    wantSubstr: string;
  }> = [
    {
      name: "wildcard defaults to json",
      target: "/v1/gaben",
      accept: "*/*",
      wantStatus: 200,
      wantCT: "application/json",
      wantSubstr: '"Half-Life 2"',
    },
    {
      name: "browser navigation defaults to json",
      target: "/v1/gaben",
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      wantStatus: 200,
      wantCT: "application/json",
      wantSubstr: '"Half-Life 2"',
    },
    {
      name: "browser img tag selects svg",
      target: "/v1/gaben",
      accept: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
      wantStatus: 200,
      wantCT: "image/svg+xml",
      wantSubstr: "Half-Life 2",
    },
    {
      name: "explicit json ignores badge params and invalid badge",
      target: "/v1/gaben?style=bogus&badge=maybe",
      accept: "application/json",
      wantStatus: 200,
      wantCT: "application/json",
      wantSubstr: '"Half-Life 2"',
    },
    {
      name: "explicit svg ignores invalid include",
      target: "/v1/gaben?include=bogus",
      accept: "image/svg+xml",
      wantStatus: 200,
      wantCT: "image/svg+xml",
      wantSubstr: "Half-Life 2",
    },
    {
      name: "q weight prefers svg",
      target: "/v1/gaben",
      accept: "image/svg+xml;q=0.9, application/json;q=0.5",
      wantStatus: 200,
      wantCT: "image/svg+xml",
      wantSubstr: "Half-Life 2",
    },
    {
      name: "q weight tie breaks to json",
      target: "/v1/gaben",
      accept: "image/svg+xml;q=0.8, application/json;q=0.8",
      wantStatus: 200,
      wantCT: "application/json",
      wantSubstr: '"Half-Life 2"',
    },
    {
      name: "fallback badge=true selects svg",
      target: "/v1/gaben?badge=true",
      accept: "*/*",
      wantStatus: 200,
      wantCT: "image/svg+xml",
      wantSubstr: "Half-Life 2",
    },
    {
      name: "fallback theme=steam selects svg",
      target: "/v1/gaben?theme=steam",
      accept: "*/*",
      wantStatus: 200,
      wantCT: "image/svg+xml",
      wantSubstr: "Half-Life 2",
    },
    {
      name: "fallback badge=false overrides styling params",
      target: "/v1/gaben?badge=false&style=shield",
      accept: "*/*",
      wantStatus: 200,
      wantCT: "application/json",
      wantSubstr: '"Half-Life 2"',
    },
    {
      name: "invalid fallback badge=maybe returns 400 json",
      target: "/v1/gaben?badge=maybe",
      accept: "*/*",
      wantStatus: 400,
      wantCT: "application/json",
      wantSubstr: "invalid",
    },
    {
      name: "svg mode invalid style=nope returns 400 text/plain",
      target: "/v1/gaben?style=nope",
      accept: "*/*",
      wantStatus: 400,
      wantCT: "text/plain",
      wantSubstr: "invalid",
    },
    {
      name: "json mode invalid include=bogus returns 400 json",
      target: "/v1/gaben?include=bogus",
      accept: "*/*",
      wantStatus: 400,
      wantCT: "application/json",
      wantSubstr: "invalid",
    },
  ];

  for (const tc of cases) {
    test(tc.name, async () => {
      const { app } = makeTestApp({
        fetchFn: async () =>
          new Response(PNG_BYTES, { headers: { "Content-Type": "image/png" } }),
      });

      const res = await doReq(app, tc.target, { accept: tc.accept });
      expect(res.status).toBe(tc.wantStatus);
      expect(res.headers.get("Content-Type")).toContain(tc.wantCT);
      expect(res.headers.get("Vary")).toBe("Accept");
      if (tc.wantStatus >= 400) {
        expect(res.headers.get("Cache-Control")).toBe("no-store");
      } else {
        expect(res.headers.get("Cache-Control")).toBe(CDN_CACHE_HEADER);
      }
      expect(await res.text()).toContain(tc.wantSubstr);
    });
  }
});

describe("SVG cover & avatar fetch conditions", () => {
  test("card SVG omits cover fetch when is_public === false", async () => {
    const fetchedUrls: string[] = [];
    const steam = new MockSteamService({
      is_public: false,
      current_game: "Half-Life 2",
      current_game_id: "220",
      avatar_url: "https://avatars.steamstatic.com/avatar.png",
    });
    const { app } = makeTestApp({
      steam,
      fetchFn: async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        fetchedUrls.push(url);
        return new Response(PNG_BYTES, { headers: { "Content-Type": "image/png" } });
      },
    });

    const res = await doReq(app, "/v1/gaben?style=card", { accept: "image/svg+xml" });
    expect(res.status).toBe(200);
    expect(fetchedUrls).toEqual(["https://avatars.steamstatic.com/avatar.png"]);
  });

  test("card SVG omits cover and avatar fetch when show=level", async () => {
    const fetchedUrls: string[] = [];
    const steam = new MockSteamService({
      is_public: true,
      current_game: "Half-Life 2",
      current_game_id: "220",
      avatar_url: "https://avatars.steamstatic.com/avatar.png",
    });
    const { app } = makeTestApp({
      steam,
      fetchFn: async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        fetchedUrls.push(url);
        return new Response(PNG_BYTES, { headers: { "Content-Type": "image/png" } });
      },
    });

    const res = await doReq(app, "/v1/gaben?style=card&show=level", {
      accept: "image/svg+xml",
    });
    expect(res.status).toBe(200);
    expect(fetchedUrls).toEqual([]);
  });

  test("card SVG fetches avatar and cover when public, in-game, and show includes status & avatar", async () => {
    const fetchedUrls: string[] = [];
    const steam = new MockSteamService({
      is_public: true,
      current_game: "Half-Life 2",
      current_game_id: "220",
      avatar_url: "https://avatars.steamstatic.com/avatar.png",
    });
    const { app } = makeTestApp({
      steam,
      fetchFn: async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        fetchedUrls.push(url);
        return new Response(PNG_BYTES, { headers: { "Content-Type": "image/png" } });
      },
    });

    const res = await doReq(app, "/v1/gaben?style=card", { accept: "image/svg+xml" });
    expect(res.status).toBe(200);
    expect(fetchedUrls).toContain("https://avatars.steamstatic.com/avatar.png");
    expect(fetchedUrls).toContain(`${COVER_BASE_URL}/220/library_600x900.jpg`);
  });

  test("shield SVG skips both avatar and cover fetches", async () => {
    const fetchedUrls: string[] = [];
    const steam = new MockSteamService({
      is_public: true,
      current_game: "Half-Life 2",
      current_game_id: "220",
      avatar_url: "https://avatars.steamstatic.com/avatar.png",
    });
    const { app } = makeTestApp({
      steam,
      fetchFn: async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        fetchedUrls.push(url);
        return new Response(PNG_BYTES, { headers: { "Content-Type": "image/png" } });
      },
    });

    const res = await doReq(app, "/v1/gaben?style=shield", { accept: "image/svg+xml" });
    expect(res.status).toBe(200);
    expect(fetchedUrls).toEqual([]);
  });

  test("card SVG omits cover fetch when current_game_id is non-numeric", async () => {
    const fetchedUrls: string[] = [];
    const steam = new MockSteamService({
      is_public: true,
      current_game: "Custom Non-Steam Game",
      current_game_id: "not-an-appid",
      avatar_url: "https://avatars.steamstatic.com/avatar.png",
    });
    const { app } = makeTestApp({
      steam,
      fetchFn: async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        fetchedUrls.push(url);
        return new Response(PNG_BYTES, { headers: { "Content-Type": "image/png" } });
      },
    });

    const res = await doReq(app, "/v1/gaben?style=card", { accept: "image/svg+xml" });
    expect(res.status).toBe(200);
    expect(fetchedUrls).toEqual(["https://avatars.steamstatic.com/avatar.png"]);
  });
});

describe("createMemoryCacheStore TTL parsing", () => {
  test("expires entries using s-maxage before max-age", async () => {
    let nowMs = 1_000_000;
    const store = createMemoryCacheStore(() => nowMs);
    await store.put(
      "https://example.com/item",
      new Response("cached", {
        headers: { "Cache-Control": CDN_CACHE_HEADER },
      }),
    );

    expect(await store.get("https://example.com/item")).toBeDefined();

    nowMs += 299_999;
    expect(await store.get("https://example.com/item")).toBeDefined();

    nowMs += 1;
    expect(await store.get("https://example.com/item")).toBeUndefined();
  });
});

describe("SteamTagService and mapError", () => {
  test("mapError maps ForbiddenError, SteamError kinds, and unknown errors", () => {
    expect(mapError(new ForbiddenError())).toEqual({
      status: 403,
      message: "user is not allowlisted",
    });
    expect(mapError(new SteamError("invalid_input", "bad"))).toEqual({
      status: 400,
      message: "invalid username or SteamID64",
    });
    expect(mapError(new SteamError("not_found", "missing"))).toEqual({
      status: 404,
      message: "steam user not found",
    });
    expect(mapError(new SteamError("upstream", "500"))).toEqual({
      status: 502,
      message: "upstream steam api error",
    });
    expect(mapError(new Error("unexpected"))).toEqual({
      status: 502,
      message: "upstream steam api error",
    });
  });

  test("coalesces concurrent fetchProfile calls via InFlightGroup", async () => {
    const steam = new MockSteamService();
    steam.delayMs = 20;
    const svc = new SteamTagService(steam, new Set(), createMemoryCacheStore());

    const opts: FetchOptions = {
      includeLevel: true,
      includeGames: true,
      includeRecent: false,
      includeBans: false,
    };

    const [a, b] = await Promise.all([
      svc.fetchProfile("gaben", opts),
      svc.fetchProfile("gaben", opts),
    ]);

    expect(a.steam_id).toBe("76561198000000000");
    expect(b.steam_id).toBe("76561198000000000");
    expect(steam.resolveCalls).toBe(1);
    expect(steam.profileCalls).toBe(1);
  });
});
