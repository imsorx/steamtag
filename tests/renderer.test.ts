import { describe, expect, test } from "bun:test";
import { parseBadgeOptions } from "../src/shared/options";
import { formatLastOnline, renderBadgeSvg } from "../src/shared/renderer";
import type { BadgeAssets, BadgeStyle, UserProfile } from "../src/shared/types";

const SAMPLE_PNG_DATA_URI = "data:image/png;base64,iVBORw0KGgo=";
const SAMPLE_JPEG_DATA_URI = "data:image/jpeg;base64,/9j/4AAQEA==";

function makeProfile(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    steam_id: "76561198000000000",
    username: "sorx",
    display_name: "SORX",
    profile_url: "https://steamcommunity.com/id/sorx/",
    avatar_url: "https://avatars.steamstatic.com/test.jpg",
    status: "online",
    status_code: 1,
    is_public: true,
    fetched_at: "2026-12-22T14:00:00.000Z",
    ...overrides,
  };
}

describe("renderBadgeSvg", () => {
  test("renders all 3 styles with XSS payloads escaped, Steam glyph, no rx=, and avatar behavior", () => {
    const profile = makeProfile({
      username: "gaben",
      display_name: '<script>alert("xss")</script>',
      current_game: "<img onerror=alert(1)>",
      level: 42,
      games_count: 120,
      total_playtime_hours: 500.5,
    });
    const assets: BadgeAssets = { avatarDataUri: SAMPLE_PNG_DATA_URI };

    for (const style of ["card", "shield", "minimal"] as BadgeStyle[]) {
      const opts = parseBadgeOptions(
        new URLSearchParams({
          style,
          theme: "steam",
          accent: "66c0f4",
          label: "<b>Steam</b>",
        }),
      );
      const svg = renderBadgeSvg(profile, opts, assets);

      expect(svg.startsWith("<svg ")).toBe(true);
      expect(svg).not.toContain("<script>");
      expect(svg).not.toContain("<img ");
      expect(svg).not.toContain("<b>");
      expect(svg).not.toContain("rx=");
      expect(svg).toContain("M11.979 0C5.678");

      if (style === "shield") {
        expect(svg).not.toContain("data:image/png;base64,");
      } else {
        expect(svg).toContain(SAMPLE_PNG_DATA_URI);
      }
    }
  });

  test("card in-game state includes split cover, equalizer, grid, formatted metrics, and no forbidden tokens", () => {
    const profile = makeProfile({
      current_game: "THE FINALS",
      current_game_id: "2073850",
      level: 40,
      games_count: 63,
      total_playtime_hours: 5644.2,
      recent_games: [
        { app_id: 2073850, name: "THE FINALS", playtime_2weeks_hours: 39.7 },
      ],
    });
    const opts = parseBadgeOptions(
      new URLSearchParams({ style: "card", theme: "steam" }),
    );
    const svg = renderBadgeSvg(profile, opts, {
      avatarDataUri: SAMPLE_PNG_DATA_URI,
      coverDataUri: SAMPLE_JPEG_DATA_URI,
    });

    for (const want of [
      "prefers-reduced-motion: no-preference",
      "data:image/jpeg;base64,",
      "data:image/png;base64,",
      "id/sorx",
      "M11.979 0C5.678",
      "st-card-grid",
      "st-grid-scroll",
      "st-b1",
      "5,644h",
      "39.7h",
      "63",
      'x1="360" y1="0" x2="360" y2="150"',
    ]) {
      expect(svg).toContain(want);
    }

    for (const forbid of [
      "rx=",
      "st-kenburns",
      "st-sweep",
      "st-glint",
      "polygon",
    ]) {
      expect(svg).not.toContain(forbid);
    }
  });

  test("card offline state uses drifting bands and omits equalizer bars", () => {
    const profile = makeProfile({
      status: "offline",
      status_code: 0,
      level: 40,
      games_count: 63,
      total_playtime_hours: 5644.2,
      recent_games: [
        { app_id: 2073850, name: "THE FINALS", playtime_2weeks_hours: 39.7 },
      ],
    });
    const opts = parseBadgeOptions(
      new URLSearchParams({ style: "card", theme: "steam" }),
    );
    const svg = renderBadgeSvg(profile, opts);

    expect(svg).toContain("st-bg-drift");
    expect(svg).toContain("STATUS");
    expect(svg).toContain("OFFLINE");
    expect(svg).not.toContain('class="st-b1"');
  });

  test("bg=none omits grid pattern and scroll group", () => {
    const profile = makeProfile();

    const cardOpts = parseBadgeOptions(
      new URLSearchParams({ style: "card", bg: "none" }),
    );
    const cardSvg = renderBadgeSvg(profile, cardOpts);
    expect(cardSvg).not.toContain("st-card-grid");
    expect(cardSvg).not.toContain('<g class="st-grid-scroll">');
    expect(cardSvg).not.toContain("url(#st-card-left-bg)");

    const miniOpts = parseBadgeOptions(
      new URLSearchParams({ style: "minimal", bg: "none" }),
    );
    const miniSvg = renderBadgeSvg(profile, miniOpts);
    expect(miniSvg).not.toContain("st-mini-grid");
    expect(miniSvg).not.toContain('<g class="st-mgrid">');
    expect(miniSvg).not.toContain("url(#st-mini-clip)");
  });

  test("handles display name fallbacks, SteamID64 country subtitle, and all status codes", () => {
    const cardOpts = parseBadgeOptions(new URLSearchParams({ style: "card" }));

    const fallbackUser = renderBadgeSvg(
      makeProfile({
        display_name: "",
        username: "76561198000000000",
        country: "ca",
      }),
      cardOpts,
    );
    expect(fallbackUser).toContain(">76561198000000000</text>");
    expect(fallbackUser).toContain(">CA</text>");

    const statusCases: Array<[number, string, string]> = [
      [2, "BUSY", "Do not disturb"],
      [3, "AWAY", "Stepped away"],
      [4, "SNOOZE", "Idle"],
      [5, "TRADING", "Open to trade"],
      [6, "LOOKING", "Looking to play"],
    ];
    for (const [code, tag, headline] of statusCases) {
      const svg = renderBadgeSvg(makeProfile({ status_code: code }), cardOpts);
      expect(svg).toContain(tag);
      expect(svg).toContain(headline);
    }
  });

  test("strips illegal XML 1.0 control characters from all interpolated fields", () => {
    const profile = makeProfile({
      username: "ctrl\x00user",
      display_name: "Bad\x00\x07\x0BName",
      current_game: "Game\x1FTitle",
    });
    const opts = parseBadgeOptions(new URLSearchParams({ style: "card" }));
    const svg = renderBadgeSvg(profile, opts);

    for (const ch of svg) {
      const code = ch.codePointAt(0)!;
      const isIllegalControl =
        (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
        code === 0xfffe ||
        code === 0xffff;
      expect(isIllegalControl).toBe(false);
    }
    expect(svg).toContain("BadName");
    expect(svg).toContain("GameTitle");
  });

  test("long game name switches to font-size 14 and preserves >22 runes", () => {
    const profile = makeProfile({
      username: "long",
      display_name: "LongPlayer",
      current_game: "Counter-Strike: Global Offensive",
    });
    const opts = parseBadgeOptions(new URLSearchParams({ style: "card" }));
    const svg = renderBadgeSvg(profile, opts);

    expect(svg).toContain('font-size="14"');
    expect(svg).toContain("Counter-Strike: Global Off");
  });

  test("private profile hides current_game, omits coverDataUri, and shows PRIVATE / Private profile on card and shield", () => {
    const profile = makeProfile({
      username: "priv",
      display_name: "SecretUser",
      current_game: "SecretGame",
      current_game_id: "730",
      status: "online",
      status_code: 1,
      is_public: false,
    });
    const assets: BadgeAssets = {
      avatarDataUri: SAMPLE_PNG_DATA_URI,
      coverDataUri: SAMPLE_JPEG_DATA_URI,
    };

    const cardOpts = parseBadgeOptions(new URLSearchParams({ style: "card" }));
    const cardSvg = renderBadgeSvg(profile, cardOpts, assets);
    expect(cardSvg).not.toContain("SecretGame");
    expect(cardSvg).not.toContain("data:image/jpeg;base64,");
    expect(cardSvg).toContain("PRIVATE");
    expect(cardSvg).toContain("Private profile");
    expect(cardSvg).toContain("private profile");

    const shieldOpts = parseBadgeOptions(
      new URLSearchParams({ style: "shield" }),
    );
    const shieldSvg = renderBadgeSvg(profile, shieldOpts, assets);
    expect(shieldSvg).not.toContain("SecretGame");
    expect(shieldSvg).toContain("PRIVATE");
  });

  test("ignores unsafe avatarDataUri and coverDataUri values", () => {
    const profile = makeProfile({
      display_name: "Alice",
      current_game: "THE FINALS",
      current_game_id: "2073850",
    });
    const opts = parseBadgeOptions(new URLSearchParams({ style: "card" }));

    const svgInjection = renderBadgeSvg(profile, opts, {
      avatarDataUri: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
      coverDataUri: 'data:image/png;base64,iVBORw==" onload="alert(1)',
    });
    expect(svgInjection).not.toContain("svg+xml");
    expect(svgInjection).not.toContain("onload=");
    expect(svgInjection).not.toContain("<image ");
    expect(svgInjection).toContain(">A</text>");
    expect(svgInjection).toContain("st-bg-drift");

    const jsUri = renderBadgeSvg(profile, opts, {
      avatarDataUri: "javascript:alert(1)",
      coverDataUri: "https://evil.example/cover.jpg",
    });
    expect(jsUri).not.toContain("javascript:");
    expect(jsUri).not.toContain("evil.example");
    expect(jsUri).not.toContain("<image ");
  });

  test("omits coverDataUri on card when status is hidden via show=level", () => {
    const profile = makeProfile({
      current_game: "THE FINALS",
      current_game_id: "2073850",
      level: 20,
    });
    const opts = parseBadgeOptions(
      new URLSearchParams({ style: "card", show: "level" }),
    );
    const svg = renderBadgeSvg(profile, opts, {
      coverDataUri: SAMPLE_JPEG_DATA_URI,
    });

    expect(svg).not.toContain("data:image/jpeg;base64,");
    expect(svg).toContain("LVL 20");
  });

  test("renders offline last-online strings across all time buckets", () => {
    const now = new Date("2026-12-22T14:00:00.000Z");
    const opts = parseBadgeOptions(new URLSearchParams({ style: "card" }));
    const shiftIso = (ms: number) => new Date(now.getTime() + ms).toISOString();

    const MIN = 60 * 1000;
    const HOUR = 60 * MIN;
    const DAY = 24 * HOUR;

    const cases: Array<{
      name: string;
      lastLogoff: string | undefined;
      want: string;
    }> = [
      { name: "unknown when undefined", lastLogoff: undefined, want: "Last online unknown" },
      { name: "just now under 1m", lastLogoff: shiftIso(-30 * 1000), want: "Last online just now" },
      { name: "just now clock skew", lastLogoff: shiftIso(2 * MIN), want: "Last online just now" },
      { name: "minutes", lastLogoff: shiftIso(-15 * MIN), want: "Last online 15m ago" },
      { name: "hours", lastLogoff: shiftIso(-5 * HOUR), want: "Last online 5h ago" },
      { name: "days", lastLogoff: shiftIso(-3 * DAY), want: "Last online 3d ago" },
      { name: "weeks", lastLogoff: shiftIso(-14 * DAY), want: "Last online 2w ago" },
      { name: "months", lastLogoff: shiftIso(-120 * DAY), want: "Last online 4mo ago" },
      { name: "years", lastLogoff: shiftIso(-730 * DAY), want: "Last online 2y ago" },
    ];

    for (const tc of cases) {
      expect(formatLastOnline(tc.lastLogoff, now.toISOString())).toBe(tc.want);

      const profile = makeProfile({
        status: "offline",
        status_code: 0,
        last_logoff: tc.lastLogoff,
        fetched_at: now.toISOString(),
      });
      const svg = renderBadgeSvg(profile, opts);
      expect(svg).toContain(tc.want);
      expect(svg).not.toContain("Ready for next match");
    }
  });

  test("shield falls back to resolved displayName when status and level are hidden", () => {
    const opts = parseBadgeOptions(
      new URLSearchParams({ style: "shield", show: "avatar" }),
    );
    const svg = renderBadgeSvg(
      makeProfile({ display_name: "", username: "gaben" }),
      opts,
    );
    expect(svg).toContain(">gaben</text>");
  });

  test("card without status uses context-accurate metrics kicker", () => {
    const profile = makeProfile({
      level: 42,
      games_count: 148,
      total_playtime_hours: 1842.5,
      recent_games: [{ app_id: 2073850, name: "THE FINALS", playtime_2weeks_hours: 39.7 }],
    });

    const bothSvg = renderBadgeSvg(
      profile,
      parseBadgeOptions(new URLSearchParams({ style: "card", show: "level,games,recent,avatar" })),
    );
    expect(bothSvg).toContain(">STATS</text>");
    expect(bothSvg).toContain('y="117"');
    expect(bothSvg).not.toContain('y="135"');

    const gamesOnlySvg = renderBadgeSvg(
      profile,
      parseBadgeOptions(new URLSearchParams({ style: "card", show: "level,games,avatar" })),
    );
    expect(gamesOnlySvg).toContain(">LIBRARY</text>");

    const recentOnlySvg = renderBadgeSvg(
      profile,
      parseBadgeOptions(new URLSearchParams({ style: "card", show: "level,recent,avatar" })),
    );
    expect(recentOnlySvg).toContain(">RECENT</text>");
    expect(recentOnlySvg).not.toContain(">LIBRARY</text>");
  });

  test("card without status and metrics omits divider and centers header vertically", () => {
    const opts = parseBadgeOptions(
      new URLSearchParams({ style: "card", show: "level,avatar" }),
    );
    const svg = renderBadgeSvg(makeProfile({ level: 42 }), opts);
    expect(svg).toContain('transform="translate(0, 37)"');
    expect(svg).not.toContain('y1="71"');
  });

  test("card grid renders 10 blinking cells with noticeable opacity", () => {
    const opts = parseBadgeOptions(
      new URLSearchParams({ style: "card", theme: "dark", bg: "grid" }),
    );
    const svg = renderBadgeSvg(makeProfile({}), opts);
    const matches = svg.match(/class="st-c[1-5]"/g) ?? [];
    expect(matches.length).toBe(10);
    expect(svg).toContain('fill-opacity="0.22"');
  });
});
