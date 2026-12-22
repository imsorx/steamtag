package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strings"
	"time"

	"steamtag/internal/cache"
	"steamtag/internal/steam"
)

const (
	vanityCacheTTL      = 24 * time.Hour
	profileCacheTTL     = 45 * time.Second
	sharedLookupTimeout = 6 * time.Second
	cdnCacheHeader      = "public, s-maxage=300, stale-while-revalidate=60"
)

// SteamService defines the Steam operations required by HTTP handlers.
type SteamService interface {
	ResolveSteamID(ctx context.Context, username string) (string, error)
	GetUserProfile(ctx context.Context, username string, opts steam.FetchOptions) (*steam.UserProfile, error)
}

// Service coordinates Steam lookups, caching, and allowlist enforcement.
type Service struct {
	steam        SteamService
	vanityCache  *cache.TTLCache[string]
	profileCache *cache.TTLCache[*steam.UserProfile]
	vanityGroup  cache.Group[string]
	profileGroup cache.Group[*steam.UserProfile]
	allowedUsers map[string]struct{}
}

// NewService creates a handler Service. allowedUsers may be nil/empty to allow all users.
func NewService(steamClient SteamService, allowedUsers []string) *Service {
	var allowMap map[string]struct{}
	for _, u := range allowedUsers {
		u = strings.ToLower(strings.TrimSpace(u))
		if u == "" {
			continue
		}
		if allowMap == nil {
			allowMap = make(map[string]struct{})
		}
		allowMap[u] = struct{}{}
	}
	return &Service{
		steam:        steamClient,
		vanityCache:  cache.New[string]().WithMaxEntries(1000),
		profileCache: cache.New[*steam.UserProfile]().WithMaxEntries(1000),
		allowedUsers: allowMap,
	}
}

func (s *Service) isAllowed(username, steamID string) bool {
	if len(s.allowedUsers) == 0 {
		return true
	}
	if _, ok := s.allowedUsers[strings.ToLower(strings.TrimSpace(username))]; ok {
		return true
	}
	if steamID != "" {
		if _, ok := s.allowedUsers[steamID]; ok {
			return true
		}
	}
	return false
}

func (s *Service) fetchProfile(ctx context.Context, username string, opts steam.FetchOptions) (*steam.UserProfile, error) {
	username = strings.TrimSpace(username)
	if username == "" {
		return nil, fmt.Errorf("%w: empty username", steam.ErrInvalidInput)
	}

	steamID := username
	if !steam.IsSteamID64(username) {
		key := strings.ToLower(username)
		if cachedID, ok := s.vanityCache.Get(key); ok {
			steamID = cachedID
		} else {
			if !s.isAllowed(username, "") {
				return nil, errForbidden
			}
			resolved, err := s.vanityGroup.Do(key, func() (string, error) {
				if cachedID, ok := s.vanityCache.Get(key); ok {
					return cachedID, nil
				}
				sharedCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), sharedLookupTimeout)
				defer cancel()
				id, err := s.steam.ResolveSteamID(sharedCtx, username)
				if err != nil {
					return "", err
				}
				s.vanityCache.Set(key, id, vanityCacheTTL)
				return id, nil
			})
			if err != nil {
				return nil, err
			}
			steamID = resolved
		}
	}

	if !s.isAllowed(username, steamID) {
		return nil, errForbidden
	}

	cacheKey := fmt.Sprintf("%s|l=%t|g=%t|r=%t|b=%t", steamID, opts.IncludeLevel, opts.IncludeGames, opts.IncludeRecent, opts.IncludeBans)
	if cached, ok := s.profileCache.Get(cacheKey); ok {
		cp := *cached
		cp.Username = username
		return &cp, nil
	}

	profile, err := s.profileGroup.Do(cacheKey, func() (*steam.UserProfile, error) {
		if cached, ok := s.profileCache.Get(cacheKey); ok {
			return cached, nil
		}
		sharedCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), sharedLookupTimeout)
		defer cancel()
		p, err := s.steam.GetUserProfile(sharedCtx, steamID, opts)
		if err != nil {
			return nil, err
		}
		s.profileCache.Set(cacheKey, p, profileCacheTTL)
		return p, nil
	})
	if err != nil {
		return nil, err
	}

	cp := *profile
	cp.Username = username
	return &cp, nil
}

var errForbidden = errors.New("user not in allowed list")

type errorResponse struct {
	Error string `json:"error"`
}

func writeJSONError(w http.ResponseWriter, err error) {
	status, msg := mapError(err)
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(errorResponse{Error: msg})
}

func writeTextError(w http.ResponseWriter, err error) {
	status, msg := mapError(err)
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_, _ = w.Write([]byte(msg))
}

func mapError(err error) (int, string) {
	switch {
	case errors.Is(err, errForbidden):
		return http.StatusForbidden, "user is not allowlisted"
	case errors.Is(err, steam.ErrInvalidInput):
		return http.StatusBadRequest, "invalid username or SteamID64"
	case errors.Is(err, steam.ErrNotFound):
		return http.StatusNotFound, "steam user not found"
	default:
		log.Printf("upstream error: %v", err)
		return http.StatusBadGateway, "upstream steam api error"
	}
}
