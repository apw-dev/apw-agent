package update

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"path"
	"strings"
	"time"
)

const (
	// DefaultAPIBase is the hard-coded GitHub REST API origin.
	DefaultAPIBase = "https://api.github.com"
	// RepoOwner and RepoName identify the hard-coded release repository.
	RepoOwner = "apw-dev"
	RepoName  = "apw-agent"
	// LatestReleasePath is the GitHub Releases latest endpoint path.
	LatestReleasePath = "/repos/" + RepoOwner + "/" + RepoName + "/releases/latest"

	// RequestTimeout bounds each update check HTTP request.
	RequestTimeout = 15 * time.Second
	// DefaultMinCheckInterval throttles background checks across all APW processes.
	DefaultMinCheckInterval = 6 * time.Hour
	// DefaultInitialDelay is the startup delay before the first background check.
	DefaultInitialDelay = 30 * time.Second
	// DefaultCheckInterval is the periodic background check interval while APW stays open.
	DefaultCheckInterval = 12 * time.Hour

	maxResponseBytes = 2 << 20

	// ErrCodeCheckTimeout indicates an update metadata request timed out.
	ErrCodeCheckTimeout = "check_timeout"
	// ErrCodeCheckRateLimited indicates GitHub rejected the request due to rate limiting.
	ErrCodeCheckRateLimited = "check_rate_limited"
	// ErrCodeCheckFailed indicates a general update check failure.
	ErrCodeCheckFailed = "check_failed"
	// ErrCodeDownloadFailed indicates a general installer or checksum download failure.
	ErrCodeDownloadFailed = "download_failed"
	// ErrCodeDownloadDamaged indicates a checksum or size mismatch on the downloaded asset.
	ErrCodeDownloadDamaged = "download_damaged"
	// ErrCodeDownloadBlockedHost indicates a download or redirect URL violated the host/https allowlist.
	ErrCodeDownloadBlockedHost = "download_blocked_host"
	// ErrCodeInstallVerifyFailed indicates pre-install verification or path validation failed.
	ErrCodeInstallVerifyFailed = "install_verify_failed"
	// ErrCodeInstallStartFailed indicates launching the installer process failed.
	ErrCodeInstallStartFailed = "install_start_failed"
	// ErrCodeNotSupported indicates auto-update is not supported on this build or OS.
	ErrCodeNotSupported = "not_supported"
	// ErrCodeUnknown indicates an error without a recognized code.
	ErrCodeUnknown = "unknown"
)

// CodedError pairs a stable UI error code with a fallback diagnostic error.
type CodedError struct {
	Code string
	Err  error
}

func (e *CodedError) Error() string {
	if e == nil || e.Err == nil {
		return ""
	}
	return e.Err.Error()
}

func (e *CodedError) Unwrap() error {
	if e == nil {
		return nil
	}
	return e.Err
}

// ErrorCodeOf returns the stable error code wrapped in err, or fallback if none is present.
func ErrorCodeOf(err error, fallback string) string {
	if err == nil {
		return ""
	}
	var coded *CodedError
	if errors.As(err, &coded) && coded.Code != "" {
		return coded.Code
	}
	if fallback != "" {
		return fallback
	}
	return ErrCodeUnknown
}

// IsSupported reports whether auto-update checks are enabled for this build and OS.
func IsSupported(revision, goos string) bool {
	return revision != "" && revision != "unrecorded" && goos == "windows"
}

// ResolveAPIBase returns the API base URL, honoring a loopback override only when its
// host is 127.0.0.1, localhost, or [::1]. Any other value is logged and ignored.
func ResolveAPIBase(raw string) (string, bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || strings.EqualFold(strings.TrimRight(trimmed, "/"), DefaultAPIBase) {
		return DefaultAPIBase, false
	}
	u, err := url.Parse(trimmed)
	if err != nil || u.User != nil {
		log.Printf("update: ignoring invalid APW_UPDATE_API_BASE override")
		return DefaultAPIBase, false
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		log.Printf("update: ignoring non-http APW_UPDATE_API_BASE override")
		return DefaultAPIBase, false
	}
	if !isLoopbackHost(u.Hostname()) {
		log.Printf("update: ignoring non-loopback APW_UPDATE_API_BASE host %q", u.Hostname())
		return DefaultAPIBase, false
	}
	u.RawQuery = ""
	u.Fragment = ""
	clean := strings.TrimRight(u.String(), "/")
	return clean, true
}

// ValidateReleasePageURL ensures OpenReleasePage only opens the hard-coded GitHub repository
// release page, or a local loopback http://127.0.0.1:<port>/... URL when the loopback test
// override is active.
func ValidateReleasePageURL(rawURL, apiBaseOverride string) error {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return errors.New("empty release URL")
	}
	u, err := url.Parse(trimmed)
	if err != nil || u.User != nil {
		return errors.New("invalid release URL")
	}
	if strings.Contains(u.Path, "..") {
		return errors.New("disallowed release URL path")
	}

	if strings.EqualFold(u.Scheme, "https") && strings.EqualFold(u.Host, "github.com") {
		cleaned := path.Clean(u.Path)
		prefix := "/" + RepoOwner + "/" + RepoName + "/releases/"
		if strings.HasPrefix(cleaned, prefix) || cleaned == strings.TrimSuffix(prefix, "/") {
			return nil
		}
		return errors.New("release URL outside repository releases")
	}

	if overrideBase, ok := ResolveAPIBase(apiBaseOverride); ok {
		ou, parseErr := url.Parse(overrideBase)
		if parseErr == nil && strings.EqualFold(u.Scheme, "http") && u.Port() != "" {
			host := u.Hostname()
			if host == "127.0.0.1" || strings.EqualFold(host, ou.Hostname()) {
				if strings.HasPrefix(u.Path, "/") {
					return nil
				}
			}
		}
	}

	return errors.New("disallowed release URL")
}

// NewHTTPClient builds the HTTP client used for update checks (15 s timeout, system proxy, no cookies).
func NewHTTPClient() *http.Client {
	return &http.Client{
		Timeout: RequestTimeout,
		Transport: &http.Transport{
			Proxy: http.ProxyFromEnvironment,
		},
	}
}

// FetchResult holds the parsed result of querying GitHub's latest release endpoint.
type FetchResult struct {
	Release     *ReleaseInfo
	ETag        string
	NotModified bool
	Ignored     bool
}

type githubRelease struct {
	TagName     string        `json:"tag_name"`
	Draft       bool          `json:"draft"`
	Prerelease  bool          `json:"prerelease"`
	HTMLURL     string        `json:"html_url"`
	PublishedAt string        `json:"published_at"`
	Body        string        `json:"body"`
	Assets      []githubAsset `json:"assets"`
}

type githubAsset struct {
	Name               string `json:"name"`
	BrowserDownloadURL string `json:"browser_download_url"`
	Size               int64  `json:"size"`
}

// FetchLatest sends a conditional GET request to the hard-coded GitHub latest-release endpoint
// (or loopback test override). Response bodies are never logged on error.
func FetchLatest(ctx context.Context, client *http.Client, apiBase, currentVersion, etag string) (FetchResult, error) {
	if client == nil {
		client = NewHTTPClient()
	}
	base, _ := ResolveAPIBase(apiBase)
	endpoint := strings.TrimRight(base, "/") + LatestReleasePath

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return FetchResult{}, &CodedError{Code: ErrCodeCheckFailed, Err: err}
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", userAgent(currentVersion))
	if etag != "" {
		req.Header.Set("If-None-Match", etag)
	}

	resp, err := client.Do(req)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return FetchResult{}, &CodedError{Code: ErrCodeCheckTimeout, Err: errors.New("update check timed out")}
		}
		var netErr net.Error
		if errors.As(err, &netErr) && netErr.Timeout() {
			return FetchResult{}, &CodedError{Code: ErrCodeCheckTimeout, Err: errors.New("update check timed out")}
		}
		return FetchResult{}, &CodedError{Code: ErrCodeCheckFailed, Err: fmt.Errorf("update check failed: %w", err)}
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotModified {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return FetchResult{NotModified: true, ETag: etag}, nil
	}

	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		if resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusTooManyRequests {
			return FetchResult{}, &CodedError{Code: ErrCodeCheckRateLimited, Err: fmt.Errorf("GitHub API rate limit exceeded (HTTP %d)", resp.StatusCode)}
		}
		return FetchResult{}, &CodedError{Code: ErrCodeCheckFailed, Err: fmt.Errorf("GitHub API returned HTTP %d", resp.StatusCode)}
	}

	rawBody, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes))
	if err != nil {
		return FetchResult{}, &CodedError{Code: ErrCodeCheckFailed, Err: fmt.Errorf("failed to read release response: %w", err)}
	}
	var rel githubRelease
	if err := json.Unmarshal(rawBody, &rel); err != nil {
		return FetchResult{}, &CodedError{Code: ErrCodeCheckFailed, Err: errors.New("invalid GitHub release JSON")}
	}

	if rel.Draft || rel.Prerelease {
		return FetchResult{Ignored: true}, nil
	}
	ver, err := ParseSemver(rel.TagName)
	if err != nil {
		log.Printf("update: ignoring release with unparseable tag %q", rel.TagName)
		return FetchResult{Ignored: true}, nil
	}

	versionStr := ver.CoreVersion()
	installerName := "APW-Setup-" + versionStr + ".exe"
	checksumName := installerName + ".sha256"

	var installer *AssetInfo
	var checksum *AssetInfo
	for _, a := range rel.Assets {
		if a.Name == installerName && a.BrowserDownloadURL != "" {
			installer = &AssetInfo{
				Name: a.Name,
				URL:  a.BrowserDownloadURL,
				Size: a.Size,
			}
		} else if a.Name == checksumName && a.BrowserDownloadURL != "" {
			checksum = &AssetInfo{
				Name: a.Name,
				URL:  a.BrowserDownloadURL,
				Size: a.Size,
			}
		}
	}
	if installer == nil {
		return FetchResult{Ignored: true}, nil
	}

	return FetchResult{
		Release: &ReleaseInfo{
			Version:     versionStr,
			Tag:         rel.TagName,
			PublishedAt: rel.PublishedAt,
			HTMLURL:     rel.HTMLURL,
			Notes:       TruncateNotes(rel.Body, MaxNotesBytes),
			Installer:   *installer,
			Checksum:    checksum,
		},
		ETag: resp.Header.Get("ETag"),
	}, nil
}

func isLoopbackHost(host string) bool {
	return host == "127.0.0.1" || strings.EqualFold(host, "localhost") || host == "::1"
}

func userAgent(version string) string {
	cleaned := strings.Map(func(r rune) rune {
		if r <= ' ' || r > '~' {
			return -1
		}
		return r
	}, strings.TrimSpace(version))
	if cleaned == "" {
		cleaned = "dev"
	}
	return "APW-Updater/" + cleaned
}
