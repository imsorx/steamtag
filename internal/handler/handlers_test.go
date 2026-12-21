package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"steamtag/internal/badge"
	"steamtag/internal/steam"
)

type mockSteam struct {
	resolveCalls atomic.Int32
	profileCalls atomic.Int32
	profile      *steam.UserProfile
	resolveErr   error
	profileErr   error
}

func (m *mockSteam) ResolveSteamID(ctx context.Context, username string) (string, error) {
	m.resolveCalls.Add(1)
	if m.resolveErr != nil {
		return "", m.resolveErr
	}
	return "76561198000000000", nil
}

func (m *mockSteam) GetUserProfile(ctx context.Context, username string, opts steam.FetchOptions) (*steam.UserProfile, error) {
	m.profileCalls.Add(1)
	if m.profileErr != nil {
		return nil, m.profileErr
	}
	cp := *m.profile
	return &cp, nil
}

func TestHandlers_UserBadgeHealthAndAllowlist(t *testing.T) {
	lvl := 15
	ms := &mockSteam{
		profile: &steam.UserProfile{
			SteamID:     "76561198000000000",
			DisplayName: "Tester",
			Status:      "online",
			StatusCode:  1,
			CurrentGame: "Half-Life 2",
			Level:       &lvl,
			IsPublic:    true,
		},
	}

	svc := NewService(ms, []string{"gaben"})
	renderer, err := badge.NewRenderer(nil)
	if err != nil {
		t.Fatalf("NewRenderer failed: %v", err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", Health)
	mux.HandleFunc("GET /v1/user/{username}", svc.GetUser)
	mux.HandleFunc("GET /v1/badge/{username}", svc.BadgeHandler(renderer))

	// 1. Health check
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/health", nil))
	if rec.Code != http.StatusOK || rec.Body.String() != "ok" {
		t.Fatalf("GET /health = %d %q, want 200 ok", rec.Code, rec.Body.String())
	}

	// 2. Disallowed user -> 403
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v1/user/other", nil))
	if rec.Code != http.StatusForbidden {
		t.Fatalf("GET /v1/user/other = %d, want 403", rec.Code)
	}

	// 3. Allowed user -> 200 JSON + Cache-Control
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v1/user/gaben", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /v1/user/gaben = %d, want 200", rec.Code)
	}
	if got := rec.Header().Get("Cache-Control"); got != cdnCacheHeader {
		t.Errorf("Cache-Control = %q, want %q", got, cdnCacheHeader)
	}
	var gotProfile steam.UserProfile
	if err := json.Unmarshal(rec.Body.Bytes(), &gotProfile); err != nil {
		t.Fatalf("decode user json: %v", err)
	}
	if gotProfile.CurrentGame != "Half-Life 2" {
		t.Errorf("CurrentGame = %q, want Half-Life 2", gotProfile.CurrentGame)
	}

	// 4. Second request hits both vanity and profile caches
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v1/user/gaben", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("cached GET /v1/user/gaben = %d, want 200", rec.Code)
	}
	if ms.resolveCalls.Load() != 1 || ms.profileCalls.Load() != 1 {
		t.Errorf("expected 1 resolve and 1 profile call, got %d and %d", ms.resolveCalls.Load(), ms.profileCalls.Load())
	}

	// 5. Invalid include param -> 400
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v1/user/gaben?include=bogus", nil))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid include, got %d", rec.Code)
	}

	// 6. Badge endpoint -> 200 SVG
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v1/badge/gaben?style=shield", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /v1/badge/gaben = %d, want 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "image/svg+xml") {
		t.Errorf("Content-Type = %q, want image/svg+xml", ct)
	}
	if !strings.Contains(rec.Body.String(), "Half-Life 2") {
		t.Errorf("badge SVG missing current game: %s", rec.Body.String())
	}

	// 7. Invalid badge style -> 400
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v1/badge/gaben?style=nope", nil))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid style, got %d", rec.Code)
	}
}
