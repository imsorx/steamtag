import type {
  BadgeBg,
  BadgeOptions,
  BadgeStyle,
  BadgeThemeName,
  FetchOptions,
  ResponseFormat,
  ShowField,
} from "./types";

const STEAM_ID64_RE = /^\d{17}$/;
const VANITY_RE = /^[a-zA-Z0-9_-]{2,64}$/;
const HEX_COLOR_RE = /^[0-9a-fA-F]{6}$/;
const Q_FLOAT_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

const VALID_STYLES = new Set<string>(["card", "shield", "minimal"]);
const VALID_THEMES = new Set<string>(["dark", "light", "steam"]);
const VALID_BGS = new Set<string>(["grid", "none"]);
const VALID_SHOW_FIELDS = new Set<string>(["status", "level", "games", "recent", "avatar"]);
const BADGE_PARAM_KEYS = ["style", "theme", "bg", "show", "accent", "label"] as const;

export function isSteamId64(s: string): boolean {
  return STEAM_ID64_RE.test(s);
}

export function isValidVanity(s: string): boolean {
  return VANITY_RE.test(s);
}

export function defaultShowFields(style: BadgeStyle): Set<ShowField> {
  switch (style) {
    case "shield":
      return new Set<ShowField>(["status", "level"]);
    case "minimal":
      return new Set<ShowField>(["status", "avatar"]);
    default:
      return new Set<ShowField>(["status", "level", "games", "recent", "avatar"]);
  }
}

export function parseBadgeOptions(params: URLSearchParams): BadgeOptions {
  const rawStyle = (params.get("style") ?? "").trim().toLowerCase() || "card";
  if (!VALID_STYLES.has(rawStyle)) {
    throw new Error(`invalid style "${rawStyle}"`);
  }
  const style = rawStyle as BadgeStyle;

  const rawTheme = (params.get("theme") ?? "").trim().toLowerCase() || "dark";
  if (!VALID_THEMES.has(rawTheme)) {
    throw new Error(`invalid theme "${rawTheme}"`);
  }
  const theme = rawTheme as BadgeThemeName;

  const accent = (params.get("accent") ?? "").trim();
  if (accent !== "" && !HEX_COLOR_RE.test(accent)) {
    throw new Error(`invalid accent hex "${accent}"`);
  }

  const label = (params.get("label") ?? "").trim() || "Steam";

  let show = defaultShowFields(style);
  const rawShow = (params.get("show") ?? "").trim();
  if (rawShow !== "") {
    show = new Set<ShowField>();
    for (const part of rawShow.split(",")) {
      const token = part.trim().toLowerCase();
      if (token === "") {
        continue;
      }
      if (!VALID_SHOW_FIELDS.has(token)) {
        throw new Error(`invalid show field "${token}"`);
      }
      show.add(token as ShowField);
    }
  }

  const rawBg = (params.get("bg") ?? "").trim().toLowerCase() || "grid";
  if (!VALID_BGS.has(rawBg)) {
    throw new Error(`invalid bg "${rawBg}"`);
  }
  const bg = rawBg as BadgeBg;

  return { style, theme, bg, show, accent, label };
}

export function fetchOptionsForBadge(opts: BadgeOptions): FetchOptions {
  return {
    includeLevel: opts.show.has("level") && opts.style !== "minimal",
    includeGames: opts.style === "card" && opts.show.has("games"),
    includeRecent: opts.style === "card" && opts.show.has("recent"),
    includeBans: false,
  };
}

export function parseIncludeParam(raw: string | null): FetchOptions {
  const trimmed = (raw ?? "").trim();
  if (trimmed === "") {
    return {
      includeLevel: true,
      includeGames: true,
      includeRecent: false,
      includeBans: false,
    };
  }

  const opts: FetchOptions = {
    includeLevel: true,
    includeGames: false,
    includeRecent: false,
    includeBans: false,
  };

  for (const part of trimmed.split(",")) {
    const token = part.trim().toLowerCase();
    if (token === "") {
      continue;
    }
    switch (token) {
      case "games":
        opts.includeGames = true;
        break;
      case "recent":
        opts.includeRecent = true;
        break;
      case "bans":
        opts.includeBans = true;
        break;
      case "none":
        opts.includeLevel = false;
        break;
      default:
        throw new Error(`unknown include value "${token}"`);
    }
  }

  return opts;
}

export function parseAcceptPreferences(header: string | null): {
  jsonQ: number;
  hasJSON: boolean;
  svgQ: number;
  hasSVG: boolean;
} {
  let jsonQ = 0;
  let hasJSON = false;
  let svgQ = 0;
  let hasSVG = false;

  for (const entry of (header ?? "").split(",")) {
    const parts = entry.split(";");
    const mediaType = (parts[0] ?? "").trim().toLowerCase();
    if (mediaType !== "application/json" && mediaType !== "image/svg+xml") {
      continue;
    }

    let q = 1.0;
    let valid = true;
    for (const param of parts.slice(1)) {
      const eqIdx = param.indexOf("=");
      if (eqIdx === -1) {
        continue;
      }
      const key = param.slice(0, eqIdx).trim().toLowerCase();
      if (key !== "q") {
        continue;
      }
      const val = param.slice(eqIdx + 1).trim();
      const parsed = Q_FLOAT_RE.test(val) ? Number(val) : Number.NaN;
      if (!(parsed > 0 && parsed <= 1)) {
        valid = false;
        break;
      }
      q = parsed;
    }
    if (!valid) {
      continue;
    }

    if (mediaType === "application/json") {
      if (!hasJSON || q > jsonQ) {
        jsonQ = q;
        hasJSON = true;
      }
    } else if (!hasSVG || q > svgQ) {
      svgQ = q;
      hasSVG = true;
    }
  }

  return { jsonQ, hasJSON, svgQ, hasSVG };
}

export function negotiateFormat(
  acceptHeader: string | null,
  params: URLSearchParams,
): ResponseFormat {
  const { jsonQ, hasJSON, svgQ, hasSVG } = parseAcceptPreferences(acceptHeader);
  if (hasJSON && hasSVG) {
    return svgQ > jsonQ ? "svg" : "json";
  }
  if (hasSVG) {
    return "svg";
  }
  if (hasJSON) {
    return "json";
  }

  const rawBadge = (params.get("badge") ?? "").trim().toLowerCase();
  switch (rawBadge) {
    case "false":
      return "json";
    case "true":
      return "svg";
    case "":
      for (const key of BADGE_PARAM_KEYS) {
        if (params.has(key) && (params.get(key) ?? "").trim() !== "") {
          return "svg";
        }
      }
      return "json";
    default:
      throw new Error(`invalid badge parameter "${rawBadge}"`);
  }
}

export function canonicalBadgeParams(opts: BadgeOptions): URLSearchParams {
  const params = new URLSearchParams();
  const cleanAccent = opts.accent.trim().toLowerCase();
  if (cleanAccent !== "") {
    params.set("accent", cleanAccent);
  }
  params.set("bg", opts.bg);
  params.set("label", opts.label);
  params.set("show", Array.from(opts.show).sort().join(","));
  params.set("style", opts.style);
  params.set("theme", opts.theme);
  return params;
}

export function buildBadgeQuery(
  opts: BadgeOptions,
  includeBadgeFlag: boolean,
): string {
  const params = new URLSearchParams();
  if (includeBadgeFlag) {
    params.set("badge", "true");
  }
  if (opts.style !== "card") {
    params.set("style", opts.style);
  }
  if (opts.theme !== "dark") {
    params.set("theme", opts.theme);
  }
  if (opts.bg !== "grid") {
    params.set("bg", opts.bg);
  }
  const defaults = defaultShowFields(opts.style);
  if (opts.show.size > 0 && !setsEqual(opts.show, defaults)) {
    params.set("show", Array.from(opts.show).sort().join(","));
  }
  const cleanAccent = opts.accent.trim().toLowerCase();
  if (cleanAccent !== "") {
    params.set("accent", cleanAccent);
  }
  const cleanLabel = opts.label.trim();
  if (cleanLabel !== "" && cleanLabel !== "Steam") {
    params.set("label", cleanLabel);
  }
  return params.toString();
}

function setsEqual<T>(a: Set<T>, b: Set<T>): boolean {
  if (a.size !== b.size) {
    return false;
  }
  for (const item of a) {
    if (!b.has(item)) {
      return false;
    }
  }
  return true;
}
