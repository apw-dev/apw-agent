//go:build desktop

package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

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
