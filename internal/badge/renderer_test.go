package badge

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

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
