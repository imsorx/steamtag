package steam

import "time"

// FetchOptions controls which optional Steam API endpoints are queried.
type FetchOptions struct {
	IncludeLevel  bool
	IncludeGames  bool
	IncludeRecent bool
	IncludeBans   bool
}

// RecentGame represents a recently played game normalized for JSON responses.
type RecentGame struct {
	AppID               int     `json:"app_id"`
	Name                string  `json:"name"`
	Playtime2WeeksHours float64 `json:"playtime_2weeks_hours"`
}

// PlayerBans represents Steam ban status when requested via include=bans.
type PlayerBans struct {
	CommunityBanned  bool `json:"community_banned"`
	VACBanned        bool `json:"vac_banned"`
	NumberOfVACBans  int  `json:"number_of_vac_bans"`
	NumberOfGameBans int  `json:"number_of_game_bans"`
	DaysSinceLastBan int  `json:"days_since_last_ban"`
}

// UserProfile is the normalized user profile and gaming summary returned by SteamTag.
type UserProfile struct {
	SteamID            string       `json:"steam_id"`
	Username           string       `json:"username"`
	DisplayName        string       `json:"display_name"`
	ProfileURL         string       `json:"profile_url"`
	AvatarURL          string       `json:"avatar_url"`
	Status             string       `json:"status"`
	StatusCode         int          `json:"status_code"`
	CurrentGame        string       `json:"current_game,omitempty"`
	CurrentGameID      string       `json:"current_game_id,omitempty"`
	Country            string       `json:"country,omitempty"`
	Level              *int         `json:"level,omitempty"`
	GamesCount         *int         `json:"games_count,omitempty"`
	TotalPlaytimeHours *float64     `json:"total_playtime_hours,omitempty"`
	RecentGames        []RecentGame `json:"recent_games,omitempty"`
	Bans               *PlayerBans  `json:"bans,omitempty"`
	IsPublic           bool         `json:"is_public"`
	LastLogoff         *time.Time   `json:"last_logoff,omitempty"`
	FetchedAt          time.Time    `json:"fetched_at"`
}

type resolveVanityResponse struct {
	Response struct {
		SteamID string `json:"steamid"`
		Success int    `json:"success"`
		Message string `json:"message"`
	} `json:"response"`
}

type playerSummariesResponse struct {
	Response struct {
		Players []playerSummary `json:"players"`
	} `json:"response"`
}

type playerSummary struct {
	SteamID                  string `json:"steamid"`
	CommunityVisibilityState int    `json:"communityvisibilitystate"`
	PersonaName              string `json:"personaname"`
	ProfileURL               string `json:"profileurl"`
	Avatar                   string `json:"avatar"`
	AvatarMedium             string `json:"avatarmedium"`
	AvatarFull               string `json:"avatarfull"`
	PersonaState             int    `json:"personastate"`
	LocCountryCode           string `json:"loccountrycode"`
	GameID                   string `json:"gameid"`
	GameExtraInfo            string `json:"gameextrainfo"`
	LastLogoff               int64  `json:"lastlogoff"`
}

type steamLevelResponse struct {
	Response struct {
		PlayerLevel *int `json:"player_level"`
	} `json:"response"`
}

type ownedGamesResponse struct {
	Response struct {
		GameCount int         `json:"game_count"`
		Games     []ownedGame `json:"games"`
	} `json:"response"`
}

type ownedGame struct {
	PlaytimeForever int `json:"playtime_forever"`
}

type recentlyPlayedResponse struct {
	Response struct {
		TotalCount int          `json:"total_count"`
		Games      []recentGame `json:"games"`
	} `json:"response"`
}

type recentGame struct {
	AppID          int    `json:"appid"`
	Name           string `json:"name"`
	Playtime2Weeks int    `json:"playtime_2weeks"`
}

type playerBansResponse struct {
	Players []playerBan `json:"players"`
}

type playerBan struct {
	SteamID          string `json:"SteamId"`
	CommunityBanned  bool   `json:"CommunityBanned"`
	VACBanned        bool   `json:"VACBanned"`
	NumberOfVACBans  int    `json:"NumberOfVACBans"`
	DaysSinceLastBan int    `json:"DaysSinceLastBan"`
	NumberOfGameBans int    `json:"NumberOfGameBans"`
}
