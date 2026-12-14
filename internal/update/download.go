package update

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	// MaxChecksumBytes caps downloaded .sha256 asset size at 4 KB.
	MaxChecksumBytes = 4 * 1024
	// MaxInstallerBytes caps downloaded Windows installer size at 300 MB.
	MaxInstallerBytes = 300 * 1024 * 1024
	// MaxDownloadRedirects limits HTTP redirect hops during asset downloads.
	MaxDownloadRedirects = 5

	PhaseIdle        = "idle"
	PhaseDownloading = "downloading"
	PhaseVerifying   = "verifying"
	PhaseReady       = "ready"
	PhaseInstalling  = "installing"
	PhaseFailed      = "failed"
)

var allowedDownloadHosts = map[string]bool{
	"github.com":                           true,
	"objects.githubusercontent.com":        true,
	"release-assets.githubusercontent.com": true,
	"api.github.com":                       true,
}

// NewDownloadHTTPClient builds an HTTP client suitable for large installer downloads without
// a fixed total-body timeout (transfers are bounded by context cancellation and header timeouts).
func NewDownloadHTTPClient() *http.Client {
	return &http.Client{
		Transport: &http.Transport{
			Proxy:                 http.ProxyFromEnvironment,
			ResponseHeaderTimeout: 30 * time.Second,
			IdleConnTimeout:       30 * time.Second,
		},
	}
}

// InstallerPathFor returns the canonical installer path under dir for version and refuses anything
// that escapes dir or does not parse as a valid semantic version.
func InstallerPathFor(dir, version string) (string, error) {
	if strings.TrimSpace(dir) == "" {
		return "", errors.New("empty updates directory")
	}
	absDir, err := filepath.Abs(filepath.Clean(dir))
	if err != nil {
		return "", err
	}
	ver, err := ParseSemver(version)
	if err != nil {
		return "", fmt.Errorf("invalid update version %q: %w", version, err)
	}
	core := ver.CoreVersion()
	if core == "" || core == "." || core == ".." || strings.ContainsAny(core, `/\`) {
		return "", fmt.Errorf("invalid update version %q", version)
	}
	target := filepath.Join(absDir, core, "APW-Setup-"+core+".exe")
	if !IsPathInsideDir(absDir, target) {
		return "", errors.New("installer path escapes updates directory")
	}
	return target, nil
}

// IsPathInsideDir reports whether target resolves strictly inside dir.
func IsPathInsideDir(dir, target string) bool {
	if strings.TrimSpace(dir) == "" || strings.TrimSpace(target) == "" {
		return false
	}
	absDir, err := filepath.Abs(filepath.Clean(dir))
	if err != nil {
		return false
	}
	absTarget, err := filepath.Abs(filepath.Clean(target))
	if err != nil {
		return false
	}
	rel, err := filepath.Rel(absDir, absTarget)
	if err != nil || rel == "." || rel == ".." || filepath.IsAbs(rel) {
		return false
	}
	return !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// FileSHA256 computes and returns the lowercase hex SHA-256 digest of path.
func FileSHA256(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()

	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// VerifyFile hashes the file at path and compares its SHA-256 digest against expectedHex.
func VerifyFile(path, expectedHex string) error {
	cleanHex := strings.TrimSpace(expectedHex)
	if !isValidSHA256Hex(cleanHex) {
		return &CodedError{Code: ErrCodeDownloadDamaged, Err: errors.New("invalid expected SHA-256 checksum")}
	}
	actualHex, err := FileSHA256(path)
	if err != nil {
		return &CodedError{Code: ErrCodeDownloadFailed, Err: err}
	}
	if !strings.EqualFold(actualHex, cleanHex) {
		return &CodedError{Code: ErrCodeDownloadDamaged, Err: errors.New("download was damaged, try again")}
	}
	return nil
}

// Download fetches the release checksum asset first, then streams the installer to
// <dir>/<version>/APW-Setup-<version>.exe.part, verifies its size and SHA-256, renames it into
// place, and removes older version folders under dir.
func Download(ctx context.Context, client *http.Client, rel ReleaseInfo, dir string, progress func(done, total int64)) (path string, err error) {
	return DownloadWithAPIBase(ctx, client, rel, dir, os.Getenv("APW_UPDATE_API_BASE"), progress)
}

// DownloadWithAPIBase behaves like Download while using apiBase to evaluate loopback test mode.
func DownloadWithAPIBase(ctx context.Context, client *http.Client, rel ReleaseInfo, dir, apiBase string, progress func(done, total int64)) (path string, err error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		if errors.Is(err, context.Canceled) {
			return "", context.Canceled
		}
		return "", err
	}

	ver, err := ParseSemver(rel.Version)
	if err != nil {
		return "", &CodedError{Code: ErrCodeDownloadFailed, Err: fmt.Errorf("invalid release version %q: %w", rel.Version, err)}
	}
	version := ver.CoreVersion()
	if rel.Version != version {
		return "", &CodedError{Code: ErrCodeDownloadFailed, Err: fmt.Errorf("non-canonical release version %q", rel.Version)}
	}

	expectedInstaller := "APW-Setup-" + version + ".exe"
	if rel.Installer.Name != expectedInstaller {
		return "", &CodedError{Code: ErrCodeDownloadFailed, Err: fmt.Errorf("unexpected installer asset name %q", rel.Installer.Name)}
	}
	if rel.Installer.Size <= 0 || rel.Installer.Size > MaxInstallerBytes {
		return "", &CodedError{Code: ErrCodeDownloadFailed, Err: fmt.Errorf("invalid installer asset size %d", rel.Installer.Size)}
	}
	if rel.Checksum == nil || strings.TrimSpace(rel.Checksum.URL) == "" {
		return "", &CodedError{Code: ErrCodeDownloadFailed, Err: errors.New("release checksum asset is missing")}
	}
	expectedChecksumName := expectedInstaller + ".sha256"
	if rel.Checksum.Name != "" && rel.Checksum.Name != expectedChecksumName {
		return "", &CodedError{Code: ErrCodeDownloadFailed, Err: fmt.Errorf("unexpected checksum asset name %q", rel.Checksum.Name)}
	}
	if rel.Checksum.Size > MaxChecksumBytes {
		return "", &CodedError{Code: ErrCodeDownloadFailed, Err: fmt.Errorf("checksum asset size %d exceeds %d bytes", rel.Checksum.Size, MaxChecksumBytes)}
	}

	finalPath, err := InstallerPathFor(dir, version)
	if err != nil {
		return "", &CodedError{Code: ErrCodeDownloadFailed, Err: err}
	}
	absUpdatesDir := filepath.Dir(filepath.Dir(finalPath))
	versionDir := filepath.Dir(finalPath)
	partPath := finalPath + ".part"

	dlClient := copyDownloadClient(client, apiBase)

	expectedHex, err := fetchAndVerifyChecksum(ctx, dlClient, rel.Checksum.URL, expectedInstaller, apiBase)
	if err != nil {
		return "", err
	}

	if err := streamInstaller(ctx, dlClient, rel.Installer.URL, versionDir, partPath, rel.Installer.Size, expectedHex, apiBase, progress); err != nil {
		return "", err
	}

	if err := os.Rename(partPath, finalPath); err != nil {
		_ = os.Remove(partPath)
		return "", &CodedError{Code: ErrCodeDownloadFailed, Err: err}
	}

	cleanOtherVersionDirs(absUpdatesDir, version)
	return finalPath, nil
}

func fetchAndVerifyChecksum(ctx context.Context, client *http.Client, rawURL, expectedFilename, apiBase string) (string, error) {
	u, err := parseAndValidateDownloadURL(rawURL, apiBase)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return "", &CodedError{Code: ErrCodeDownloadFailed, Err: err}
	}
	req.Header.Set("User-Agent", "APW-Updater")

	resp, err := client.Do(req)
	if err != nil {
		return "", wrapDownloadNetErr(ctx, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return "", &CodedError{Code: ErrCodeDownloadFailed, Err: fmt.Errorf("checksum download failed (HTTP %d)", resp.StatusCode)}
	}
	if resp.ContentLength > MaxChecksumBytes {
		return "", &CodedError{Code: ErrCodeDownloadFailed, Err: fmt.Errorf("checksum file exceeds %d bytes", MaxChecksumBytes)}
	}

	raw, err := io.ReadAll(io.LimitReader(resp.Body, MaxChecksumBytes+1))
	if err != nil {
		return "", wrapDownloadNetErr(ctx, err)
	}
	if len(raw) > MaxChecksumBytes {
		return "", &CodedError{Code: ErrCodeDownloadFailed, Err: fmt.Errorf("checksum file exceeds %d bytes", MaxChecksumBytes)}
	}
	return parseChecksumFile(raw, expectedFilename)
}

func streamInstaller(
	ctx context.Context,
	client *http.Client,
	rawURL string,
	versionDir string,
	partPath string,
	expectedSize int64,
	expectedHex string,
	apiBase string,
	progress func(done, total int64),
) error {
	u, err := parseAndValidateDownloadURL(rawURL, apiBase)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return &CodedError{Code: ErrCodeDownloadFailed, Err: err}
	}
	req.Header.Set("User-Agent", "APW-Updater")

	resp, err := client.Do(req)
	if err != nil {
		return wrapDownloadNetErr(ctx, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return &CodedError{Code: ErrCodeDownloadFailed, Err: fmt.Errorf("installer download failed (HTTP %d)", resp.StatusCode)}
	}
	if resp.ContentLength > MaxInstallerBytes {
		return &CodedError{Code: ErrCodeDownloadFailed, Err: fmt.Errorf("unexpected installer content length %d (expected %d)", resp.ContentLength, expectedSize)}
	}
	if resp.ContentLength >= 0 && resp.ContentLength != expectedSize {
		return &CodedError{Code: ErrCodeDownloadDamaged, Err: fmt.Errorf("unexpected installer content length %d (expected %d)", resp.ContentLength, expectedSize)}
	}

	if err := os.MkdirAll(versionDir, 0o700); err != nil {
		return &CodedError{Code: ErrCodeDownloadFailed, Err: err}
	}
	f, err := os.OpenFile(partPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return &CodedError{Code: ErrCodeDownloadFailed, Err: err}
	}

	cleanupPart := true
	defer func() {
		if cleanupPart {
			_ = os.Remove(partPath)
		}
	}()

	hasher := sha256.New()
	buf := make([]byte, 32*1024)
	limited := io.LimitReader(resp.Body, expectedSize+1)
	var written int64

	for {
		if err := ctx.Err(); err != nil {
			_ = f.Close()
			return wrapDownloadNetErr(ctx, err)
		}
		n, readErr := limited.Read(buf)
		if n > 0 {
			written += int64(n)
			if written > MaxInstallerBytes {
				_ = f.Close()
				return &CodedError{Code: ErrCodeDownloadFailed, Err: fmt.Errorf("installer size exceeds %d bytes cap", MaxInstallerBytes)}
			}
			if written > expectedSize {
				_ = f.Close()
				return &CodedError{Code: ErrCodeDownloadDamaged, Err: fmt.Errorf("installer size exceeds expected %d bytes", expectedSize)}
			}
			if _, wErr := f.Write(buf[:n]); wErr != nil {
				_ = f.Close()
				return &CodedError{Code: ErrCodeDownloadFailed, Err: wErr}
			}
			_, _ = hasher.Write(buf[:n])
			if progress != nil {
				progress(written, expectedSize)
			}
		}
		if readErr != nil {
			if readErr == io.EOF {
				break
			}
			_ = f.Close()
			return wrapDownloadNetErr(ctx, readErr)
		}
	}

	if err := ctx.Err(); err != nil {
		_ = f.Close()
		return wrapDownloadNetErr(ctx, err)
	}
	if err := f.Close(); err != nil {
		return &CodedError{Code: ErrCodeDownloadFailed, Err: err}
	}
	if written != expectedSize {
		return &CodedError{Code: ErrCodeDownloadDamaged, Err: fmt.Errorf("installer size mismatch: downloaded %d bytes, expected %d", written, expectedSize)}
	}

	actualHex := hex.EncodeToString(hasher.Sum(nil))
	if !strings.EqualFold(actualHex, expectedHex) {
		return &CodedError{Code: ErrCodeDownloadDamaged, Err: errors.New("download was damaged, try again")}
	}

	cleanupPart = false
	return nil
}

func parseChecksumFile(raw []byte, expectedFilename string) (string, error) {
	text := strings.TrimPrefix(string(raw), "\xef\xbb\xbf")
	text = strings.ReplaceAll(text, "\r\n", "\n")
	rawLines := strings.Split(text, "\n")
	var lines []string
	for _, line := range rawLines {
		if line != "" {
			lines = append(lines, line)
		}
	}
	if len(lines) != 1 {
		return "", &CodedError{Code: ErrCodeDownloadFailed, Err: errors.New("invalid checksum file format")}
	}
	line := lines[0]
	if len(line) <= 66 || line[64] != ' ' || line[65] != ' ' {
		return "", &CodedError{Code: ErrCodeDownloadFailed, Err: errors.New("invalid checksum line format")}
	}
	hexPart := line[:64]
	if !isValidSHA256Hex(hexPart) {
		return "", &CodedError{Code: ErrCodeDownloadFailed, Err: errors.New("invalid SHA-256 hex in checksum file")}
	}
	filename := line[66:]
	if filename != expectedFilename {
		return "", &CodedError{Code: ErrCodeDownloadFailed, Err: fmt.Errorf("checksum filename %q does not match %q", filename, expectedFilename)}
	}
	return strings.ToLower(hexPart), nil
}

func isValidSHA256Hex(s string) bool {
	if len(s) != 64 {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')) {
			return false
		}
	}
	return true
}

func parseAndValidateDownloadURL(rawURL, apiBase string) (*url.URL, error) {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return nil, &CodedError{Code: ErrCodeDownloadFailed, Err: errors.New("empty download URL")}
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return nil, &CodedError{Code: ErrCodeDownloadFailed, Err: errors.New("invalid download URL")}
	}
	if err := validateDownloadURL(u, apiBase); err != nil {
		return nil, err
	}
	return u, nil
}

func validateDownloadURL(u *url.URL, apiBase string) error {
	if u == nil || u.User != nil {
		return &CodedError{Code: ErrCodeDownloadBlockedHost, Err: errors.New("invalid download URL")}
	}
	scheme := strings.ToLower(u.Scheme)
	host := strings.ToLower(u.Hostname())
	if allowedDownloadHosts[host] {
		if scheme != "https" {
			return &CodedError{Code: ErrCodeDownloadBlockedHost, Err: errors.New("download URL must use https")}
		}
		return nil
	}
	if overrideBase, ok := ResolveAPIBase(apiBase); ok {
		ou, parseErr := url.Parse(overrideBase)
		if parseErr == nil && isLoopbackHost(host) && strings.EqualFold(host, ou.Hostname()) {
			if scheme == "http" || scheme == "https" {
				return nil
			}
		}
	}
	return &CodedError{Code: ErrCodeDownloadBlockedHost, Err: fmt.Errorf("disallowed download host %q", u.Hostname())}
}

func copyDownloadClient(client *http.Client, apiBase string) *http.Client {
	if client == nil {
		client = NewDownloadHTTPClient()
	}
	copied := *client
	copied.Jar = nil
	prevRedirect := client.CheckRedirect
	copied.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if len(via) > MaxDownloadRedirects {
			return &CodedError{Code: ErrCodeDownloadFailed, Err: fmt.Errorf("stopped after %d redirects", MaxDownloadRedirects)}
		}
		if err := validateDownloadURL(req.URL, apiBase); err != nil {
			return err
		}
		req.Header.Del("Authorization")
		req.Header.Del("Cookie")
		if prevRedirect != nil {
			return prevRedirect(req, via)
		}
		return nil
	}
	return &copied
}

func cleanOtherVersionDirs(updatesDir, keepVersion string) {
	entries, err := os.ReadDir(updatesDir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		if !entry.IsDir() || entry.Name() == keepVersion {
			continue
		}
		_ = os.RemoveAll(filepath.Join(updatesDir, entry.Name()))
	}
}

func wrapDownloadNetErr(ctx context.Context, err error) error {
	if errors.Is(err, context.Canceled) || (ctx != nil && errors.Is(ctx.Err(), context.Canceled)) {
		return context.Canceled
	}
	var coded *CodedError
	if errors.As(err, &coded) {
		return err
	}
	return &CodedError{Code: ErrCodeDownloadFailed, Err: err}
}
