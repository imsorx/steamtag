import {
  escapeXml,
  firstRuneUpper,
  formatIntCommas,
  isSafeImageDataUri,
  runeLength,
  stripXmlControlChars,
  truncateRunes,
} from "./escape";
import { isSteamId64 } from "./options";
import { THEMES } from "./themes";
import type { BadgeAssets, BadgeOptions, Theme, UserProfile } from "./types";

const STEAM_GLYPH_PATH =
  "M11.979 0C5.678 0 .511 4.86.022 11.037l6.432 2.658a3.387 3.387 0 0 1 1.912-.59c.064 0 .126.002.19.006l2.861-4.142V8.91c0-2.495 2.028-4.524 4.524-4.524 2.494 0 4.524 2.031 4.524 4.527s-2.03 4.525-4.524 4.525h-.105l-4.076 2.911c0 .052.004.105.004.159 0 1.875-1.515 3.396-3.39 3.396-1.635 0-3.016-1.173-3.331-2.727L.436 15.27C1.862 20.307 6.486 24 11.979 24c6.627 0 11.999-5.373 11.999-12S18.605 0 11.979 0zM7.54 18.21l-1.473-.61c.262.543.714.999 1.314 1.25 1.297.539 2.793-.076 3.332-1.375.263-.63.264-1.319.005-1.949s-.75-1.121-1.377-1.383c-.624-.26-1.29-.249-1.878-.03l1.523.63c.956.4 1.409 1.5 1.009 2.455-.397.957-1.497 1.41-2.454 1.012H7.54zm11.415-9.303c0-1.662-1.353-3.015-3.015-3.015-1.665 0-3.015 1.353-3.015 3.015 0 1.665 1.35 3.015 3.015 3.015 1.663 0 3.015-1.35 3.015-3.015zm-5.273-.005c0-1.252 1.013-2.266 2.265-2.266 1.249 0 2.266 1.014 2.266 2.266 0 1.251-1.017 2.265-2.266 2.265-1.253 0-2.265-1.014-2.265-2.265z";

const MONO_FONT_FAMILY =
  "'SF Mono','Cascadia Code','JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,monospace";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
const MONTH_MS = 30 * DAY_MS;
const YEAR_MS = 365 * DAY_MS;

export interface MetricItem {
  value: string;
  label: string;
}

export interface BadgeViewData {
  theme: Theme;
  showGridBg: boolean;
  displayName: string;
  displayInitial: string;
  displayNameY: number;
  ariaLabel: string;
  subtitle: string;
  showAvatar: boolean;
  avatarDataUri: string;
  coverDataUri: string;
  isInGame: boolean;
  showStatus: boolean;
  statusTag: string;
  statusText: string;
  statusHeadline: string;
  headlineSize: number;
  statusColor: string;
  statusTextColor: string;
  showLevel: boolean;
  levelText: string;
  levelBadgeX: number;
  levelBadgeWidth: number;
  levelIconX: number;
  levelTextX: number;
  metrics: MetricItem[];
  rightKicker: string;
  rightTitle: string;
  textX: number;
  minimalTextX: number;
  minimalRightText: string;
  minimalStatusX: number;
  label: string;
  shieldRightText: string;
  shieldLeftWidth: number;
  shieldRightWidth: number;
  shieldTotalWidth: number;
  shieldBorderWidth: number;
  shieldLabelX: number;
  shieldIndicatorX: number;
  shieldRightTextX: number;
}

function esc(value: string): string {
  return escapeXml(stripXmlControlChars(value));
}

function safeDataUri(uri: string | undefined): string {
  if (!uri || !isSafeImageDataUri(uri)) {
    return "";
  }
  return esc(uri);
}

function formatStatus(
  profile: UserProfile,
  theme: Theme,
): { tag: string; text: string; dotColor: string; textColor: string } {
  const currentGame = profile.current_game ?? "";
  if (currentGame !== "") {
    return {
      tag: "IN-GAME",
      text: `In-Game: ${currentGame}`,
      dotColor: theme.live,
      textColor: theme.liveText,
    };
  }
  switch (profile.status_code) {
    case 1:
      return {
        tag: "ONLINE",
        text: "Online",
        dotColor: theme.accent,
        textColor: theme.accent,
      };
    case 2:
      return {
        tag: "BUSY",
        text: "Busy",
        dotColor: theme.mutedText,
        textColor: theme.secondaryText,
      };
    case 3:
      return {
        tag: "AWAY",
        text: "Away",
        dotColor: theme.mutedText,
        textColor: theme.secondaryText,
      };
    case 4:
      return {
        tag: "SNOOZE",
        text: "Snooze",
        dotColor: theme.mutedText,
        textColor: theme.secondaryText,
      };
    case 5:
      return {
        tag: "TRADING",
        text: "Looking to Trade",
        dotColor: theme.accent,
        textColor: theme.secondaryText,
      };
    case 6:
      return {
        tag: "LOOKING",
        text: "Looking to Play",
        dotColor: theme.accent,
        textColor: theme.secondaryText,
      };
    default:
      return {
        tag: "OFFLINE",
        text: "Offline",
        dotColor: theme.mutedText,
        textColor: theme.mutedText,
      };
  }
}

export function formatLastOnline(
  lastLogoff: string | undefined,
  fetchedAt: string | undefined,
): string {
  if (!lastLogoff || lastLogoff.trim() === "") {
    return "Last online unknown";
  }
  const lastLogoffMs = Date.parse(lastLogoff);
  if (!Number.isFinite(lastLogoffMs)) {
    return "Last online unknown";
  }

  let nowMs = Date.now();
  if (fetchedAt && fetchedAt.trim() !== "") {
    const parsedNow = Date.parse(fetchedAt);
    if (Number.isFinite(parsedNow)) {
      nowMs = parsedNow;
    }
  }

  const diffMs = nowMs - lastLogoffMs;
  if (diffMs < MINUTE_MS) {
    return "Last online just now";
  }
  if (diffMs < HOUR_MS) {
    return `Last online ${Math.floor(diffMs / MINUTE_MS)}m ago`;
  }
  if (diffMs < DAY_MS) {
    return `Last online ${Math.floor(diffMs / HOUR_MS)}h ago`;
  }
  if (diffMs < WEEK_MS) {
    return `Last online ${Math.floor(diffMs / DAY_MS)}d ago`;
  }
  if (diffMs < MONTH_MS) {
    return `Last online ${Math.floor(diffMs / WEEK_MS)}w ago`;
  }
  if (diffMs < YEAR_MS) {
    return `Last online ${Math.floor(diffMs / MONTH_MS)}mo ago`;
  }
  return `Last online ${Math.floor(diffMs / YEAR_MS)}y ago`;
}

function statusHeadlineFor(profile: UserProfile, statusTag: string): string {
  if (!profile.is_public) {
    return "Private profile";
  }
  if ((profile.current_game ?? "") !== "") {
    return profile.current_game!;
  }
  switch (statusTag) {
    case "ONLINE":
      return "Available on Steam";
    case "BUSY":
      return "Do not disturb";
    case "AWAY":
      return "Stepped away";
    case "SNOOZE":
      return "Idle";
    case "TRADING":
      return "Open to trade";
    case "LOOKING":
      return "Looking to play";
    default:
      return formatLastOnline(profile.last_logoff, profile.fetched_at);
  }
}

function buildMetrics(profile: UserProfile, opts: BadgeOptions): MetricItem[] {
  const items: MetricItem[] = [];
  if (opts.show.has("games") && profile.games_count !== undefined) {
    items.push({
      value: formatIntCommas(profile.games_count),
      label: "games",
    });
  }
  if (opts.show.has("games") && profile.total_playtime_hours !== undefined) {
    const hours = Math.round(profile.total_playtime_hours);
    items.push({
      value: `${formatIntCommas(hours)}h`,
      label: "total",
    });
  }
  if (
    opts.show.has("recent") &&
    profile.recent_games !== undefined &&
    profile.recent_games.length > 0
  ) {
    const first = profile.recent_games[0]!;
    items.push({
      value: `${first.playtime_2weeks_hours.toFixed(1)}h`,
      label: "2w",
    });
  }
  return items;
}

function buildShieldRight(
  profile: UserProfile,
  opts: BadgeOptions,
  statusTag: string,
  isInGame: boolean,
  cleanGame: string,
  displayName: string,
): string {
  const parts: string[] = [];
  if (opts.show.has("status")) {
    if (!profile.is_public) {
      parts.push("PRIVATE");
    } else if (isInGame) {
      parts.push(truncateRunes(cleanGame, 22));
    } else {
      parts.push(statusTag);
    }
  }
  if (opts.show.has("level") && profile.level !== undefined) {
    parts.push(`Lv ${profile.level}`);
  }
  if (parts.length === 0) {
    return truncateRunes(displayName, 20);
  }
  return parts.join(" · ");
}

function buildViewData(
  profile: UserProfile,
  opts: BadgeOptions,
  assets?: BadgeAssets,
): BadgeViewData {
  const theme: Theme = { ...THEMES[opts.theme] };
  if (/^[0-9a-fA-F]{6}$/.test(opts.accent)) {
    theme.accent = `#${opts.accent.toLowerCase()}`;
  }

  let displayName = stripXmlControlChars(profile.display_name);
  if (displayName === "") {
    displayName = stripXmlControlChars(profile.username);
  }
  if (displayName === "") {
    displayName = stripXmlControlChars(profile.steam_id);
  }

  const isInGame = profile.is_public && (profile.current_game ?? "") !== "";
  const formatted = formatStatus(profile, theme);
  let statusTag = formatted.tag;
  let statusText = stripXmlControlChars(formatted.text);
  let statusColor = formatted.dotColor;
  let statusTextColor = formatted.textColor;

  if (!profile.is_public) {
    statusTag = "PRIVATE";
    statusText = "Private Profile";
    statusColor = theme.mutedText;
    statusTextColor = theme.mutedText;
  }

  const showAvatar = opts.show.has("avatar") && opts.style !== "shield";
  const avatarDataUri = showAvatar ? safeDataUri(assets?.avatarDataUri) : "";
  const coverDataUri =
    opts.style === "card" && opts.show.has("status") && isInGame
      ? safeDataUri(assets?.coverDataUri)
      : "";

  const showLevel = opts.show.has("level") && profile.level !== undefined;
  let levelText = "";
  let levelBadgeWidth = 78;
  if (showLevel) {
    levelText = `${profile.level}`;
    levelBadgeWidth = Math.max(
      78,
      28 + Math.ceil(`LVL ${levelText}`.length * 6.5) + 11,
    );
  }
  const levelBadgeX = 340 - levelBadgeWidth;
  const levelIconX = levelBadgeX + 9;
  const levelTextX = levelBadgeX + 27;

  let subtitle = "";
  const handle = stripXmlControlChars(profile.username.trim());
  if (!profile.is_public) {
    subtitle = "private profile";
  } else if (handle !== "" && !isSteamId64(handle)) {
    subtitle = `id/${truncateRunes(handle, 20)}`;
  } else if ((profile.country ?? "") !== "") {
    subtitle = stripXmlControlChars(profile.country!.toUpperCase());
  }

  const displayNameY = subtitle === "" ? 44 : 35;

  const rawHeadline = stripXmlControlChars(
    statusHeadlineFor(profile, statusTag),
  );
  let headlineSize = 18;
  let headlineMax = 22;
  if (runeLength(rawHeadline) > 22) {
    headlineSize = 14;
    headlineMax = 29;
  }

  let rightKicker = "STATUS";
  let rightTitle = statusTag;
  if (!profile.is_public) {
    rightKicker = "PROFILE";
    rightTitle = "PRIVATE";
  }

  const textX = showAvatar ? 72 : 20;
  const minimalTextX = showAvatar ? 52 : 12;

  const cleanGame = stripXmlControlChars(profile.current_game ?? "");
  const minimalStatusX = isInGame ? minimalTextX + 17 : minimalTextX + 11;
  const minimalRightText = isInGame
    ? truncateRunes(cleanGame, 24)
    : statusTag;

  const label = truncateRunes(
    stripXmlControlChars(opts.label),
    18,
  ).toUpperCase();
  const shieldRight = buildShieldRight(
    profile,
    opts,
    statusTag,
    isInGame,
    cleanGame,
    displayName,
  );
  const leftW = Math.max(
    68,
    10 + 12 + 6 + Math.ceil(runeLength(label) * 6.5) + 10,
  );
  const indicatorSpace = isInGame ? 16 : 11;
  const rightW = Math.max(
    72,
    10 + indicatorSpace + Math.ceil(runeLength(shieldRight) * 6.5) + 10,
  );
  const shieldLabelX = 28;
  const shieldIndicatorX = leftW + 10;
  const shieldRightTextX = shieldIndicatorX + indicatorSpace;

  let ariaLabel = isInGame
    ? `${displayName} playing ${cleanGame} on Steam`
    : `${displayName} Steam profile`;
  if (showLevel) {
    ariaLabel += `, Level ${levelText}`;
  }

  return {
    theme,
    showGridBg: opts.bg === "grid",
    displayName: truncateRunes(displayName, 19),
    displayInitial: firstRuneUpper(displayName),
    displayNameY,
    ariaLabel,
    subtitle,
    showAvatar,
    avatarDataUri,
    coverDataUri,
    isInGame,
    showStatus: opts.show.has("status"),
    statusTag,
    statusText: truncateRunes(statusText, 36),
    statusHeadline: truncateRunes(rawHeadline, headlineMax),
    headlineSize,
    statusColor,
    statusTextColor,
    showLevel,
    levelText,
    levelBadgeX,
    levelBadgeWidth,
    levelIconX,
    levelTextX,
    metrics: buildMetrics(profile, opts),
    rightKicker,
    rightTitle,
    textX,
    minimalTextX,
    minimalRightText,
    minimalStatusX,
    label,
    shieldRightText: shieldRight,
    shieldLeftWidth: leftW,
    shieldRightWidth: rightW,
    shieldTotalWidth: leftW + rightW,
    shieldBorderWidth: leftW + rightW - 1,
    shieldLabelX,
    shieldIndicatorX,
    shieldRightTextX,
  };
}

export function renderCard(data: BadgeViewData): string {
  const t = data.theme;

  const gridDef = data.showGridBg
    ? `
      <pattern id="st-card-grid" width="12" height="12" patternUnits="userSpaceOnUse">
        <path d="M 12 0 L 0 0 0 12" fill="none" stroke="${esc(t.gridInk)}" stroke-width="0.6" stroke-opacity="${esc(t.gridOpacity)}"/>
      </pattern>`
    : "";

  const gridBg = data.showGridBg
    ? `
    <g clip-path="url(#st-card-left-bg)">
      <g class="st-grid-scroll">
        <rect x="0" y="0" width="372" height="162" fill="url(#st-card-grid)"/>
        <rect x="24" y="12" width="12" height="12" fill="${esc(t.gridInk)}" fill-opacity="${esc(t.cellOpacity)}" class="st-c3"/>
        <rect x="36" y="60" width="12" height="12" fill="${esc(t.accent)}" fill-opacity="${esc(t.cellOpacity)}" class="st-c1"/>
        <rect x="84" y="120" width="12" height="12" fill="${esc(t.live)}" fill-opacity="${esc(t.cellOpacity)}" class="st-c5"/>
        <rect x="132" y="24" width="12" height="12" fill="${esc(t.gridInk)}" fill-opacity="${esc(t.cellOpacity)}" class="st-c2"/>
        <rect x="156" y="96" width="12" height="12" fill="${esc(t.accent)}" fill-opacity="${esc(t.cellOpacity)}" class="st-c4"/>
        <rect x="204" y="48" width="12" height="12" fill="${esc(t.gridInk)}" fill-opacity="${esc(t.cellOpacity)}" class="st-c1"/>
        <rect x="240" y="120" width="12" height="12" fill="${esc(t.accent)}" fill-opacity="${esc(t.cellOpacity)}" class="st-c3"/>
        <rect x="276" y="84" width="12" height="12" fill="${esc(t.live)}" fill-opacity="${esc(t.cellOpacity)}" class="st-c2"/>
        <rect x="300" y="24" width="12" height="12" fill="${esc(t.gridInk)}" fill-opacity="${esc(t.cellOpacity)}" class="st-c4"/>
        <rect x="336" y="108" width="12" height="12" fill="${esc(t.live)}" fill-opacity="${esc(t.cellOpacity)}" class="st-c5"/>
      </g>
    </g>`
    : "";

  const rightPanel = data.coverDataUri
    ? `<image href="${data.coverDataUri}" x="360" y="0" width="100" height="150" preserveAspectRatio="xMidYMid slice"/>`
    : `<rect x="360" y="0" width="100" height="150" fill="${esc(t.panelAlt)}"/>
      <g class="st-bg-drift">
        <line x1="296" y1="160" x2="346" y2="-10" stroke="${esc(t.bgLine)}" stroke-width="14"/>
        <line x1="340" y1="160" x2="390" y2="-10" stroke="${esc(t.bgLine)}" stroke-width="14"/>
        <line x1="384" y1="160" x2="434" y2="-10" stroke="${esc(t.bgLine)}" stroke-width="14"/>
        <line x1="428" y1="160" x2="478" y2="-10" stroke="${esc(t.bgLine)}" stroke-width="14"/>
        <line x1="472" y1="160" x2="522" y2="-10" stroke="${esc(t.bgLine)}" stroke-width="14"/>
      </g>
      <text x="410" y="72" text-anchor="middle" font-family="${MONO_FONT_FAMILY}" font-size="8.5" font-weight="600" letter-spacing="1.2" fill="${esc(t.mutedText)}">${esc(data.rightKicker)}</text>
      <text x="410" y="88" text-anchor="middle" font-family="${MONO_FONT_FAMILY}" font-size="10.5" font-weight="700" letter-spacing="0.6" fill="${esc(t.primaryText)}">${esc(data.rightTitle)}</text>`;

  let avatarSvg = "";
  if (data.showAvatar) {
    avatarSvg = data.avatarDataUri
      ? `
        <image href="${data.avatarDataUri}" x="20" y="18" width="40" height="40" preserveAspectRatio="xMidYMid slice"/>
        <rect x="20.5" y="18.5" width="39" height="39" fill="none" stroke="${esc(t.border)}" stroke-width="1"/>`
      : `
        <rect x="20" y="18" width="40" height="40" fill="url(#st-card-avbg)"/>
        <text x="40" y="44.5" text-anchor="middle" font-family="${MONO_FONT_FAMILY}" font-size="16" font-weight="700" fill="#ffffff">${esc(data.displayInitial)}</text>`;
  }

  const subtitleSvg = data.subtitle
    ? `\n    <text x="${data.textX}" y="51" font-family="${MONO_FONT_FAMILY}" font-size="9.5" font-weight="600" letter-spacing="0.2" fill="${esc(t.mutedText)}">${esc(data.subtitle)}</text>`
    : "";

  const levelSvg = data.showLevel
    ? `
      <rect x="${data.levelBadgeX}" y="25" width="${data.levelBadgeWidth}" height="24" fill="${esc(t.panelAlt)}" stroke="${esc(t.border)}" stroke-width="1"/>
      <g transform="translate(${data.levelIconX}, 31) scale(0.5)">
        <path fill="${esc(t.mutedText)}" d="${STEAM_GLYPH_PATH}"/>
      </g>
      <text x="${data.levelTextX}" y="40.5" font-family="${MONO_FONT_FAMILY}" font-size="10" font-weight="600" fill="${esc(t.primaryText)}">LVL ${esc(data.levelText)}</text>`
    : `
      <g transform="translate(324, 30) scale(0.6667)">
        <path fill="${esc(t.mutedText)}" d="${STEAM_GLYPH_PATH}"/>
      </g>`;

  let statusSvg = "";
  if (data.showStatus) {
    const indicator = data.isInGame
      ? `
        <g transform="translate(20, 84)">
          <rect x="0" y="2" width="2.5" height="8" fill="${esc(data.statusColor)}" class="st-b1"/>
          <rect x="4.5" y="0" width="2.5" height="10" fill="${esc(data.statusColor)}" class="st-b2"/>
          <rect x="9" y="3" width="2.5" height="7" fill="${esc(data.statusColor)}" class="st-b3"/>
        </g>
        <text x="38" y="93.5" font-family="${MONO_FONT_FAMILY}" font-size="9.5" font-weight="600" letter-spacing="0.8" fill="${esc(data.statusTextColor)}">${esc(data.statusTag)}</text>`
      : `
        <rect x="20" y="87" width="6" height="6" fill="${esc(data.statusColor)}"/>
        <text x="32" y="93.5" font-family="${MONO_FONT_FAMILY}" font-size="9.5" font-weight="600" letter-spacing="0.8" fill="${esc(data.statusTextColor)}">${esc(data.statusTag)}</text>`;

    statusSvg = `${indicator}
      <text x="20" y="114" font-family="${MONO_FONT_FAMILY}" font-size="${data.headlineSize}" font-weight="700" letter-spacing="-0.3" fill="${esc(t.primaryText)}">${esc(data.statusHeadline)}</text>`;
  }

  const hasMetrics = data.metrics.length > 0;
  const headerOnly = !data.showStatus && !hasMetrics;

  let metricsSvg = "";
  if (hasMetrics) {
    const tspans = data.metrics
      .map((m, i) => {
        const val =
          i > 0
            ? `<tspan dx="7" fill="${esc(t.mutedText)}">/</tspan><tspan dx="7" font-weight="600" fill="${esc(t.primaryText)}">${esc(m.value)}</tspan>`
            : `<tspan font-weight="600" fill="${esc(t.primaryText)}">${esc(m.value)}</tspan>`;
        const lbl = m.label ? ` ${esc(m.label)}` : "";
        return `${val}${lbl}`;
      })
      .join("");
    if (data.showStatus) {
      metricsSvg = `
      <text x="20" y="135" font-family="${MONO_FONT_FAMILY}" font-size="10.5" font-weight="500" fill="${esc(t.secondaryText)}">${tspans}</text>`;
    } else {
      const hasGames = data.metrics.some((m) => m.label === "games" || m.label === "total");
      const hasRecent = data.metrics.some((m) => m.label === "2w");
      const metricsKicker = hasGames && hasRecent ? "STATS" : hasRecent ? "RECENT" : "LIBRARY";
      metricsSvg = `
      <text x="20" y="95" font-family="${MONO_FONT_FAMILY}" font-size="9" font-weight="600" letter-spacing="0.8" fill="${esc(t.mutedText)}">${metricsKicker}</text>
      <text x="20" y="117" font-family="${MONO_FONT_FAMILY}" font-size="13" font-weight="500" fill="${esc(t.secondaryText)}">${tspans}</text>`;
    }
  }

  const headerContent = `${avatarSvg}

    <text x="${data.textX}" y="${data.displayNameY}" font-family="${MONO_FONT_FAMILY}" font-size="15" font-weight="700" letter-spacing="-0.2" fill="${esc(t.primaryText)}">${esc(data.displayName)}</text>${subtitleSvg}${levelSvg}`;

  const bodyContent = headerOnly
    ? `<g transform="translate(0, 37)">${headerContent}
  </g>`
    : `${headerContent}

    <line x1="20" y1="71" x2="340" y2="71" stroke="${esc(t.border)}" stroke-width="1" stroke-opacity="0.7"/>${statusSvg}${metricsSvg}`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="460" height="150" viewBox="0 0 460 150" role="img" aria-label="${esc(data.ariaLabel)}">
  <defs>
    <clipPath id="st-card-left">
      <rect x="0" y="0" width="356" height="150"/>
    </clipPath>
    <clipPath id="st-card-left-bg">
      <rect x="0" y="0" width="360" height="150"/>
    </clipPath>
    <clipPath id="st-card-right">
      <rect x="360" y="0" width="100" height="150"/>
    </clipPath>
    <linearGradient id="st-card-avbg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${esc(t.avatarBgA)}"/>
      <stop offset="100%" stop-color="${esc(t.avatarBgB)}"/>
    </linearGradient>${gridDef}
  </defs>

  <style>
    @media (prefers-reduced-motion: no-preference) {
      .st-bg-drift {
        animation: st-pan 10s linear infinite;
      }
      .st-grid-scroll {
        animation: st-gpan 6s linear infinite;
      }
      .st-c1 { animation: st-c1-blink 6s ease-in-out infinite; }
      .st-c2 { animation: st-c2-blink 6s ease-in-out infinite; }
      .st-c3 { animation: st-c3-blink 6s ease-in-out infinite; }
      .st-c4 { animation: st-c4-blink 6s ease-in-out infinite; }
      .st-c5 { animation: st-c5-blink 6s ease-in-out infinite; }
      .st-b1 {
        transform-origin: 1.25px 10px;
        animation: st-bar 1.1s ease-in-out infinite;
      }
      .st-b2 {
        transform-origin: 5.75px 10px;
        animation: st-bar 1.1s ease-in-out 0.28s infinite;
      }
      .st-b3 {
        transform-origin: 10.25px 10px;
        animation: st-bar 1.1s ease-in-out 0.56s infinite;
      }
    }
    @keyframes st-pan {
      0%   { transform: translateX(0px); }
      100% { transform: translateX(44px); }
    }
    @keyframes st-gpan {
      0%   { transform: translate(0px, 0px); }
      100% { transform: translate(-12px, -12px); }
    }
    @keyframes st-c1-blink {
      0%, 100% { opacity: 0; }
      15%, 30% { opacity: 1; }
      45%      { opacity: 0; }
    }
    @keyframes st-c2-blink {
      0%, 28%, 68%, 100% { opacity: 0; }
      42%, 56%           { opacity: 1; }
    }
    @keyframes st-c3-blink {
      0%, 48%, 90%, 100% { opacity: 0; }
      62%, 76%           { opacity: 1; }
    }
    @keyframes st-c4-blink {
      0%, 10%, 52%, 100% { opacity: 0; }
      24%, 38%           { opacity: 1; }
    }
    @keyframes st-c5-blink {
      0%, 60%, 96%, 100% { opacity: 0; }
      72%, 84%           { opacity: 1; }
    }
    @keyframes st-bar {
      0%, 100% { transform: scaleY(0.35); }
      50%      { transform: scaleY(1); }
    }
  </style>

  <rect x="0" y="0" width="460" height="150" fill="${esc(t.background)}"/>${gridBg}

  <!-- Right poster panel (exact 2:3 ratio: 100x150 matches Steam library_600x900.jpg with zero cropping) -->
  <g clip-path="url(#st-card-right)">
    ${rightPanel}
  </g>

  <line x1="360" y1="0" x2="360" y2="150" stroke="${esc(t.border)}" stroke-width="1"/>

  <g clip-path="url(#st-card-left)">${bodyContent}
  </g>

  <rect x="0.5" y="0.5" width="459" height="149" fill="none" stroke="${esc(t.border)}" stroke-width="1"/>
</svg>`;
}

export function renderShield(data: BadgeViewData): string {
  const t = data.theme;

  const indicatorSvg = data.isInGame
    ? `<g transform="translate(${data.shieldIndicatorX}, 6.5)">
      <rect x="0" y="2" width="2.2" height="6" fill="${esc(data.statusColor)}" class="st-sb1"/>
      <rect x="4" y="0" width="2.2" height="8" fill="${esc(data.statusColor)}" class="st-sb2"/>
      <rect x="8" y="3" width="2.2" height="5" fill="${esc(data.statusColor)}" class="st-sb3"/>
    </g>`
    : `<rect x="${data.shieldIndicatorX}" y="8.5" width="5" height="5" fill="${esc(data.statusColor)}"/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${data.shieldTotalWidth}" height="22" viewBox="0 0 ${data.shieldTotalWidth} 22" role="img" aria-label="${esc(data.label)}: ${esc(data.shieldRightText)}">
  <style>
    @media (prefers-reduced-motion: no-preference) {
      .st-sb1 {
        transform-origin: 1.1px 8px;
        animation: st-sbar 1.1s ease-in-out infinite;
      }
      .st-sb2 {
        transform-origin: 5.1px 8px;
        animation: st-sbar 1.1s ease-in-out 0.28s infinite;
      }
      .st-sb3 {
        transform-origin: 9.1px 8px;
        animation: st-sbar 1.1s ease-in-out 0.56s infinite;
      }
    }
    @keyframes st-sbar {
      0%, 100% { transform: scaleY(0.35); }
      50%      { transform: scaleY(1); }
    }
  </style>

  <rect x="0" y="0" width="${data.shieldLeftWidth}" height="22" fill="${esc(t.panelAlt)}"/>
  <rect x="${data.shieldLeftWidth}" y="0" width="${data.shieldRightWidth}" height="22" fill="${esc(t.background)}"/>
  <rect x="${data.shieldLeftWidth}" y="20" width="${data.shieldRightWidth}" height="2" fill="${esc(data.statusColor)}"/>
  <line x1="${data.shieldLeftWidth}" y1="0" x2="${data.shieldLeftWidth}" y2="22" stroke="${esc(t.border)}" stroke-width="1"/>

  <g transform="translate(10, 5) scale(0.5)">
    <path fill="${esc(t.mutedText)}" d="${STEAM_GLYPH_PATH}"/>
  </g>

  <text x="${data.shieldLabelX}" y="14.5" font-family="${MONO_FONT_FAMILY}" font-size="10" font-weight="600" letter-spacing="0.4" fill="${esc(t.primaryText)}">${esc(data.label)}</text>

  ${indicatorSvg}

  <text x="${data.shieldRightTextX}" y="14.5" font-family="${MONO_FONT_FAMILY}" font-size="10" font-weight="600" letter-spacing="0.3" fill="${esc(t.primaryText)}">${esc(data.shieldRightText)}</text>

  <rect x="0.5" y="0.5" width="${data.shieldBorderWidth}" height="21" fill="none" stroke="${esc(t.border)}" stroke-width="1"/>
</svg>`;
}

export function renderMinimal(data: BadgeViewData): string {
  const t = data.theme;

  const gridDef = data.showGridBg
    ? `
      <pattern id="st-mini-grid" width="12" height="12" patternUnits="userSpaceOnUse">
        <path d="M 12 0 L 0 0 0 12" fill="none" stroke="${esc(t.gridInk)}" stroke-width="0.6" stroke-opacity="${esc(t.gridOpacity)}"/>
      </pattern>`
    : "";

  const gridBg = data.showGridBg
    ? `
  <g clip-path="url(#st-mini-clip)">
    <g class="st-mgrid">
      <rect x="0" y="0" width="312" height="64" fill="url(#st-mini-grid)"/>
    </g>
  </g>`
    : "";

  let avatarSvg = "";
  if (data.showAvatar) {
    avatarSvg = data.avatarDataUri
      ? `
      <image href="${data.avatarDataUri}" x="10" y="10" width="32" height="32" preserveAspectRatio="xMidYMid slice"/>
      <rect x="10.5" y="10.5" width="31" height="31" fill="none" stroke="${esc(t.border)}" stroke-width="1"/>`
      : `
      <rect x="10" y="10" width="32" height="32" fill="url(#st-mini-avbg)" stroke="${esc(t.border)}" stroke-width="1"/>
      <text x="26" y="31.5" text-anchor="middle" font-family="${MONO_FONT_FAMILY}" font-size="13" font-weight="700" fill="#ffffff">${esc(data.displayInitial)}</text>`;
  }

  let statusSvg = "";
  if (data.showStatus) {
    const indicator = data.isInGame
      ? `
      <g transform="translate(${data.minimalTextX}, 29.5)">
        <rect x="0" y="2" width="2.2" height="6" fill="${esc(data.statusColor)}" class="st-mb1"/>
        <rect x="4" y="0" width="2.2" height="8" fill="${esc(data.statusColor)}" class="st-mb2"/>
        <rect x="8" y="3" width="2.2" height="5" fill="${esc(data.statusColor)}" class="st-mb3"/>
      </g>`
      : `
      <rect x="${data.minimalTextX}" y="32" width="5" height="5" fill="${esc(data.statusColor)}"/>`;

    statusSvg = `${indicator}
      <text x="${data.minimalStatusX}" y="38" font-family="${MONO_FONT_FAMILY}" font-size="10" font-weight="600" letter-spacing="0.3" fill="${esc(data.statusTextColor)}">${esc(data.minimalRightText)}</text>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="52" viewBox="0 0 300 52" role="img" aria-label="${esc(data.ariaLabel)}">
  <defs>
    <clipPath id="st-mini-clip">
      <rect x="0" y="0" width="300" height="52"/>
    </clipPath>
    <clipPath id="st-mini-text">
      <rect x="0" y="0" width="270" height="52"/>
    </clipPath>
    <linearGradient id="st-mini-avbg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${esc(t.avatarBgA)}"/>
      <stop offset="100%" stop-color="${esc(t.avatarBgB)}"/>
    </linearGradient>${gridDef}
  </defs>

  <style>
    @media (prefers-reduced-motion: no-preference) {
      .st-mgrid {
        animation: st-mgpan 6s linear infinite;
      }
      .st-mb1 {
        transform-origin: 1.1px 8px;
        animation: st-mbar 1.1s ease-in-out infinite;
      }
      .st-mb2 {
        transform-origin: 5.1px 8px;
        animation: st-mbar 1.1s ease-in-out 0.28s infinite;
      }
      .st-mb3 {
        transform-origin: 9.1px 8px;
        animation: st-mbar 1.1s ease-in-out 0.56s infinite;
      }
    }
    @keyframes st-mgpan {
      0%   { transform: translate(0px, 0px); }
      100% { transform: translate(-12px, -12px); }
    }
    @keyframes st-mbar {
      0%, 100% { transform: scaleY(0.35); }
      50%      { transform: scaleY(1); }
    }
  </style>

  <rect x="0" y="0" width="300" height="52" fill="${esc(t.background)}"/>${gridBg}

  <g clip-path="url(#st-mini-text)">${avatarSvg}

    <text x="${data.minimalTextX}" y="22.5" font-family="${MONO_FONT_FAMILY}" font-size="12.5" font-weight="700" letter-spacing="-0.2" fill="${esc(t.primaryText)}">${esc(data.displayName)}</text>${statusSvg}
  </g>

  <g transform="translate(276, 12) scale(0.5833)">
    <path fill="${esc(t.mutedText)}" d="${STEAM_GLYPH_PATH}"/>
  </g>

  <rect x="0.5" y="0.5" width="299" height="51" fill="none" stroke="${esc(t.border)}" stroke-width="1"/>
</svg>`;
}

export function renderBadgeSvg(
  profile: UserProfile,
  opts: BadgeOptions,
  assets?: BadgeAssets,
): string {
  const data = buildViewData(profile, opts, assets);
  switch (opts.style) {
    case "card":
      return renderCard(data);
    case "shield":
      return renderShield(data);
    case "minimal":
      return renderMinimal(data);
  }
}
