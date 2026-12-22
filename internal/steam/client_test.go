package steam

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestGetUserProfile_VanityAndAllIncludes(t *testing.T) {
	fixedTime := time.Date(2026, 12, 12, 6, 40, 0, 0, time.UTC)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/ISteamUser/ResolveVanityURL/v1/":
			if got := r.URL.Query().Get("vanityurl"); got != "gaben" {
				t.Fatalf("expected vanityurl=gaben, got %q", got)
			}
			_, _ = w.Write([]byte(`{"response":{"steamid":"76561198000000000","success":1}}`))
		case "/ISteamUser/GetPlayerSummaries/v2/":
			_, _ = w.Write([]byte(`{
				"response": {
					"players": [{
						"steamid": "76561198000000000",
						"communityvisibilitystate": 3,
						"personaname": "Gabe",
						"profileurl": "https://steamcommunity.com/id/gaben/",
						"avatarfull": "https://avatars.steamstatic.com/full.jpg",
						"personastate": 1,
						"loccountrycode": "US",
						"gameid": "730",
						"gameextrainfo": "Counter-Strike 2",
						"lastlogoff": 1700000000
					}]
				}
			}`))
		case "/IPlayerService/GetSteamLevel/v1/":
			_, _ = w.Write([]byte(`{"response":{"player_level":42}}`))
		case "/IPlayerService/GetOwnedGames/v1/":
			_, _ = w.Write([]byte(`{
				"response": {
					"game_count": 2,
					"games": [
						{"appid": 730, "name": "Counter-Strike 2", "playtime_forever": 600},
						{"appid": 440, "name": "Team Fortress 2", "playtime_forever": 95}
					]
				}
			}`))
		case "/IPlayerService/GetRecentlyPlayedGames/v1/":
			_, _ = w.Write([]byte(`{
				"response": {
					"total_count": 1,
					"games": [
						{"appid": 730, "name": "Counter-Strike 2", "playtime_2weeks": 744}
					]
				}
			}`))
		case "/ISteamUser/GetPlayerBans/v1/":
			_, _ = w.Write([]byte(`{
				"players": [{
					"SteamId": "76561198000000000",
					"CommunityBanned": false,
					"VACBanned": false,
					"NumberOfVACBans": 0,
					"DaysSinceLastBan": 0,
					"NumberOfGameBans": 0
				}]
			}`))
		default:
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
	}))
	defer srv.Close()

	client := NewClient("test-key", WithBaseURL(srv.URL), WithClock(func() time.Time { return fixedTime }))
	profile, err := client.GetUserProfile(context.Background(), "gaben", FetchOptions{
		IncludeLevel:  true,
		IncludeGames:  true,
		IncludeRecent: true,
		IncludeBans:   true,
	})
	if err != nil {
		t.Fatalf("GetUserProfile returned unexpected error: %v", err)
	}

	if profile.SteamID != "76561198000000000" {
		t.Errorf("SteamID = %q, want 76561198000000000", profile.SteamID)
	}
	if profile.DisplayName != "Gabe" {
		t.Errorf("DisplayName = %q, want Gabe", profile.DisplayName)
	}
	if profile.Status != "online" || profile.StatusCode != 1 {
		t.Errorf("Status = %q (%d), want online (1)", profile.Status, profile.StatusCode)
	}
	if profile.CurrentGame != "Counter-Strike 2" || profile.CurrentGameID != "730" {
		t.Errorf("CurrentGame = %q (%q), want Counter-Strike 2 (730)", profile.CurrentGame, profile.CurrentGameID)
	}
	if profile.Level == nil || *profile.Level != 42 {
		t.Errorf("Level = %v, want 42", profile.Level)
	}
	if profile.GamesCount == nil || *profile.GamesCount != 2 {
		t.Errorf("GamesCount = %v, want 2", profile.GamesCount)
	}
	if profile.TotalPlaytimeHours == nil || *profile.TotalPlaytimeHours != 11.6 {
		t.Errorf("TotalPlaytimeHours = %v, want 11.6", profile.TotalPlaytimeHours)
	}
	if len(profile.RecentGames) != 1 || profile.RecentGames[0].Playtime2WeeksHours != 12.4 {
		t.Errorf("RecentGames = %+v, want 1 game with 12.4h", profile.RecentGames)
	}
	if profile.Bans == nil || profile.Bans.VACBanned {
		t.Errorf("Bans = %+v, want non-nil with VACBanned=false", profile.Bans)
	}
	if !profile.IsPublic {
		t.Errorf("IsPublic = false, want true")
	}
	wantLogoff := time.Unix(1700000000, 0).UTC()
	if profile.LastLogoff == nil || !profile.LastLogoff.Equal(wantLogoff) {
		t.Errorf("LastLogoff = %v, want %v", profile.LastLogoff, wantLogoff)
	}
	if !profile.FetchedAt.Equal(fixedTime) {
		t.Errorf("FetchedAt = %v, want %v", profile.FetchedAt, fixedTime)
	}
}

func TestGetUserProfile_DirectSteamID64SkipsVanity(t *testing.T) {
	var vanityCalls atomic.Int32

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ISteamUser/ResolveVanityURL/v1/":
			vanityCalls.Add(1)
			w.WriteHeader(http.StatusInternalServerError)
		case "/ISteamUser/GetPlayerSummaries/v2/":
			_, _ = w.Write([]byte(`{
				"response": {
					"players": [{
						"steamid": "76561198000000001",
						"communityvisibilitystate": 1,
						"personaname": "PrivateUser",
						"profileurl": "https://steamcommunity.com/profiles/76561198000000001/",
						"avatar": "https://avatars.steamstatic.com/small.jpg",
						"personastate": 0
					}]
				}
			}`))
		case "/IPlayerService/GetSteamLevel/v1/":
			_, _ = w.Write([]byte(`{"response":{}}`))
		default:
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
	}))
	defer srv.Close()

	client := NewClient("test-key", WithBaseURL(srv.URL))
	profile, err := client.GetUserProfile(context.Background(), "76561198000000001", FetchOptions{IncludeLevel: true})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if vanityCalls.Load() != 0 {
		t.Errorf("expected 0 ResolveVanityURL calls, got %d", vanityCalls.Load())
	}
	if profile.IsPublic {
		t.Errorf("expected IsPublic=false for communityvisibilitystate=1")
	}
	if profile.AvatarURL != "https://avatars.steamstatic.com/small.jpg" {
		t.Errorf("AvatarURL = %q, want fallback small avatar", profile.AvatarURL)
	}
	if profile.Level != nil {
		t.Errorf("expected nil Level for private profile, got %v", *profile.Level)
	}
}

func TestGetUserProfile_BestEffortDegradesGracefully(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ISteamUser/GetPlayerSummaries/v2/":
			_, _ = w.Write([]byte(`{
				"response": {
					"players": [{
						"steamid": "76561198000000002",
						"communityvisibilitystate": 3,
						"personaname": "Resilient",
						"personastate": 3
					}]
				}
			}`))
		default:
			w.WriteHeader(http.StatusInternalServerError)
		}
	}))
	defer srv.Close()

	client := NewClient("test-key", WithBaseURL(srv.URL))
	profile, err := client.GetUserProfile(context.Background(), "76561198000000002", FetchOptions{
		IncludeGames:  true,
		IncludeRecent: true,
		IncludeBans:   true,
	})
	if err != nil {
		t.Fatalf("expected graceful degradation, got error: %v", err)
	}
	if profile.Status != "away" {
		t.Errorf("Status = %q, want away", profile.Status)
	}
	if profile.Level != nil || profile.GamesCount != nil || len(profile.RecentGames) != 0 || profile.Bans != nil {
		t.Errorf("expected optional fields to be nil/empty on upstream 500s, got %+v", profile)
	}
}

func TestGetUserProfile_Errors(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ISteamUser/ResolveVanityURL/v1/":
			_, _ = w.Write([]byte(`{"response":{"success":42,"message":"No match"}}`))
		case "/ISteamUser/GetPlayerSummaries/v2/":
			w.WriteHeader(http.StatusBadGateway)
		default:
			w.WriteHeader(http.StatusOK)
		}
	}))
	defer srv.Close()

	client := NewClient("test-key", WithBaseURL(srv.URL))

	if _, err := client.GetUserProfile(context.Background(), "bad!user", FetchOptions{}); !errors.Is(err, ErrInvalidInput) {
		t.Errorf("expected ErrInvalidInput, got %v", err)
	}
	if _, err := client.GetUserProfile(context.Background(), "nonexistent_user", FetchOptions{}); !errors.Is(err, ErrNotFound) {
		t.Errorf("expected ErrNotFound, got %v", err)
	}
	if _, err := client.GetUserProfile(context.Background(), "76561198000000003", FetchOptions{}); !errors.Is(err, ErrUpstream) {
		t.Errorf("expected ErrUpstream, got %v", err)
	}
}

func TestGetUserProfile_DoesNotLeakAPIKeyInErrors(t *testing.T) {
	const secretKey = "SUPER_SECRET_STEAM_KEY_12345"
	// Closed server forces *url.Error from httpClient.Do containing the request URL and ?key=.
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	srv.Close()

	client := NewClient(secretKey, WithBaseURL(srv.URL))
	_, err := client.GetUserProfile(context.Background(), "gaben", FetchOptions{})
	if err == nil {
		t.Fatal("expected error against closed server")
	}
	if strings.Contains(err.Error(), secretKey) {
		t.Fatalf("error leaked STEAM_API_KEY: %v", err)
	}
	if !errors.Is(err, ErrUpstream) {
		t.Errorf("expected ErrUpstream, got %v", err)
	}
}
