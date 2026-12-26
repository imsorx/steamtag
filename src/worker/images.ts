import { isSafeImageDataUri } from "../shared/escape";
import type { CacheStore, InFlightGroup } from "./cache";
import type { FetchFn } from "./steam";

export const MAX_AVATAR_BYTES = 512 * 1024;
export const MAX_COVER_BYTES = 1024 * 1024;
export const AVATAR_CACHE_TTL_S = 3600;
export const COVER_CACHE_TTL_S = 21600;
export const COVER_BASE_URL =
  "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps";

const IMAGE_FETCH_TIMEOUT_MS = 2000;
const BASE64_CHUNK_SIZE = 0x8000;
const INTERNAL_IMAGE_CACHE_PREFIX = "https://steamtag-internal.local/__cache/image?url=";

const ALLOWED_RASTER_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/avif",
]);

export function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK_SIZE) {
    const chunk = bytes.subarray(i, i + BASE64_CHUNK_SIZE);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function matchesAscii(bytes: Uint8Array, offset: number, text: string): boolean {
  if (bytes.length < offset + text.length) {
    return false;
  }
  for (let i = 0; i < text.length; i++) {
    if (bytes[offset + i] !== text.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

function detectRasterMime(bytes: Uint8Array): string | undefined {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (matchesAscii(bytes, 0, "GIF87a") || matchesAscii(bytes, 0, "GIF89a")) {
    return "image/gif";
  }
  if (bytes.length >= 12 && matchesAscii(bytes, 0, "RIFF") && matchesAscii(bytes, 8, "WEBP")) {
    return "image/webp";
  }
  if (
    bytes.length >= 12 &&
    matchesAscii(bytes, 4, "ftyp") &&
    (matchesAscii(bytes, 8, "avif") || matchesAscii(bytes, 8, "avis"))
  ) {
    return "image/avif";
  }
  return undefined;
}

async function readBodyWithLimit(resp: Response, maxBytes: number): Promise<Uint8Array | undefined> {
  if (!resp.body) {
    return undefined;
  }
  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value || value.byteLength === 0) {
        continue;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return undefined;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (total === 0) {
    return undefined;
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function resolveRasterMime(contentTypeHeader: string | null, bytes: Uint8Array): string | undefined {
  const headerMime = (contentTypeHeader ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (ALLOWED_RASTER_MIMES.has(headerMime)) {
    return headerMime;
  }
  // Reject image/* headers (including SVG or injected header values) that failed the allowlist.
  if (headerMime.startsWith("image/")) {
    return undefined;
  }
  const detected = detectRasterMime(bytes);
  return detected && ALLOWED_RASTER_MIMES.has(detected) ? detected : undefined;
}

export async function fetchImageDataUri(
  url: string,
  maxBytes: number,
  ttlSeconds: number,
  deps: { cache: CacheStore; inflight: InFlightGroup; fetchFn?: FetchFn },
): Promise<string | undefined> {
  if (!url) {
    return undefined;
  }

  const cacheKey = `${INTERNAL_IMAGE_CACHE_PREFIX}${encodeURIComponent(url)}`;
  const cached = await deps.cache.get(cacheKey);
  if (cached) {
    const cachedUri = await cached.text().catch(() => "");
    if (isSafeImageDataUri(cachedUri)) {
      return cachedUri;
    }
  }

  return deps.inflight.do(cacheKey, async () => {
    const rechecked = await deps.cache.get(cacheKey);
    if (rechecked) {
      const cachedUri = await rechecked.text().catch(() => "");
      if (isSafeImageDataUri(cachedUri)) {
        return cachedUri;
      }
    }

    try {
      const fetchFn = deps.fetchFn ?? ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => fetch(input, init));
      const resp = await fetchFn(url, {
        signal: AbortSignal.timeout(IMAGE_FETCH_TIMEOUT_MS),
      });
      if (!resp.ok) {
        return undefined;
      }

      const contentLength = resp.headers.get("Content-Length");
      if (contentLength !== null) {
        const declared = Number(contentLength);
        if (Number.isFinite(declared) && declared > maxBytes) {
          await resp.body?.cancel().catch(() => {});
          return undefined;
        }
      }

      const bytes = await readBodyWithLimit(resp, maxBytes);
      if (!bytes) {
        return undefined;
      }

      const mimeType = resolveRasterMime(resp.headers.get("Content-Type"), bytes);
      if (!mimeType) {
        return undefined;
      }

      const dataUri = `data:${mimeType};base64,${uint8ToBase64(bytes)}`;
      if (!isSafeImageDataUri(dataUri)) {
        return undefined;
      }

      await deps.cache.put(
        cacheKey,
        new Response(dataUri, {
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": `public, max-age=${ttlSeconds}`,
          },
        }),
      );
      return dataUri;
    } catch {
      return undefined;
    }
  });
}
