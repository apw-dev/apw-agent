//go:build desktop

package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	goruntime "runtime"
	"strings"
	"time"

	"github.com/apw-dev/apw-agent/internal/buildinfo"
	"github.com/apw-dev/apw-agent/internal/desktop"
	"github.com/apw-dev/apw-agent/internal/update"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

func (a *App) updateSvc() *updateController {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.updater == nil {
		cachePath, _ := update.DefaultCachePath()
		updatesDir, _ := update.DefaultUpdatesDir()
		a.updater = newUpdateController(updateControllerConfig{
			Version:        buildinfo.Version,
			Revision:       buildinfo.Revision,
			GOOS:           goruntime.GOOS,
			CachePath:      cachePath,
			UpdatesDir:     updatesDir,
			APIBase:        os.Getenv("APW_UPDATE_API_BASE"),
			Emit:           a.emitUpdateState,
			OpenURL:        a.openExternalURL,
			StartInstaller: startDetachedInstaller,
			Quit:           a.quitApp,
			CountRunning:   a.countRunningTasks,
		})
	}
	return a.updater
}

func (a *App) emitUpdateState(st UpdateState) {
	if ctx := a.context(); ctx != nil {
		runtime.EventsEmit(ctx, "apw:update", st)
	}
}

func (a *App) openExternalURL(rawURL string) error {
	ctx := a.context()
	if ctx == nil {
		return errNotReady
	}
	runtime.BrowserOpenURL(ctx, rawURL)
	return nil
}

func (a *App) quitApp() {
	if ctx := a.context(); ctx != nil {
		runtime.Quit(ctx)
	}
}

func (a *App) countRunningTasks() int {
	st := a.GetShellState()
	byDir := make(map[string]int)
	for _, p := range st.Projects {
		n := 0
		for _, s := range p.Sessions {
			if s.Running {
				n++
			}
		}
		if n == 0 && p.Running {
			n = 1
		}
		if n > 0 {
			key := strings.ToLower(filepath.Clean(p.Path))
			byDir[key] = n
		}
	}
	if a.host != nil {
		for dir, n := range countHostRunningTasks(a.host) {
			key := strings.ToLower(filepath.Clean(dir))
			if n > byDir[key] {
				byDir[key] = n
			}
		}
	}
	total := 0
	for _, n := range byDir {
		total += n
	}
	return total
}

func countHostRunningTasks(h *WorkspaceHost) map[string]int {
	type target struct {
		dir     string
		token   string
		handler http.Handler
		hasMock bool
	}
	h.mu.Lock()
	targets := make([]target, 0, len(h.servers))
	for _, ws := range h.servers {
		if ws == nil || ws.srv == nil || ws.handler == nil {
			continue
		}
		targets = append(targets, target{
			dir:     ws.dir,
			token:   ws.srv.Token,
			handler: ws.handler,
			hasMock: ws.srv.Backend != nil,
		})
	}
	h.mu.Unlock()

	counts := make(map[string]int, len(targets))
	for _, t := range targets {
		ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
		var statusPayload struct {
			DaemonRunning bool `json:"daemon_running"`
		}
		statusOK := queryInProcessJSON(ctx, t.handler, t.token, "/api/status", &statusPayload)
		if !statusOK || (!statusPayload.DaemonRunning && !t.hasMock) {
			cancel()
			continue
		}
		var jobs []struct {
			Status string `json:"status"`
		}
		if queryInProcessJSON(ctx, t.handler, t.token, "/v1/tasks", &jobs) {
			running := 0
			for _, j := range jobs {
				switch j.Status {
				case "queued", "analyzing", "planning", "patching", "verifying", "applying":
					running++
				}
			}
			if running > 0 {
				counts[t.dir] = running
			}
		}
		cancel()
	}
	return counts
}

type memResponseWriter struct {
	header http.Header
	body   bytes.Buffer
	code   int
}

func (w *memResponseWriter) Header() http.Header {
	if w.header == nil {
		w.header = make(http.Header)
	}
	return w.header
}

func (w *memResponseWriter) Write(p []byte) (int, error) {
	if w.code == 0 {
		w.code = http.StatusOK
	}
	return w.body.Write(p)
}

func (w *memResponseWriter) WriteHeader(code int) {
	if w.code == 0 {
		w.code = code
	}
}

func queryInProcessJSON(ctx context.Context, h http.Handler, token, path string, out any) bool {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://"+desktop.WailsHost+path, nil)
	if err != nil {
		return false
	}
	req.Host = desktop.WailsHost
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := &memResponseWriter{}
	h.ServeHTTP(rec, req)
	if rec.code != 0 && (rec.code < 200 || rec.code >= 300) {
		return false
	}
	return json.Unmarshal(rec.body.Bytes(), out) == nil
}

func (a *App) watchUpdates(ctx context.Context) {
	a.updateSvc().RunScheduler(ctx)
}

// GetUpdateState returns the current application update state.
func (a *App) GetUpdateState() UpdateState {
	return a.updateSvc().GetUpdateState()
}

// CheckForUpdate runs a manual update check ignoring the 6-hour cross-process limit.
func (a *App) CheckForUpdate() UpdateState {
	return a.updateSvc().CheckForUpdate()
}

// DownloadUpdate starts downloading the cached available release installer in the background.
func (a *App) DownloadUpdate() UpdateState {
	return a.updateSvc().DownloadUpdate()
}

// CancelUpdateDownload cancels an active installer download and deletes partial files.
func (a *App) CancelUpdateDownload() {
	a.updateSvc().CancelUpdateDownload()
}

// InstallUpdate verifies and launches the downloaded installer detached, then quits APW.
func (a *App) InstallUpdate(confirmRunning bool) (UpdateState, error) {
	return a.updateSvc().InstallUpdate(confirmRunning)
}

// AckUpdatedNotice clears the one-shot post-update toast flag in update.json.
func (a *App) AckUpdatedNotice() error {
	return a.updateSvc().AckUpdatedNotice()
}

// SetUpdateAutoCheck enables or disables background update checks.
func (a *App) SetUpdateAutoCheck(on bool) error {
	return a.updateSvc().SetUpdateAutoCheck(on)
}

// SkipUpdateVersion hides update notifications for the specified version.
func (a *App) SkipUpdateVersion(version string) error {
	return a.updateSvc().SkipUpdateVersion(version)
}

// OpenReleasePage opens the cached release page in the external browser after host validation.
func (a *App) OpenReleasePage() error {
	return a.updateSvc().OpenReleasePage()
}
