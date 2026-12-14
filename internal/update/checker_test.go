package update

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"
)

func makeReleasePayload(tag string, exeName string) map[string]any {
	return map[string]any{
		"tag_name":     tag,
		"draft":        false,
		"prerelease":   false,
		"html_url":     "https://github.com/apw-dev/apw-agent/releases/tag/" + tag,
		"published_at": "2026-12-14T08:00:00Z",
		"body":         "Release " + tag,
		"assets": []map[string]any{
			{
				"name":                 exeName,
				"browser_download_url": "https://github.com/apw-dev/apw-agent/releases/download/" + tag + "/" + exeName,
				"size":                 1024,
			},
		},
	}
}

func TestCheckerUpdateFlowThrottleSkipAndManualOverride(t *testing.T) {
	var hits atomic.Int32
	currentTag := "v0.1.2"
	currentExe := "APW-Setup-0.1.2.exe"
	etag := `"v012"`

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if r.Header.Get("If-None-Match") == etag {
			w.WriteHeader(http.StatusNotModified)
			return
		}
		w.Header().Set("ETag", etag)
		_ = json.NewEncoder(w).Encode(makeReleasePayload(currentTag, currentExe))
	}))
	defer srv.Close()

	now := time.Date(2026, 12, 14, 10, 0, 0, 0, time.UTC)
	cachePath := filepath.Join(t.TempDir(), "APW", "update.json")
	chk := NewChecker(Config{
		Version:    "0.1.1",
		Revision:   "deadbeef",
		GOOS:       "windows",
		CachePath:  cachePath,
		APIBase:    srv.URL,
		HTTPClient: srv.Client(),
		Now:        func() time.Time { return now },
	})

	// 1. Initial background check sees 0.1.2 available.
	st := chk.Check(context.Background(), false)
	if !st.Supported || !st.AutoCheck || !st.Available || st.Latest == nil || st.Latest.Version != "0.1.2" {
		t.Fatalf("unexpected initial state: %+v", st)
	}
	if hits.Load() != 1 {
		t.Fatalf("hits = %d, want 1", hits.Load())
	}

	// 2. Background check within 6h is throttled (no HTTP hit).
	now = now.Add(2 * time.Hour)
	st = chk.Check(context.Background(), false)
	if hits.Load() != 1 {
		t.Fatalf("expected throttle within 6h, got hits=%d", hits.Load())
	}
	if !st.Available {
		t.Fatalf("expected cached update to remain available: %+v", st)
	}

	// 3. Manual check ignores 6h throttle and sends ETag -> gets 304.
	st = chk.Check(context.Background(), true)
	if hits.Load() != 2 {
		t.Fatalf("expected manual check to bypass 6h throttle, got hits=%d", hits.Load())
	}
	if !st.Available || st.Error != "" {
		t.Fatalf("unexpected state after 304: %+v", st)
	}

	// 4. Skip version 0.1.2 sets Skipped=true while keeping Available=true, Latest, and ReleasePageURL.
	if err := chk.SkipVersion("0.1.2"); err != nil {
		t.Fatalf("SkipVersion: %v", err)
	}
	st = chk.State()
	if !st.Available || !st.Skipped || st.Latest == nil || st.Latest.Version != "0.1.2" {
		t.Fatalf("expected Available=true, Skipped=true, Latest=0.1.2 after skipping 0.1.2: %+v", st)
	}
	if u, err := chk.ReleasePageURL(); err != nil || u != "https://github.com/apw-dev/apw-agent/releases/tag/v0.1.2" {
		t.Fatalf("ReleasePageURL for skipped version = %q, %v", u, err)
	}

	// 5. After 6h+, background check runs again; when 0.1.3 ships, Skipped clears.
	currentTag = "v0.1.3"
	currentExe = "APW-Setup-0.1.3.exe"
	etag = `"v013"`
	now = now.Add(6*time.Hour + time.Minute)
	st = chk.Check(context.Background(), false)
	if hits.Load() != 3 {
		t.Fatalf("expected check after 6h, got hits=%d", hits.Load())
	}
	if !st.Available || st.Skipped || st.Latest == nil || st.Latest.Version != "0.1.3" {
		t.Fatalf("expected 0.1.3 to become unskipped and available: %+v", st)
	}

	// 6. AutoCheck toggle persists and ReleasePageURL validates URL.
	if err := chk.SetAutoCheck(false); err != nil {
		t.Fatalf("SetAutoCheck: %v", err)
	}
	if st := chk.State(); st.AutoCheck {
		t.Fatalf("expected AutoCheck=false after SetAutoCheck(false): %+v", st)
	}
	u, err := chk.ReleasePageURL()
	if err != nil || u != "https://github.com/apw-dev/apw-agent/releases/tag/v0.1.3" {
		t.Fatalf("ReleasePageURL = %q, %v", u, err)
	}
}

func TestCheckerReleasePageURLRejectsDisallowedHost(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"tag_name": "v0.2.0",
			"html_url": "https://evil.example.com/phish",
			"assets": []map[string]any{
				{"name": "APW-Setup-0.2.0.exe", "browser_download_url": "https://example/a.exe", "size": 1},
			},
		})
	}))
	defer srv.Close()

	chk := NewChecker(Config{
		Version:    "0.1.0",
		Revision:   "abc123",
		GOOS:       "windows",
		CachePath:  filepath.Join(t.TempDir(), "update.json"),
		APIBase:    srv.URL,
		HTTPClient: srv.Client(),
	})
	st := chk.Check(context.Background(), true)
	if !st.Available {
		t.Fatalf("expected update available, got %+v", st)
	}
	if u, err := chk.ReleasePageURL(); err == nil {
		t.Fatalf("expected ReleasePageURL to reject disallowed host, got %q", u)
	}
}

func TestCheckerUpToDateAndNewer(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(makeReleasePayload("v0.1.2", "APW-Setup-0.1.2.exe"))
	}))
	defer srv.Close()

	for _, cur := range []string{"0.1.2", "0.1.3", "0.2.0"} {
		chk := NewChecker(Config{
			Version:    cur,
			Revision:   "abc123",
			GOOS:       "windows",
			CachePath:  filepath.Join(t.TempDir(), "update.json"),
			APIBase:    srv.URL,
			HTTPClient: srv.Client(),
		})
		st := chk.Check(context.Background(), true)
		if st.Available || st.Skipped {
			t.Fatalf("current=%s: expected Available=false and Skipped=false, got %+v", cur, st)
		}
		if st.Error != "" {
			t.Fatalf("current=%s: unexpected error %q", cur, st.Error)
		}
	}
}

func TestCheckerDisabledCasesNeverHitNetwork(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		_ = json.NewEncoder(w).Encode(makeReleasePayload("v9.9.9", "APW-Setup-9.9.9.exe"))
	}))
	defer srv.Close()

	cases := []struct {
		name      string
		revision  string
		goos      string
		autoCheck bool
		force     bool
	}{
		{name: "dev build background", revision: "unrecorded", goos: "windows", autoCheck: true, force: false},
		{name: "dev build manual", revision: "unrecorded", goos: "windows", autoCheck: true, force: true},
		{name: "non-windows background", revision: "abc123", goos: "linux", autoCheck: true, force: false},
		{name: "non-windows manual", revision: "abc123", goos: "darwin", autoCheck: true, force: true},
		{name: "auto_check disabled background", revision: "abc123", goos: "windows", autoCheck: false, force: false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			hits.Store(0)
			cachePath := filepath.Join(t.TempDir(), "update.json")
			if !tc.autoCheck {
				c := DefaultCache()
				c.AutoCheck = false
				if err := SaveCache(cachePath, c); err != nil {
					t.Fatal(err)
				}
			}
			chk := NewChecker(Config{
				Version:    "0.1.0",
				Revision:   tc.revision,
				GOOS:       tc.goos,
				CachePath:  cachePath,
				APIBase:    srv.URL,
				HTTPClient: srv.Client(),
			})
			st := chk.Check(context.Background(), tc.force)
			if hits.Load() != 0 {
				t.Fatalf("expected 0 HTTP requests, got %d", hits.Load())
			}
			if st.Available || st.Skipped {
				t.Fatalf("expected Available=false and Skipped=false, got %+v", st)
			}
		})
	}
}
