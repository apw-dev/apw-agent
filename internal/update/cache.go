package update

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"unicode/utf8"
)

// MaxNotesBytes caps cached release notes at 20 KB.
const MaxNotesBytes = 20 * 1024

// AssetInfo describes a release asset from GitHub.
type AssetInfo struct {
	Name string `json:"name"`
	URL  string `json:"url"`
	Size int64  `json:"size"`
}

// ReleaseInfo summarizes a GitHub stable release that includes a Windows installer.
type ReleaseInfo struct {
	Version     string     `json:"version"`
	Tag         string     `json:"tag"`
	PublishedAt string     `json:"published_at,omitempty"`
	HTMLURL     string     `json:"html_url"`
	Notes       string     `json:"notes,omitempty"`
	Installer   AssetInfo  `json:"installer"`
	Checksum    *AssetInfo `json:"checksum,omitempty"`
}

// DownloadedInfo records a verified installer already saved under %LOCALAPPDATA%\APW\updates\.
type DownloadedInfo struct {
	Version string `json:"version"`
	Path    string `json:"path"`
	SHA256  string `json:"sha256"`
}

// Cache is persisted in %APPDATA%\APW\update.json and shared across APW processes.
type Cache struct {
	AutoCheck      bool            `json:"auto_check"`
	SkippedVersion string          `json:"skipped_version"`
	LastCheckedAt  string          `json:"last_checked_at"`
	ETag           string          `json:"etag"`
	Latest         *ReleaseInfo    `json:"latest,omitempty"`
	Downloaded     *DownloadedInfo `json:"downloaded,omitempty"`
	JustUpdatedTo  string          `json:"just_updated_to,omitempty"`
}

// DefaultCache returns the default update cache and preferences.
func DefaultCache() Cache {
	return Cache{AutoCheck: true}
}

// DefaultCachePath returns %APPDATA%\APW\update.json (via os.UserConfigDir).
func DefaultCachePath() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "APW", "update.json"), nil
}

// DefaultUpdatesDir returns %LOCALAPPDATA%\APW\updates (via os.UserCacheDir).
func DefaultUpdatesDir() (string, error) {
	dir, err := os.UserCacheDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "APW", "updates"), nil
}

// LoadCache loads update.json, returning defaults if missing or corrupt.
func LoadCache(path string) (Cache, error) {
	if path == "" {
		return DefaultCache(), nil
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return DefaultCache(), nil
	}
	if err != nil {
		return DefaultCache(), err
	}
	data = bytes.TrimPrefix(data, []byte("\xef\xbb\xbf"))
	c := DefaultCache()
	if err := json.Unmarshal(data, &c); err != nil {
		return DefaultCache(), nil
	}
	if c.Latest != nil {
		c.Latest.Notes = TruncateNotes(c.Latest.Notes, MaxNotesBytes)
	}
	return c, nil
}

// SaveCache writes c atomically to path using a temporary file and rename.
func SaveCache(path string, c Cache) error {
	if path == "" {
		return errors.New("empty cache path")
	}
	if c.Latest != nil {
		copied := *c.Latest
		copied.Notes = TruncateNotes(copied.Notes, MaxNotesBytes)
		c.Latest = &copied
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, ".update-*.json")
	if err != nil {
		return err
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	_, err = f.Write(data)
	if err = errors.Join(err, f.Close()); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

// TruncateNotes truncates s to at most maxBytes while preserving valid UTF-8 boundaries.
func TruncateNotes(s string, maxBytes int) string {
	if maxBytes <= 0 {
		return ""
	}
	if len(s) <= maxBytes {
		return s
	}
	cut := 0
	for i := range s {
		if i > maxBytes {
			break
		}
		cut = i
	}
	if cut == 0 && len(s) > 0 {
		_, size := utf8.DecodeRuneInString(s)
		if size <= maxBytes {
			return s[:size]
		}
		return ""
	}
	return s[:cut]
}
