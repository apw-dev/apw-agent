package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestUpdateControllerBindingsAndEvents(t *testing.T) {
	var tagMu sync.Mutex
	currentTag := "v0.1.2"
	currentExe := "APW-Setup-0.1.2.exe"

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		tagMu.Lock()
		tag := currentTag
		exe := currentExe
		tagMu.Unlock()
		_ = json.NewEncoder(w).Encode(map[string]any{
			"tag_name":     tag,
			"draft":        false,
			"prerelease":   false,
			"html_url":     "https://github.com/apw-dev/apw-agent/releases/tag/" + tag,
			"published_at": "2026-12-14T08:00:00Z",
			"body":         "- Faster agent loop",
			"assets": []map[string]any{
				{
					"name":                 exe,
					"browser_download_url": "https://github.com/apw-dev/apw-agent/releases/download/" + tag + "/" + exe,
					"size":                 12345,
				},
			},
		})
	}))
	defer srv.Close()

	var mu sync.Mutex
	var emitted []UpdateState
	var openedURLs []string
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)

	ctrl := newUpdateController(updateControllerConfig{
		Version:    "0.1.1",
		Revision:   "rev123",
		GOOS:       "windows",
		CachePath:  filepath.Join(t.TempDir(), "update.json"),
		APIBase:    srv.URL,
		HTTPClient: srv.Client(),
		Now:        func() time.Time { return now },
		Emit: func(st UpdateState) {
			mu.Lock()
			emitted = append(emitted, st)
			mu.Unlock()
		},
		OpenURL: func(rawURL string) error {
			mu.Lock()
			openedURLs = append(openedURLs, rawURL)
			mu.Unlock()
			return nil
		},
	})

	initial := ctrl.GetUpdateState()
	if !initial.Supported || !initial.AutoCheck || initial.Available || initial.Skipped || initial.Phase != "idle" {
		t.Fatalf("unexpected initial state: %+v", initial)
	}

	checked := ctrl.CheckForUpdate()
	if !checked.Available || checked.Skipped || checked.Checking || checked.Latest == nil || checked.Latest.Version != "0.1.2" {
		t.Fatalf("unexpected checked state: %+v", checked)
	}

	mu.Lock()
	if len(emitted) < 2 {
		mu.Unlock()
		t.Fatalf("expected at least 2 emitted events (checking + result), got %d", len(emitted))
	}
	if !emitted[0].Checking || emitted[1].Checking || !emitted[1].Available || emitted[1].Skipped {
		mu.Unlock()
		t.Fatalf("unexpected emitted sequence: %+v", emitted)
	}
	mu.Unlock()

	if err := ctrl.OpenReleasePage(); err != nil {
		t.Fatalf("OpenReleasePage: %v", err)
	}
	mu.Lock()
	if len(openedURLs) != 1 || openedURLs[0] != "https://github.com/apw-dev/apw-agent/releases/tag/v0.1.2" {
		mu.Unlock()
		t.Fatalf("openedURLs = %v", openedURLs)
	}
	mu.Unlock()

	if err := ctrl.SkipUpdateVersion("0.1.2"); err != nil {
		t.Fatalf("SkipUpdateVersion: %v", err)
	}
	st := ctrl.GetUpdateState()
	if !st.Available || !st.Skipped || st.Latest == nil || st.Latest.Version != "0.1.2" {
		t.Fatalf("expected Available=true, Skipped=true, Latest=0.1.2 after skip, got %+v", st)
	}
	mu.Lock()
	lastSkipEmit := emitted[len(emitted)-1]
	mu.Unlock()
	if !lastSkipEmit.Available || !lastSkipEmit.Skipped {
		t.Fatalf("expected emitted event after skip to have Available=true, Skipped=true, got %+v", lastSkipEmit)
	}

	// OpenReleasePage keeps working for a skipped version.
	if err := ctrl.OpenReleasePage(); err != nil {
		t.Fatalf("OpenReleasePage after skip: %v", err)
	}
	mu.Lock()
	if len(openedURLs) != 2 || openedURLs[1] != "https://github.com/apw-dev/apw-agent/releases/tag/v0.1.2" {
		mu.Unlock()
		t.Fatalf("openedURLs after skip = %v", openedURLs)
	}
	mu.Unlock()

	// A newer version than the one skipped is no longer skipped.
	tagMu.Lock()
	currentTag = "v0.1.3"
	currentExe = "APW-Setup-0.1.3.exe"
	tagMu.Unlock()
	checkedNewer := ctrl.CheckForUpdate()
	if !checkedNewer.Available || checkedNewer.Skipped || checkedNewer.Latest == nil || checkedNewer.Latest.Version != "0.1.3" {
		t.Fatalf("expected 0.1.3 to be available and unskipped, got %+v", checkedNewer)
	}

	if err := ctrl.SetUpdateAutoCheck(false); err != nil {
		t.Fatalf("SetUpdateAutoCheck: %v", err)
	}
	if st := ctrl.GetUpdateState(); st.AutoCheck {
		t.Fatalf("expected AutoCheck=false after SetUpdateAutoCheck(false), got %+v", st)
	}
}

func TestUpdateControllerOpenReleasePageValidation(t *testing.T) {
	t.Run("rejects disallowed host", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"tag_name": "v0.2.0",
				"html_url": "https://evil.example.com/releases/v0.2.0",
				"assets": []map[string]any{
					{"name": "APW-Setup-0.2.0.exe", "browser_download_url": "https://example/a.exe", "size": 1},
				},
			})
		}))
		defer srv.Close()

		opened := false
		ctrl := newUpdateController(updateControllerConfig{
			Version:    "0.1.0",
			Revision:   "rev123",
			GOOS:       "windows",
			CachePath:  filepath.Join(t.TempDir(), "update.json"),
			APIBase:    srv.URL,
			HTTPClient: srv.Client(),
			OpenURL: func(string) error {
				opened = true
				return nil
			},
		})
		_ = ctrl.CheckForUpdate()
		if err := ctrl.OpenReleasePage(); err == nil {
			t.Fatal("expected OpenReleasePage to reject disallowed host")
		}
		if opened {
			t.Fatal("browser opener must not be called for disallowed URL")
		}
	})

	t.Run("allows loopback release URL under loopback API override", func(t *testing.T) {
		var srvURL string
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"tag_name": "v0.2.0",
				"html_url": srvURL + "/releases/tag/v0.2.0",
				"assets": []map[string]any{
					{"name": "APW-Setup-0.2.0.exe", "browser_download_url": srvURL + "/a.exe", "size": 1},
				},
			})
		}))
		defer srv.Close()
		srvURL = srv.URL

		var gotURL string
		ctrl := newUpdateController(updateControllerConfig{
			Version:    "0.1.0",
			Revision:   "rev123",
			GOOS:       "windows",
			CachePath:  filepath.Join(t.TempDir(), "update.json"),
			APIBase:    srv.URL,
			HTTPClient: srv.Client(),
			OpenURL: func(u string) error {
				gotURL = u
				return nil
			},
		})
		_ = ctrl.CheckForUpdate()
		if err := ctrl.OpenReleasePage(); err != nil {
			t.Fatalf("OpenReleasePage with loopback override failed: %v", err)
		}
		if gotURL != srv.URL+"/releases/tag/v0.2.0" {
			t.Fatalf("opened %q, want %q", gotURL, srv.URL+"/releases/tag/v0.2.0")
		}
	})
}

func TestUpdateControllerErrorIsQuietState(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte("internal secret trace"))
	}))
	defer srv.Close()

	var lastEmitted UpdateState
	ctrl := newUpdateController(updateControllerConfig{
		Version:    "0.1.0",
		Revision:   "rev123",
		GOOS:       "windows",
		CachePath:  filepath.Join(t.TempDir(), "update.json"),
		APIBase:    srv.URL,
		HTTPClient: srv.Client(),
		Emit: func(st UpdateState) {
			lastEmitted = st
		},
	})

	st := ctrl.CheckForUpdate()
	if st.Error == "" || strings.Contains(st.Error, "secret trace") {
		t.Fatalf("unexpected error state: %+v", st)
	}
	if lastEmitted.Error != st.Error || ctrl.GetUpdateState().Error != st.Error {
		t.Fatalf("error state not persisted/emitted: state=%+v emitted=%+v", ctrl.GetUpdateState(), lastEmitted)
	}
}

func TestUpdateControllerSchedulerLifecycleAndThrottle(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"tag_name": "v0.1.2",
			"html_url": "https://github.com/apw-dev/apw-agent/releases/tag/v0.1.2",
			"assets": []map[string]any{
				{"name": "APW-Setup-0.1.2.exe", "browser_download_url": "https://example/a.exe", "size": 1},
			},
		})
	}))
	defer srv.Close()

	var nowMu sync.Mutex
	now := time.Date(2026, 12, 14, 10, 0, 0, 0, time.UTC)
	eventCh := make(chan UpdateState, 8)

	ctrl := newUpdateController(updateControllerConfig{
		Version:       "0.1.1",
		Revision:      "rev123",
		GOOS:          "windows",
		CachePath:     filepath.Join(t.TempDir(), "update.json"),
		APIBase:       srv.URL,
		HTTPClient:    srv.Client(),
		InitialDelay:  10 * time.Millisecond,
		CheckInterval: 15 * time.Millisecond,
		Now: func() time.Time {
			nowMu.Lock()
			defer nowMu.Unlock()
			return now
		},
		Emit: func(st UpdateState) {
			select {
			case eventCh <- st:
			default:
			}
		},
	})

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		ctrl.RunScheduler(ctx)
	}()

	// Wait for the initial check result event.
	deadline := time.After(2 * time.Second)
	for {
		select {
		case st := <-eventCh:
			if !st.Checking && st.Available {
				goto checkedOnce
			}
		case <-deadline:
			cancel()
			t.Fatal("timed out waiting for scheduled update check")
		}
	}

checkedOnce:
	// Wait across a couple of scheduler ticks; 6h throttle must prevent extra HTTP hits.
	time.Sleep(50 * time.Millisecond)
	if got := hits.Load(); got != 1 {
		cancel()
		t.Fatalf("expected 1 throttled HTTP hit, got %d", got)
	}

	// Advance fake clock past 6h -> next tick performs a new check.
	nowMu.Lock()
	now = now.Add(7 * time.Hour)
	nowMu.Unlock()

	deadline2 := time.After(2 * time.Second)
	for hits.Load() < 2 {
		select {
		case <-deadline2:
			cancel()
			t.Fatalf("expected second HTTP hit after advancing clock >6h, got %d", hits.Load())
		default:
			time.Sleep(5 * time.Millisecond)
		}
	}

	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("RunScheduler did not exit after cancel")
	}
}
