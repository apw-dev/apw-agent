package update

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"
)

// UpdateState is the snapshot exposed to the desktop shell UI and apw:update events.
type UpdateState struct {
	Supported       bool         `json:"supported"`
	CurrentVersion  string       `json:"current_version"`
	AutoCheck       bool         `json:"auto_check"`
	Checking        bool         `json:"checking"`
	LastCheckedAt   string       `json:"last_checked_at,omitempty"`
	Available       bool         `json:"available"`
	Skipped         bool         `json:"skipped"`
	Latest          *ReleaseInfo `json:"latest,omitempty"`
	Error           string       `json:"error,omitempty"`
	Phase           string       `json:"phase"`
	DownloadedBytes int64        `json:"downloaded_bytes,omitempty"`
	TotalBytes      int64        `json:"total_bytes,omitempty"`
}

// Config configures a Checker instance.
type Config struct {
	Version          string
	Revision         string
	GOOS             string
	CachePath        string
	APIBase          string
	HTTPClient       *http.Client
	Now              func() time.Time
	MinCheckInterval time.Duration
}

// Checker performs throttled release checks backed by update.json.
type Checker struct {
	version          string
	revision         string
	goos             string
	cachePath        string
	rawAPIBase       string
	apiBase          string
	httpClient       *http.Client
	now              func() time.Time
	minCheckInterval time.Duration
}

// NewChecker creates a Checker with defaults for omitted fields.
func NewChecker(cfg Config) *Checker {
	base, _ := ResolveAPIBase(cfg.APIBase)
	client := cfg.HTTPClient
	if client == nil {
		client = NewHTTPClient()
	}
	nowFn := cfg.Now
	if nowFn == nil {
		nowFn = time.Now
	}
	gap := cfg.MinCheckInterval
	if gap <= 0 {
		gap = DefaultMinCheckInterval
	}
	return &Checker{
		version:          strings.TrimSpace(cfg.Version),
		revision:         strings.TrimSpace(cfg.Revision),
		goos:             cfg.GOOS,
		cachePath:        cfg.CachePath,
		rawAPIBase:       cfg.APIBase,
		apiBase:          base,
		httpClient:       client,
		now:              nowFn,
		minCheckInterval: gap,
	}
}

// Supported reports whether this build supports update checks.
func (c *Checker) Supported() bool {
	return IsSupported(c.revision, c.goos)
}

// State reads the current cache and returns the corresponding UpdateState without making network calls.
func (c *Checker) State() UpdateState {
	cache, _ := LoadCache(c.cachePath)
	return c.buildState(cache, false, "")
}

// Check runs an update check if supported (and not throttled unless force is true).
func (c *Checker) Check(ctx context.Context, force bool) UpdateState {
	cache, _ := LoadCache(c.cachePath)
	if !c.Supported() {
		return c.buildState(cache, false, "")
	}
	if !force {
		if !cache.AutoCheck {
			return c.buildState(cache, false, "")
		}
		if c.isThrottled(cache.LastCheckedAt) {
			return c.buildState(cache, false, "")
		}
	}

	etag := ""
	if cache.Latest != nil {
		etag = cache.ETag
	}
	res, err := FetchLatest(ctx, c.httpClient, c.apiBase, c.version, etag)
	if err != nil {
		return c.buildState(cache, false, err.Error())
	}

	checkedAt := c.now().UTC().Format(time.RFC3339)
	switch {
	case res.NotModified:
		cache.LastCheckedAt = checkedAt
	case res.Ignored:
		cache.LastCheckedAt = checkedAt
		cache.Latest = nil
		cache.ETag = ""
	case res.Release != nil:
		cache.LastCheckedAt = checkedAt
		cache.Latest = res.Release
		cache.ETag = res.ETag
	}
	if c.cachePath != "" {
		if saveErr := SaveCache(c.cachePath, cache); saveErr != nil {
			return c.buildState(cache, false, saveErr.Error())
		}
	}
	return c.buildState(cache, false, "")
}

// SetAutoCheck updates auto_check in update.json.
func (c *Checker) SetAutoCheck(on bool) error {
	cache, _ := LoadCache(c.cachePath)
	cache.AutoCheck = on
	if c.cachePath == "" {
		return nil
	}
	return SaveCache(c.cachePath, cache)
}

// SkipVersion updates skipped_version in update.json.
func (c *Checker) SkipVersion(version string) error {
	cache, _ := LoadCache(c.cachePath)
	clean := strings.TrimSpace(version)
	clean = strings.TrimPrefix(clean, "v")
	clean = strings.TrimPrefix(clean, "V")
	cache.SkippedVersion = clean
	if c.cachePath == "" {
		return nil
	}
	return SaveCache(c.cachePath, cache)
}

// ReleasePageURL returns the cached release html_url if available and validated against the allowlist.
func (c *Checker) ReleasePageURL() (string, error) {
	if !c.Supported() {
		return "", errors.New("updates are not supported on this build")
	}
	cache, _ := LoadCache(c.cachePath)
	if cache.Latest == nil || !IsNewer(cache.Latest.Version, c.version) || strings.TrimSpace(cache.Latest.HTMLURL) == "" {
		return "", errors.New("no release page available")
	}
	if err := ValidateReleasePageURL(cache.Latest.HTMLURL, c.rawAPIBase); err != nil {
		return "", err
	}
	return cache.Latest.HTMLURL, nil
}

// ShouldSkipBackgroundCheck reports whether a background check would currently be skipped
// due to unsupported build, auto_check disabled, or the 6-hour cross-process throttle.
func (c *Checker) ShouldSkipBackgroundCheck() bool {
	if !c.Supported() {
		return true
	}
	cache, _ := LoadCache(c.cachePath)
	if !cache.AutoCheck {
		return true
	}
	return c.isThrottled(cache.LastCheckedAt)
}

func (c *Checker) isThrottled(lastCheckedAt string) bool {
	if lastCheckedAt == "" {
		return false
	}
	last, err := time.Parse(time.RFC3339, lastCheckedAt)
	if err != nil {
		return false
	}
	elapsed := c.now().Sub(last)
	return elapsed >= 0 && elapsed < c.minCheckInterval
}

func (c *Checker) buildState(cache Cache, checking bool, errMsg string) UpdateState {
	supported := c.Supported()
	st := UpdateState{
		Supported:      supported,
		CurrentVersion: c.version,
		AutoCheck:      cache.AutoCheck,
		Checking:       checking,
		LastCheckedAt:  cache.LastCheckedAt,
		Error:          errMsg,
		Phase:          "idle",
	}
	if !supported || cache.Latest == nil {
		return st
	}
	if IsNewer(cache.Latest.Version, c.version) {
		copied := *cache.Latest
		st.Available = true
		st.Skipped = cache.SkippedVersion != "" && cache.Latest.Version == cache.SkippedVersion
		st.Latest = &copied
	}
	return st
}
