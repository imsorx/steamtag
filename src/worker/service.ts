import { isSteamId64 } from "../shared/options";
import type { FetchOptions, UserProfile } from "../shared/types";
import { type CacheStore, InFlightGroup } from "./cache";
import { SteamError } from "./steam";

export const CDN_CACHE_HEADER = "public, s-maxage=300, stale-while-revalidate=60";

const VANITY_CACHE_TTL_S = 86400;
const PROFILE_CACHE_TTL_S = 45;
const INTERNAL_VANITY_CACHE_PREFIX = "https://steamtag-internal.local/__cache/vanity/";
const INTERNAL_PROFILE_CACHE_PREFIX = "https://steamtag-internal.local/__cache/profile/";

export interface SteamService {
  resolveSteamId(username: string): Promise<string>;
  getUserProfile(username: string, opts: FetchOptions): Promise<UserProfile>;
}

export class ForbiddenError extends Error {
  constructor(message = "user not in allowed list") {
    super(message);
    this.name = "ForbiddenError";
  }
}

/**
 * Maps domain and upstream errors to HTTP status codes and client-safe messages.
 */
export function mapError(err: unknown): { status: number; message: string } {
  if (err instanceof ForbiddenError) {
    return { status: 403, message: "user is not allowlisted" };
  }
  if (err instanceof SteamError) {
    switch (err.kind) {
      case "invalid_input":
        return { status: 400, message: "invalid username or SteamID64" };
      case "not_found":
        return { status: 404, message: "steam user not found" };
      case "upstream":
        console.error("upstream error:", err.message);
        return { status: 502, message: "upstream steam api error" };
    }
  }
  console.error("upstream error:", err);
  return { status: 502, message: "upstream steam api error" };
}

/**
 * Coordinates vanity resolution, allowlist enforcement, request coalescing,
 * and Steam profile caching.
 */
export class SteamTagService {
  private readonly vanityGroup = new InFlightGroup();
  private readonly profileGroup = new InFlightGroup();

  constructor(
    private readonly steam: SteamService,
    private readonly allowedUsers: Set<string>,
    private readonly cache: CacheStore,
  ) {}

  private isAllowed(username: string, steamId: string): boolean {
    if (this.allowedUsers.size === 0) {
      return true;
    }
    if (this.allowedUsers.has(username.trim().toLowerCase())) {
      return true;
    }
    if (steamId !== "" && this.allowedUsers.has(steamId.toLowerCase())) {
      return true;
    }
    return false;
  }

  private async readCachedVanity(cacheKey: string): Promise<string | undefined> {
    const cached = await this.cache.get(cacheKey);
    if (!cached) {
      return undefined;
    }
    const text = (await cached.text().catch(() => "")).trim();
    return text !== "" ? text : undefined;
  }

  private async readCachedProfile(cacheKey: string, username: string): Promise<UserProfile | undefined> {
    const cached = await this.cache.get(cacheKey);
    if (!cached) {
      return undefined;
    }
    try {
      const profile = (await cached.json()) as UserProfile;
      return { ...profile, username };
    } catch {
      return undefined;
    }
  }

  async fetchProfile(username: string, opts: FetchOptions): Promise<UserProfile> {
    const clean = username.trim();
    if (clean === "") {
      throw new SteamError("invalid_input", "empty username");
    }

    let steamId = clean;
    if (!isSteamId64(clean)) {
      const vanityKey = clean.toLowerCase();
      const vanityCacheKey = `${INTERNAL_VANITY_CACHE_PREFIX}${encodeURIComponent(vanityKey)}`;
      const cachedId = await this.readCachedVanity(vanityCacheKey);
      if (cachedId) {
        steamId = cachedId;
      } else {
        if (!this.isAllowed(clean, "")) {
          throw new ForbiddenError();
        }
        steamId = await this.vanityGroup.do(vanityCacheKey, async () => {
          const rechecked = await this.readCachedVanity(vanityCacheKey);
          if (rechecked) {
            return rechecked;
          }
          const resolved = await this.steam.resolveSteamId(clean);
          await this.cache.put(
            vanityCacheKey,
            new Response(resolved, {
              headers: {
                "Content-Type": "text/plain; charset=utf-8",
                "Cache-Control": `public, max-age=${VANITY_CACHE_TTL_S}`,
              },
            }),
          );
          return resolved;
        });
      }
    }

    if (!this.isAllowed(clean, steamId)) {
      throw new ForbiddenError();
    }

    const profileCacheKey = `${INTERNAL_PROFILE_CACHE_PREFIX}${encodeURIComponent(steamId)}?l=${opts.includeLevel ? 1 : 0}&g=${opts.includeGames ? 1 : 0}&r=${opts.includeRecent ? 1 : 0}&b=${opts.includeBans ? 1 : 0}`;
    const cachedProfile = await this.readCachedProfile(profileCacheKey, clean);
    if (cachedProfile) {
      return cachedProfile;
    }

    const profile = await this.profileGroup.do(profileCacheKey, async () => {
      const rechecked = await this.readCachedProfile(profileCacheKey, clean);
      if (rechecked) {
        return rechecked;
      }
      const fetched = await this.steam.getUserProfile(steamId, opts);
      await this.cache.put(
        profileCacheKey,
        new Response(JSON.stringify(fetched), {
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": `public, max-age=${PROFILE_CACHE_TTL_S}`,
          },
        }),
      );
      return fetched;
    });

    return { ...profile, username: clean };
  }
}
