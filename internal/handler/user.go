package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"steamtag/internal/steam"
)

// Health handles GET /health.
func Health(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte("ok"))
}

// GetUser handles GET /v1/user/{username}.
func (s *Service) GetUser(w http.ResponseWriter, r *http.Request) {
	username := r.PathValue("username")
	opts, err := parseIncludeParam(r.URL.Query().Get("include"))
	if err != nil {
		writeJSONError(w, fmt.Errorf("%w: %v", steam.ErrInvalidInput, err))
		return
	}

	profile, err := s.fetchProfile(r.Context(), username, opts)
	if err != nil {
		writeJSONError(w, err)
		return
	}

	payload, err := json.Marshal(profile)
	if err != nil {
		writeJSONError(w, err)
		return
	}

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Content-Length", strconv.Itoa(len(payload)))
	w.Header().Set("Cache-Control", cdnCacheHeader)
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(payload)
}

func parseIncludeParam(raw string) (steam.FetchOptions, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return steam.FetchOptions{IncludeLevel: true, IncludeGames: true}, nil
	}

	opts := steam.FetchOptions{IncludeLevel: true}
	for _, part := range strings.Split(raw, ",") {
		token := strings.ToLower(strings.TrimSpace(part))
		if token == "" {
			continue
		}
		switch token {
		case "games":
			opts.IncludeGames = true
		case "recent":
			opts.IncludeRecent = true
		case "bans":
			opts.IncludeBans = true
		case "none":
			// Allow explicitly requesting no optional endpoints.
		default:
			return steam.FetchOptions{}, fmt.Errorf("unknown include value %q", token)
		}
	}
	return opts, nil
}
