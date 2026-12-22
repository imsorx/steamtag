package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"steamtag/internal/badge"
	"steamtag/internal/config"
	"steamtag/internal/handler"
	"steamtag/internal/server"
	"steamtag/internal/steam"
)

func main() {
	cfg, err := config.Load()
	if err != nil {
		log.Fatal(err)
	}

	steamClient := steam.NewClient(cfg.SteamAPIKey)
	svc := handler.NewService(steamClient, cfg.AllowedUsers)

	renderer, err := badge.NewRenderer(nil)
	if err != nil {
		log.Fatalf("init badge renderer: %v", err)
	}

	apiHandler := server.NewHandler(svc, renderer)

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           newRootHandler(apiHandler, "public"),
		ReadHeaderTimeout: 5 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	go func() {
		log.Printf("SteamTag listening on :%s", cfg.Port)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("server error: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := srv.Shutdown(ctx); err != nil {
		log.Printf("graceful shutdown error: %v", err)
	}
}

func newRootHandler(apiHandler http.Handler, publicDir string) http.Handler {
	static := http.FileServer(http.Dir(publicDir))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/health" || strings.HasPrefix(r.URL.Path, "/v1/") {
			apiHandler.ServeHTTP(w, r)
			return
		}
		static.ServeHTTP(w, r)
	})
}
