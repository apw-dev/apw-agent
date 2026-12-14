package main

import (
	"context"
	"errors"
	"net/http"
	"os"
	"runtime"
	"sync"
	"time"

	"github.com/apiwat/apw-agent/internal/buildinfo"
	"github.com/apiwat/apw-agent/internal/update"
)

// AssetInfo describes a release installer or checksum asset.
type AssetInfo = update.AssetInfo

// ReleaseInfo describes the latest eligible GitHub release.
type ReleaseInfo = update.ReleaseInfo

// UpdateState is the shell update snapshot exposed to the UI and apw:update events.
type UpdateState = update.UpdateState

type updateControllerConfig struct {
	Version          string
	Revision         string
	GOOS             string
	CachePath        string
	APIBase          string
	HTTPClient       *http.Client
	Now              func() time.Time
	MinCheckInterval time.Duration
	InitialDelay     time.Duration
	CheckInterval    time.Duration
	Emit             func(UpdateState)
	OpenURL          func(string) error
}

type updateController struct {
	checker       *update.Checker
	emit          func(UpdateState)
	openURL       func(string) error
	initialDelay  time.Duration
	checkInterval time.Duration

	checkMu   sync.Mutex
	mu        sync.Mutex
	checking  bool
	lastError string
}

func newDefaultUpdateController(emit func(UpdateState), openURL func(string) error) *updateController {
	cachePath, _ := update.DefaultCachePath()
	return newUpdateController(updateControllerConfig{
		Version:   buildinfo.Version,
		Revision:  buildinfo.Revision,
		GOOS:      runtime.GOOS,
		CachePath: cachePath,
		APIBase:   os.Getenv("APW_UPDATE_API_BASE"),
		Emit:      emit,
		OpenURL:   openURL,
	})
}

func newUpdateController(cfg updateControllerConfig) *updateController {
	initialDelay := cfg.InitialDelay
	if initialDelay <= 0 {
		initialDelay = update.DefaultInitialDelay
	}
	checkInterval := cfg.CheckInterval
	if checkInterval <= 0 {
		checkInterval = update.DefaultCheckInterval
	}
	return &updateController{
		checker: update.NewChecker(update.Config{
			Version:          cfg.Version,
			Revision:         cfg.Revision,
			GOOS:             cfg.GOOS,
			CachePath:        cfg.CachePath,
			APIBase:          cfg.APIBase,
			HTTPClient:       cfg.HTTPClient,
			Now:              cfg.Now,
			MinCheckInterval: cfg.MinCheckInterval,
		}),
		emit:          cfg.Emit,
		openURL:       cfg.OpenURL,
		initialDelay:  initialDelay,
		checkInterval: checkInterval,
	}
}

func (c *updateController) GetUpdateState() UpdateState {
	c.mu.Lock()
	checking := c.checking
	lastError := c.lastError
	c.mu.Unlock()

	st := c.checker.State()
	st.Checking = checking
	if st.Error == "" && lastError != "" {
		st.Error = lastError
	}
	return st
}

func (c *updateController) CheckForUpdate() UpdateState {
	if !c.checker.Supported() {
		return c.GetUpdateState()
	}

	c.checkMu.Lock()
	defer c.checkMu.Unlock()

	c.mu.Lock()
	c.checking = true
	c.lastError = ""
	c.mu.Unlock()

	startState := c.GetUpdateState()
	c.emitState(startState)

	res := c.checker.Check(context.Background(), true)

	c.mu.Lock()
	c.checking = false
	c.lastError = res.Error
	c.mu.Unlock()

	c.emitState(res)
	return res
}

func (c *updateController) CheckBackground(ctx context.Context) {
	if c.checker.ShouldSkipBackgroundCheck() {
		return
	}
	if !c.checkMu.TryLock() {
		return
	}
	defer c.checkMu.Unlock()

	if c.checker.ShouldSkipBackgroundCheck() {
		return
	}

	c.mu.Lock()
	c.checking = true
	c.lastError = ""
	c.mu.Unlock()

	c.emitState(c.GetUpdateState())

	res := c.checker.Check(ctx, false)

	c.mu.Lock()
	c.checking = false
	c.lastError = res.Error
	c.mu.Unlock()

	c.emitState(res)
}

func (c *updateController) SetUpdateAutoCheck(on bool) error {
	if err := c.checker.SetAutoCheck(on); err != nil {
		return err
	}
	c.emitState(c.GetUpdateState())
	return nil
}

func (c *updateController) SkipUpdateVersion(version string) error {
	if err := c.checker.SkipVersion(version); err != nil {
		return err
	}
	c.emitState(c.GetUpdateState())
	return nil
}

func (c *updateController) OpenReleasePage() error {
	releaseURL, err := c.checker.ReleasePageURL()
	if err != nil {
		return err
	}
	if c.openURL == nil {
		return errors.New("browser opener unavailable")
	}
	return c.openURL(releaseURL)
}

func (c *updateController) RunScheduler(ctx context.Context) {
	timer := time.NewTimer(c.initialDelay)
	select {
	case <-ctx.Done():
		timer.Stop()
		return
	case <-timer.C:
	}

	c.CheckBackground(ctx)

	ticker := time.NewTicker(c.checkInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			c.CheckBackground(ctx)
		}
	}
}

func (c *updateController) emitState(st UpdateState) {
	if c.emit != nil {
		c.emit(st)
	}
}
