package handler

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

func TestRestoreRewritePath(t *testing.T) {
	// Preserves client query params, removes __path, leaves original request untouched.
	orig := httptest.NewRequest(http.MethodGet, "/api/index?__path=/v1/gaben&show=status,level&theme=steam", nil)
	origRaw := orig.URL.RawQuery
	got, err := restoreRewritePath(orig)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got.URL.Path != "/v1/gaben" {
		t.Errorf("got.URL.Path = %q, want /v1/gaben", got.URL.Path)
	}
	if got.URL.Query().Has("__path") {
		t.Errorf("expected __path to be stripped, got %q", got.URL.RawQuery)
	}
	if got.URL.Query().Get("show") != "status,level" || got.URL.Query().Get("theme") != "steam" {
		t.Errorf("query params lost: %q", got.URL.RawQuery)
	}
	if orig.URL.Path != "/api/index" || orig.URL.RawQuery != origRaw {
		t.Errorf("original request mutated: path=%q raw=%q", orig.URL.Path, orig.URL.RawQuery)
	}

	// /health with no extra query params
	healthReq := httptest.NewRequest(http.MethodGet, "/api/index?__path=/health", nil)
	got, err = restoreRewritePath(healthReq)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got.URL.Path != "/health" || got.URL.RawQuery != "" {
		t.Errorf("got %s?%s, want /health", got.URL.Path, got.URL.RawQuery)
	}

	// No __path returns original unchanged
	plain := httptest.NewRequest(http.MethodGet, "/api/index?show=status", nil)
	got, err = restoreRewritePath(plain)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got != plain {
		t.Errorf("expected original request pointer when __path absent")
	}

	// Unsafe __path values rejected
	for _, bad := range []string{"http://evil.com", "//evil.com", "relative/path", "/v1/../etc/passwd"} {
		req := httptest.NewRequest(http.MethodGet, "/api/index?__path="+bad, nil)
		if _, err := restoreRewritePath(req); err == nil {
			t.Errorf("expected error for unsafe __path %q", bad)
		}
	}
}

func TestHandler_MisconfiguredWithoutAPIKey(t *testing.T) {
	t.Setenv("STEAM_API_KEY", "")
	initOnce = sync.Once{}
	apiHandler = nil
	initErr = nil

	rec := httptest.NewRecorder()
	Handler(rec, httptest.NewRequest(http.MethodGet, "/api/index?__path=/health", nil))
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "application/json") {
		t.Errorf("Content-Type = %q, want application/json", ct)
	}
	if cc := rec.Header().Get("Cache-Control"); cc != "no-store" {
		t.Errorf("Cache-Control = %q, want no-store", cc)
	}
	if !strings.Contains(rec.Body.String(), "server misconfigured") {
		t.Errorf("body = %q, want server misconfigured", rec.Body.String())
	}
}

func TestHandler_InvalidRewritePath(t *testing.T) {
	rec := httptest.NewRecorder()
	Handler(rec, httptest.NewRequest(http.MethodGet, "/api/index?__path=//evil.com", nil))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "application/json") {
		t.Errorf("Content-Type = %q, want application/json", ct)
	}
	if cc := rec.Header().Get("Cache-Control"); cc != "no-store" {
		t.Errorf("Cache-Control = %q, want no-store", cc)
	}
}
