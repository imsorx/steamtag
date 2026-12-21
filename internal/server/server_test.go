package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"steamtag/internal/badge"
	"steamtag/internal/handler"
	"steamtag/internal/steam"
)

type stubSteam struct{}

func (stubSteam) ResolveSteamID(ctx context.Context, username string) (string, error) {
	return "76561198000000000", nil
}

func (stubSteam) GetUserProfile(ctx context.Context, username string, opts steam.FetchOptions) (*steam.UserProfile, error) {
	lvl := 10
	return &steam.UserProfile{
		SteamID:     "76561198000000000",
		DisplayName: "Gabe",
		Status:      "online",
		StatusCode:  1,
		Level:       &lvl,
		IsPublic:    true,
	}, nil
}

func TestNewHandler_RoutesAndCORS(t *testing.T) {
	svc := handler.NewService(stubSteam{}, nil)
	renderer, err := badge.NewRenderer(nil)
	if err != nil {
		t.Fatalf("NewRenderer failed: %v", err)
	}
	h := NewHandler(svc, renderer)

	// GET /health
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/health", nil))
	if rec.Code != http.StatusOK || rec.Body.String() != "ok" {
		t.Fatalf("GET /health = %d %q, want 200 ok", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "*" {
		t.Errorf("ACAO = %q, want *", got)
	}

	// GET /v1/gaben (JSON default)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v1/gaben", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /v1/gaben = %d, want 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "application/json") {
		t.Errorf("Content-Type = %q, want application/json", ct)
	}
	if vary := rec.Header().Get("Vary"); vary != "Accept" {
		t.Errorf("Vary = %q, want Accept", vary)
	}

	// GET /v1/gaben (SVG via Accept)
	req := httptest.NewRequest(http.MethodGet, "/v1/gaben", nil)
	req.Header.Set("Accept", "image/svg+xml")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /v1/gaben (svg) = %d, want 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "image/svg+xml") {
		t.Errorf("Content-Type = %q, want image/svg+xml", ct)
	}
	if vary := rec.Header().Get("Vary"); vary != "Accept" {
		t.Errorf("Vary = %q, want Accept", vary)
	}

	// OPTIONS /v1/gaben
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodOptions, "/v1/gaben", nil))
	if rec.Code != http.StatusNoContent {
		t.Fatalf("OPTIONS /v1/gaben = %d, want 204", rec.Code)
	}
	if got := rec.Header().Get("Access-Control-Allow-Methods"); got != "GET, OPTIONS" {
		t.Errorf("ACAM = %q, want GET, OPTIONS", got)
	}

	// Removed routes return 404
	for _, path := range []string{"/v1/user/gaben", "/v1/badge/gaben"} {
		rec = httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		if rec.Code != http.StatusNotFound {
			t.Errorf("GET %s = %d, want 404", path, rec.Code)
		}
	}
}
