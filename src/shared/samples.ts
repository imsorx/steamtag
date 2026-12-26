import type { UserProfile } from "./types";

export const SAMPLE_AVATAR_DATA_URI = "";

export const SAMPLE_PROFILES: Record<
  "online" | "in-game" | "offline" | "private",
  UserProfile
> = {
  online: {
    steam_id: "76561198000000001",
    username: "example_user",
    display_name: "Example Player",
    profile_url: "https://steamcommunity.com/id/example_user/",
    avatar_url: "",
    status: "online",
    status_code: 1,
    country: "US",
    level: 42,
    games_count: 148,
    total_playtime_hours: 1842.5,
    recent_games: [
      {
        app_id: 730,
        name: "Counter-Strike 2",
        playtime_2weeks_hours: 14.2,
      },
    ],
    is_public: true,
    last_logoff: "2026-12-26T10:00:00.000Z",
    fetched_at: "2026-12-26T12:00:00.000Z",
  },
  "in-game": {
    steam_id: "76561198000000001",
    username: "example_user",
    display_name: "Example Player",
    profile_url: "https://steamcommunity.com/id/example_user/",
    avatar_url: "",
    status: "online",
    status_code: 1,
    current_game: "THE FINALS",
    current_game_id: "2073850",
    country: "US",
    level: 42,
    games_count: 148,
    total_playtime_hours: 1842.5,
    recent_games: [
      {
        app_id: 2073850,
        name: "THE FINALS",
        playtime_2weeks_hours: 39.7,
      },
    ],
    is_public: true,
    last_logoff: "2026-12-26T10:00:00.000Z",
    fetched_at: "2026-12-26T12:00:00.000Z",
  },
  offline: {
    steam_id: "76561198000000001",
    username: "example_user",
    display_name: "Example Player",
    profile_url: "https://steamcommunity.com/id/example_user/",
    avatar_url: "",
    status: "offline",
    status_code: 0,
    country: "US",
    level: 42,
    games_count: 148,
    total_playtime_hours: 1842.5,
    recent_games: [
      {
        app_id: 730,
        name: "Counter-Strike 2",
        playtime_2weeks_hours: 8.5,
      },
    ],
    is_public: true,
    last_logoff: "2026-12-26T09:00:00.000Z",
    fetched_at: "2026-12-26T12:00:00.000Z",
  },
  private: {
    steam_id: "76561198000000002",
    username: "private_user",
    display_name: "Private Player",
    profile_url: "https://steamcommunity.com/id/private_user/",
    avatar_url: "",
    status: "offline",
    status_code: 0,
    is_public: false,
    fetched_at: "2026-12-26T12:00:00.000Z",
  },
};
