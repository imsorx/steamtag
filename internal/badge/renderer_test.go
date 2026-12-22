package badge

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"steamtag/internal/steam"
)

func TestParseOptions(t *testing.T) {
	opts, err := ParseOptions(url.Values{})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if opts.Style != StyleCard || opts.Theme != ThemeDark || opts.Label != "Steam" {
		t.Errorf("unexpected defaults: %+v", opts)
	}

	if _, err := ParseOptions(url.Values{"style": {"invalid"}}); err == nil {
		t.Error("expected error for invalid style")
	}
	if _, err := ParseOptions(url.Values{"theme": {"neon"}}); err == nil {
		t.Error("expected error for invalid theme")
	}
	if _, err := ParseOptions(url.Values{"accent": {"zzzzzz"}}); err == nil {
		t.Error("expected error for invalid accent hex")
	}
	if _, err := ParseOptions(url.Values{"show": {"badfield"}}); err == nil {
		t.Error("expected error for invalid show field")
	}
	if _, err := ParseOptions(url.Values{"bg": {"stars"}}); err == nil {
		t.Error("expected error for invalid bg option")
	}
}

func TestRenderer_StylesAvatarAndXSS(t *testing.T) {
	avatarSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write([]byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A})
	}))
	defer avatarSrv.Close()

	renderer, err := NewRenderer(avatarSrv.Client())
	if err != nil {
		t.Fatalf("NewRenderer failed: %v", err)
	}

	lvl := 42
	games := 120
	hours := 500.5
	profile := &steam.UserProfile{
		SteamID:            "76561198000000000",
		Username:           "gaben",
		DisplayName:        `<script>alert("xss")</script>`,
		AvatarURL:          avatarSrv.URL + "/avatar.png",
		Status:             "online",
		StatusCode:         1,
		CurrentGame:        `<img onerror=alert(1)>`,
		Level:              &lvl,
		GamesCount:         &games,
		TotalPlaytimeHours: &hours,
		IsPublic:           true,
	}

	for _, style := range []string{StyleCard, StyleShield, StyleMinimal} {
		opts, err := ParseOptions(url.Values{
			"style":  {style},
			"theme":  {ThemeSteam},
			"accent": {"66c0f4"},
			"label":  {`<b>Steam</b>`},
		})
		if err != nil {
			t.Fatalf("ParseOptions(%s) error: %v", style, err)
		}

		svgBytes, err := renderer.Render(context.Background(), profile, opts)
		if err != nil {
			t.Fatalf("Render(%s) error: %v", style, err)
		}
		svg := string(svgBytes)

		if !strings.HasPrefix(svg, "<svg ") {
			t.Errorf("%s output does not start with <svg: %s", style, svg)
		}
		if strings.Contains(svg, "<script>") || strings.Contains(svg, "<img ") || strings.Contains(svg, "<b>") {
			t.Errorf("%s output contains unescaped HTML: %s", style, svg)
		}
		if strings.Contains(svg, "ZgotmplZ") {
			t.Errorf("%s output contains ZgotmplZ sanitization marker", style)
		}
		if style != StyleShield && !strings.Contains(svg, "data:image/png;base64,") {
			t.Errorf("%s output missing base64-inlined avatar", style)
		}
		if strings.Contains(svg, "rx=") {
			t.Errorf("%s output contains rounded corners (rx=)", style)
		}
		if !strings.Contains(svg, "M11.979 0C5.678") {
			t.Errorf("%s output missing Steam glyph", style)
		}
	}
}

func TestRenderer_CardSharpSplitAndAnimations(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/avatar.png":
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write([]byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A})
		case "/2073850/library_600x900.jpg":
			w.Header().Set("Content-Type", "image/jpeg")
			_, _ = w.Write([]byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	renderer, err := NewRenderer(srv.Client())
	if err != nil {
		t.Fatalf("NewRenderer failed: %v", err)
	}
	renderer.coverBaseURL = srv.URL

	lvl := 40
	games := 63
	hours := 5644.2
	opts, err := ParseOptions(url.Values{"style": {StyleCard}, "theme": {ThemeSteam}})
	if err != nil {
		t.Fatalf("ParseOptions error: %v", err)
	}

	// In-game state: straight split cover + equalizer animation + sharp corners + comma-formatted hours
	liveProfile := &steam.UserProfile{
		SteamID:            "76561198000000000",
		Username:           "sorx",
		DisplayName:        "SORX",
		AvatarURL:          srv.URL + "/avatar.png",
		Status:             "online",
		StatusCode:         1,
		CurrentGame:        "THE FINALS",
		CurrentGameID:      "2073850",
		Level:              &lvl,
		GamesCount:         &games,
		TotalPlaytimeHours: &hours,
		RecentGames:        []steam.RecentGame{{AppID: 2073850, Name: "THE FINALS", Playtime2WeeksHours: 39.7}},
		IsPublic:           true,
	}

	liveSVGBytes, err := renderer.Render(context.Background(), liveProfile, opts)
	if err != nil {
		t.Fatalf("Render(live) error: %v", err)
	}
	liveSVG := string(liveSVGBytes)

	for _, want := range []string{
		"prefers-reduced-motion: no-preference",
		"data:image/jpeg;base64,",
		"data:image/png;base64,",
		"id/sorx",
		"M11.979 0C5.678",
		"st-card-grid",
		"st-grid-scroll",
		"st-b1",
		"5,644h",
		"39.7h",
		"63",
		`x1="360" y1="0" x2="360" y2="150"`,
	} {
		if !strings.Contains(liveSVG, want) {
			t.Errorf("live card SVG missing %q", want)
		}
	}
	for _, forbid := range []string{"rx=", "st-kenburns", "st-sweep", "st-glint", "polygon"} {
		if strings.Contains(liveSVG, forbid) {
			t.Errorf("live card SVG unexpectedly contains %q", forbid)
		}
	}

	// Offline state: drifting diagonal bands + last played label
	offlineProfile := &steam.UserProfile{
		SteamID:            "76561198000000000",
		Username:           "sorx",
		DisplayName:        "SORX",
		Status:             "offline",
		StatusCode:         0,
		Level:              &lvl,
		GamesCount:         &games,
		TotalPlaytimeHours: &hours,
		RecentGames:        []steam.RecentGame{{AppID: 2073850, Name: "THE FINALS", Playtime2WeeksHours: 39.7}},
		IsPublic:           true,
	}

	offSVGBytes, err := renderer.Render(context.Background(), offlineProfile, opts)
	if err != nil {
		t.Fatalf("Render(offline) error: %v", err)
	}
	offSVG := string(offSVGBytes)

	for _, want := range []string{"st-bg-drift", "STATUS", "OFFLINE"} {
		if !strings.Contains(offSVG, want) {
			t.Errorf("offline card SVG missing %q", want)
		}
	}
	if strings.Contains(offSVG, `class="st-b1"`) {
		t.Errorf("offline card SVG should not render in-game equalizer bars")
	}
}

func TestRenderer_SecurityAndEdgeCases(t *testing.T) {
	var coverCalls int
	oversized := make([]byte, maxAvatarBytes+16)
	copy(oversized, []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A})

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/injected-ct":
			w.Header().Set("Content-Type", `image/png" onload="alert(1)`)
			_, _ = w.Write([]byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A})
		case "/svg-avatar":
			w.Header().Set("Content-Type", "image/svg+xml")
			_, _ = w.Write([]byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`))
		case "/oversized":
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(oversized)
		case "/2073850/library_600x900.jpg":
			coverCalls++
			w.Header().Set("Content-Type", "image/jpeg")
			_, _ = w.Write([]byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	renderer, err := NewRenderer(srv.Client())
	if err != nil {
		t.Fatalf("NewRenderer failed: %v", err)
	}
	renderer.coverBaseURL = srv.URL

	if uri := renderer.fetchImageDataURI(context.Background(), srv.URL+"/injected-ct", maxAvatarBytes, avatarCacheTTL); uri != "" {
		t.Errorf("expected injected Content-Type to be rejected, got %q", uri)
	}

	if uri := renderer.fetchImageDataURI(context.Background(), srv.URL+"/svg-avatar", maxAvatarBytes, avatarCacheTTL); uri != "" {
		t.Errorf("expected svg Content-Type to be rejected, got %q", uri)
	}

	if uri := renderer.fetchImageDataURI(context.Background(), srv.URL+"/oversized", maxAvatarBytes, avatarCacheTTL); uri != "" {
		t.Errorf("expected oversized image to be rejected, got len=%d", len(uri))
	}
	if _, ok := renderer.imageCache.Get(srv.URL + "/oversized"); ok {
		t.Error("oversized image must not be cached")
	}

	ctrlProfile := &steam.UserProfile{
		SteamID:     "76561198000000000",
		Username:    "ctrl",
		DisplayName: "Bad\x00\x07\x0BName",
		CurrentGame: "Game\x1FTitle",
		Status:      "online",
		StatusCode:  1,
		IsPublic:    true,
	}
	cardOpts, _ := ParseOptions(url.Values{"style": {StyleCard}})
	cardSVG, err := renderer.Render(context.Background(), ctrlProfile, cardOpts)
	if err != nil {
		t.Fatalf("Render(ctrl) error: %v", err)
	}
	for _, r := range []rune(string(cardSVG)) {
		if r < 0x20 && r != '\t' && r != '\n' && r != '\r' {
			t.Fatalf("SVG contains illegal XML 1.0 control character: 0x%02x", r)
		}
	}

	longGame := "Counter-Strike: Global Offensive"
	longProfile := &steam.UserProfile{
		SteamID:     "76561198000000000",
		Username:    "long",
		DisplayName: "LongPlayer",
		CurrentGame: longGame,
		Status:      "online",
		StatusCode:  1,
		IsPublic:    true,
	}
	longSVGBytes, err := renderer.Render(context.Background(), longProfile, cardOpts)
	if err != nil {
		t.Fatalf("Render(long) error: %v", err)
	}
	longSVG := string(longSVGBytes)
	if !strings.Contains(longSVG, `font-size="14"`) {
		t.Errorf("expected 14px headline for long game name")
	}
	if !strings.Contains(longSVG, "Counter-Strike: Global Off") {
		t.Errorf("expected >22 runes preserved at 14px, got SVG without prefix: %s", longSVG)
	}

	privProfile := &steam.UserProfile{
		SteamID:     "76561198000000000",
		Username:    "priv",
		DisplayName: "SecretUser",
		CurrentGame: "SecretGame",
		Status:      "online",
		StatusCode:  1,
		IsPublic:    false,
	}
	shieldOpts, _ := ParseOptions(url.Values{"style": {StyleShield}})
	shieldSVGBytes, err := renderer.Render(context.Background(), privProfile, shieldOpts)
	if err != nil {
		t.Fatalf("Render(priv shield) error: %v", err)
	}
	shieldSVG := string(shieldSVGBytes)
	if strings.Contains(shieldSVG, "SecretGame") {
		t.Errorf("shield leaked CurrentGame for private profile: %s", shieldSVG)
	}
	if !strings.Contains(shieldSVG, "PRIVATE") {
		t.Errorf("shield missing PRIVATE for private profile: %s", shieldSVG)
	}

	lvl := 20
	noStatusProfile := &steam.UserProfile{
		SteamID:       "76561198000000000",
		Username:      "sorx",
		DisplayName:   "SORX",
		CurrentGame:   "THE FINALS",
		CurrentGameID: "2073850",
		Level:         &lvl,
		IsPublic:      true,
	}
	levelOnlyOpts, _ := ParseOptions(url.Values{"style": {StyleCard}, "show": {"level"}})
	noStatusSVG, err := renderer.Render(context.Background(), noStatusProfile, levelOnlyOpts)
	if err != nil {
		t.Fatalf("Render(level only) error: %v", err)
	}
	if coverCalls != 0 {
		t.Errorf("expected 0 cover fetches when status is hidden, got %d", coverCalls)
	}
	if strings.Contains(string(noStatusSVG), "data:image/jpeg;base64,") {
		t.Error("expected no cover image when status is hidden")
	}
}

func TestRenderer_OfflineLastOnline(t *testing.T) {
	now := time.Date(2026, 12, 22, 14, 0, 0, 0, time.UTC)
	renderer, err := NewRenderer(nil)
	if err != nil {
		t.Fatalf("NewRenderer error: %v", err)
	}
	opts, err := ParseOptions(url.Values{"style": {StyleCard}})
	if err != nil {
		t.Fatalf("ParseOptions error: %v", err)
	}

	ptrTime := func(d time.Duration) *time.Time {
		ts := now.Add(d)
		return &ts
	}

	cases := []struct {
		name       string
		lastLogoff *time.Time
		want       string
	}{
		{"unknown when nil", nil, "Last online unknown"},
		{"just now under 1m", ptrTime(-30 * time.Second), "Last online just now"},
		{"just now clock skew", ptrTime(2 * time.Minute), "Last online just now"},
		{"minutes", ptrTime(-15 * time.Minute), "Last online 15m ago"},
		{"hours", ptrTime(-5 * time.Hour), "Last online 5h ago"},
		{"days", ptrTime(-3 * 24 * time.Hour), "Last online 3d ago"},
		{"weeks", ptrTime(-14 * 24 * time.Hour), "Last online 2w ago"},
		{"months", ptrTime(-120 * 24 * time.Hour), "Last online 4mo ago"},
		{"years", ptrTime(-730 * 24 * time.Hour), "Last online 2y ago"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			p := &steam.UserProfile{
				SteamID:     "76561198000000000",
				Username:    "sorx",
				DisplayName: "SORX",
				Status:      "offline",
				StatusCode:  0,
				LastLogoff:  tc.lastLogoff,
				IsPublic:    true,
				FetchedAt:   now,
			}
			svg, err := renderer.Render(context.Background(), p, opts)
			if err != nil {
				t.Fatalf("Render error: %v", err)
			}
			body := string(svg)
			if !strings.Contains(body, tc.want) {
				t.Errorf("offline card SVG missing %q", tc.want)
			}
			if strings.Contains(body, "Ready for next match") {
				t.Error("offline card SVG still contains old placeholder")
			}
		})
	}
}
