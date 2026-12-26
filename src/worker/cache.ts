export interface CacheStore {
  get(key: string): Promise<Response | undefined>;
  put(key: string, res: Response): Promise<void>;
}

function getDefaultCache(): Cache | undefined {
  try {
    return (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
  } catch {
    return undefined;
  }
}

/**
 * Wraps Cloudflare Workers' `caches.default` and degrades cleanly to a no-op
 * store when running outside Workers or if the Cache API throws.
 */
export function createCloudflareCacheStore(): CacheStore {
  return {
    async get(key: string): Promise<Response | undefined> {
      const cache = getDefaultCache();
      if (!cache) {
        return undefined;
      }
      try {
        const match = await cache.match(key);
        return match ?? undefined;
      } catch {
        return undefined;
      }
    },
    async put(key: string, res: Response): Promise<void> {
      const cache = getDefaultCache();
      if (!cache) {
        return;
      }
      try {
        await cache.put(key, res.clone());
      } catch {
        // Degrade cleanly when Cache API is unavailable or rejects.
      }
    },
  };
}

interface MemoryCacheEntry {
  res: Response;
  expiresAt?: number;
}

function parseMaxAgeMs(cacheControl: string | null): number | undefined {
  if (!cacheControl) {
    return undefined;
  }
  const match =
    /(?:^|,)\s*s-maxage=(\d+)\b/i.exec(cacheControl) ??
    /(?:^|,)\s*max-age=(\d+)\b/i.exec(cacheControl);
  if (!match?.[1]) {
    return undefined;
  }
  const seconds = Number(match[1]);
  return Number.isFinite(seconds) ? seconds * 1000 : undefined;
}

/**
 * In-memory CacheStore implementation for unit tests and non-Worker runtimes.
 */
export function createMemoryCacheStore(now: () => number = Date.now): CacheStore {
  const store = new Map<string, MemoryCacheEntry>();

  return {
    async get(key: string): Promise<Response | undefined> {
      const entry = store.get(key);
      if (!entry) {
        return undefined;
      }
      if (entry.expiresAt !== undefined && now() >= entry.expiresAt) {
        store.delete(key);
        return undefined;
      }
      return entry.res.clone();
    },
    async put(key: string, res: Response): Promise<void> {
      const maxAgeMs = parseMaxAgeMs(res.headers.get("Cache-Control"));
      const expiresAt = maxAgeMs !== undefined ? now() + maxAgeMs : undefined;
      store.set(key, { res: res.clone(), expiresAt });
    },
  };
}

/**
 * Coalesces concurrent async operations sharing the same key so only one
 * upstream fetch runs per key at a time.
 */
export class InFlightGroup {
  private readonly inflight = new Map<string, Promise<unknown>>();

  do<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key);
    if (existing) {
      return existing as Promise<T>;
    }

    const promise = Promise.resolve()
      .then(fn)
      .finally(() => {
        if (this.inflight.get(key) === promise) {
          this.inflight.delete(key);
        }
      });

    this.inflight.set(key, promise);
    return promise;
  }
}
