package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/apw-dev/apw-agent/internal/update"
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

func sha256HexBytes(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func newDownloadTestServer(t *testing.T, version string, payload []byte, onDownload func(w http.ResponseWriter, r *http.Request)) *httptest.Server {
	t.Helper()
	exeName := "APW-Setup-" + version + ".exe"
	sumHex := sha256HexBytes(payload)
	var srvURL string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case update.LatestReleasePath:
			_ = json.NewEncoder(w).Encode(map[string]any{
				"tag_name":     "v" + version,
				"html_url":     srvURL + "/releases/tag/v" + version,
				"published_at": "2026-12-14T08:00:00Z",
				"assets": []map[string]any{
					{"name": exeName, "browser_download_url": srvURL + "/assets/" + exeName, "size": len(payload)},
					{"name": exeName + ".sha256", "browser_download_url": srvURL + "/assets/" + exeName + ".sha256", "size": 64 + 2 + len(exeName) + 1},
				},
			})
		case "/assets/" + exeName + ".sha256":
			_, _ = fmt.Fprintf(w, "%s  %s\n", sumHex, exeName)
		case "/assets/" + exeName:
			if onDownload != nil {
				onDownload(w, r)
				return
			}
			w.Header().Set("Content-Length", fmt.Sprintf("%d", len(payload)))
			_, _ = w.Write(payload)
		default:
			http.NotFound(w, r)
		}
	}))
	srvURL = srv.URL
	return srv
}

func TestUpdateControllerDownloadNoOpWhileBusyAndCancel(t *testing.T) {
	payload := []byte(strings.Repeat("APW-SETUP-DATA-", 200))
	var installerHits atomic.Int32
	started := make(chan struct{})

	srv := newDownloadTestServer(t, "0.1.2", payload, func(w http.ResponseWriter, r *http.Request) {
		if installerHits.Add(1) == 1 {
			w.Header().Set("Content-Length", fmt.Sprintf("%d", len(payload)))
			_, _ = w.Write(payload[:64])
			if f, ok := w.(http.Flusher); ok {
				f.Flush()
			}
			close(started)
			<-r.Context().Done()
			return
		}
		w.Header().Set("Content-Length", fmt.Sprintf("%d", len(payload)))
		_, _ = w.Write(payload)
	})
	defer srv.Close()

	tmp := t.TempDir()
	cachePath := filepath.Join(tmp, "update.json")
	updatesDir := filepath.Join(tmp, "updates")

	var mu sync.Mutex
	var events []UpdateState
	readyCh := make(chan UpdateState, 1)

	ctrl := newUpdateController(updateControllerConfig{
		Version:    "0.1.1",
		Revision:   "rev123",
		GOOS:       "windows",
		CachePath:  cachePath,
		UpdatesDir: updatesDir,
		APIBase:    srv.URL,
		HTTPClient: srv.Client(),
		Emit: func(st UpdateState) {
			mu.Lock()
			events = append(events, st)
			mu.Unlock()
			if st.Phase == update.PhaseReady {
				select {
				case readyCh <- st:
				default:
				}
			}
		},
	})

	_ = ctrl.CheckForUpdate()

	// Start download; calling twice while busy is a no-op.
	st1 := ctrl.DownloadUpdate()
	if st1.Phase != update.PhaseDownloading {
		t.Fatalf("DownloadUpdate phase = %q, want downloading", st1.Phase)
	}
	<-started
	st2 := ctrl.DownloadUpdate()
	if st2.Phase != update.PhaseDownloading {
		t.Fatalf("second DownloadUpdate phase = %q, want downloading", st2.Phase)
	}
	if got := installerHits.Load(); got != 1 {
		t.Fatalf("expected second DownloadUpdate while busy to be a no-op, installerHits = %d", got)
	}

	// Cancel cleans .part and returns phase to idle.
	ctrl.CancelUpdateDownload()
	stIdle := ctrl.GetUpdateState()
	if stIdle.Phase != update.PhaseIdle || stIdle.Error != "" {
		t.Fatalf("expected idle state after cancel, got %+v", stIdle)
	}
	partPath := filepath.Join(updatesDir, "0.1.2", "APW-Setup-0.1.2.exe.part")
	if _, err := os.Stat(partPath); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected .part deleted after cancel, stat err = %v", err)
	}

	// Now allow full download to finish.
	_ = ctrl.DownloadUpdate()

	select {
	case stReady := <-readyCh:
		if stReady.Phase != update.PhaseReady || stReady.TotalBytes != int64(len(payload)) {
			t.Fatalf("unexpected ready state: %+v", stReady)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for ready state")
	}

	cache, err := update.LoadCache(cachePath)
	if err != nil || cache.Downloaded == nil || cache.Downloaded.Version != "0.1.2" {
		t.Fatalf("expected downloaded metadata persisted in update.json, got %+v, err=%v", cache, err)
	}
	mu.Lock()
	hasEvents := len(events) > 0
	mu.Unlock()
	if !hasEvents {
		t.Fatal("expected emitted state updates")
	}
}

func TestUpdateControllerInstallGuardsAndOrder(t *testing.T) {
	payload := []byte("installer-exe-binary")
	sumHex := sha256HexBytes(payload)

	setupReadyController := func(t *testing.T, runningCount int, startErr error) (*updateController, string, string, *[]string, *[]string) {
		t.Helper()
		tmp := t.TempDir()
		cachePath := filepath.Join(tmp, "update.json")
		updatesDir := filepath.Join(tmp, "updates")

		srv := newDownloadTestServer(t, "0.1.2", payload, nil)
		t.Cleanup(srv.Close)

		installerPath, err := update.InstallerPathFor(updatesDir, "0.1.2")
		if err != nil {
			t.Fatal(err)
		}
		if err := os.MkdirAll(filepath.Dir(installerPath), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(installerPath, payload, 0o600); err != nil {
			t.Fatal(err)
		}

		c := update.DefaultCache()
		c.Latest = &ReleaseInfo{
			Version: "0.1.2",
			Tag:     "v0.1.2",
			HTMLURL: srv.URL + "/releases/tag/v0.1.2",
			Installer: AssetInfo{
				Name: "APW-Setup-0.1.2.exe",
				URL:  srv.URL + "/assets/APW-Setup-0.1.2.exe",
				Size: int64(len(payload)),
			},
			Checksum: &AssetInfo{
				Name: "APW-Setup-0.1.2.exe.sha256",
				URL:  srv.URL + "/assets/APW-Setup-0.1.2.exe.sha256",
				Size: 80,
			},
		}
		c.Downloaded = &update.DownloadedInfo{
			Version: "0.1.2",
			Path:    installerPath,
			SHA256:  sumHex,
		}
		if err := update.SaveCache(cachePath, c); err != nil {
			t.Fatal(err)
		}

		var order []string
		var gotArgs []string
		ctrl := newUpdateController(updateControllerConfig{
			Version:      "0.1.1",
			Revision:     "rev123",
			GOOS:         "windows",
			CachePath:    cachePath,
			UpdatesDir:   updatesDir,
			APIBase:      srv.URL,
			HTTPClient:   srv.Client(),
			CountRunning: func() int { return runningCount },
			StartInstaller: func(path string, args []string) error {
				order = append(order, "start")
				gotArgs = append([]string(nil), args...)
				if path != installerPath {
					return fmt.Errorf("unexpected path %q", path)
				}
				return startErr
			},
			Quit: func() {
				order = append(order, "quit")
			},
		})
		return ctrl, cachePath, installerPath, &order, &gotArgs
	}

	t.Run("running tasks guard blocks unconfirmed install and proceeds when confirmed", func(t *testing.T) {
		ctrl, _, _, order, gotArgs := setupReadyController(t, 2, nil)

		if _, err := ctrl.InstallUpdate(false); err == nil || !strings.Contains(err.Error(), "running_tasks:2") {
			t.Fatalf("expected running_tasks:2 error, got %v", err)
		}
		if len(*order) != 0 {
			t.Fatalf("expected neither start nor quit when blocked by running tasks, got %v", *order)
		}

		st, err := ctrl.InstallUpdate(true)
		if err != nil {
			t.Fatalf("confirmed InstallUpdate: %v", err)
		}
		if st.Phase != update.PhaseInstalling {
			t.Fatalf("expected phase=installing, got %+v", st)
		}
		if !reflect.DeepEqual(*gotArgs, []string{"/S", "/RELAUNCH"}) {
			t.Fatalf("installer args = %v, want [/S /RELAUNCH]", *gotArgs)
		}
		if !reflect.DeepEqual(*order, []string{"start", "quit"}) {
			t.Fatalf("call order = %v, want [start quit]", *order)
		}
	})

	t.Run("start failure sets failed phase and does not quit", func(t *testing.T) {
		ctrl, _, _, order, _ := setupReadyController(t, 0, errors.New("launch denied"))
		st, err := ctrl.InstallUpdate(false)
		if err == nil {
			t.Fatal("expected start failure error")
		}
		if st.Phase != update.PhaseFailed || st.ErrorCode != update.ErrCodeInstallStartFailed || !strings.Contains(st.Error, "launch denied") {
			t.Fatalf("expected failed state with %q and launch denied, got %+v", update.ErrCodeInstallStartFailed, st)
		}
		if !reflect.DeepEqual(*order, []string{"start"}) {
			t.Fatalf("quit must not be called on start failure, order = %v", *order)
		}
	})

	t.Run("re-verify failure blocks start and sets failed phase", func(t *testing.T) {
		ctrl, _, installerPath, order, _ := setupReadyController(t, 0, nil)
		if err := os.WriteFile(installerPath, []byte("corrupted-after-download"), 0o600); err != nil {
			t.Fatal(err)
		}
		st, err := ctrl.InstallUpdate(false)
		if err == nil {
			t.Fatal("expected re-verify failure")
		}
		if st.Phase != update.PhaseFailed || st.ErrorCode != update.ErrCodeInstallVerifyFailed || len(*order) != 0 {
			t.Fatalf("expected failed state with %q and no start/quit, state=%+v order=%v", update.ErrCodeInstallVerifyFailed, st, *order)
		}
	})

	t.Run("path outside updates dir is refused", func(t *testing.T) {
		ctrl, cachePath, _, order, _ := setupReadyController(t, 0, nil)
		outsideFile := filepath.Join(t.TempDir(), "evil.exe")
		if err := os.WriteFile(outsideFile, payload, 0o600); err != nil {
			t.Fatal(err)
		}
		c, err := update.LoadCache(cachePath)
		if err != nil {
			t.Fatal(err)
		}
		c.Downloaded.Path = outsideFile
		if err := update.SaveCache(cachePath, c); err != nil {
			t.Fatal(err)
		}

		st, err := ctrl.InstallUpdate(false)
		if err == nil {
			t.Fatal("expected path outside updates dir to be refused")
		}
		if st.Phase != update.PhaseFailed || st.ErrorCode != update.ErrCodeInstallVerifyFailed || len(*order) != 0 {
			t.Fatalf("expected failed state with %q and no start/quit, state=%+v order=%v", update.ErrCodeInstallVerifyFailed, st, *order)
		}
	})
}

func TestUpdateControllerErrorCodes(t *testing.T) {
	t.Run("timeout check sets check_timeout", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			time.Sleep(150 * time.Millisecond)
			w.WriteHeader(http.StatusOK)
		}))
		defer srv.Close()

		tmp := t.TempDir()
		ctrl := newUpdateController(updateControllerConfig{
			Version:    "0.1.1",
			Revision:   "rev123",
			GOOS:       "windows",
			CachePath:  filepath.Join(tmp, "update.json"),
			UpdatesDir: filepath.Join(tmp, "updates"),
			APIBase:    srv.URL,
			HTTPClient: &http.Client{Timeout: 25 * time.Millisecond},
		})

		st := ctrl.CheckForUpdate()
		if st.ErrorCode != update.ErrCodeCheckTimeout || st.Error == "" {
			t.Fatalf("expected %q error_code on timeout, got %+v", update.ErrCodeCheckTimeout, st)
		}
	})

	t.Run("rate limit check sets check_rate_limited", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"message":"rate limit"}`))
		}))
		defer srv.Close()

		tmp := t.TempDir()
		ctrl := newUpdateController(updateControllerConfig{
			Version:    "0.1.1",
			Revision:   "rev123",
			GOOS:       "windows",
			CachePath:  filepath.Join(tmp, "update.json"),
			UpdatesDir: filepath.Join(tmp, "updates"),
			APIBase:    srv.URL,
			HTTPClient: srv.Client(),
		})

		st := ctrl.CheckForUpdate()
		if st.ErrorCode != update.ErrCodeCheckRateLimited || st.Error == "" {
			t.Fatalf("expected %q error_code on 403, got %+v", update.ErrCodeCheckRateLimited, st)
		}
	})

	t.Run("checksum mismatch download sets download_damaged", func(t *testing.T) {
		payload := []byte(strings.Repeat("APW-PAYLOAD-", 100))
		wrongSum := strings.Repeat("0", 64)
		var srvURL string
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case update.LatestReleasePath:
				_ = json.NewEncoder(w).Encode(map[string]any{
					"tag_name":     "v0.1.2",
					"html_url":     srvURL + "/releases/tag/v0.1.2",
					"published_at": "2026-12-14T08:00:00Z",
					"assets": []map[string]any{
						{"name": "APW-Setup-0.1.2.exe", "browser_download_url": srvURL + "/assets/APW-Setup-0.1.2.exe", "size": len(payload)},
						{"name": "APW-Setup-0.1.2.exe.sha256", "browser_download_url": srvURL + "/assets/APW-Setup-0.1.2.exe.sha256", "size": 90},
					},
				})
			case "/assets/APW-Setup-0.1.2.exe.sha256":
				_, _ = fmt.Fprintf(w, "%s  APW-Setup-0.1.2.exe\n", wrongSum)
			case "/assets/APW-Setup-0.1.2.exe":
				w.Header().Set("Content-Length", fmt.Sprintf("%d", len(payload)))
				_, _ = w.Write(payload)
			default:
				http.NotFound(w, r)
			}
		}))
		srvURL = srv.URL
		defer srv.Close()

		tmp := t.TempDir()
		failedCh := make(chan UpdateState, 1)
		ctrl := newUpdateController(updateControllerConfig{
			Version:    "0.1.1",
			Revision:   "rev123",
			GOOS:       "windows",
			CachePath:  filepath.Join(tmp, "update.json"),
			UpdatesDir: filepath.Join(tmp, "updates"),
			APIBase:    srv.URL,
			HTTPClient: srv.Client(),
			Emit: func(st UpdateState) {
				if st.Phase == update.PhaseFailed {
					select {
					case failedCh <- st:
					default:
					}
				}
			},
		})

		_ = ctrl.CheckForUpdate()
		_ = ctrl.DownloadUpdate()

		select {
		case st := <-failedCh:
			if st.ErrorCode != update.ErrCodeDownloadDamaged {
				t.Fatalf("expected error_code=%q, got %+v", update.ErrCodeDownloadDamaged, st)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("timed out waiting for failed download state")
		}
		if st := ctrl.GetUpdateState(); st.ErrorCode != update.ErrCodeDownloadDamaged {
			t.Fatalf("GetUpdateState error_code = %q, want %q", st.ErrorCode, update.ErrCodeDownloadDamaged)
		}
	})

	t.Run("blocked host download sets download_blocked_host", func(t *testing.T) {
		payload := []byte(strings.Repeat("APW-PAYLOAD-", 10))
		sumHex := sha256HexBytes(payload)
		var srvURL string
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case update.LatestReleasePath:
				_ = json.NewEncoder(w).Encode(map[string]any{
					"tag_name":     "v0.1.2",
					"html_url":     srvURL + "/releases/tag/v0.1.2",
					"published_at": "2026-12-14T08:00:00Z",
					"assets": []map[string]any{
						{"name": "APW-Setup-0.1.2.exe", "browser_download_url": "https://evil.example.com/APW-Setup-0.1.2.exe", "size": len(payload)},
						{"name": "APW-Setup-0.1.2.exe.sha256", "browser_download_url": srvURL + "/assets/APW-Setup-0.1.2.exe.sha256", "size": 90},
					},
				})
			case "/assets/APW-Setup-0.1.2.exe.sha256":
				_, _ = fmt.Fprintf(w, "%s  APW-Setup-0.1.2.exe\n", sumHex)
			default:
				http.NotFound(w, r)
			}
		}))
		srvURL = srv.URL
		defer srv.Close()

		tmp := t.TempDir()
		failedCh := make(chan UpdateState, 1)
		ctrl := newUpdateController(updateControllerConfig{
			Version:    "0.1.1",
			Revision:   "rev123",
			GOOS:       "windows",
			CachePath:  filepath.Join(tmp, "update.json"),
			UpdatesDir: filepath.Join(tmp, "updates"),
			APIBase:    srv.URL,
			HTTPClient: srv.Client(),
			Emit: func(st UpdateState) {
				if st.Phase == update.PhaseFailed {
					select {
					case failedCh <- st:
					default:
					}
				}
			},
		})

		_ = ctrl.CheckForUpdate()
		_ = ctrl.DownloadUpdate()

		select {
		case st := <-failedCh:
			if st.ErrorCode != update.ErrCodeDownloadBlockedHost {
				t.Fatalf("expected error_code=%q, got %+v", update.ErrCodeDownloadBlockedHost, st)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("timed out waiting for failed download state")
		}
	})
}
