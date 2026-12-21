package config

import (
	"errors"
	"os"
	"strings"
)

// ErrMissingAPIKey indicates STEAM_API_KEY was unset or blank.
var ErrMissingAPIKey = errors.New("STEAM_API_KEY environment variable is required")

// Config holds runtime configuration loaded from environment variables.
type Config struct {
	SteamAPIKey  string
	Port         string
	AllowedUsers []string
}

// Load reads configuration from the process environment.
func Load() (Config, error) {
	return LoadFrom(os.Getenv)
}

// LoadFrom reads configuration using the supplied lookup function.
func LoadFrom(getenv func(string) string) (Config, error) {
	apiKey := strings.TrimSpace(getenv("STEAM_API_KEY"))
	if apiKey == "" {
		return Config{}, ErrMissingAPIKey
	}

	port := strings.TrimSpace(getenv("PORT"))
	if port == "" {
		port = "8080"
	}

	var allowedUsers []string
	if raw := strings.TrimSpace(getenv("ALLOWED_USERS")); raw != "" {
		for _, part := range strings.Split(raw, ",") {
			if u := strings.TrimSpace(part); u != "" {
				allowedUsers = append(allowedUsers, u)
			}
		}
	}

	return Config{
		SteamAPIKey:  apiKey,
		Port:         port,
		AllowedUsers: allowedUsers,
	}, nil
}
