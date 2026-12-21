package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"steamtag/internal/badge"
	"steamtag/internal/steam"
)

type responseFormat int

const (
	formatJSON responseFormat = iota
	formatSVG
)

var badgeParamKeys = []string{"style", "theme", "bg", "show", "accent", "label"}

// ResourceHandler handles GET /v1/{username} with Accept-priority content negotiation.
func (s *Service) ResourceHandler(renderer *badge.Renderer) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Vary", "Accept")

		format, err := negotiateFormat(r)
		if err != nil {
			writeJSONError(w, fmt.Errorf("%w: %v", steam.ErrInvalidInput, err))
			return
		}

		username := r.PathValue("username")
		if format == formatSVG {
			s.serveBadge(w, r, renderer, username)
			return
		}
		s.serveUserJSON(w, r, username)
	}
}

func (s *Service) serveUserJSON(w http.ResponseWriter, r *http.Request, username string) {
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

func negotiateFormat(r *http.Request) (responseFormat, error) {
	jsonQ, hasJSON, svgQ, hasSVG := parseAcceptPreferences(r.Header.Get("Accept"))
	switch {
	case hasJSON && hasSVG:
		if svgQ > jsonQ {
			return formatSVG, nil
		}
		return formatJSON, nil
	case hasSVG:
		return formatSVG, nil
	case hasJSON:
		return formatJSON, nil
	}

	q := r.URL.Query()
	rawBadge := strings.ToLower(strings.TrimSpace(q.Get("badge")))
	switch rawBadge {
	case "false":
		return formatJSON, nil
	case "true":
		return formatSVG, nil
	case "":
		for _, key := range badgeParamKeys {
			if q.Has(key) && strings.TrimSpace(q.Get(key)) != "" {
				return formatSVG, nil
			}
		}
		return formatJSON, nil
	default:
		return formatJSON, fmt.Errorf("invalid badge parameter %q", rawBadge)
	}
}

func parseAcceptPreferences(header string) (jsonQ float64, hasJSON bool, svgQ float64, hasSVG bool) {
	for _, entry := range strings.Split(header, ",") {
		parts := strings.Split(entry, ";")
		mediaType := strings.ToLower(strings.TrimSpace(parts[0]))
		if mediaType != "application/json" && mediaType != "image/svg+xml" {
			continue
		}

		q := 1.0
		valid := true
		for _, param := range parts[1:] {
			k, v, ok := strings.Cut(param, "=")
			if !ok {
				continue
			}
			if strings.ToLower(strings.TrimSpace(k)) != "q" {
				continue
			}
			parsed, err := strconv.ParseFloat(strings.TrimSpace(v), 64)
			if err != nil || !(parsed > 0 && parsed <= 1) {
				valid = false
				break
			}
			q = parsed
		}
		if !valid {
			continue
		}

		if mediaType == "application/json" {
			if !hasJSON || q > jsonQ {
				jsonQ = q
				hasJSON = true
			}
		} else {
			if !hasSVG || q > svgQ {
				svgQ = q
				hasSVG = true
			}
		}
	}
	return jsonQ, hasJSON, svgQ, hasSVG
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
