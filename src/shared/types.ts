export interface FetchOptions {
  includeLevel: boolean;
  includeGames: boolean;
  includeRecent: boolean;
  includeBans: boolean;
}

export interface RecentGame {
  app_id: number;
  name: string;
  playtime_2weeks_hours: number;
}

export interface PlayerBans {
  community_banned: boolean;
  vac_banned: boolean;
  number_of_vac_bans: number;
  number_of_game_bans: number;
  days_since_last_ban: number;
}

export interface UserProfile {
  steam_id: string;
  username: string;
  display_name: string;
  profile_url: string;
  avatar_url: string;
  status: string;
  status_code: number;
  current_game?: string;
  current_game_id?: string;
  country?: string;
  level?: number;
  games_count?: number;
  total_playtime_hours?: number;
  recent_games?: RecentGame[];
  bans?: PlayerBans;
  is_public: boolean;
  last_logoff?: string;
  fetched_at: string;
}

export type BadgeStyle = "card" | "shield" | "minimal";
export type BadgeThemeName = "dark" | "light" | "steam";
export type BadgeBg = "grid" | "none";
export type ShowField = "status" | "level" | "games" | "recent" | "avatar";

export interface BadgeOptions {
  style: BadgeStyle;
  theme: BadgeThemeName;
  bg: BadgeBg;
  show: Set<ShowField>;
  accent: string;
  label: string;
}

export interface Theme {
  background: string;
  panelAlt: string;
  bgLine: string;
  gridInk: string;
  gridOpacity: string;
  cellOpacity: string;
  primaryText: string;
  secondaryText: string;
  mutedText: string;
  accent: string;
  live: string;
  liveText: string;
  border: string;
  pillBg: string;
  avatarBgA: string;
  avatarBgB: string;
}

export type ResponseFormat = "json" | "svg";

export interface BadgeAssets {
  avatarDataUri?: string;
  coverDataUri?: string;
}
