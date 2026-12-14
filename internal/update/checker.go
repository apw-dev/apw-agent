package update

import (
	"context"
	"errors"
	"net/http"
	"os"
	"path/filepath"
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
	ErrorCode       string       `json:"error_code,omitempty"`
	Phase           string       `json:"phase"`
	DownloadedBytes int64        `json:"downloaded_bytes,omitempty"`
	TotalBytes      int64        `json:"total_bytes,omitempty"`
	JustUpdatedTo   string       `json:"just_updated_to,omitempty"`
}

// Config configures a Checker instance.
type Config struct {
	Version          string
	Revision         string
	GOOS             string
	CachePath        string
	UpdatesDir       string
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
	updatesDir       string
	rawAPIBase       string
	apiBase          string
	httpClient       *http.Client
	now              func() time.Time
	minCheckInterval time.Duration
}

// NewChecker creates a Checker with defaults for omitted fields and reconciles any downloaded
// installer state on startup.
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
	c := &Checker{
		version:          strings.TrimSpace(cfg.Version),
		revision:         strings.TrimSpace(cfg.Revision),
		goos:             cfg.GOOS,
		cachePath:        cfg.CachePath,
		updatesDir:       strings.TrimSpace(cfg.UpdatesDir),
		rawAPIBase:       cfg.APIBase,
		apiBase:          base,
		httpClient:       client,
		now:              nowFn,
		minCheckInterval: gap,
	}
	c.reconcileStartup()
	return c
}

// Supported reports whether this build supports update checks.
func (c *Checker) Supported() bool {
	return IsSupported(c.revision, c.goos)
}

// RawAPIBase returns the unnormalized API base override configured for this Checker.
func (c *Checker) RawAPIBase() string {
	return c.rawAPIBase
}

// UpdatesDir returns the configured updates download directory.
func (c *Checker) UpdatesDir() string {
	return c.updatesDir
}

// Version returns the current application version string configured on this Checker.
func (c *Checker) Version() string {
	return c.version
}

// CachedDownload returns a copy of the persisted downloaded installer metadata, if any.
func (c *Checker) CachedDownload() *DownloadedInfo {
	cache, _ := LoadCache(c.cachePath)
	if cache.Downloaded == nil {
		return nil
	}
	copied := *cache.Downloaded
	return &copied
}

// RecordDownload persists verified installer metadata in update.json.
func (c *Checker) RecordDownload(version, path, sha256Hex string) error {
	cache, _ := LoadCache(c.cachePath)
	cache.Downloaded = &DownloadedInfo{
		Version: version,
		Path:    path,
		SHA256:  strings.ToLower(strings.TrimSpace(sha256Hex)),
	}
	if c.cachePath == "" {
		return nil
	}
	return SaveCache(c.cachePath, cache)
}

// ClearDownload removes any persisted downloaded installer metadata from update.json.
func (c *Checker) ClearDownload() error {
	cache, _ := LoadCache(c.cachePath)
	if cache.Downloaded == nil {
		return nil
	}
	cache.Downloaded = nil
	if c.cachePath == "" {
		return nil
	}
	return SaveCache(c.cachePath, cache)
}

// AckUpdatedNotice clears the one-shot just_updated_to flag in update.json.
func (c *Checker) AckUpdatedNotice() error {
	cache, _ := LoadCache(c.cachePath)
	if cache.JustUpdatedTo == "" {
		return nil
	}
	cache.JustUpdatedTo = ""
	if c.cachePath == "" {
		return nil
	}
	return SaveCache(c.cachePath, cache)
}

// State reads the current cache and returns the corresponding UpdateState without making network calls.
func (c *Checker) State() UpdateState {
	cache, _ := LoadCache(c.cachePath)
	return c.buildState(cache, false, "", "")
}

// Check runs an update check if supported (and not throttled unless force is true).
func (c *Checker) Check(ctx context.Context, force bool) UpdateState {
	cache, _ := LoadCache(c.cachePath)
	if !c.Supported() {
		return c.buildState(cache, false, "", "")
	}
	if !force {
		if !cache.AutoCheck {
			return c.buildState(cache, false, "", "")
		}
		if c.isThrottled(cache.LastCheckedAt) {
			return c.buildState(cache, false, "", "")
		}
	}

	etag := ""
	if cache.Latest != nil {
		etag = cache.ETag
	}
	res, err := FetchLatest(ctx, c.httpClient, c.apiBase, c.version, etag)
	if err != nil {
		return c.buildState(cache, false, err.Error(), ErrorCodeOf(err, ErrCodeCheckFailed))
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
			return c.buildState(cache, false, saveErr.Error(), ErrCodeCheckFailed)
		}
	}
	return c.buildState(cache, false, "", "")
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

func (c *Checker) reconcileStartup() {
	if !c.Supported() {
		return
	}
	cache, _ := LoadCache(c.cachePath)
	if cache.Downloaded == nil {
		return
	}

	dl := cache.Downloaded
	updatedToDownloaded := versionsEqual(c.version, dl.Version)
	updatedToLatest := cache.Latest != nil && versionsEqual(c.version, cache.Latest.Version)

	if updatedToDownloaded || updatedToLatest {
		if c.updatesDir != "" {
			if IsPathInsideDir(c.updatesDir, dl.Path) {
				versionDir := filepath.Dir(dl.Path)
				if err := os.RemoveAll(versionDir); err != nil {
					go retryRemoveDir(versionDir, c.updatesDir)
				}
			}
			cleanOtherVersionDirs(c.updatesDir, "")
		}
		cache.Downloaded = nil
		cache.JustUpdatedTo = canonicalCoreVersion(c.version)
		if c.cachePath != "" {
			_ = SaveCache(c.cachePath, cache)
		}
		return
	}

	valid := false
	if IsNewer(dl.Version, c.version) && (cache.Latest == nil || versionsEqual(dl.Version, cache.Latest.Version)) && c.updatesDir != "" {
		if expectedPath, err := InstallerPathFor(c.updatesDir, dl.Version); err == nil && sameCleanPath(expectedPath, dl.Path, c.goos) {
			if fi, statErr := os.Lstat(expectedPath); statErr == nil && fi.Mode()&os.ModeSymlink == 0 && fi.Mode().IsRegular() {
				if VerifyFile(expectedPath, dl.SHA256) == nil {
					valid = true
				}
			}
		}
	}

	if !valid {
		if c.updatesDir != "" && IsPathInsideDir(c.updatesDir, dl.Path) && !IsNewer(dl.Version, c.version) {
			_ = os.RemoveAll(filepath.Dir(dl.Path))
		}
		cache.Downloaded = nil
		if c.cachePath != "" {
			_ = SaveCache(c.cachePath, cache)
		}
	}
}

func retryRemoveDir(target, baseDir string) {
	if !IsPathInsideDir(baseDir, target) {
		return
	}
	for i := 0; i < 6; i++ {
		time.Sleep(500 * time.Millisecond)
		if err := os.RemoveAll(target); err == nil {
			return
		}
	}
}

func versionsEqual(a, b string) bool {
	cmp, err := CompareVersions(a, b)
	return err == nil && cmp == 0
}

func canonicalCoreVersion(raw string) string {
	if ver, err := ParseSemver(raw); err == nil {
		return ver.CoreVersion()
	}
	return strings.TrimPrefix(strings.TrimPrefix(strings.TrimSpace(raw), "v"), "V")
}

func sameCleanPath(a, b, goos string) bool {
	ca, cb := filepath.Clean(a), filepath.Clean(b)
	if goos == "windows" {
		return strings.EqualFold(ca, cb)
	}
	return ca == cb
}

func (c *Checker) buildState(cache Cache, checking bool, errMsg, errCode string) UpdateState {
	supported := c.Supported()
	if errMsg != "" && errCode == "" {
		errCode = ErrCodeUnknown
	}
	st := UpdateState{
		Supported:      supported,
		CurrentVersion: c.version,
		AutoCheck:      cache.AutoCheck,
		Checking:       checking,
		LastCheckedAt:  cache.LastCheckedAt,
		Error:          errMsg,
		ErrorCode:      errCode,
		Phase:          PhaseIdle,
		JustUpdatedTo:  cache.JustUpdatedTo,
	}
	if !supported || cache.Latest == nil {
		return st
	}
	if IsNewer(cache.Latest.Version, c.version) {
		copied := *cache.Latest
		st.Available = true
		st.Skipped = cache.SkippedVersion != "" && cache.Latest.Version == cache.SkippedVersion
		st.Latest = &copied

		if cache.Downloaded != nil && versionsEqual(cache.Downloaded.Version, cache.Latest.Version) && c.updatesDir != "" {
			if expectedPath, err := InstallerPathFor(c.updatesDir, cache.Downloaded.Version); err == nil && sameCleanPath(expectedPath, cache.Downloaded.Path, c.goos) {
				if fi, statErr := os.Stat(expectedPath); statErr == nil && fi.Mode().IsRegular() {
					st.Phase = PhaseReady
					st.DownloadedBytes = fi.Size()
					st.TotalBytes = copied.Installer.Size
					if st.TotalBytes <= 0 {
						st.TotalBytes = fi.Size()
					}
				}
			}
		}
	}
	return st
}
