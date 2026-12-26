import { describe, expect, test } from "bun:test";
import {
  activeShowCount,
  buildSnippets,
  escapeHtmlAttr,
  parseCustomAccent,
  toggleShowField,
} from "../site/src/scripts/customizer-helpers";
import type { BadgeOptions } from "../src/shared/types";

function makeOpts(overrides: Partial<BadgeOptions> = {}): BadgeOptions {
  return {
    style: "card",
    theme: "dark",
    bg: "grid",
    show: new Set(["status", "level", "games", "recent", "avatar"]),
    accent: "",
    label: "Steam",
    ...overrides,
  };
}

describe("parseCustomAccent", () => {
  test("strips optional leading # and normalizes valid 6-hex case-insensitively", () => {
    expect(parseCustomAccent("#66C0F4")).toBe("66c0f4");
    expect(parseCustomAccent("60a5fa")).toBe("60a5fa");
    expect(parseCustomAccent("  #4ADE80  ")).toBe("4ade80");
  });

  test("returns undefined for empty or invalid hex strings", () => {
    expect(parseCustomAccent("")).toBeUndefined();
    expect(parseCustomAccent("   ")).toBeUndefined();
    expect(parseCustomAccent("#fff")).toBeUndefined();
    expect(parseCustomAccent("12345")).toBeUndefined();
    expect(parseCustomAccent("1234567")).toBeUndefined();
    expect(parseCustomAccent("#zzzzzz")).toBeUndefined();
    expect(parseCustomAccent("rgb(0,0,0)")).toBeUndefined();
  });
});

describe("escapeHtmlAttr", () => {
  test("escapes &, double quotes, <, and > for HTML attributes", () => {
    expect(escapeHtmlAttr('a&b"c<d>e')).toBe("a&amp;b&quot;c&lt;d&gt;e");
  });
});

describe("buildSnippets", () => {
  test("falls back to gaben when username is blank", () => {
    const snippets = buildSnippets("https://steamtag.sorx.space", "   ", makeOpts());

    expect(snippets.url).toBe("https://steamtag.sorx.space/v1/gaben?badge=true");
    expect(snippets.markdown).toContain("https://steamtag.sorx.space/v1/gaben?badge=true");
    expect(snippets.html).toContain('src="https://steamtag.sorx.space/v1/gaben?badge=true"');
    expect(snippets.curlSvg).toContain("https://steamtag.sorx.space/v1/gaben");
    expect(snippets.curlJson).toContain("https://steamtag.sorx.space/v1/gaben");
  });

  test("keeps badge=true in markdown/url and explicit Accept headers in curl snippets", () => {
    const snippets = buildSnippets(
      "https://steamtag.sorx.space/",
      "gaben",
      makeOpts({ style: "shield", theme: "steam", show: new Set(["status", "level"]) }),
    );

    expect(snippets.url).toContain("/v1/gaben?badge=true");
    expect(snippets.url).toContain("style=shield");
    expect(snippets.url).toContain("theme=steam");

    expect(snippets.markdown).toMatch(/^!\[[^\]]*\]\(https:\/\/steamtag\.sorx\.space\/v1\/gaben\?badge=true/);

    expect(snippets.curlSvg).toContain('Accept: image/svg+xml');
    expect(snippets.curlSvg).not.toContain("badge=true");
    expect(snippets.curlSvg).toContain("style=shield");

    expect(snippets.curlJson).toContain('Accept: application/json');
    expect(snippets.curlJson).toContain("https://steamtag.sorx.space/v1/gaben");
    expect(snippets.curlJson).not.toContain("badge=true");
    expect(snippets.curlJson).not.toContain("style=");
  });

  test("URL-encodes spaces and special characters in username and label across all snippets", () => {
    const snippets = buildSnippets(
      "https://steamtag.sorx.space",
      'user name&"test"',
      makeOpts({ style: "shield", show: new Set(["status", "level"]), label: 'My & "Steam"' }),
    );

    const encodedUser = "user%20name%26%22test%22";
    for (const snippet of [
      snippets.url,
      snippets.markdown,
      snippets.html,
      snippets.curlSvg,
      snippets.curlJson,
    ]) {
      expect(snippet).toContain(`/v1/${encodedUser}`);
      expect(snippet).not.toContain("/v1/user name");
    }

    for (const svgSnippet of [
      snippets.url,
      snippets.markdown,
      snippets.html,
      snippets.curlSvg,
    ]) {
      expect(svgSnippet).not.toContain('My & "Steam"');
      expect(svgSnippet).toMatch(/label=My(\+|%20)%26(\+|%20)%22Steam%22/);
    }
  });

  test("escapes HTML attribute quotes in the html snippet", () => {
    const snippets = buildSnippets(
      "https://steamtag.sorx.space",
      'x"y',
      makeOpts(),
    );

    expect(snippets.html).toContain("<img ");
    expect(snippets.html).toContain('alt="x&quot;y Steam profile badge"');
    expect(snippets.html).toContain('src="https://steamtag.sorx.space/v1/x%22y?badge=true"');
  });

  test("ignores invalid accent values and includes valid 6-hex accent", () => {
    const invalid = buildSnippets(
      "https://steamtag.sorx.space",
      "gaben",
      makeOpts({ accent: "not-hex" }),
    );
    expect(invalid.url).not.toContain("accent=");

    const valid = buildSnippets(
      "https://steamtag.sorx.space",
      "gaben",
      makeOpts({ accent: "#66C0F4" }),
    );
    expect(valid.url).toContain("accent=66c0f4");
    expect(valid.curlSvg).toContain("accent=66c0f4");
  });
});

describe("toggleShowField", () => {
  test("blocks unchecking the last active show chip for the current style", () => {
    const singleCard = new Set(["status"] as const);
    const blocked = toggleShowField("card", singleCard, "status");
    expect(blocked.blockedLast).toBe(true);
    expect(Array.from(blocked.next)).toEqual(["status"]);

    const added = toggleShowField("card", singleCard, "level");
    expect(added.blockedLast).toBe(false);
    expect(Array.from(added.next).sort()).toEqual(["level", "status"]);

    const removed = toggleShowField("card", added.next, "status");
    expect(removed.blockedLast).toBe(false);
    expect(Array.from(removed.next)).toEqual(["level"]);
  });

  test("counts only fields supported by the active style", () => {
    const mixed = new Set(["status", "games", "recent"] as const);
    expect(activeShowCount("shield", mixed)).toBe(1);
    const blocked = toggleShowField("shield", mixed, "status");
    expect(blocked.blockedLast).toBe(true);
    expect(blocked.next.has("status")).toBe(true);
  });
});
