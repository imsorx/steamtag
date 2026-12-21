package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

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

func newTestMux(t *testing.T, allowed []string) (*http.ServeMux, *mockSteam) {
	t.Helper()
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

	svc := NewService(ms, allowed)
	renderer, err := badge.NewRenderer(nil)
	if err != nil {
		t.Fatalf("NewRenderer failed: %v", err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", Health)
	mux.HandleFunc("GET /v1/{username}", svc.ResourceHandler(renderer))
	return mux, ms
}

func doReq(mux *http.ServeMux, target, accept string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, target, nil)
	if accept != "" {
		req.Header.Set("Accept", accept)
	}
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

func TestHandlers_HealthAllowlistAndCache(t *testing.T) {
	mux, ms := newTestMux(t, []string{"gaben"})

	// 1. Health check
	rec := doReq(mux, "/health", "")
	if rec.Code != http.StatusOK || rec.Body.String() != "ok" {
		t.Fatalf("GET /health = %d %q, want 200 ok", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Errorf("health Cache-Control = %q, want no-store", got)
	}

	// 2. Disallowed user (JSON) -> 403 JSON + Vary: Accept + no-store
	rec = doReq(mux, "/v1/other", "application/json")
	if rec.Code != http.StatusForbidden {
		t.Fatalf("GET /v1/other (json) = %d, want 403", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "application/json") {
		t.Errorf("Content-Type = %q, want application/json", ct)
	}
	if vary := rec.Header().Get("Vary"); vary != "Accept" {
		t.Errorf("Vary = %q, want Accept", vary)
	}
	if cc := rec.Header().Get("Cache-Control"); cc != "no-store" {
		t.Errorf("Cache-Control = %q, want no-store", cc)
	}

	// 3. Disallowed user (SVG) -> 403 text/plain + Vary: Accept + no-store
	rec = doReq(mux, "/v1/other", "image/svg+xml")
	if rec.Code != http.StatusForbidden {
		t.Fatalf("GET /v1/other (svg) = %d, want 403", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "text/plain") {
		t.Errorf("Content-Type = %q, want text/plain", ct)
	}
	if vary := rec.Header().Get("Vary"); vary != "Accept" {
		t.Errorf("Vary = %q, want Accept", vary)
	}
	if cc := rec.Header().Get("Cache-Control"); cc != "no-store" {
		t.Errorf("Cache-Control = %q, want no-store", cc)
	}

	// 4. Allowed user (no Accept) -> 200 JSON + Vary: Accept + Cache-Control
	rec = doReq(mux, "/v1/gaben", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /v1/gaben = %d, want 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "application/json") {
		t.Errorf("Content-Type = %q, want application/json", ct)
	}
	if vary := rec.Header().Get("Vary"); vary != "Accept" {
		t.Errorf("Vary = %q, want Accept", vary)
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

	// 5. Second request hits both vanity and profile caches
	rec = doReq(mux, "/v1/gaben", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("cached GET /v1/gaben = %d, want 200", rec.Code)
	}
	if ms.resolveCalls.Load() != 1 || ms.profileCalls.Load() != 1 {
		t.Errorf("expected 1 resolve and 1 profile call, got %d and %d", ms.resolveCalls.Load(), ms.profileCalls.Load())
	}
}

func TestHandlers_ContentNegotiation(t *testing.T) {
	mux, _ := newTestMux(t, nil)

	tests := []struct {
		name       string
		target     string
		accept     string
		wantStatus int
		wantCT     string
		wantSubstr string
	}{
		{
			name:       "wildcard defaults to json",
			target:     "/v1/gaben",
			accept:     "*/*",
			wantStatus: http.StatusOK,
			wantCT:     "application/json",
			wantSubstr: `"Half-Life 2"`,
		},
		{
			name:       "browser navigation defaults to json",
			target:     "/v1/gaben",
			accept:     "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
			wantStatus: http.StatusOK,
			wantCT:     "application/json",
			wantSubstr: `"Half-Life 2"`,
		},
		{
			name:       "browser img tag selects svg",
			target:     "/v1/gaben",
			accept:     "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
			wantStatus: http.StatusOK,
			wantCT:     "image/svg+xml",
			wantSubstr: "Half-Life 2",
		},
		{
			name:       "explicit json ignores badge params and invalid badge",
			target:     "/v1/gaben?style=bogus&badge=maybe",
			accept:     "application/json",
			wantStatus: http.StatusOK,
			wantCT:     "application/json",
			wantSubstr: `"Half-Life 2"`,
		},
		{
			name:       "explicit svg ignores invalid include",
			target:     "/v1/gaben?include=bogus",
			accept:     "image/svg+xml",
			wantStatus: http.StatusOK,
			wantCT:     "image/svg+xml",
			wantSubstr: "Half-Life 2",
		},
		{
			name:       "q weight prefers svg",
			target:     "/v1/gaben",
			accept:     "image/svg+xml;q=0.9, application/json;q=0.5",
			wantStatus: http.StatusOK,
			wantCT:     "image/svg+xml",
			wantSubstr: "Half-Life 2",
		},
		{
			name:       "q weight tie breaks to json",
			target:     "/v1/gaben",
			accept:     "image/svg+xml;q=0.8, application/json;q=0.8",
			wantStatus: http.StatusOK,
			wantCT:     "application/json",
			wantSubstr: `"Half-Life 2"`,
		},
		{
			name:       "q=0 excludes json",
			target:     "/v1/gaben",
			accept:     "application/json;q=0, image/svg+xml;q=0.1",
			wantStatus: http.StatusOK,
			wantCT:     "image/svg+xml",
			wantSubstr: "Half-Life 2",
		},
		{
			name:       "malformed q ignored and media type case-insensitive",
			target:     "/v1/gaben",
			accept:     "application/json;q=bad, IMAGE/SVG+XML;q=0.5",
			wantStatus: http.StatusOK,
			wantCT:     "image/svg+xml",
			wantSubstr: "Half-Life 2",
		},
		{
			name:       "q=NaN ignored so valid svg weight wins",
			target:     "/v1/gaben",
			accept:     "application/json;q=NaN, image/svg+xml;q=0.5",
			wantStatus: http.StatusOK,
			wantCT:     "image/svg+xml",
			wantSubstr: "Half-Life 2",
		},
		{
			name:       "q=NaN on svg ignored and falls back to json",
			target:     "/v1/gaben",
			accept:     "image/svg+xml;q=NaN",
			wantStatus: http.StatusOK,
			wantCT:     "application/json",
			wantSubstr: `"Half-Life 2"`,
		},
		{
			name:       "multi-param media range defaults to json",
			target:     "/v1/gaben",
			accept:     "text/html;level=1;q=0.9",
			wantStatus: http.StatusOK,
			wantCT:     "application/json",
			wantSubstr: `"Half-Life 2"`,
		},
		{
			name:       "fallback badge=true selects svg",
			target:     "/v1/gaben?badge=true",
			accept:     "*/*",
			wantStatus: http.StatusOK,
			wantCT:     "image/svg+xml",
			wantSubstr: "Half-Life 2",
		},
		{
			name:       "fallback theme=steam selects svg",
			target:     "/v1/gaben?theme=steam",
			accept:     "*/*",
			wantStatus: http.StatusOK,
			wantCT:     "image/svg+xml",
			wantSubstr: "Half-Life 2",
		},
		{
			name:       "fallback style=shield selects svg",
			target:     "/v1/gaben?style=shield",
			accept:     "*/*",
			wantStatus: http.StatusOK,
			wantCT:     "image/svg+xml",
			wantSubstr: "Half-Life 2",
		},
		{
			name:       "fallback badge=false overrides styling params",
			target:     "/v1/gaben?badge=false&style=shield",
			accept:     "*/*",
			wantStatus: http.StatusOK,
			wantCT:     "application/json",
			wantSubstr: `"Half-Life 2"`,
		},
		{
			name:       "fallback invalid badge returns 400 json",
			target:     "/v1/gaben?badge=maybe",
			accept:     "*/*",
			wantStatus: http.StatusBadRequest,
			wantCT:     "application/json",
			wantSubstr: "invalid",
		},
		{
			name:       "json mode invalid include returns 400 json",
			target:     "/v1/gaben?include=bogus",
			accept:     "*/*",
			wantStatus: http.StatusBadRequest,
			wantCT:     "application/json",
			wantSubstr: "invalid",
		},
		{
			name:       "svg mode invalid style returns 400 text/plain",
			target:     "/v1/gaben?style=nope",
			accept:     "*/*",
			wantStatus: http.StatusBadRequest,
			wantCT:     "text/plain",
			wantSubstr: "invalid",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			rec := doReq(mux, tc.target, tc.accept)
			if rec.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d (body=%q)", rec.Code, tc.wantStatus, rec.Body.String())
			}
			if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, tc.wantCT) {
				t.Errorf("Content-Type = %q, want %q", ct, tc.wantCT)
			}
			if vary := rec.Header().Get("Vary"); vary != "Accept" {
				t.Errorf("Vary = %q, want Accept", vary)
			}
			if tc.wantStatus >= 400 {
				if cc := rec.Header().Get("Cache-Control"); cc != "no-store" {
					t.Errorf("error Cache-Control = %q, want no-store", cc)
				}
			}
			if !strings.Contains(rec.Body.String(), tc.wantSubstr) {
				t.Errorf("body missing %q: %s", tc.wantSubstr, rec.Body.String())
			}
		})
	}
}

func TestParseIncludeParam_None(t *testing.T) {
	opts, err := parseIncludeParam("none")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if opts.IncludeLevel || opts.IncludeGames || opts.IncludeRecent || opts.IncludeBans {
		t.Fatalf("include=none got %+v, want all false", opts)
	}

	opts, err = parseIncludeParam("none,bans")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if opts.IncludeLevel || opts.IncludeGames || opts.IncludeRecent || !opts.IncludeBans {
		t.Fatalf("include=none,bans got %+v, want only IncludeBans=true", opts)
	}
}

type blockingSteam struct {
	started chan struct{}
	release chan struct{}
}

func (b *blockingSteam) ResolveSteamID(ctx context.Context, username string) (string, error) {
	return "76561198000000000", nil
}

func (b *blockingSteam) GetUserProfile(ctx context.Context, username string, opts steam.FetchOptions) (*steam.UserProfile, error) {
	select {
	case <-b.started:
	default:
		close(b.started)
	}
	select {
	case <-b.release:
		return &steam.UserProfile{SteamID: "76561198000000000", DisplayName: "Shared", IsPublic: true}, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func TestFetchProfile_CallerCancelDoesNotKillSharedSingleflight(t *testing.T) {
	bs := &blockingSteam{
		started: make(chan struct{}),
		release: make(chan struct{}),
	}
	svc := NewService(bs, nil)

	ctxA, cancelA := context.WithCancel(context.Background())
	var wg sync.WaitGroup
	var errB error

	wg.Add(1)
	go func() {
		defer wg.Done()
		_, _ = svc.fetchProfile(ctxA, "76561198000000000", steam.FetchOptions{IncludeLevel: true})
	}()

	<-bs.started
	wg.Add(1)
	go func() {
		defer wg.Done()
		_, errB = svc.fetchProfile(context.Background(), "76561198000000000", steam.FetchOptions{IncludeLevel: true})
	}()

	time.Sleep(15 * time.Millisecond)
	cancelA()
	time.Sleep(15 * time.Millisecond)
	close(bs.release)
	wg.Wait()

	if errB != nil {
		t.Fatalf("caller B failed due to caller A cancellation: %v", errB)
	}
}
