package steam

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
)

const (
	defaultBaseURL = "https://api.steampowered.com"
	defaultTimeout = 5 * time.Second
)

var (
	// ErrInvalidInput indicates a malformed username or SteamID64.
	ErrInvalidInput = errors.New("invalid steam username or id")
	// ErrNotFound indicates the Steam user or vanity URL could not be found.
	ErrNotFound = errors.New("steam user not found")
	// ErrUpstream indicates a Steam Web API failure or invalid response.
	ErrUpstream = errors.New("steam upstream error")

	steamID64Re = regexp.MustCompile(`^\d{17}$`)
	vanityRe    = regexp.MustCompile(`^[a-zA-Z0-9_-]{2,64}$`)
)

// Client queries the Steam Web API and normalizes player data.
type Client struct {
	apiKey     string
	baseURL    string
	httpClient *http.Client
	now        func() time.Time
}

// Option configures a Steam Client.
type Option func(*Client)

// WithBaseURL overrides the Steam API base URL (primarily for testing).
func WithBaseURL(baseURL string) Option {
	return func(c *Client) {
		c.baseURL = strings.TrimRight(baseURL, "/")
	}
}

// WithHTTPClient overrides the underlying HTTP client.
func WithHTTPClient(hc *http.Client) Option {
	return func(c *Client) {
		if hc != nil {
			c.httpClient = hc
		}
	}
}

// WithClock overrides the clock used for FetchedAt (primarily for testing).
func WithClock(now func() time.Time) Option {
	return func(c *Client) {
		if now != nil {
			c.now = now
		}
	}
}

// NewClient constructs a Steam Web API client.
func NewClient(apiKey string, opts ...Option) *Client {
	c := &Client{
		apiKey:  apiKey,
		baseURL: defaultBaseURL,
		httpClient: &http.Client{
			Timeout: defaultTimeout,
		},
		now: time.Now,
	}
	for _, opt := range opts {
		opt(c)
	}
	return c
}

// IsSteamID64 reports whether s matches a 17-digit SteamID64.
func IsSteamID64(s string) bool {
	return steamID64Re.MatchString(s)
}

// ResolveSteamID resolves a vanity URL name or validates a 17-digit SteamID64.
func (c *Client) ResolveSteamID(ctx context.Context, username string) (string, error) {
	username = strings.TrimSpace(username)
	if IsSteamID64(username) {
		return username, nil
	}
	if !vanityRe.MatchString(username) {
		return "", fmt.Errorf("%w: %q", ErrInvalidInput, username)
	}

	endpoint := fmt.Sprintf(
		"%s/ISteamUser/ResolveVanityURL/v1/?key=%s&vanityurl=%s",
		c.baseURL,
		url.QueryEscape(c.apiKey),
		url.QueryEscape(username),
	)

	var resp resolveVanityResponse
	if err := c.getJSON(ctx, endpoint, &resp); err != nil {
		return "", err
	}
	if resp.Response.Success != 1 || resp.Response.SteamID == "" {
		return "", fmt.Errorf("%w: vanity %q", ErrNotFound, username)
	}
	return resp.Response.SteamID, nil
}

// GetUserProfile fetches and normalizes a Steam user's profile and requested stats.
func (c *Client) GetUserProfile(ctx context.Context, username string, opts FetchOptions) (*UserProfile, error) {
	ctx, cancel := withDefaultTimeout(ctx, defaultTimeout)
	defer cancel()

	steamID, err := c.ResolveSteamID(ctx, username)
	if err != nil {
		return nil, err
	}

	reqCtx, cancelReq := context.WithCancelCause(ctx)
	defer cancelReq(nil)

	var (
		wg        sync.WaitGroup
		mu        sync.Mutex
		summary   *playerSummary
		level     *int
		owned     *ownedGamesData
		recent    []RecentGame
		bans      *PlayerBans
		fatalErr  error
	)

	// Required: GetPlayerSummaries
	wg.Add(1)
	go func() {
		defer wg.Done()
		s, err := c.fetchPlayerSummary(reqCtx, steamID)
		if err != nil {
			mu.Lock()
			if fatalErr == nil {
				fatalErr = err
			}
			mu.Unlock()
			cancelReq(err)
			return
		}
		mu.Lock()
		summary = s
		mu.Unlock()
	}()

	// Best-effort: GetSteamLevel
	if opts.IncludeLevel {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if lvl, err := c.fetchSteamLevel(reqCtx, steamID); err == nil && lvl != nil {
				mu.Lock()
				level = lvl
				mu.Unlock()
			}
		}()
	}

	// Best-effort: GetOwnedGames
	if opts.IncludeGames {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if og, err := c.fetchOwnedGames(reqCtx, steamID); err == nil && og != nil {
				mu.Lock()
				owned = og
				mu.Unlock()
			}
		}()
	}

	// Best-effort: GetRecentlyPlayedGames
	if opts.IncludeRecent {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if rg, err := c.fetchRecentlyPlayed(reqCtx, steamID); err == nil {
				mu.Lock()
				recent = rg
				mu.Unlock()
			}
		}()
	}

	// Best-effort: GetPlayerBans
	if opts.IncludeBans {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if b, err := c.fetchPlayerBans(reqCtx, steamID); err == nil && b != nil {
				mu.Lock()
				bans = b
				mu.Unlock()
			}
		}()
	}

	wg.Wait()

	if fatalErr != nil {
		return nil, fatalErr
	}
	if summary == nil {
		return nil, ErrNotFound
	}

	avatarURL := summary.AvatarFull
	if avatarURL == "" {
		avatarURL = summary.AvatarMedium
	}
	if avatarURL == "" {
		avatarURL = summary.Avatar
	}

	profile := &UserProfile{
		SteamID:       summary.SteamID,
		Username:      strings.TrimSpace(username),
		DisplayName:   summary.PersonaName,
		ProfileURL:    summary.ProfileURL,
		AvatarURL:     avatarURL,
		Status:        mapPersonaState(summary.PersonaState),
		StatusCode:    summary.PersonaState,
		CurrentGame:   summary.GameExtraInfo,
		CurrentGameID: summary.GameID,
		Country:       summary.LocCountryCode,
		Level:         level,
		RecentGames:   recent,
		Bans:          bans,
		IsPublic:      summary.CommunityVisibilityState == 3,
		FetchedAt:     c.now().UTC(),
	}
	if summary.LastLogoff > 0 {
		t := time.Unix(summary.LastLogoff, 0).UTC()
		profile.LastLogoff = &t
	}

	if owned != nil {
		profile.GamesCount = &owned.count
		profile.TotalPlaytimeHours = &owned.totalHours
	}

	return profile, nil
}

type ownedGamesData struct {
	count      int
	totalHours float64
}

func (c *Client) fetchPlayerSummary(ctx context.Context, steamID string) (*playerSummary, error) {
	endpoint := fmt.Sprintf(
		"%s/ISteamUser/GetPlayerSummaries/v2/?key=%s&steamids=%s",
		c.baseURL,
		url.QueryEscape(c.apiKey),
		url.QueryEscape(steamID),
	)

	var resp playerSummariesResponse
	if err := c.getJSON(ctx, endpoint, &resp); err != nil {
		return nil, err
	}
	if len(resp.Response.Players) == 0 {
		return nil, fmt.Errorf("%w: steamid %s", ErrNotFound, steamID)
	}
	p := resp.Response.Players[0]
	return &p, nil
}

func (c *Client) fetchSteamLevel(ctx context.Context, steamID string) (*int, error) {
	endpoint := fmt.Sprintf(
		"%s/IPlayerService/GetSteamLevel/v1/?key=%s&steamid=%s",
		c.baseURL,
		url.QueryEscape(c.apiKey),
		url.QueryEscape(steamID),
	)

	var resp steamLevelResponse
	if err := c.getJSON(ctx, endpoint, &resp); err != nil {
		return nil, err
	}
	return resp.Response.PlayerLevel, nil
}

func (c *Client) fetchOwnedGames(ctx context.Context, steamID string) (*ownedGamesData, error) {
	endpoint := fmt.Sprintf(
		"%s/IPlayerService/GetOwnedGames/v1/?key=%s&steamid=%s&include_played_free_games=1",
		c.baseURL,
		url.QueryEscape(c.apiKey),
		url.QueryEscape(steamID),
	)

	var resp ownedGamesResponse
	if err := c.getJSON(ctx, endpoint, &resp); err != nil {
		return nil, err
	}

	// Private game details return an empty object with 0 games.
	if resp.Response.GameCount == 0 && len(resp.Response.Games) == 0 {
		return nil, nil
	}

	totalMinutes := 0
	for _, g := range resp.Response.Games {
		totalMinutes += g.PlaytimeForever
	}

	count := resp.Response.GameCount
	if count == 0 {
		count = len(resp.Response.Games)
	}

	return &ownedGamesData{
		count:      count,
		totalHours: roundHours(totalMinutes),
	}, nil
}

func (c *Client) fetchRecentlyPlayed(ctx context.Context, steamID string) ([]RecentGame, error) {
	endpoint := fmt.Sprintf(
		"%s/IPlayerService/GetRecentlyPlayedGames/v1/?key=%s&steamid=%s&count=5",
		c.baseURL,
		url.QueryEscape(c.apiKey),
		url.QueryEscape(steamID),
	)

	var resp recentlyPlayedResponse
	if err := c.getJSON(ctx, endpoint, &resp); err != nil {
		return nil, err
	}
	if len(resp.Response.Games) == 0 {
		return nil, nil
	}

	games := make([]RecentGame, 0, len(resp.Response.Games))
	for _, g := range resp.Response.Games {
		games = append(games, RecentGame{
			AppID:               g.AppID,
			Name:                g.Name,
			Playtime2WeeksHours: roundHours(g.Playtime2Weeks),
		})
	}
	return games, nil
}

func (c *Client) fetchPlayerBans(ctx context.Context, steamID string) (*PlayerBans, error) {
	endpoint := fmt.Sprintf(
		"%s/ISteamUser/GetPlayerBans/v1/?key=%s&steamids=%s",
		c.baseURL,
		url.QueryEscape(c.apiKey),
		url.QueryEscape(steamID),
	)

	var resp playerBansResponse
	if err := c.getJSON(ctx, endpoint, &resp); err != nil {
		return nil, err
	}
	if len(resp.Players) == 0 {
		return nil, nil
	}
	b := resp.Players[0]
	return &PlayerBans{
		CommunityBanned:  b.CommunityBanned,
		VACBanned:        b.VACBanned,
		NumberOfVACBans:  b.NumberOfVACBans,
		NumberOfGameBans: b.NumberOfGameBans,
		DaysSinceLastBan: b.DaysSinceLastBan,
	}, nil
}

func (c *Client) getJSON(ctx context.Context, endpoint string, dst any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return fmt.Errorf("%w: build request: %v", ErrUpstream, err)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		var urlErr *url.Error
		if errors.As(err, &urlErr) && urlErr.Err != nil {
			err = urlErr.Err
		}
		msg := err.Error()
		if c.apiKey != "" {
			msg = strings.ReplaceAll(msg, c.apiKey, "[REDACTED]")
		}
		return fmt.Errorf("%w: %s", ErrUpstream, msg)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		text := strings.TrimSpace(string(body))
		if c.apiKey != "" {
			text = strings.ReplaceAll(text, c.apiKey, "[REDACTED]")
		}
		return fmt.Errorf("%w: status %d: %s", ErrUpstream, resp.StatusCode, text)
	}

	if err := json.NewDecoder(resp.Body).Decode(dst); err != nil {
		return fmt.Errorf("%w: decode json: %v", ErrUpstream, err)
	}
	return nil
}

func mapPersonaState(state int) string {
	switch state {
	case 1:
		return "online"
	case 2:
		return "busy"
	case 3:
		return "away"
	case 4:
		return "snooze"
	case 5:
		return "looking_to_trade"
	case 6:
		return "looking_to_play"
	default:
		return "offline"
	}
}

func roundHours(minutes int) float64 {
	return math.Round((float64(minutes)/60.0)*10) / 10
}

func withDefaultTimeout(ctx context.Context, d time.Duration) (context.Context, context.CancelFunc) {
	if _, ok := ctx.Deadline(); ok {
		return ctx, func() {}
	}
	return context.WithTimeout(ctx, d)
}
