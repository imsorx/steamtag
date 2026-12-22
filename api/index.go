package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"

	"steamtag/pkg/app"
)

var (
	initOnce   sync.Once
	apiHandler http.Handler
	initErr    error
)

func initHandler() {
	initOnce.Do(func() {
		apiHandler, initErr = app.NewHandler()
	})
}

// Handler is the Vercel Go Serverless Function entrypoint.
func Handler(w http.ResponseWriter, r *http.Request) {
	req, err := restoreRewritePath(r)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, "invalid request path")
		return
	}

	initHandler()
	if initErr != nil || apiHandler == nil {
		writeJSON(w, http.StatusInternalServerError, "server misconfigured")
		return
	}

	apiHandler.ServeHTTP(w, req)
}

func restoreRewritePath(r *http.Request) (*http.Request, error) {
	q := r.URL.Query()
	rawPath := q.Get("__path")
	if rawPath == "" {
		return r, nil
	}
	if !strings.HasPrefix(rawPath, "/") || strings.HasPrefix(rawPath, "//") || strings.Contains(rawPath, "..") {
		return nil, fmt.Errorf("unsafe __path %q", rawPath)
	}

	clone := r.Clone(r.Context())
	clone.URL.Path = rawPath
	clone.URL.RawPath = ""
	q.Del("__path")
	clone.URL.RawQuery = q.Encode()
	return clone, nil
}

func writeJSON(w http.ResponseWriter, status int, msg string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}
