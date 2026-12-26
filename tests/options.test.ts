import { describe, expect, test } from "bun:test";
import {
  escapeXml,
  firstRuneUpper,
  formatIntCommas,
  isSafeImageDataUri,
  runeLength,
  stripXmlControlChars,
  truncateRunes,
} from "../src/shared/escape";
import {
  buildBadgeQuery,
  canonicalBadgeParams,
  defaultShowFields,
  fetchOptionsForBadge,
  isSteamId64,
  isValidVanity,
  negotiateFormat,
  parseAcceptPreferences,
  parseBadgeOptions,
  parseIncludeParam,
} from "../src/shared/options";
import { SAMPLE_AVATAR_DATA_URI, SAMPLE_PROFILES } from "../src/shared/samples";
import { THEMES } from "../src/shared/themes";

describe("isSteamId64 & isValidVanity", () => {
  test("validates 17-digit SteamID64", () => {
    expect(isSteamId64("76561198000000000")).toBe(true);
    expect(isSteamId64("7656119800000000")).toBe(false);
    expect(isSteamId64("765611980000000001")).toBe(false);
    expect(isSteamId64("7656119800000000a")).toBe(false);
  });

  test("validates Steam vanity names", () => {
    expect(isValidVanity("gaben")).toBe(true);
    expect(isValidVanity("ab")).toBe(true);
    expect(isValidVanity("a_b-1")).toBe(true);
    expect(isValidVanity("a".repeat(64))).toBe(true);
    expect(isValidVanity("a")).toBe(false);
    expect(isValidVanity("a".repeat(65))).toBe(false);
    expect(isValidVanity("bad!user")).toBe(false);
  });
});

describe("parseBadgeOptions", () => {
  test("returns expected defaults", () => {
    const opts = parseBadgeOptions(new URLSearchParams());
    expect(opts.style).toBe("card");
    expect(opts.theme).toBe("dark");
    expect(opts.bg).toBe("grid");
    expect(opts.label).toBe("Steam");
    expect(opts.accent).toBe("");
    expect(opts.show).toEqual(new Set(["status", "level", "games", "recent", "avatar"]));
  });

  test("uses style-specific default show sets", () => {
    expect(defaultShowFields("card")).toEqual(
      new Set(["status", "level", "games", "recent", "avatar"]),
    );
    expect(defaultShowFields("shield")).toEqual(new Set(["status", "level"]));
    expect(defaultShowFields("minimal")).toEqual(new Set(["status", "avatar"]));

    expect(parseBadgeOptions(new URLSearchParams("style=shield")).show).toEqual(
      new Set(["status", "level"]),
    );
    expect(parseBadgeOptions(new URLSearchParams("style=minimal")).show).toEqual(
      new Set(["status", "avatar"]),
    );
  });

  test("normalizes case, whitespace, and skips empty or duplicate show tokens", () => {
    const opts = parseBadgeOptions(
      new URLSearchParams("style=SHIELD&theme=Steam&bg=NONE&accent=66C0F4&label=%20Valve%20&show=status,,level,status"),
    );
    expect(opts.style).toBe("shield");
    expect(opts.theme).toBe("steam");
    expect(opts.bg).toBe("none");
    expect(opts.accent).toBe("66C0F4");
    expect(opts.label).toBe("Valve");
    expect(opts.show).toEqual(new Set(["status", "level"]));
  });

  test("rejects invalid style, theme, accent, show, and bg", () => {
    expect(() => parseBadgeOptions(new URLSearchParams("style=invalid"))).toThrow();
    expect(() => parseBadgeOptions(new URLSearchParams("theme=neon"))).toThrow();
    expect(() => parseBadgeOptions(new URLSearchParams("accent=zzzzzz"))).toThrow();
    expect(() => parseBadgeOptions(new URLSearchParams("accent=%2360a5fa"))).toThrow();
    expect(() => parseBadgeOptions(new URLSearchParams("accent=12345"))).toThrow();
    expect(() => parseBadgeOptions(new URLSearchParams("show=badfield"))).toThrow();
    expect(() => parseBadgeOptions(new URLSearchParams("bg=stars"))).toThrow();
  });

  test("derives minimal FetchOptions for badge rendering", () => {
    expect(fetchOptionsForBadge(parseBadgeOptions(new URLSearchParams()))).toEqual({
      includeLevel: true,
      includeGames: true,
      includeRecent: true,
      includeBans: false,
    });

    expect(fetchOptionsForBadge(parseBadgeOptions(new URLSearchParams("style=shield&show=status,level,games,recent")))).toEqual({
      includeLevel: true,
      includeGames: false,
      includeRecent: false,
      includeBans: false,
    });

    expect(fetchOptionsForBadge(parseBadgeOptions(new URLSearchParams("style=minimal&show=status,level,avatar")))).toEqual({
      includeLevel: false,
      includeGames: false,
      includeRecent: false,
      includeBans: false,
    });
  });
});

describe("parseIncludeParam", () => {
  test("handles empty/null as level+games", () => {
    expect(parseIncludeParam(null)).toEqual({
      includeLevel: true,
      includeGames: true,
      includeRecent: false,
      includeBans: false,
    });
    expect(parseIncludeParam("")).toEqual({
      includeLevel: true,
      includeGames: true,
      includeRecent: false,
      includeBans: false,
    });
  });

  test("handles none, none+bans, and comma quirks", () => {
    expect(parseIncludeParam("none")).toEqual({
      includeLevel: false,
      includeGames: false,
      includeRecent: false,
      includeBans: false,
    });
    expect(parseIncludeParam("none,bans")).toEqual({
      includeLevel: false,
      includeGames: false,
      includeRecent: false,
      includeBans: true,
    });
    expect(parseIncludeParam("games,,recent")).toEqual({
      includeLevel: true,
      includeGames: true,
      includeRecent: true,
      includeBans: false,
    });
  });

  test("rejects unknown tokens", () => {
    expect(() => parseIncludeParam("bogus")).toThrow();
    expect(() => parseIncludeParam("games,bogus")).toThrow();
  });
});

describe("parseAcceptPreferences & negotiateFormat", () => {
  test("wildcard and browser navigation default to json", () => {
    expect(negotiateFormat("*/*", new URLSearchParams())).toBe("json");
    expect(
      negotiateFormat("text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", new URLSearchParams()),
    ).toBe("json");
  });

  test("browser img Accept header selects svg", () => {
    expect(
      negotiateFormat("image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8", new URLSearchParams()),
    ).toBe("svg");
  });

  test("explicit Accept ignores query params", () => {
    expect(
      negotiateFormat("application/json", new URLSearchParams("style=bogus&badge=maybe")),
    ).toBe("json");
    expect(
      negotiateFormat("image/svg+xml", new URLSearchParams("include=bogus")),
    ).toBe("svg");
  });

  test("q-weight preferences and tie breaking", () => {
    expect(
      negotiateFormat("image/svg+xml;q=0.9, application/json;q=0.5", new URLSearchParams()),
    ).toBe("svg");
    expect(
      negotiateFormat("image/svg+xml;q=0.8, application/json;q=0.8", new URLSearchParams()),
    ).toBe("json");
    expect(
      negotiateFormat("application/json;q=0, image/svg+xml;q=0.1", new URLSearchParams()),
    ).toBe("svg");
  });

  test("ignores malformed, NaN, and out-of-range q values", () => {
    expect(
      negotiateFormat("application/json;q=bad, IMAGE/SVG+XML;q=0.5", new URLSearchParams()),
    ).toBe("svg");
    expect(
      negotiateFormat("application/json;q=NaN, image/svg+xml;q=0.5", new URLSearchParams()),
    ).toBe("svg");
    expect(negotiateFormat("image/svg+xml;q=NaN", new URLSearchParams())).toBe("json");
    expect(negotiateFormat("image/svg+xml;q=1.5", new URLSearchParams())).toBe("json");
    expect(parseAcceptPreferences("application/json;q=0.5abc")).toEqual({
      jsonQ: 0,
      hasJSON: false,
      svgQ: 0,
      hasSVG: false,
    });
  });

  test("multi-param media range defaults to json", () => {
    expect(negotiateFormat("text/html;level=1;q=0.9", new URLSearchParams())).toBe("json");
  });

  test("query parameter fallback behavior", () => {
    expect(negotiateFormat("*/*", new URLSearchParams("badge=true"))).toBe("svg");
    expect(negotiateFormat("*/*", new URLSearchParams("theme=steam"))).toBe("svg");
    expect(negotiateFormat("*/*", new URLSearchParams("style=shield"))).toBe("svg");
    expect(negotiateFormat("*/*", new URLSearchParams("badge=false&style=shield"))).toBe("json");
    expect(() => negotiateFormat("*/*", new URLSearchParams("badge=maybe"))).toThrow();
  });
});

describe("escape & string helpers", () => {
  test("escapeXml escapes &, <, >, \", and '", () => {
    expect(escapeXml(`<script attr="a" single='b'>1 & 2</script>`)).toBe(
      "&lt;script attr=&quot;a&quot; single=&#39;b&#39;&gt;1 &amp; 2&lt;/script&gt;",
    );
  });

  test("stripXmlControlChars removes invalid XML 1.0 chars while keeping tab/lf/cr and unicode", () => {
    expect(stripXmlControlChars("Bad\x00\x07\x0B\x1F\t\n\rName\uFFFE\uFFFF🎮")).toBe(
      "Bad\t\n\rName🎮",
    );
  });

  test("isSafeImageDataUri allows raster base64 data URIs and rejects svg/injections", () => {
    expect(isSafeImageDataUri("data:image/png;base64,iVBORw0KGgo=")).toBe(true);
    expect(isSafeImageDataUri("data:image/jpeg;base64,/9j/4AAQ")).toBe(true);
    expect(isSafeImageDataUri("data:image/webp;base64,UklGRg==")).toBe(true);
    expect(isSafeImageDataUri("data:image/gif;base64,R0lGODlh")).toBe(true);
    expect(isSafeImageDataUri("data:image/avif;base64,AAAA")).toBe(true);

    expect(isSafeImageDataUri("data:image/svg+xml;base64,PHN2Zz4=")).toBe(false);
    expect(isSafeImageDataUri(`data:image/png" onload="alert(1);base64,AAAA`)).toBe(false);
    expect(isSafeImageDataUri("javascript:alert(1)")).toBe(false);
    expect(isSafeImageDataUri("data:image/png;base64,")).toBe(false);
    expect(isSafeImageDataUri("")).toBe(false);
  });

  test("runeLength and truncateRunes count Unicode code points", () => {
    expect(runeLength("🎮🔥🚀🌟")).toBe(4);
    expect("🎮🔥🚀🌟".length).toBe(8);
    expect(truncateRunes("🎮🔥🚀🌟", 4)).toBe("🎮🔥🚀🌟");
    expect(truncateRunes("🎮🔥🚀🌟🎯", 4)).toBe("🎮...");
    expect(truncateRunes("Counter-Strike: Global Offensive", 22)).toBe(
      "Counter-Strike: Glo...",
    );
  });

  test("firstRuneUpper and formatIntCommas", () => {
    expect(firstRuneUpper("  gaben")).toBe("G");
    expect(firstRuneUpper("")).toBe("S");
    expect(firstRuneUpper("🎮player")).toBe("🎮");
    expect(formatIntCommas(0)).toBe("0");
    expect(formatIntCommas(5644)).toBe("5,644");
    expect(formatIntCommas(1234567)).toBe("1,234,567");
    expect(formatIntCommas(-1234)).toBe("-1,234");
  });
});

describe("themes, query builder, and samples", () => {
  test("themes match Go palette values", () => {
    expect(THEMES.dark.background).toBe("#09090b");
    expect(THEMES.dark.accent).toBe("#60a5fa");
    expect(THEMES.light.background).toBe("#ffffff");
    expect(THEMES.light.accent).toBe("#0066cc");
    expect(THEMES.steam.background).toBe("#0d131b");
    expect(THEMES.steam.live).toBe("#c4f03a");
  });

  test("buildBadgeQuery omits defaults and encodes label safely", () => {
    const defaults = parseBadgeOptions(new URLSearchParams());
    expect(buildBadgeQuery(defaults, false)).toBe("");
    expect(buildBadgeQuery(defaults, true)).toBe("badge=true");

    const custom = parseBadgeOptions(
      new URLSearchParams("style=shield&theme=steam&bg=none&accent=66C0F4&label=My+Steam+%26+Co&show=status"),
    );
    const qs = buildBadgeQuery(custom, true);
    const parsedBack = new URLSearchParams(qs);
    expect(parsedBack.get("badge")).toBe("true");
    expect(parsedBack.get("style")).toBe("shield");
    expect(parsedBack.get("theme")).toBe("steam");
    expect(parsedBack.get("bg")).toBe("none");
    expect(parsedBack.get("accent")).toBe("66c0f4");
    expect(parsedBack.get("label")).toBe("My Steam & Co");
    expect(parsedBack.get("show")).toBe("status");
  });

  test("canonicalBadgeParams emits deterministic sorted keys", () => {
    const a = parseBadgeOptions(new URLSearchParams("show=recent,status&accent=ABCDEF"));
    const b = parseBadgeOptions(new URLSearchParams("accent=abcdef&show=status,recent"));
    expect(canonicalBadgeParams(a).toString()).toBe(canonicalBadgeParams(b).toString());
  });

  test("SAMPLE_PROFILES and SAMPLE_AVATAR_DATA_URI require zero external network calls", () => {
    expect(SAMPLE_PROFILES.online.is_public).toBe(true);
    expect(SAMPLE_PROFILES["in-game"].current_game).toBeTruthy();
    expect(SAMPLE_PROFILES.offline.status).toBe("offline");
    expect(SAMPLE_PROFILES.private.is_public).toBe(false);
    if (SAMPLE_AVATAR_DATA_URI !== "") {
      expect(isSafeImageDataUri(SAMPLE_AVATAR_DATA_URI)).toBe(true);
    }
  });
});
