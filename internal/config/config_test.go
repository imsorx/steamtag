package config

import (
	"errors"
	"reflect"
	"testing"
)

func TestLoadFrom_MissingAPIKey(t *testing.T) {
	_, err := LoadFrom(func(string) string { return "   " })
	if !errors.Is(err, ErrMissingAPIKey) {
		t.Fatalf("err = %v, want ErrMissingAPIKey", err)
	}
}

func TestLoadFrom_Defaults(t *testing.T) {
	env := map[string]string{"STEAM_API_KEY": "  secret  "}
	cfg, err := LoadFrom(func(k string) string { return env[k] })
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if cfg.SteamAPIKey != "secret" {
		t.Errorf("SteamAPIKey = %q, want secret", cfg.SteamAPIKey)
	}
	if cfg.Port != "8080" {
		t.Errorf("Port = %q, want 8080", cfg.Port)
	}
	if len(cfg.AllowedUsers) != 0 {
		t.Errorf("AllowedUsers = %v, want empty", cfg.AllowedUsers)
	}
}

func TestLoadFrom_CustomPortAndAllowedUsers(t *testing.T) {
	env := map[string]string{
		"STEAM_API_KEY": "key",
		"PORT":          " 3000 ",
		"ALLOWED_USERS": " gaben , , 76561198000000000 ",
	}
	cfg, err := LoadFrom(func(k string) string { return env[k] })
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if cfg.Port != "3000" {
		t.Errorf("Port = %q, want 3000", cfg.Port)
	}
	want := []string{"gaben", "76561198000000000"}
	if !reflect.DeepEqual(cfg.AllowedUsers, want) {
		t.Errorf("AllowedUsers = %v, want %v", cfg.AllowedUsers, want)
	}
}
