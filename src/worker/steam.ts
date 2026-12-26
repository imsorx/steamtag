import { isSteamId64, isValidVanity } from "../shared/options";
import type { FetchOptions, PlayerBans, RecentGame, UserProfile } from "../shared/types";

const DEFAULT_BASE_URL = "https://api.steampowered.com";
const STEAM_FETCH_TIMEOUT_MS = 5000;

export type SteamErrorKind = "invalid_input" | "not_found" | "upstream";

export class SteamError extends Error {
  readonly kind: SteamErrorKind;

  constructor(kind: SteamErrorKind, message: string) {
    super(message);
    this.name = "SteamError";
    this.kind = kind;
  }
}

export type FetchFn = (...args: Parameters<typeof fetch>) => Promise<Response>;

export interface SteamClientOptions {
  apiKey: string;
  baseUrl?: string;
  fetchFn?: FetchFn;
  now?: () => Date;
}

interface ResolveVanityResponse {
  response?: {
    steamid?: string;
    success?: number;
    message?: string;
  };
}

interface PlayerSummary {
  steamid?: string;
  communityvisibilitystate?: number;
  personaname?: string;
  profileurl?: string;
  avatar?: string;
  avatarmedium?: string;
  avatarfull?: string;
  personastate?: number;
  loccountrycode?: string;
  gameid?: string;
  gameextrainfo?: string;
  lastlogoff?: number;
}

interface PlayerSummariesResponse {
  response?: {
    players?: PlayerSummary[];
  };
}

interface SteamLevelResponse {
  response?: {
    player_level?: number;
  };
}

interface OwnedGamesResponse {
  response?: {
    game_count?: number;
    games?: Array<{
      playtime_forever?: number;
    }>;
  };
}

interface RecentlyPlayedResponse {
  response?: {
    total_count?: number;
    games?: Array<{
      appid?: number;
      name?: string;
      playtime_2weeks?: number;
    }>;
  };
}

interface PlayerBansResponse {
  players?: Array<{
    SteamId?: string;
    CommunityBanned?: boolean;
    VACBanned?: boolean;
    NumberOfVACBans?: number;
    DaysSinceLastBan?: number;
    NumberOfGameBans?: number;
  }>;
}

interface OwnedGamesData {
  count: number;
  totalHours: number;
}

function mapPersonaState(state: number): string {
  switch (state) {
    case 1:
      return "online";
    case 2:
      return "busy";
    case 3:
      return "away";
    case 4:
      return "snooze";
    case 5:
      return "looking_to_trade";
    case 6:
      return "looking_to_play";
    default:
      return "offline";
  }
}

function roundHours(minutes: number): number {
  return Math.round((minutes / 60) * 10) / 10;
}

export class SteamClient {
  private readonly apiKey: string;
  private readonly encodedApiKey: string;
  private readonly baseUrl: string;
  private readonly fetchFn: FetchFn;
  private readonly now: () => Date;

  constructor(opts: SteamClientOptions) {
    this.apiKey = opts.apiKey;
    this.encodedApiKey = encodeURIComponent(opts.apiKey);
    this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.fetchFn = opts.fetchFn ?? ((input, init) => fetch(input, init));
    this.now = opts.now ?? (() => new Date());
  }

  async resolveSteamId(username: string): Promise<string> {
    const clean = username.trim();
    if (isSteamId64(clean)) {
      return clean;
    }
    if (!isValidVanity(clean)) {
      throw new SteamError("invalid_input", `invalid steam username or id: "${clean}"`);
    }

    const endpoint = `${this.baseUrl}/ISteamUser/ResolveVanityURL/v1/?key=${this.encodedApiKey}&vanityurl=${encodeURIComponent(clean)}`;
    const data = await this.getJson<ResolveVanityResponse>(endpoint);
    if (data.response?.success !== 1 || !data.response.steamid) {
      throw new SteamError("not_found", `steam user not found: vanity "${clean}"`);
    }
    return data.response.steamid;
  }

  async getUserProfile(username: string, opts: FetchOptions): Promise<UserProfile> {
    const cleanUsername = username.trim();
    const steamId = await this.resolveSteamId(cleanUsername);

    const [summary, level, owned, recent, bans] = await Promise.all([
      this.fetchPlayerSummary(steamId),
      opts.includeLevel ? this.fetchSteamLevel(steamId).catch(() => undefined) : Promise.resolve(undefined),
      opts.includeGames ? this.fetchOwnedGames(steamId).catch(() => undefined) : Promise.resolve(undefined),
      opts.includeRecent ? this.fetchRecentlyPlayed(steamId).catch(() => undefined) : Promise.resolve(undefined),
      opts.includeBans ? this.fetchPlayerBans(steamId).catch(() => undefined) : Promise.resolve(undefined),
    ]);

    const avatarUrl = summary.avatarfull || summary.avatarmedium || summary.avatar || "";
    const statusCode = summary.personastate ?? 0;

    const profile: UserProfile = {
      steam_id: summary.steamid ?? steamId,
      username: cleanUsername,
      display_name: summary.personaname ?? "",
      profile_url: summary.profileurl ?? "",
      avatar_url: avatarUrl,
      status: mapPersonaState(statusCode),
      status_code: statusCode,
      is_public: summary.communityvisibilitystate === 3,
      fetched_at: this.now().toISOString(),
    };

    if (summary.gameextrainfo) {
      profile.current_game = summary.gameextrainfo;
    }
    if (summary.gameid) {
      profile.current_game_id = summary.gameid;
    }
    if (summary.loccountrycode) {
      profile.country = summary.loccountrycode;
    }
    if (level !== undefined) {
      profile.level = level;
    }
    if (owned !== undefined) {
      profile.games_count = owned.count;
      profile.total_playtime_hours = owned.totalHours;
    }
    if (recent !== undefined && recent.length > 0) {
      profile.recent_games = recent;
    }
    if (bans !== undefined) {
      profile.bans = bans;
    }
    if (summary.lastlogoff && summary.lastlogoff > 0) {
      profile.last_logoff = new Date(summary.lastlogoff * 1000).toISOString();
    }

    return profile;
  }

  private async fetchPlayerSummary(steamId: string): Promise<PlayerSummary> {
    const endpoint = `${this.baseUrl}/ISteamUser/GetPlayerSummaries/v2/?key=${this.encodedApiKey}&steamids=${encodeURIComponent(steamId)}`;
    const data = await this.getJson<PlayerSummariesResponse>(endpoint);
    const player = data.response?.players?.[0];
    if (!player) {
      throw new SteamError("not_found", `steam user not found: steamid ${steamId}`);
    }
    return player;
  }

  private async fetchSteamLevel(steamId: string): Promise<number | undefined> {
    const endpoint = `${this.baseUrl}/IPlayerService/GetSteamLevel/v1/?key=${this.encodedApiKey}&steamid=${encodeURIComponent(steamId)}`;
    const data = await this.getJson<SteamLevelResponse>(endpoint);
    return typeof data.response?.player_level === "number" ? data.response.player_level : undefined;
  }

  private async fetchOwnedGames(steamId: string): Promise<OwnedGamesData | undefined> {
    const endpoint = `${this.baseUrl}/IPlayerService/GetOwnedGames/v1/?key=${this.encodedApiKey}&steamid=${encodeURIComponent(steamId)}&include_played_free_games=1`;
    const data = await this.getJson<OwnedGamesResponse>(endpoint);
    const games = data.response?.games ?? [];
    const gameCount = data.response?.game_count ?? 0;

    // Private game details return an empty object with 0 games.
    if (gameCount === 0 && games.length === 0) {
      return undefined;
    }

    let totalMinutes = 0;
    for (const game of games) {
      totalMinutes += game.playtime_forever ?? 0;
    }

    return {
      count: gameCount === 0 ? games.length : gameCount,
      totalHours: roundHours(totalMinutes),
    };
  }

  private async fetchRecentlyPlayed(steamId: string): Promise<RecentGame[] | undefined> {
    const endpoint = `${this.baseUrl}/IPlayerService/GetRecentlyPlayedGames/v1/?key=${this.encodedApiKey}&steamid=${encodeURIComponent(steamId)}&count=5`;
    const data = await this.getJson<RecentlyPlayedResponse>(endpoint);
    const games = data.response?.games;
    if (!games || games.length === 0) {
      return undefined;
    }

    return games.map((g) => ({
      app_id: g.appid ?? 0,
      name: g.name ?? "",
      playtime_2weeks_hours: roundHours(g.playtime_2weeks ?? 0),
    }));
  }

  private async fetchPlayerBans(steamId: string): Promise<PlayerBans | undefined> {
    const endpoint = `${this.baseUrl}/ISteamUser/GetPlayerBans/v1/?key=${this.encodedApiKey}&steamids=${encodeURIComponent(steamId)}`;
    const data = await this.getJson<PlayerBansResponse>(endpoint);
    const b = data.players?.[0];
    if (!b) {
      return undefined;
    }

    return {
      community_banned: Boolean(b.CommunityBanned),
      vac_banned: Boolean(b.VACBanned),
      number_of_vac_bans: b.NumberOfVACBans ?? 0,
      number_of_game_bans: b.NumberOfGameBans ?? 0,
      days_since_last_ban: b.DaysSinceLastBan ?? 0,
    };
  }

  private async getJson<T>(endpoint: string): Promise<T> {
    let resp: Response;
    try {
      resp = await this.fetchFn(endpoint, {
        signal: AbortSignal.timeout(STEAM_FETCH_TIMEOUT_MS),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new SteamError("upstream", `steam upstream error: ${this.redact(msg)}`);
    }

    if (!resp.ok) {
      const rawText = await resp.text().catch(() => "");
      const snippet = this.redact(rawText.slice(0, 512).trim());
      throw new SteamError("upstream", `steam upstream error: status ${resp.status}: ${snippet}`);
    }

    try {
      return (await resp.json()) as T;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new SteamError("upstream", `steam upstream error: decode json: ${this.redact(msg)}`);
    }
  }

  private redact(text: string): string {
    if (!this.apiKey) {
      return text;
    }
    let out = text.split(this.apiKey).join("[REDACTED]");
    if (this.encodedApiKey && this.encodedApiKey !== this.apiKey) {
      out = out.split(this.encodedApiKey).join("[REDACTED]");
    }
    return out;
  }
}
