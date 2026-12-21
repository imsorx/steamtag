package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"steamtag/internal/badge"
	"steamtag/internal/handler"
	"steamtag/internal/server"
)

func TestNewRootHandler_APIVsStatic(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("<h1>SteamTag Docs</h1>"), 0o600); err != nil {
		t.Fatalf("write index.html: %v", err)
	}

	svc := handler.NewService(nil, nil)
	renderer, err := badge.NewRenderer(nil)
	if err != nil {
		t.Fatalf("NewRenderer: %v", err)
	}
	root := newRootHandler(server.NewHandler(svc, renderer), dir)

	// /v1/user/gaben hits API handler (404 from ServeMux, not static file server)
	rec := httptest.NewRecorder()
	root.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v1/user/gaben", nil))
	if rec.Code != http.StatusNotFound {
		t.Errorf("GET /v1/user/gaben = %d, want 404", rec.Code)
	}
	if acao := rec.Header().Get("Access-Control-Allow-Origin"); acao != "*" {
		t.Errorf("expected API CORS header on /v1/user/gaben, got %q", acao)
	}

	// /health hits API handler (200 ok)
	rec = httptest.NewRecorder()
	root.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/health", nil))
	if rec.Code != http.StatusOK || rec.Body.String() != "ok" {
		t.Errorf("GET /health = %d %q, want 200 ok", rec.Code, rec.Body.String())
	}

	// /missing.css returns 404 from static file server
	rec = httptest.NewRecorder()
	root.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/missing.css", nil))
	if rec.Code != http.StatusNotFound {
		t.Errorf("GET /missing.css = %d, want 404", rec.Code)
	}

	// / serves index.html
	rec = httptest.NewRecorder()
	root.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET / = %d, want 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "text/html") {
		t.Errorf("Content-Type = %q, want text/html", ct)
	}
	if !strings.Contains(rec.Body.String(), "SteamTag Docs") {
		t.Errorf("body = %q, want SteamTag Docs", rec.Body.String())
	}
}
