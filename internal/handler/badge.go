package handler

import (
	"fmt"
	"net/http"
	"strconv"

	"steamtag/internal/badge"
	"steamtag/internal/steam"
)

func (s *Service) serveBadge(w http.ResponseWriter, r *http.Request, renderer *badge.Renderer, username string) {
	opts, err := badge.ParseOptions(r.URL.Query())
	if err != nil {
		writeTextError(w, fmt.Errorf("%w: %v", steam.ErrInvalidInput, err))
		return
	}

	fetchOpts := badge.FetchOptionsForBadge(opts)
	profile, err := s.fetchProfile(r.Context(), username, fetchOpts)
	if err != nil {
		writeTextError(w, err)
		return
	}

	svg, err := renderer.Render(r.Context(), profile, opts)
	if err != nil {
		writeTextError(w, err)
		return
	}

	w.Header().Set("Content-Type", "image/svg+xml; charset=utf-8")
	w.Header().Set("Content-Length", strconv.Itoa(len(svg)))
	w.Header().Set("Cache-Control", cdnCacheHeader)
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(svg)
}
