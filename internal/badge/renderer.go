package badge

import (
	"bytes"
	"context"
	"embed"
	"encoding/base64"
	"fmt"
	"html/template"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"steamtag/internal/cache"
	"steamtag/internal/steam"
)

//go:embed templates/*.svg.tmpl
var templateFS embed.FS

const (
	StyleCard    = "card"
	StyleShield  = "shield"
	StyleMinimal = "minimal"

	ThemeDark  = "dark"
	ThemeLight = "light"
	ThemeSteam = "steam"

	BgGrid = "grid"
	BgNone = "none"

	maxAvatarBytes     = 512 * 1024
	maxCoverBytes      = 1024 * 1024
	avatarCacheTTL     = 1 * time.Hour
	coverCacheTTL      = 6 * time.Hour
	defaultCoverAPIURL = "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps"
)

var (
	hexColorRe = regexp.MustCompile(`^[0-9a-fA-F]{6}$`)
	appIDRe    = regexp.MustCompile(`^\d{1,12}$`)

	allowedRasterMIMEs = map[string]struct{}{
		"image/jpeg": {},
		"image/png":  {},
		"image/gif":  {},
		"image/webp": {},
		"image/avif": {},
	}
)

// Theme defines the WCAG-verified color palette for an SVG badge.
type Theme struct {
	Background    string
	PanelAlt      string
	BgLine        string
	GridInk       string
	GridOpacity   string
	CellOpacity   string
	PrimaryText   string
	SecondaryText string
	MutedText     string
	Accent        string
	Live          string
	LiveText      string
	Border        string
	PillBg        string
	AvatarBgA     string
	AvatarBgB     string
}

var themes = map[string]Theme{
	ThemeDark: {
		Background:    "#09090b",
		PanelAlt:      "#141418",
		BgLine:        "#1f1f24",
		GridInk:       "#a1a1aa",
		GridOpacity:   "0.08",
		CellOpacity:   "0.10",
		PrimaryText:   "#fafafa",
		SecondaryText: "#b4b4bc",
		MutedText:     "#9c9ca6",
		Accent:        "#60a5fa",
		Live:          "#4ade80",
		LiveText:      "#4ade80",
		Border:        "#27272a",
		PillBg:        "#1c1c21",
		AvatarBgA:     "#2d2d35",
		AvatarBgB:     "#18181c",
	},
	ThemeLight: {
		Background:    "#ffffff",
		PanelAlt:      "#eef1f5",
		BgLine:        "#e2e6ed",
		GridInk:       "#334155",
		GridOpacity:   "0.06",
		CellOpacity:   "0.07",
		PrimaryText:   "#111318",
		SecondaryText: "#4c5360",
		MutedText:     "#596170",
		Accent:        "#0066cc",
		Live:          "#15803d",
		LiveText:      "#166534",
		Border:        "#cfd5de",
		PillBg:        "#e9edf2",
		AvatarBgA:     "#1e293b",
		AvatarBgB:     "#0f172a",
	},
	ThemeSteam: {
		Background:    "#0d131b",
		PanelAlt:      "#141e2b",
		BgLine:        "#1d2d40",
		GridInk:       "#66c0f4",
		GridOpacity:   "0.09",
		CellOpacity:   "0.12",
		PrimaryText:   "#f2f6fa",
		SecondaryText: "#a6b8ca",
		MutedText:     "#8ea3b8",
		Accent:        "#66c0f4",
		Live:          "#c4f03a",
		LiveText:      "#c4f03a",
		Border:        "#273545",
		PillBg:        "#1a2634",
		AvatarBgA:     "#2c4663",
		AvatarBgB:     "#182738",
	},
}

// Options configures badge rendering.
type Options struct {
	Style  string
	Theme  string
	Bg     string
	Show   map[string]bool
	Accent string
	Label  string
}

// ParseOptions parses and validates badge query parameters.
func ParseOptions(q url.Values) (Options, error) {
	style := strings.ToLower(strings.TrimSpace(q.Get("style")))
	if style == "" {
		style = StyleCard
	}
	switch style {
	case StyleCard, StyleShield, StyleMinimal:
	default:
		return Options{}, fmt.Errorf("invalid style %q", style)
	}

	themeName := strings.ToLower(strings.TrimSpace(q.Get("theme")))
	if themeName == "" {
		themeName = ThemeDark
	}
	if _, ok := themes[themeName]; !ok {
		return Options{}, fmt.Errorf("invalid theme %q", themeName)
	}

	accent := strings.TrimSpace(q.Get("accent"))
	if accent != "" && !hexColorRe.MatchString(accent) {
		return Options{}, fmt.Errorf("invalid accent hex %q", accent)
	}

	label := strings.TrimSpace(q.Get("label"))
	if label == "" {
		label = "Steam"
	}

	show := defaultShowFields(style)
	if rawShow := strings.TrimSpace(q.Get("show")); rawShow != "" {
		show = make(map[string]bool)
		for _, part := range strings.Split(rawShow, ",") {
			token := strings.ToLower(strings.TrimSpace(part))
			if token == "" {
				continue
			}
			switch token {
			case "status", "level", "games", "recent", "avatar":
				show[token] = true
			default:
				return Options{}, fmt.Errorf("invalid show field %q", token)
			}
		}
	}

	bg := strings.ToLower(strings.TrimSpace(q.Get("bg")))
	if bg == "" {
		bg = BgGrid
	}
	switch bg {
	case BgGrid, BgNone:
	default:
		return Options{}, fmt.Errorf("invalid bg %q", bg)
	}

	return Options{
		Style:  style,
		Theme:  themeName,
		Bg:     bg,
		Show:   show,
		Accent: accent,
		Label:  label,
	}, nil
}

// FetchOptionsForBadge returns the minimal Steam API FetchOptions needed for the badge.
func FetchOptionsForBadge(opts Options) steam.FetchOptions {
	fo := steam.FetchOptions{
		IncludeLevel: opts.Show["level"] && opts.Style != StyleMinimal,
	}
	if opts.Style == StyleCard {
		fo.IncludeGames = opts.Show["games"]
		fo.IncludeRecent = opts.Show["recent"]
	}
	return fo
}

func defaultShowFields(style string) map[string]bool {
	switch style {
	case StyleShield:
		return map[string]bool{"status": true, "level": true}
	case StyleMinimal:
		return map[string]bool{"status": true, "avatar": true}
	default:
		return map[string]bool{"status": true, "level": true, "games": true, "recent": true, "avatar": true}
	}
}

// Renderer renders SVG badges from normalized Steam profiles.
type Renderer struct {
	templates    map[string]*template.Template
	httpClient   *http.Client
	coverBaseURL string
	imageCache   *cache.TTLCache[template.URL]
	imageGroup   cache.Group[template.URL]
}

// NewRenderer loads embedded SVG templates and initializes an image cache.
func NewRenderer(httpClient *http.Client) (*Renderer, error) {
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 2 * time.Second}
	}

	tpls := make(map[string]*template.Template, 3)
	for _, style := range []string{StyleCard, StyleShield, StyleMinimal} {
		t, err := template.ParseFS(templateFS, "templates/"+style+".svg.tmpl")
		if err != nil {
			return nil, fmt.Errorf("parse template %s: %w", style, err)
		}
		tpls[style] = t
	}

	return &Renderer{
		templates:    tpls,
		httpClient:   httpClient,
		coverBaseURL: defaultCoverAPIURL,
		imageCache:   cache.New[template.URL]().WithMaxEntries(300),
	}, nil
}

type metricItem struct {
	Value string
	Label string
}

type viewData struct {
	Theme            Theme
	ShowGridBg       bool
	DisplayName      string
	DisplayInitial   string
	DisplayNameY     int
	AriaLabel        string
	Subtitle         string
	ShowAvatar       bool
	AvatarDataURI    template.URL
	CoverDataURI     template.URL
	IsInGame         bool
	ShowStatus       bool
	StatusTag        string
	StatusText       string
	StatusHeadline   string
	HeadlineSize     int
	StatusColor      string
	StatusTextColor  string
	ShowLevel        bool
	LevelText        string
	LevelBadgeX      int
	LevelBadgeWidth  int
	LevelIconX       int
	LevelTextX       int
	Metrics          []metricItem
	RightKicker      string
	RightTitle       string
	TextX            int
	StatusTextX      int
	MinimalTextX     int
	MinimalRightText string
	MinimalStatusX   int
	Label            string
	ShieldRightText  string
	ShieldLeftWidth   int
	ShieldRightWidth  int
	ShieldTotalWidth  int
	ShieldBorderWidth int
	ShieldLabelX      int
	ShieldIndicatorX int
	ShieldRightTextX int
	ShieldLeftMid    int
	ShieldRightMid   int
}

// Render builds a self-contained SVG badge for profile using opts.
func (r *Renderer) Render(ctx context.Context, profile *steam.UserProfile, opts Options) ([]byte, error) {
	theme := themes[opts.Theme]
	if opts.Accent != "" {
		theme.Accent = "#" + strings.ToLower(opts.Accent)
	}

	displayName := stripXMLControlChars(profile.DisplayName)
	if displayName == "" {
		displayName = stripXMLControlChars(profile.Username)
	}
	if displayName == "" {
		displayName = stripXMLControlChars(profile.SteamID)
	}

	isInGame := profile.IsPublic && profile.CurrentGame != ""
	statusTag, statusText, statusColor, statusTextColor := formatStatus(profile, theme)
	statusText = stripXMLControlChars(statusText)
	if !profile.IsPublic {
		statusTag = "PRIVATE"
		statusText = "Private Profile"
		statusColor = theme.MutedText
		statusTextColor = theme.MutedText
	}

	showAvatar := opts.Show["avatar"] && opts.Style != StyleShield
	var avatarURI template.URL
	if showAvatar && profile.AvatarURL != "" {
		avatarURI = r.fetchImageDataURI(ctx, profile.AvatarURL, maxAvatarBytes, avatarCacheTTL)
	}

	var coverURI template.URL
	if opts.Style == StyleCard && opts.Show["status"] && isInGame && appIDRe.MatchString(profile.CurrentGameID) {
		coverURL := fmt.Sprintf("%s/%s/library_600x900.jpg", strings.TrimRight(r.coverBaseURL, "/"), profile.CurrentGameID)
		coverURI = r.fetchImageDataURI(ctx, coverURL, maxCoverBytes, coverCacheTTL)
	}

	showLevel := opts.Show["level"] && profile.Level != nil
	levelText := ""
	levelBadgeW := 78
	if showLevel {
		levelText = fmt.Sprintf("%d", *profile.Level)
		levelBadgeW = maxInt(78, 28+int(math.Ceil(float64(len("LVL "+levelText))*6.5))+11)
	}
	levelBadgeX := 340 - levelBadgeW
	levelIconX := levelBadgeX + 9
	levelTextX := levelBadgeX + 27

	subtitle := ""
	if !profile.IsPublic {
		subtitle = "private profile"
	} else if handle := stripXMLControlChars(strings.TrimSpace(profile.Username)); handle != "" && !steam.IsSteamID64(handle) {
		subtitle = "id/" + truncate(handle, 20)
	} else if profile.Country != "" {
		subtitle = stripXMLControlChars(strings.ToUpper(profile.Country))
	}

	displayNameY := 35
	if subtitle == "" {
		displayNameY = 44
	}

	statusHeadline := stripXMLControlChars(statusHeadlineFor(profile, statusTag))
	headlineSize := 18
	headlineMax := 22
	if utf8.RuneCountInString(statusHeadline) > 22 {
		headlineSize = 14
		headlineMax = 29
	}

	rightKicker := "STATUS"
	rightTitle := statusTag
	if !profile.IsPublic {
		rightKicker = "PROFILE"
		rightTitle = "PRIVATE"
	}

	textX := 20
	statusTextX := 32
	minimalTextX := 12
	if showAvatar {
		textX = 72
		minimalTextX = 52
	}

	cleanGame := stripXMLControlChars(profile.CurrentGame)
	minimalStatusX := minimalTextX + 11
	if isInGame {
		minimalStatusX = minimalTextX + 17
	}
	minimalRightText := statusText
	if isInGame {
		minimalRightText = truncate(cleanGame, 24)
	} else {
		minimalRightText = statusTag
	}

	label := strings.ToUpper(truncate(stripXMLControlChars(opts.Label), 18))
	shieldRight := buildShieldRight(profile, opts, statusTag, isInGame, cleanGame)
	leftW := maxInt(68, 10+12+6+int(math.Ceil(float64(utf8.RuneCountInString(label))*6.5))+10)
	indicatorSpace := 11
	if isInGame {
		indicatorSpace = 16
	}
	rightW := maxInt(72, 10+indicatorSpace+int(math.Ceil(float64(utf8.RuneCountInString(shieldRight))*6.5))+10)
	shieldLabelX := 28
	shieldIndicatorX := leftW + 10
	shieldRightTextX := shieldIndicatorX + indicatorSpace

	aria := fmt.Sprintf("%s Steam profile", displayName)
	if isInGame {
		aria = fmt.Sprintf("%s playing %s on Steam", displayName, cleanGame)
	}
	if showLevel {
		aria += fmt.Sprintf(", Level %s", levelText)
	}

	data := viewData{
		Theme:            theme,
		ShowGridBg:       opts.Bg == BgGrid,
		DisplayName:      truncate(displayName, 19),
		DisplayInitial:   firstRuneUpper(displayName),
		DisplayNameY:     displayNameY,
		AriaLabel:        aria,
		Subtitle:         subtitle,
		ShowAvatar:       showAvatar,
		AvatarDataURI:    avatarURI,
		CoverDataURI:     coverURI,
		IsInGame:         isInGame,
		ShowStatus:       opts.Show["status"],
		StatusTag:        statusTag,
		StatusText:       truncate(statusText, 36),
		StatusHeadline:   truncate(statusHeadline, headlineMax),
		HeadlineSize:     headlineSize,
		StatusColor:      statusColor,
		StatusTextColor:  statusTextColor,
		ShowLevel:        showLevel,
		LevelText:        levelText,
		LevelBadgeX:      levelBadgeX,
		LevelBadgeWidth:  levelBadgeW,
		LevelIconX:       levelIconX,
		LevelTextX:       levelTextX,
		Metrics:          buildMetrics(profile, opts),
		RightKicker:      rightKicker,
		RightTitle:       rightTitle,
		TextX:            textX,
		StatusTextX:      statusTextX,
		MinimalTextX:     minimalTextX,
		MinimalRightText: minimalRightText,
		MinimalStatusX:   minimalStatusX,
		Label:            label,
		ShieldRightText:  shieldRight,
		ShieldLeftWidth:   leftW,
		ShieldRightWidth:  rightW,
		ShieldTotalWidth:  leftW + rightW,
		ShieldBorderWidth: leftW + rightW - 1,
		ShieldLabelX:      shieldLabelX,
		ShieldIndicatorX: shieldIndicatorX,
		ShieldRightTextX: shieldRightTextX,
		ShieldLeftMid:    leftW / 2,
		ShieldRightMid:   leftW + rightW/2,
	}

	tpl, ok := r.templates[opts.Style]
	if !ok {
		return nil, fmt.Errorf("unknown template %q", opts.Style)
	}

	var buf bytes.Buffer
	if err := tpl.Execute(&buf, data); err != nil {
		return nil, fmt.Errorf("execute svg template: %w", err)
	}
	return buf.Bytes(), nil
}

func (r *Renderer) fetchImageDataURI(ctx context.Context, imageURL string, maxBytes int64, ttl time.Duration) template.URL {
	if cached, ok := r.imageCache.Get(imageURL); ok {
		return cached
	}

	uri, err := r.imageGroup.Do(imageURL, func() (template.URL, error) {
		if cached, ok := r.imageCache.Get(imageURL); ok {
			return cached, nil
		}

		reqCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
		defer cancel()

		req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, imageURL, nil)
		if err != nil {
			return "", err
		}
		resp, err := r.httpClient.Do(req)
		if err != nil {
			return "", err
		}
		defer resp.Body.Close()

		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return "", fmt.Errorf("image status %d", resp.StatusCode)
		}

		raw, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
		if err != nil || len(raw) == 0 || int64(len(raw)) > maxBytes {
			return "", fmt.Errorf("invalid or oversized image body")
		}

		mimeType := strings.ToLower(strings.TrimSpace(strings.Split(resp.Header.Get("Content-Type"), ";")[0]))
		if _, ok := allowedRasterMIMEs[mimeType]; !ok {
			detected := strings.ToLower(strings.TrimSpace(strings.Split(http.DetectContentType(raw), ";")[0]))
			if _, ok := allowedRasterMIMEs[detected]; !ok {
				return "", fmt.Errorf("disallowed image mime type")
			}
			// Reject image/* headers that failed the raster allowlist.
			if strings.HasPrefix(mimeType, "image/") {
				return "", fmt.Errorf("disallowed image mime type")
			}
			mimeType = detected
		}

		encoded := template.URL("data:" + mimeType + ";base64," + base64.StdEncoding.EncodeToString(raw))
		r.imageCache.Set(imageURL, encoded, ttl)
		return encoded, nil
	})
	if err != nil {
		return ""
	}
	return uri
}

func formatStatus(p *steam.UserProfile, theme Theme) (tag, text, dotColor, textColor string) {
	if p.CurrentGame != "" {
		return "IN-GAME", "In-Game: " + p.CurrentGame, theme.Live, theme.LiveText
	}
	switch p.StatusCode {
	case 1:
		return "ONLINE", "Online", theme.Accent, theme.Accent
	case 2:
		return "BUSY", "Busy", theme.MutedText, theme.SecondaryText
	case 3:
		return "AWAY", "Away", theme.MutedText, theme.SecondaryText
	case 4:
		return "SNOOZE", "Snooze", theme.MutedText, theme.SecondaryText
	case 5:
		return "TRADING", "Looking to Trade", theme.Accent, theme.SecondaryText
	case 6:
		return "LOOKING", "Looking to Play", theme.Accent, theme.SecondaryText
	default:
		return "OFFLINE", "Offline", theme.MutedText, theme.MutedText
	}
}

func statusHeadlineFor(p *steam.UserProfile, statusTag string) string {
	if !p.IsPublic {
		return "Private profile"
	}
	if p.CurrentGame != "" {
		return p.CurrentGame
	}
	switch statusTag {
	case "ONLINE":
		return "Available on Steam"
	case "BUSY":
		return "Do not disturb"
	case "AWAY":
		return "Stepped away"
	case "SNOOZE":
		return "Idle"
	case "TRADING":
		return "Open to trade"
	case "LOOKING":
		return "Looking to play"
	default:
		return formatLastOnline(p.LastLogoff, p.FetchedAt)
	}
}

func formatLastOnline(lastLogoff *time.Time, now time.Time) string {
	if lastLogoff == nil || lastLogoff.IsZero() {
		return "Last online unknown"
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	d := now.Sub(*lastLogoff)
	switch {
	case d < time.Minute:
		return "Last online just now"
	case d < time.Hour:
		return fmt.Sprintf("Last online %dm ago", int(d/time.Minute))
	case d < 24*time.Hour:
		return fmt.Sprintf("Last online %dh ago", int(d/time.Hour))
	case d < 7*24*time.Hour:
		return fmt.Sprintf("Last online %dd ago", int(d/(24*time.Hour)))
	case d < 30*24*time.Hour:
		return fmt.Sprintf("Last online %dw ago", int(d/(7*24*time.Hour)))
	case d < 365*24*time.Hour:
		return fmt.Sprintf("Last online %dmo ago", int(d/(30*24*time.Hour)))
	default:
		return fmt.Sprintf("Last online %dy ago", int(d/(365*24*time.Hour)))
	}
}

func buildMetrics(p *steam.UserProfile, opts Options) []metricItem {
	var items []metricItem
	if opts.Show["games"] && p.GamesCount != nil {
		items = append(items, metricItem{
			Value: formatIntCommas(*p.GamesCount),
			Label: "games",
		})
	}
	if opts.Show["games"] && p.TotalPlaytimeHours != nil {
		hours := int(math.Round(*p.TotalPlaytimeHours))
		items = append(items, metricItem{
			Value: formatIntCommas(hours) + "h",
			Label: "total",
		})
	}
	if opts.Show["recent"] && len(p.RecentGames) > 0 {
		items = append(items, metricItem{
			Value: fmt.Sprintf("%.1fh", p.RecentGames[0].Playtime2WeeksHours),
			Label: "2w",
		})
	}
	return items
}

func buildShieldRight(p *steam.UserProfile, opts Options, statusText string, isInGame bool, cleanGame string) string {
	var parts []string
	if opts.Show["status"] {
		if !p.IsPublic {
			parts = append(parts, "PRIVATE")
		} else if isInGame {
			parts = append(parts, truncate(cleanGame, 22))
		} else {
			parts = append(parts, statusText)
		}
	}
	if opts.Show["level"] && p.Level != nil {
		parts = append(parts, fmt.Sprintf("Lv %d", *p.Level))
	}
	if len(parts) == 0 {
		return truncate(stripXMLControlChars(p.DisplayName), 20)
	}
	return strings.Join(parts, " · ")
}

func stripXMLControlChars(s string) string {
	return strings.Map(func(r rune) rune {
		if r < 0x20 && r != '\t' && r != '\n' && r != '\r' {
			return -1
		}
		if r == 0xFFFE || r == 0xFFFF {
			return -1
		}
		return r
	}, s)
}

func formatIntCommas(n int) string {
	if n < 0 {
		return "-" + formatIntCommas(-n)
	}
	s := strconv.Itoa(n)
	if len(s) <= 3 {
		return s
	}
	var b strings.Builder
	rem := len(s) % 3
	if rem > 0 {
		b.WriteString(s[:rem])
		b.WriteByte(',')
	}
	for i := rem; i < len(s); i += 3 {
		if i > rem {
			b.WriteByte(',')
		}
		b.WriteString(s[i : i+3])
	}
	return b.String()
}

func firstRuneUpper(s string) string {
	r, _ := utf8.DecodeRuneInString(strings.TrimSpace(s))
	if r == utf8.RuneError {
		return "S"
	}
	return strings.ToUpper(string(r))
}

func truncate(s string, maxRunes int) string {
	if maxRunes <= 3 || utf8.RuneCountInString(s) <= maxRunes {
		return s
	}
	runes := []rune(s)
	return string(runes[:maxRunes-3]) + "..."
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}
