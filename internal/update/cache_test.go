package update

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestLoadCacheMissingReturnsDefaults(t *testing.T) {
	path := filepath.Join(t.TempDir(), "APW", "update.json")
	got, err := LoadCache(path)
	if err != nil {
		t.Fatalf("LoadCache missing = %v", err)
	}
	want := DefaultCache()
	if !want.AutoCheck {
		t.Fatal("DefaultCache().AutoCheck must be true")
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestSaveLoadCacheAtomicRoundTrip(t *testing.T) {
	path := filepath.Join(t.TempDir(), "APW", "update.json")
	c := Cache{
		AutoCheck:      false,
		SkippedVersion: "0.1.2",
		LastCheckedAt:  "2026-12-14T08:30:00Z",
		ETag:           `"abc"`,
		Latest: &ReleaseInfo{
			Version:     "0.1.2",
			Tag:         "v0.1.2",
			PublishedAt: "2026-12-14T08:00:00Z",
			HTMLURL:     "https://github.com/apw-dev/apw-agent/releases/tag/v0.1.2",
			Notes:       "## Highlights\n- Faster startup",
			Installer: AssetInfo{
				Name: "APW-Setup-0.1.2.exe",
				URL:  "https://github.com/apw-dev/apw-agent/releases/download/v0.1.2/APW-Setup-0.1.2.exe",
				Size: 41319824,
			},
			Checksum: &AssetInfo{
				Name: "APW-Setup-0.1.2.exe.sha256",
				URL:  "https://github.com/apw-dev/apw-agent/releases/download/v0.1.2/APW-Setup-0.1.2.exe.sha256",
				Size: 86,
			},
		},
		Downloaded: &DownloadedInfo{
			Version: "0.1.2",
			Path:    filepath.Join("C:\\Users\\test\\AppData\\Local\\APW\\updates\\0.1.2", "APW-Setup-0.1.2.exe"),
			SHA256:  strings.Repeat("a", 64),
		},
		JustUpdatedTo: "0.1.1",
	}

	if err := SaveCache(path, c); err != nil {
		t.Fatalf("SaveCache: %v", err)
	}
	got, err := LoadCache(path)
	if err != nil {
		t.Fatalf("LoadCache: %v", err)
	}
	if !reflect.DeepEqual(got, c) {
		t.Fatalf("round-trip mismatch:\ngot:  %+v\nwant: %+v", got, c)
	}

	entries, err := os.ReadDir(filepath.Dir(path))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Name() != "update.json" {
		t.Fatalf("unexpected files left in dir: %+v", entries)
	}
}

func TestLoadCacheCorruptFileReturnsDefaults(t *testing.T) {
	path := filepath.Join(t.TempDir(), "update.json")
	if err := os.WriteFile(path, []byte(`{"auto_check":`), 0o600); err != nil {
		t.Fatal(err)
	}
	got, err := LoadCache(path)
	if err != nil {
		t.Fatalf("corrupt cache must not fail: %v", err)
	}
	if !reflect.DeepEqual(got, DefaultCache()) {
		t.Fatalf("got %+v, want defaults %+v", got, DefaultCache())
	}
}

func TestLoadCachePartialAndBOMPreservesAutoCheckDefault(t *testing.T) {
	path := filepath.Join(t.TempDir(), "update.json")
	raw := append([]byte("\xef\xbb\xbf"), []byte(`{"skipped_version":"0.1.2"}`)...)
	if err := os.WriteFile(path, raw, 0o600); err != nil {
		t.Fatal(err)
	}
	got, err := LoadCache(path)
	if err != nil {
		t.Fatalf("LoadCache BOM: %v", err)
	}
	if !got.AutoCheck || got.SkippedVersion != "0.1.2" {
		t.Fatalf("got %+v, want AutoCheck=true and SkippedVersion=0.1.2", got)
	}
}

func TestSaveCacheTruncatesNotesTo20KBValidUTF8(t *testing.T) {
	path := filepath.Join(t.TempDir(), "update.json")
	// Thai character 'ก' is 3 bytes in UTF-8; 8000 runes = 24000 bytes > 20 KB.
	longNotes := strings.Repeat("ก", 8000)
	c := DefaultCache()
	c.Latest = &ReleaseInfo{
		Version: "0.1.2",
		Tag:     "v0.1.2",
		HTMLURL: "https://github.com/apw-dev/apw-agent/releases/tag/v0.1.2",
		Notes:   longNotes,
		Installer: AssetInfo{
			Name: "APW-Setup-0.1.2.exe",
			URL:  "https://github.com/apw-dev/apw-agent/releases/download/v0.1.2/APW-Setup-0.1.2.exe",
			Size: 100,
		},
	}

	if err := SaveCache(path, c); err != nil {
		t.Fatalf("SaveCache: %v", err)
	}
	got, err := LoadCache(path)
	if err != nil {
		t.Fatalf("LoadCache: %v", err)
	}
	if got.Latest == nil {
		t.Fatal("expected Latest to be loaded")
	}
	if len(got.Latest.Notes) > MaxNotesBytes {
		t.Fatalf("notes byte length = %d, want <= %d", len(got.Latest.Notes), MaxNotesBytes)
	}
	if !utf8.ValidString(got.Latest.Notes) {
		t.Fatal("truncated notes must remain valid UTF-8")
	}
	if len(got.Latest.Notes) == 0 {
		t.Fatal("truncated notes should not be empty")
	}
}
