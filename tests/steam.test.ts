import { afterEach, describe, expect, test } from "bun:test";
import {
  createCloudflareCacheStore,
  createMemoryCacheStore,
  InFlightGroup,
} from "../src/worker/cache";
import { loadConfig } from "../src/worker/config";
import {
  AVATAR_CACHE_TTL_S,
  COVER_BASE_URL,
  COVER_CACHE_TTL_S,
  fetchImageDataUri,
  MAX_AVATAR_BYTES,
  MAX_COVER_BYTES,
  uint8ToBase64,
} from "../src/worker/images";
import { type FetchFn, SteamClient, SteamError } from "../src/worker/steam";

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

describe("loadConfig", () => {
  test("returns null when STEAM_API_KEY is missing or blank", () => {
    expect(loadConfig({})).toBeNull();
    expect(loadConfig({ STEAM_API_KEY: "   " })).toBeNull();
  });

  test("trims apiKey and parses ALLOWED_USERS into lowercased Set", () => {
    const cfg = loadConfig({
      STEAM_API_KEY: "  my-key  ",
      ALLOWED_USERS: " GabeN , , 76561198000000000 , ",
    });
    expect(cfg).not.toBeNull();
    expect(cfg!.steamApiKey).toBe("my-key");
    expect(cfg!.allowedUsers).toEqual(new Set(["gaben", "76561198000000000"]));
  });

  test("returns empty Set when ALLOWED_USERS is unset or blank", () => {
    const cfg = loadConfig({ STEAM_API_KEY: "my-key", ALLOWED_USERS: "  ,  " });
    expect(cfg).not.toBeNull();
    expect(cfg!.allowedUsers.size).toBe(0);
  });
});

describe("SteamClient", () => {
  test("resolves vanity and fetches all includes with exact rounding & UTC timestamps", async () => {
    const fixedTime = new Date("2026-12-12T06:40:00.000Z");
    const fetchMock: FetchFn = async (input) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      switch (url.pathname) {
        case "/ISteamUser/ResolveVanityURL/v1/":
          expect(url.searchParams.get("vanityurl")).toBe("gaben");
          return Response.json({
            response: { steamid: "76561198000000000", success: 1 },
          });
        case "/ISteamUser/GetPlayerSummaries/v2/":
          return Response.json({
            response: {
              players: [
                {
                  steamid: "76561198000000000",
                  communityvisibilitystate: 3,
                  personaname: "Gabe",
                  profileurl: "https://steamcommunity.com/id/gaben/",
                  avatarfull: "https://avatars.steamstatic.com/full.jpg",
                  personastate: 1,
                  loccountrycode: "US",
                  gameid: "730",
                  gameextrainfo: "Counter-Strike 2",
                  lastlogoff: 1700000000,
                },
              ],
            },
          });
        case "/IPlayerService/GetSteamLevel/v1/":
          return Response.json({ response: { player_level: 42 } });
        case "/IPlayerService/GetOwnedGames/v1/":
          return Response.json({
            response: {
              game_count: 2,
              games: [
                { appid: 730, name: "Counter-Strike 2", playtime_forever: 600 },
                { appid: 440, name: "Team Fortress 2", playtime_forever: 95 },
              ],
            },
          });
        case "/IPlayerService/GetRecentlyPlayedGames/v1/":
          return Response.json({
            response: {
              total_count: 1,
              games: [{ appid: 730, name: "Counter-Strike 2", playtime_2weeks: 744 }],
            },
          });
        case "/ISteamUser/GetPlayerBans/v1/":
          return Response.json({
            players: [
              {
                SteamId: "76561198000000000",
                CommunityBanned: false,
                VACBanned: false,
                NumberOfVACBans: 0,
                DaysSinceLastBan: 0,
                NumberOfGameBans: 0,
              },
            ],
          });
        default:
          throw new Error(`unexpected path: ${url.pathname}`);
      }
    };

    const client = new SteamClient({
      apiKey: "test-key",
      fetchFn: fetchMock,
      now: () => fixedTime,
    });

    const profile = await client.getUserProfile("gaben", {
      includeLevel: true,
      includeGames: true,
      includeRecent: true,
      includeBans: true,
    });

    expect(profile.steam_id).toBe("76561198000000000");
    expect(profile.display_name).toBe("Gabe");
    expect(profile.status).toBe("online");
    expect(profile.status_code).toBe(1);
    expect(profile.current_game).toBe("Counter-Strike 2");
    expect(profile.current_game_id).toBe("730");
    expect(profile.level).toBe(42);
    expect(profile.games_count).toBe(2);
    expect(profile.total_playtime_hours).toBe(11.6);
    expect(profile.recent_games).toEqual([
      { app_id: 730, name: "Counter-Strike 2", playtime_2weeks_hours: 12.4 },
    ]);
    expect(profile.bans).toEqual({
      community_banned: false,
      vac_banned: false,
      number_of_vac_bans: 0,
      number_of_game_bans: 0,
      days_since_last_ban: 0,
    });
    expect(profile.is_public).toBe(true);
    expect(profile.last_logoff).toBe(new Date(1700000000 * 1000).toISOString());
    expect(profile.fetched_at).toBe(fixedTime.toISOString());
  });

  test("direct SteamID64 skips ResolveVanityURL and private profile falls back to small avatar & undefined level", async () => {
    let vanityCalls = 0;
    const fetchMock: FetchFn = async (input) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      switch (url.pathname) {
        case "/ISteamUser/ResolveVanityURL/v1/":
          vanityCalls++;
          return new Response("error", { status: 500 });
        case "/ISteamUser/GetPlayerSummaries/v2/":
          return Response.json({
            response: {
              players: [
                {
                  steamid: "76561198000000001",
                  communityvisibilitystate: 1,
                  personaname: "PrivateUser",
                  profileurl: "https://steamcommunity.com/profiles/76561198000000001/",
                  avatar: "https://avatars.steamstatic.com/small.jpg",
                  personastate: 0,
                },
              ],
            },
          });
        case "/IPlayerService/GetSteamLevel/v1/":
          return Response.json({ response: {} });
        default:
          throw new Error(`unexpected path: ${url.pathname}`);
      }
    };

    const client = new SteamClient({ apiKey: "test-key", fetchFn: fetchMock });
    const profile = await client.getUserProfile("76561198000000001", {
      includeLevel: true,
      includeGames: false,
      includeRecent: false,
      includeBans: false,
    });

    expect(vanityCalls).toBe(0);
    expect(profile.is_public).toBe(false);
    expect(profile.avatar_url).toBe("https://avatars.steamstatic.com/small.jpg");
    expect(profile.level).toBeUndefined();
  });

  test("best-effort endpoints degrade gracefully on upstream 500s", async () => {
    const fetchMock: FetchFn = async (input) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.pathname === "/ISteamUser/GetPlayerSummaries/v2/") {
        return Response.json({
          response: {
            players: [
              {
                steamid: "76561198000000002",
                communityvisibilitystate: 3,
                personaname: "Resilient",
                personastate: 3,
              },
            ],
          },
        });
      }
      return new Response("upstream error", { status: 500 });
    };

    const client = new SteamClient({ apiKey: "test-key", fetchFn: fetchMock });
    const profile = await client.getUserProfile("76561198000000002", {
      includeLevel: true,
      includeGames: true,
      includeRecent: true,
      includeBans: true,
    });

    expect(profile.status).toBe("away");
    expect(profile.level).toBeUndefined();
    expect(profile.games_count).toBeUndefined();
    expect(profile.recent_games).toBeUndefined();
    expect(profile.bans).toBeUndefined();
  });

  test("maps invalid_input, not_found, and upstream errors", async () => {
    const fetchMock: FetchFn = async (input) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      switch (url.pathname) {
        case "/ISteamUser/ResolveVanityURL/v1/":
          return Response.json({ response: { success: 42, message: "No match" } });
        case "/ISteamUser/GetPlayerSummaries/v2/":
          return new Response("bad gateway", { status: 502 });
        default:
          return new Response("{}", { status: 200 });
      }
    };

    const client = new SteamClient({ apiKey: "test-key", fetchFn: fetchMock });

    await expect(
      client.getUserProfile("bad!user", {
        includeLevel: false,
        includeGames: false,
        includeRecent: false,
        includeBans: false,
      }),
    ).rejects.toMatchObject({ name: "SteamError", kind: "invalid_input" });

    await expect(
      client.getUserProfile("nonexistent_user", {
        includeLevel: false,
        includeGames: false,
        includeRecent: false,
        includeBans: false,
      }),
    ).rejects.toMatchObject({ name: "SteamError", kind: "not_found" });

    await expect(
      client.getUserProfile("76561198000000003", {
        includeLevel: false,
        includeGames: false,
        includeRecent: false,
        includeBans: false,
      }),
    ).rejects.toMatchObject({ name: "SteamError", kind: "upstream" });
  });

  test("redacts STEAM_API_KEY in network rejection and non-2xx body errors", async () => {
    const secretKey = "SUPER_SECRET_STEAM_KEY_12345";

    const rejectingFetch: FetchFn = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      throw new Error(`connect failed for ${url}`);
    };
    const client1 = new SteamClient({ apiKey: secretKey, fetchFn: rejectingFetch });
    let err1: unknown;
    try {
      await client1.getUserProfile("gaben", {
        includeLevel: false,
        includeGames: false,
        includeRecent: false,
        includeBans: false,
      });
    } catch (e) {
      err1 = e;
    }
    expect(err1).toBeInstanceOf(SteamError);
    expect((err1 as SteamError).kind).toBe("upstream");
    expect((err1 as SteamError).message).not.toContain(secretKey);
    expect((err1 as SteamError).message).toContain("[REDACTED]");

    const bodyLeakFetch: FetchFn = async () =>
      new Response(`invalid request for key=${secretKey}`, { status: 403 });
    const client2 = new SteamClient({ apiKey: secretKey, fetchFn: bodyLeakFetch });
    let err2: unknown;
    try {
      await client2.getUserProfile("76561198000000000", {
        includeLevel: false,
        includeGames: false,
        includeRecent: false,
        includeBans: false,
      });
    } catch (e) {
      err2 = e;
    }
    expect(err2).toBeInstanceOf(SteamError);
    expect((err2 as SteamError).kind).toBe("upstream");
    expect((err2 as SteamError).message).not.toContain(secretKey);
    expect((err2 as SteamError).message).toContain("[REDACTED]");
  });

  test("invokes default fetch unbound from SteamClient (prevents Workers Illegal invocation)", async () => {
    const originalFetch = globalThis.fetch;
    let receivedThis: unknown = "unset";
    globalThis.fetch = function (this: unknown) {
      receivedThis = this;
      return Promise.resolve(
        new Response(JSON.stringify({ response: { success: 1, steamid: "76561198000000000" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    } as unknown as typeof fetch;

    try {
      const client = new SteamClient({ apiKey: "test-key" });
      const steamId = await client.resolveSteamId("gaben");
      expect(steamId).toBe("76561198000000000");
      expect(receivedThis).not.toBe(client);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("fetchImageDataUri & uint8ToBase64", () => {
  test("constants match Go parity", () => {
    expect(MAX_AVATAR_BYTES).toBe(512 * 1024);
    expect(MAX_COVER_BYTES).toBe(1024 * 1024);
    expect(AVATAR_CACHE_TTL_S).toBe(3600);
    expect(COVER_CACHE_TTL_S).toBe(21600);
    expect(COVER_BASE_URL).toBe(
      "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps",
    );
  });

  test("rejects SVG, injected Content-Type, and oversized bodies (>512KB, never cached)", async () => {
    const oversized = new Uint8Array(MAX_AVATAR_BYTES + 16);
    oversized.set(PNG_BYTES, 0);

    const cache = createMemoryCacheStore();
    const inflight = new InFlightGroup();
    const fetchMock: FetchFn = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/svg")) {
        return new Response('<svg xmlns="http://www.w3.org/2000/svg"></svg>', {
          headers: { "Content-Type": "image/svg+xml" },
        });
      }
      if (url.endsWith("/injected")) {
        return new Response(PNG_BYTES, {
          headers: { "Content-Type": 'image/png" onload="alert(1)' },
        });
      }
      if (url.endsWith("/oversized")) {
        return new Response(oversized, {
          headers: { "Content-Type": "image/png" },
        });
      }
      return new Response("not found", { status: 404 });
    };

    expect(
      await fetchImageDataUri("https://cdn.example/svg", MAX_AVATAR_BYTES, AVATAR_CACHE_TTL_S, {
        cache,
        inflight,
        fetchFn: fetchMock,
      }),
    ).toBeUndefined();

    expect(
      await fetchImageDataUri("https://cdn.example/injected", MAX_AVATAR_BYTES, AVATAR_CACHE_TTL_S, {
        cache,
        inflight,
        fetchFn: fetchMock,
      }),
    ).toBeUndefined();

    expect(
      await fetchImageDataUri("https://cdn.example/oversized", MAX_AVATAR_BYTES, AVATAR_CACHE_TTL_S, {
        cache,
        inflight,
        fetchFn: fetchMock,
      }),
    ).toBeUndefined();

    expect(
      await cache.get(
        `https://steamtag-internal.local/__cache/image?url=${encodeURIComponent("https://cdn.example/oversized")}`,
      ),
    ).toBeUndefined();
  });

  test("encodes valid PNG bytes to base64 data URI and caches on second call", async () => {
    let fetchCalls = 0;
    const cache = createMemoryCacheStore();
    const inflight = new InFlightGroup();
    const fetchMock: FetchFn = async () => {
      fetchCalls++;
      return new Response(PNG_BYTES, { headers: { "Content-Type": "image/png" } });
    };

    const first = await fetchImageDataUri(
      "https://cdn.example/avatar.png",
      MAX_AVATAR_BYTES,
      AVATAR_CACHE_TTL_S,
      { cache, inflight, fetchFn: fetchMock },
    );
    const second = await fetchImageDataUri(
      "https://cdn.example/avatar.png",
      MAX_AVATAR_BYTES,
      AVATAR_CACHE_TTL_S,
      { cache, inflight, fetchFn: fetchMock },
    );

    expect(first).toBe(`data:image/png;base64,${uint8ToBase64(PNG_BYTES)}`);
    expect(second).toBe(first);
    expect(fetchCalls).toBe(1);
  });

  test("sniffs raster magic bytes when Content-Type is generic octet-stream and handles large chunks", async () => {
    const cache = createMemoryCacheStore();
    const inflight = new InFlightGroup();
    const largeJpeg = new Uint8Array(100_000);
    largeJpeg.set(JPEG_BYTES, 0);

    const fetchMock: FetchFn = async () =>
      new Response(largeJpeg, { headers: { "Content-Type": "application/octet-stream" } });

    const uri = await fetchImageDataUri(
      "https://cdn.example/cover.jpg",
      MAX_COVER_BYTES,
      COVER_CACHE_TTL_S,
      { cache, inflight, fetchFn: fetchMock },
    );
    expect(uri).toStartWith("data:image/jpeg;base64,");
    expect(uri).toBe(`data:image/jpeg;base64,${uint8ToBase64(largeJpeg)}`);
  });

  test("deduplicates concurrent image fetches via InFlightGroup", async () => {
    let fetchCalls = 0;
    const cache = createMemoryCacheStore();
    const inflight = new InFlightGroup();
    const fetchMock: FetchFn = async () => {
      fetchCalls++;
      await Bun.sleep(10);
      return new Response(PNG_BYTES, { headers: { "Content-Type": "image/png" } });
    };

    const [a, b] = await Promise.all([
      fetchImageDataUri("https://cdn.example/same.png", MAX_AVATAR_BYTES, AVATAR_CACHE_TTL_S, {
        cache,
        inflight,
        fetchFn: fetchMock,
      }),
      fetchImageDataUri("https://cdn.example/same.png", MAX_AVATAR_BYTES, AVATAR_CACHE_TTL_S, {
        cache,
        inflight,
        fetchFn: fetchMock,
      }),
    ]);

    expect(a).toBe(b);
    expect(fetchCalls).toBe(1);
  });
});

describe("createCloudflareCacheStore", () => {
  const originalCachesDescriptor = Object.getOwnPropertyDescriptor(globalThis, "caches");

  afterEach(() => {
    if (originalCachesDescriptor) {
      Object.defineProperty(globalThis, "caches", originalCachesDescriptor);
    } else {
      delete (globalThis as Record<string, unknown>).caches;
    }
  });

  test("degrades cleanly when globalThis.caches is undefined", async () => {
    Object.defineProperty(globalThis, "caches", {
      value: undefined,
      configurable: true,
      writable: true,
    });

    const store = createCloudflareCacheStore();
    expect(await store.get("https://steamtag-internal.local/__cache/test")).toBeUndefined();
    await expect(
      store.put("https://steamtag-internal.local/__cache/test", new Response("ok")),
    ).resolves.toBeUndefined();
  });

  test("degrades cleanly when caches.default getter or methods throw", async () => {
    Object.defineProperty(globalThis, "caches", {
      value: {
        default: {
          match: async () => {
            throw new Error("cache match failure");
          },
          put: async () => {
            throw new Error("cache put failure");
          },
        },
      },
      configurable: true,
      writable: true,
    });

    const store = createCloudflareCacheStore();
    expect(await store.get("https://steamtag-internal.local/__cache/test")).toBeUndefined();
    await expect(
      store.put("https://steamtag-internal.local/__cache/test", new Response("ok")),
    ).resolves.toBeUndefined();

    Object.defineProperty(globalThis, "caches", {
      get() {
        throw new Error("caches getter blocked");
      },
      configurable: true,
    });
    expect(await store.get("https://steamtag-internal.local/__cache/test")).toBeUndefined();
    await expect(
      store.put("https://steamtag-internal.local/__cache/test", new Response("ok")),
    ).resolves.toBeUndefined();
  });
});
