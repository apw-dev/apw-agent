package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/apw-dev/apw-agent/internal/update"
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
	UpdatesDir       string
	APIBase          string
	HTTPClient       *http.Client
	DownloadClient   *http.Client
	Now              func() time.Time
	MinCheckInterval time.Duration
	InitialDelay     time.Duration
	CheckInterval    time.Duration
	Emit             func(UpdateState)
	OpenURL          func(string) error
	StartInstaller   func(path string, args []string) error
	Quit             func()
	CountRunning     func() int
}

type updateController struct {
	checker        *update.Checker
	goos           string
	updatesDir     string
	downloadClient *http.Client
	emit           func(UpdateState)
	openURL        func(string) error
	startInstaller func(path string, args []string) error
	quit           func()
	countRunning   func() int
	initialDelay   time.Duration
	checkInterval  time.Duration

	checkMu sync.Mutex
	mu      sync.Mutex

	checking        bool
	lastError       string
	lastErrorCode   string
	phase           string
	dlError         string
	dlErrorCode     string
	failedVersion   string
	downloadedBytes int64
	totalBytes      int64
	downloading     bool
	dlSeq           uint64
	dlCancel        context.CancelFunc
	dlDone          chan struct{}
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
	dlClient := cfg.DownloadClient
	if dlClient == nil {
		if cfg.HTTPClient != nil {
			dlClient = cfg.HTTPClient
		} else {
			dlClient = update.NewDownloadHTTPClient()
		}
	}
	updatesDir := strings.TrimSpace(cfg.UpdatesDir)
	return &updateController{
		checker: update.NewChecker(update.Config{
			Version:          cfg.Version,
			Revision:         cfg.Revision,
			GOOS:             cfg.GOOS,
			CachePath:        cfg.CachePath,
			UpdatesDir:       updatesDir,
			APIBase:          cfg.APIBase,
			HTTPClient:       cfg.HTTPClient,
			Now:              cfg.Now,
			MinCheckInterval: cfg.MinCheckInterval,
		}),
		goos:           cfg.GOOS,
		updatesDir:     updatesDir,
		downloadClient: dlClient,
		emit:           cfg.Emit,
		openURL:        cfg.OpenURL,
		startInstaller: cfg.StartInstaller,
		quit:           cfg.Quit,
		countRunning:   cfg.CountRunning,
		initialDelay:   initialDelay,
		checkInterval:  checkInterval,
	}
}

func (c *updateController) GetUpdateState() UpdateState {
	st := c.checker.State()

	c.mu.Lock()
	st.Checking = c.checking
	switch c.phase {
	case update.PhaseDownloading, update.PhaseVerifying, update.PhaseInstalling:
		st.Phase = c.phase
		st.DownloadedBytes = c.downloadedBytes
		st.TotalBytes = c.totalBytes
		st.Error = ""
		st.ErrorCode = ""
	case update.PhaseFailed:
		st.Phase = update.PhaseFailed
		st.DownloadedBytes = 0
		st.TotalBytes = c.totalBytes
		st.Error = c.dlError
		st.ErrorCode = c.dlErrorCode
	default:
		if st.Error == "" && c.lastError != "" {
			st.Error = c.lastError
			st.ErrorCode = c.lastErrorCode
		}
	}
	c.mu.Unlock()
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
	c.lastErrorCode = ""
	c.mu.Unlock()

	c.emitState(c.GetUpdateState())

	res := c.checker.Check(context.Background(), true)

	c.mu.Lock()
	c.checking = false
	c.lastError = res.Error
	c.lastErrorCode = res.ErrorCode
	if !c.downloading && c.phase == update.PhaseFailed && res.Error == "" && res.Latest != nil && res.Latest.Version != c.failedVersion {
		c.phase = ""
		c.dlError = ""
		c.dlErrorCode = ""
		c.failedVersion = ""
	}
	c.mu.Unlock()

	merged := c.GetUpdateState()
	if res.Error != "" && merged.Error == "" {
		merged.Error = res.Error
		merged.ErrorCode = res.ErrorCode
	}
	c.emitState(merged)
	return merged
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
	c.lastErrorCode = ""
	c.mu.Unlock()

	c.emitState(c.GetUpdateState())

	res := c.checker.Check(ctx, false)

	c.mu.Lock()
	c.checking = false
	c.lastError = res.Error
	c.lastErrorCode = res.ErrorCode
	if !c.downloading && c.phase == update.PhaseFailed && res.Error == "" && res.Latest != nil && res.Latest.Version != c.failedVersion {
		c.phase = ""
		c.dlError = ""
		c.dlErrorCode = ""
		c.failedVersion = ""
	}
	c.mu.Unlock()

	merged := c.GetUpdateState()
	if res.Error != "" && merged.Error == "" {
		merged.Error = res.Error
		merged.ErrorCode = res.ErrorCode
	}
	c.emitState(merged)
}

func (c *updateController) DownloadUpdate() UpdateState {
	if !c.checker.Supported() {
		return c.GetUpdateState()
	}

	st := c.checker.State()
	c.mu.Lock()
	if c.downloading || c.phase == update.PhaseDownloading || c.phase == update.PhaseVerifying || c.phase == update.PhaseInstalling {
		c.mu.Unlock()
		return c.GetUpdateState()
	}
	if !st.Available || st.Latest == nil {
		c.mu.Unlock()
		return c.GetUpdateState()
	}

	dlCtx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	c.dlSeq++
	seq := c.dlSeq
	c.downloading = true
	c.dlCancel = cancel
	c.dlDone = done
	c.phase = update.PhaseDownloading
	c.downloadedBytes = 0
	c.totalBytes = st.Latest.Installer.Size
	c.dlError = ""
	c.dlErrorCode = ""
	c.failedVersion = ""
	rel := *st.Latest
	c.mu.Unlock()

	startState := c.GetUpdateState()
	c.emitState(startState)

	go c.runDownload(dlCtx, seq, done, rel)
	return startState
}

func (c *updateController) runDownload(ctx context.Context, seq uint64, done chan struct{}, rel ReleaseInfo) {
	defer close(done)

	var lastEmit time.Time
	progress := func(downloaded, total int64) {
		now := time.Now()
		c.mu.Lock()
		if !c.downloading || c.dlSeq != seq || ctx.Err() != nil {
			c.mu.Unlock()
			return
		}
		c.downloadedBytes = downloaded
		c.totalBytes = total
		shouldEmit := lastEmit.IsZero() || now.Sub(lastEmit) >= 250*time.Millisecond
		if shouldEmit {
			lastEmit = now
		}
		c.mu.Unlock()
		if shouldEmit {
			c.emitState(c.GetUpdateState())
		}
	}

	path, err := update.DownloadWithAPIBase(ctx, c.downloadClient, rel, c.updatesDir, c.checker.RawAPIBase(), progress)
	if err != nil {
		isCanceled := errors.Is(err, context.Canceled) || errors.Is(ctx.Err(), context.Canceled)
		c.mu.Lock()
		active := c.dlSeq == seq
		if active {
			c.downloading = false
			c.dlCancel = nil
			if isCanceled {
				c.phase = ""
				c.downloadedBytes = 0
				c.totalBytes = 0
				c.dlError = ""
				c.dlErrorCode = ""
			} else {
				c.phase = update.PhaseFailed
				c.downloadedBytes = 0
				c.dlError = err.Error()
				c.dlErrorCode = update.ErrorCodeOf(err, update.ErrCodeDownloadFailed)
				c.failedVersion = rel.Version
			}
		}
		c.mu.Unlock()
		if active {
			c.emitState(c.GetUpdateState())
		}
		return
	}

	c.mu.Lock()
	if !c.downloading || c.dlSeq != seq || ctx.Err() != nil {
		c.mu.Unlock()
		return
	}
	c.phase = update.PhaseVerifying
	c.downloadedBytes = rel.Installer.Size
	c.totalBytes = rel.Installer.Size
	c.mu.Unlock()
	c.emitState(c.GetUpdateState())

	sumHex, err := update.FileSHA256(path)
	if err == nil {
		err = c.checker.RecordDownload(rel.Version, path, sumHex)
	}
	if err != nil {
		c.mu.Lock()
		active := c.dlSeq == seq
		if active {
			c.downloading = false
			c.dlCancel = nil
			c.phase = update.PhaseFailed
			c.downloadedBytes = 0
			c.dlError = err.Error()
			c.dlErrorCode = update.ErrorCodeOf(err, update.ErrCodeDownloadFailed)
			c.failedVersion = rel.Version
		}
		c.mu.Unlock()
		if active {
			c.emitState(c.GetUpdateState())
		}
		return
	}

	c.mu.Lock()
	active := c.dlSeq == seq && ctx.Err() == nil
	if active {
		c.downloading = false
		c.dlCancel = nil
		c.phase = ""
		c.downloadedBytes = rel.Installer.Size
		c.totalBytes = rel.Installer.Size
		c.dlError = ""
		c.dlErrorCode = ""
		c.failedVersion = ""
	}
	c.mu.Unlock()
	if active {
		c.emitState(c.GetUpdateState())
	}
}

func (c *updateController) CancelUpdateDownload() {
	c.mu.Lock()
	if !c.downloading {
		c.mu.Unlock()
		return
	}
	cancel := c.dlCancel
	done := c.dlDone
	c.dlSeq++
	c.downloading = false
	c.dlCancel = nil
	c.dlDone = nil
	c.phase = ""
	c.downloadedBytes = 0
	c.totalBytes = 0
	c.dlError = ""
	c.dlErrorCode = ""
	c.mu.Unlock()

	if cancel != nil {
		cancel()
	}
	if done != nil {
		select {
		case <-done:
		case <-time.After(2 * time.Second):
		}
	}
	c.emitState(c.GetUpdateState())
}

func (c *updateController) InstallUpdate(confirmRunning bool) (UpdateState, error) {
	if !c.checker.Supported() {
		st := c.GetUpdateState()
		st.Error = "not supported"
		st.ErrorCode = update.ErrCodeNotSupported
		return st, errors.New("not supported")
	}

	c.mu.Lock()
	if c.downloading || c.phase == update.PhaseDownloading || c.phase == update.PhaseVerifying || c.phase == update.PhaseInstalling {
		c.mu.Unlock()
		return c.GetUpdateState(), errors.New("update operation already in progress")
	}
	c.mu.Unlock()

	if !confirmRunning && c.countRunning != nil {
		if running := c.countRunning(); running > 0 {
			return c.GetUpdateState(), fmt.Errorf("running_tasks:%d", running)
		}
	}

	failInstall := func(code string, err error) (UpdateState, error) {
		c.mu.Lock()
		c.phase = update.PhaseFailed
		c.downloadedBytes = 0
		c.dlError = err.Error()
		c.dlErrorCode = code
		c.mu.Unlock()
		st := c.GetUpdateState()
		c.emitState(st)
		return st, err
	}

	dl := c.checker.CachedDownload()
	if dl == nil || !update.IsNewer(dl.Version, c.checker.Version()) {
		return failInstall(update.ErrCodeInstallVerifyFailed, errors.New("no downloaded update ready"))
	}

	st := c.checker.State()
	if st.Latest == nil || !update.IsNewer(st.Latest.Version, c.checker.Version()) {
		return failInstall(update.ErrCodeInstallVerifyFailed, errors.New("no update available"))
	}
	if cmp, err := update.CompareVersions(dl.Version, st.Latest.Version); err != nil || cmp != 0 {
		return failInstall(update.ErrCodeInstallVerifyFailed, errors.New("downloaded version does not match latest release"))
	}

	if !update.IsPathInsideDir(c.updatesDir, dl.Path) {
		_ = c.checker.ClearDownload()
		return failInstall(update.ErrCodeInstallVerifyFailed, errors.New("installer path outside updates directory"))
	}
	expectedPath, err := update.InstallerPathFor(c.updatesDir, dl.Version)
	if err != nil || !sameCleanInstallPath(expectedPath, dl.Path, c.goos) {
		_ = c.checker.ClearDownload()
		return failInstall(update.ErrCodeInstallVerifyFailed, errors.New("invalid installer path"))
	}

	fi, err := os.Lstat(expectedPath)
	if err != nil || fi.Mode()&os.ModeSymlink != 0 || !fi.Mode().IsRegular() {
		_ = c.checker.ClearDownload()
		return failInstall(update.ErrCodeInstallVerifyFailed, errors.New("installer file is missing or invalid"))
	}

	if err := update.VerifyFile(expectedPath, dl.SHA256); err != nil {
		_ = os.Remove(expectedPath)
		_ = c.checker.ClearDownload()
		return failInstall(update.ErrCodeInstallVerifyFailed, err)
	}

	c.mu.Lock()
	c.phase = update.PhaseInstalling
	c.dlError = ""
	c.dlErrorCode = ""
	c.downloadedBytes = fi.Size()
	c.totalBytes = fi.Size()
	c.mu.Unlock()
	installingState := c.GetUpdateState()
	c.emitState(installingState)

	if c.startInstaller == nil {
		return failInstall(update.ErrCodeNotSupported, errors.New("not supported"))
	}
	if err := c.startInstaller(expectedPath, []string{"/S", "/RELAUNCH"}); err != nil {
		return failInstall(update.ErrorCodeOf(err, update.ErrCodeInstallStartFailed), err)
	}

	if c.quit != nil {
		c.quit()
	}
	return installingState, nil
}

func (c *updateController) AckUpdatedNotice() error {
	if err := c.checker.AckUpdatedNotice(); err != nil {
		return err
	}
	c.emitState(c.GetUpdateState())
	return nil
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

func sameCleanInstallPath(a, b, goos string) bool {
	ca, cb := filepath.Clean(a), filepath.Clean(b)
	if goos == "windows" {
		return strings.EqualFold(ca, cb)
	}
	return ca == cb
}
