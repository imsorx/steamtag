import { buildBadgeQuery } from "../../../src/shared/options";
import type { BadgeOptions, BadgeStyle, ShowField } from "../../../src/shared/types";

export const FIELD_SUPPORT: Record<BadgeStyle, ReadonlySet<ShowField>> = {
  card: new Set<ShowField>(["status", "level", "games", "recent", "avatar"]),
  shield: new Set<ShowField>(["status", "level"]),
  minimal: new Set<ShowField>(["status", "avatar"]),
};

export function activeShowCount(
  style: BadgeStyle,
  show: ReadonlySet<ShowField>,
): number {
  const supported = FIELD_SUPPORT[style];
  let count = 0;
  for (const field of show) {
    if (supported.has(field)) {
      count += 1;
    }
  }
  return count;
}

export function toggleShowField(
  style: BadgeStyle,
  show: ReadonlySet<ShowField>,
  field: ShowField,
): { next: Set<ShowField>; blockedLast: boolean } {
  const next = new Set(show);
  if (!FIELD_SUPPORT[style].has(field)) {
    return { next, blockedLast: false };
  }
  if (next.has(field)) {
    if (activeShowCount(style, next) <= 1) {
      return { next, blockedLast: true };
    }
    next.delete(field);
    return { next, blockedLast: false };
  }
  next.add(field);
  return { next, blockedLast: false };
}

export interface CustomizerSnippets {
  markdown: string;
  html: string;
  curlSvg: string;
  curlJson: string;
  url: string;
}

const DEFAULT_ORIGIN = "https://steamtag.sorx.space";
const HEX_6_RE = /^[0-9a-fA-F]{6}$/;

/**
 * Normalizes a custom accent hex string by stripping an optional leading `#`.
 * Returns lowercase 6-digit hex or `undefined` if empty or invalid.
 */
export function parseCustomAccent(raw: string): string | undefined {
  const cleaned = raw.trim().replace(/^#/, "");
  if (!HEX_6_RE.test(cleaned)) {
    return undefined;
  }
  return cleaned.toLowerCase();
}

/**
 * Escapes characters that could break or inject into double-quoted HTML attributes.
 */
export function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeMarkdownAlt(value: string): string {
  return value.replace(/[[\]\\]/g, "\\$&");
}

/**
 * Extracts explicit integer width/height attributes from a rendered SVG string,
 * falling back to known intrinsic dimensions for each badge style.
 */
export function extractSvgDimensions(
  svg: string,
  style: BadgeStyle,
): { width: number | null; height: number } {
  const widthMatch = svg.match(/\bwidth="(\d+)"/);
  const heightMatch = svg.match(/\bheight="(\d+)"/);

  if (widthMatch?.[1] && heightMatch?.[1]) {
    const width = Number.parseInt(widthMatch[1], 10);
    const height = Number.parseInt(heightMatch[1], 10);
    if (Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0) {
      return { width, height };
    }
  }

  switch (style) {
    case "shield":
      return { width: null, height: 22 };
    case "minimal":
      return { width: 300, height: 52 };
    default:
      return { width: 460, height: 150 };
  }
}

/**
 * Encodes an SVG markup string as a safe UTF-8 data URI for `<img src>`.
 */
export function svgToDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Generates copy-ready Markdown, HTML, curl, and direct URL snippets for the customizer.
 */
export function buildSnippets(
  origin: string,
  username: string,
  opts: BadgeOptions,
): CustomizerSnippets {
  const cleanOrigin = (origin.trim() || DEFAULT_ORIGIN).replace(/\/+$/, "");
  const cleanUser = username.trim() || "gaben";
  const encodedUser = encodeURIComponent(cleanUser);

  const normalizedOpts: BadgeOptions = {
    ...opts,
    accent: parseCustomAccent(opts.accent) ?? "",
  };

  const badgeQuery = buildBadgeQuery(normalizedOpts, true);
  const acceptQuery = buildBadgeQuery(normalizedOpts, false);

  const baseEndpoint = `${cleanOrigin}/v1/${encodedUser}`;
  const url = `${baseEndpoint}?${badgeQuery}`;
  const acceptSvgUrl = acceptQuery ? `${baseEndpoint}?${acceptQuery}` : baseEndpoint;

  const altText = `${cleanUser} Steam profile badge`;
  const markdown = `![${escapeMarkdownAlt(altText)}](${url})`;
  const html = `<img src="${escapeHtmlAttr(url)}" alt="${escapeHtmlAttr(altText)}" />`;
  const curlSvg = `curl -H "Accept: image/svg+xml" "${acceptSvgUrl}"`;
  const curlJson = `curl -H "Accept: application/json" "${baseEndpoint}"`;

  return {
    markdown,
    html,
    curlSvg,
    curlJson,
    url,
  };
}
