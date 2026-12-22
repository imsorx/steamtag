package app

import (
	"fmt"
	"net/http"

	"steamtag/internal/badge"
	"steamtag/internal/config"
	"steamtag/internal/handler"
	"steamtag/internal/server"
	"steamtag/internal/steam"
)

// NewHandler loads configuration from the environment and builds the SteamTag API handler.
func NewHandler() (http.Handler, error) {
	cfg, err := config.Load()
	if err != nil {
		return nil, err
	}
	renderer, err := badge.NewRenderer(nil)
	if err != nil {
		return nil, fmt.Errorf("init badge renderer: %w", err)
	}
	steamClient := steam.NewClient(cfg.SteamAPIKey)
	svc := handler.NewService(steamClient, cfg.AllowedUsers)
	return server.NewHandler(svc, renderer), nil
}
