//go:build desktop

package main

import (
	"context"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

func (a *App) updateSvc() *updateController {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.updater == nil {
		a.updater = newDefaultUpdateController(a.emitUpdateState, a.openExternalURL)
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
