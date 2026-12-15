//go:build desktop

package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/apw-dev/apw-agent/internal/update"
	"github.com/wailsapp/wails/v2/pkg/options"
)

// Wails delivers a second launch as soon as the single-instance window exists, which can be
// before OnStartup has given the app its context. Calling the runtime then exits the process
// (log.Fatalf on a nil context), so the request must be kept until the window is ready.
func TestSecondInstanceBeforeStartupIsDeferred(t *testing.T) {
	dir := t.TempDir()
	writeConfig(t, dir)
	app := NewApp(NewWorkspaceHost(), DefaultSettings(), filepath.Join(t.TempDir(), "desktop.json"))

	app.secondInstance(options.SecondInstanceData{Args: []string{"sub"}, WorkingDirectory: filepath.Dir(dir)})
	app.secondInstance(options.SecondInstanceData{Args: []string{dir}, WorkingDirectory: t.TempDir()})

	if got := app.takePending(); got != dir {
		t.Fatalf("pending workspace = %q, want %q (latest request wins)", got, dir)
	}
	if got := app.takePending(); got != "" {
		t.Fatalf("pending not cleared: %q", got)
	}
}

func TestAppUpdateBindingsDelegateToController(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"tag_name": "v0.2.0",
			"html_url": "https://github.com/apw-dev/apw-agent/releases/tag/v0.2.0",
			"assets": []map[string]any{
				{"name": "APW-Setup-0.2.0.exe", "browser_download_url": "https://example/a.exe", "size": 10},
			},
		})
	}))
	defer srv.Close()

	var opened string
	app := NewApp(NewWorkspaceHost(), DefaultSettings(), filepath.Join(t.TempDir(), "desktop.json"))
	app.updater = newUpdateController(updateControllerConfig{
		Version:    "0.1.0",
		Revision:   "rev123",
		GOOS:       "windows",
		CachePath:  filepath.Join(t.TempDir(), "update.json"),
		APIBase:    srv.URL,
		HTTPClient: srv.Client(),
		OpenURL: func(u string) error {
			opened = u
			return nil
		},
	})

	st := app.CheckForUpdate()
	if !st.Available || st.Latest == nil || st.Latest.Version != "0.2.0" {
		t.Fatalf("CheckForUpdate = %+v", st)
	}
	if err := app.OpenReleasePage(); err != nil || opened != "https://github.com/apw-dev/apw-agent/releases/tag/v0.2.0" {
		t.Fatalf("OpenReleasePage = %q, %v", opened, err)
	}
	if err := app.SkipUpdateVersion("0.2.0"); err != nil {
		t.Fatalf("SkipUpdateVersion: %v", err)
	}
	skippedState := app.GetUpdateState()
	if !skippedState.Available || !skippedState.Skipped || skippedState.Latest == nil || skippedState.Latest.Version != "0.2.0" {
		t.Fatalf("expected Available=true, Skipped=true, Latest=0.2.0 after SkipUpdateVersion, got %+v", skippedState)
	}
	if err := app.OpenReleasePage(); err != nil || opened != "https://github.com/apw-dev/apw-agent/releases/tag/v0.2.0" {
		t.Fatalf("OpenReleasePage after skip = %q, %v", opened, err)
	}
	if err := app.SetUpdateAutoCheck(false); err != nil {
		t.Fatalf("SetUpdateAutoCheck: %v", err)
	}
	if app.GetUpdateState().AutoCheck {
		t.Fatal("expected AutoCheck=false after SetUpdateAutoCheck")
	}
}

func TestAppPhase2BindingsAndRunningProjectsGuard(t *testing.T) {
	payload := []byte("desktop-installer-bytes")
	sum := sha256.Sum256(payload)
	sumHex := hex.EncodeToString(sum[:])

	var srvURL string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case update.LatestReleasePath:
			_ = json.NewEncoder(w).Encode(map[string]any{
				"tag_name": "v0.2.0",
				"html_url": srvURL + "/releases/tag/v0.2.0",
				"assets": []map[string]any{
					{"name": "APW-Setup-0.2.0.exe", "browser_download_url": srvURL + "/APW-Setup-0.2.0.exe", "size": len(payload)},
					{"name": "APW-Setup-0.2.0.exe.sha256", "browser_download_url": srvURL + "/APW-Setup-0.2.0.exe.sha256", "size": 83},
				},
			})
		case "/APW-Setup-0.2.0.exe.sha256":
			_, _ = fmt.Fprintf(w, "%s  APW-Setup-0.2.0.exe\n", sumHex)
		case "/APW-Setup-0.2.0.exe":
			w.Header().Set("Content-Length", fmt.Sprintf("%d", len(payload)))
			_, _ = w.Write(payload)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	srvURL = srv.URL

	// Set up a workspace with a running session so GetShellState().Projects[].Running is true.
	tmp := t.TempDir()
	wsDir := filepath.Join(tmp, "proj")
	sessDir := filepath.Join(wsDir, ".apw", "sessions")
	if err := os.MkdirAll(sessDir, 0o700); err != nil {
		t.Fatal(err)
	}
	runningSess := `{"id":"sess-run","owner":"local","conversation":"conv-run","updated_at":"` + time.Now().UTC().Format(time.RFC3339) + `","history":[{"task_id":"task-1","instruction":"Work","success":false}]}`
	if err := os.WriteFile(filepath.Join(sessDir, "sess-run.json"), []byte(runningSess), 0o600); err != nil {
		t.Fatal(err)
	}

	settings := DefaultSettings()
	settings.Recent = []string{wsDir}
	app := NewApp(NewWorkspaceHost(), settings, filepath.Join(tmp, "desktop.json"))

	cachePath := filepath.Join(tmp, "update.json")
	updatesDir := filepath.Join(tmp, "updates")

	var launchedArgs []string
	quitCalled := false
	readyCh := make(chan struct{}, 1)

	app.updater = newUpdateController(updateControllerConfig{
		Version:      "0.1.0",
		Revision:     "rev123",
		GOOS:         "windows",
		CachePath:    cachePath,
		UpdatesDir:   updatesDir,
		APIBase:      srv.URL,
		HTTPClient:   srv.Client(),
		CountRunning: app.countRunningTasks,
		StartInstaller: func(path string, args []string) error {
			launchedArgs = append([]string(nil), args...)
			return nil
		},
		Quit: func() {
			quitCalled = true
		},
		Emit: func(st UpdateState) {
			if st.Phase == update.PhaseReady {
				select {
				case readyCh <- struct{}{}:
				default:
				}
			}
		},
	})

	_ = app.CheckForUpdate()
	st := app.DownloadUpdate()
	if st.Phase != update.PhaseDownloading {
		t.Fatalf("DownloadUpdate = %+v", st)
	}
	select {
	case <-readyCh:
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for DownloadUpdate ready state")
	}

	// Unconfirmed install sees running session in GetShellState().Projects.
	if _, err := app.InstallUpdate(false); err == nil || !strings.Contains(err.Error(), "running_tasks:1") {
		t.Fatalf("expected running_tasks:1 error, got %v", err)
	}
	if quitCalled {
		t.Fatal("quit must not be called when running task guard blocks")
	}

	// Confirming install launches with /S /RELAUNCH and quits.
	stInstall, err := app.InstallUpdate(true)
	if err != nil {
		t.Fatalf("InstallUpdate(true): %v", err)
	}
	if stInstall.Phase != update.PhaseInstalling || !quitCalled {
		t.Fatalf("unexpected install result: state=%+v quit=%v", stInstall, quitCalled)
	}
	if !reflect.DeepEqual(launchedArgs, []string{"/S", "/RELAUNCH"}) {
		t.Fatalf("launchedArgs = %v, want [/S /RELAUNCH]", launchedArgs)
	}

	// Simulate post-update startup into 0.2.0 and AckUpdatedNotice binding.
	appNew := NewApp(NewWorkspaceHost(), DefaultSettings(), filepath.Join(tmp, "desktop.json"))
	appNew.updater = newUpdateController(updateControllerConfig{
		Version:    "0.2.0",
		Revision:   "rev456",
		GOOS:       "windows",
		CachePath:  cachePath,
		UpdatesDir: updatesDir,
	})
	if got := appNew.GetUpdateState().JustUpdatedTo; got != "0.2.0" {
		t.Fatalf("expected JustUpdatedTo=0.2.0, got %q", got)
	}
	if err := appNew.AckUpdatedNotice(); err != nil {
		t.Fatalf("AckUpdatedNotice: %v", err)
	}
	if got := appNew.GetUpdateState().JustUpdatedTo; got != "" {
		t.Fatalf("expected JustUpdatedTo cleared after AckUpdatedNotice, got %q", got)
	}
}
