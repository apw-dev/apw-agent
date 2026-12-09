package mcpserver

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/apiwat/apw-agent/internal/process"
)

var tryCloudflareURLRe = regexp.MustCompile(`https://[a-zA-Z0-9-]+\.trycloudflare\.com`)

// FindCloudflared locates cloudflared on PATH or standard Windows install locations.
func FindCloudflared() (string, bool) {
	if p, err := exec.LookPath("cloudflared"); err == nil && p != "" {
		return p, true
	}
	if runtime.GOOS == "windows" {
		candidates := []string{
			filepath.Join(os.Getenv("ProgramFiles(x86)"), "cloudflared", "cloudflared.exe"),
			filepath.Join(os.Getenv("ProgramFiles"), "cloudflared", "cloudflared.exe"),
			filepath.Join(os.Getenv("LOCALAPPDATA"), "cloudflared", "cloudflared.exe"),
		}
		for _, c := range candidates {
			if strings.TrimSpace(c) == "" {
				continue
			}
			if fi, err := os.Stat(c); err == nil && !fi.IsDir() {
				return c, true
			}
		}
	}
	return "", false
}

type tunnelProcess struct {
	mu      sync.Mutex
	running bool
	mode    string // "quick" | "named"
	url     string
	errMsg  string
	logs    []string
	cancel  context.CancelFunc
	done    chan struct{}
}

func (t *tunnelProcess) snapshot() (running bool, mode string, publicURL string, errMsg string, logs []string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	copied := make([]string, len(t.logs))
	copy(copied, t.logs)
	return t.running, t.mode, t.url, t.errMsg, copied
}

func (t *tunnelProcess) appendLog(line string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.logs = append(t.logs, line)
	if len(t.logs) > 40 {
		t.logs = t.logs[len(t.logs)-40:]
	}
}

func (t *tunnelProcess) start(parentCtx context.Context, localURL string) (string, error) {
	t.stop()

	bin, ok := FindCloudflared()
	if !ok {
		return "", errors.New("cloudflared is not installed or not found on PATH")
	}

	ctx, cancel := context.WithCancel(parentCtx)
	cmd := exec.CommandContext(ctx, bin, "tunnel", "--url", localURL, "--no-autoupdate")
	process.HideWindow(cmd)

	pr, pw := io.Pipe()
	cmd.Stdout = pw
	cmd.Stderr = pw

	if err := cmd.Start(); err != nil {
		cancel()
		_ = pw.Close()
		_ = pr.Close()
		return "", fmt.Errorf("failed to start cloudflared: %w", err)
	}

	done := make(chan struct{})
	urlCh := make(chan string, 1)
	var urlOnce sync.Once

	t.mu.Lock()
	t.running = true
	t.mode = "quick"
	t.url = ""
	t.errMsg = ""
	t.logs = nil
	t.cancel = cancel
	t.done = done
	t.mu.Unlock()

	go func() {
		scanner := bufio.NewScanner(pr)
		scanner.Buffer(make([]byte, 0, 16*1024), 128*1024)
		for scanner.Scan() {
			line := strings.TrimSpace(scanner.Text())
			if line == "" {
				continue
			}
			t.appendLog(line)
			if match := tryCloudflareURLRe.FindString(line); match != "" {
				t.mu.Lock()
				t.url = match
				t.mu.Unlock()
				urlOnce.Do(func() { urlCh <- match })
			}
		}
		_ = pr.Close()
	}()

	go func() {
		waitErr := cmd.Wait()
		_ = pw.Close()
		t.mu.Lock()
		t.running = false
		if waitErr != nil && ctx.Err() == nil {
			t.errMsg = waitErr.Error()
		}
		t.mu.Unlock()
		close(done)
	}()

	timer := time.NewTimer(20 * time.Second)
	defer timer.Stop()
	select {
	case publicURL := <-urlCh:
		return publicURL, nil
	case <-done:
		_, _, _, errMsg, logs := t.snapshot()
		if errMsg == "" && len(logs) > 0 {
			errMsg = logs[len(logs)-1]
		}
		if errMsg == "" {
			errMsg = "cloudflared exited before producing a public URL"
		}
		return "", errors.New(errMsg)
	case <-timer.C:
		return "", errors.New("timed out waiting for cloudflared public URL")
	}
}

// startNamed launches a persistent Cloudflare Named Tunnel using a Zero Trust tunnel token
// so the public HTTPS hostname stays identical across restarts.
func (t *tunnelProcess) startNamed(parentCtx context.Context, token, publicURL string) (string, error) {
	t.stop()

	cleanToken := strings.TrimSpace(token)
	if cleanToken == "" {
		return "", errors.New("cloudflare named tunnel token is empty")
	}
	cleanURL := strings.TrimRight(strings.TrimSpace(publicURL), "/")

	bin, ok := FindCloudflared()
	if !ok {
		return "", errors.New("cloudflared is not installed or not found on PATH")
	}

	ctx, cancel := context.WithCancel(parentCtx)
	cmd := exec.CommandContext(ctx, bin, "tunnel", "--no-autoupdate", "run", "--token", cleanToken)
	process.HideWindow(cmd)

	pr, pw := io.Pipe()
	cmd.Stdout = pw
	cmd.Stderr = pw

	if err := cmd.Start(); err != nil {
		cancel()
		_ = pw.Close()
		_ = pr.Close()
		return "", fmt.Errorf("failed to start cloudflared named tunnel: %w", err)
	}

	done := make(chan struct{})
	readyCh := make(chan struct{}, 1)
	var readyOnce sync.Once

	t.mu.Lock()
	t.running = true
	t.mode = "named"
	t.url = cleanURL
	t.errMsg = ""
	t.logs = nil
	t.cancel = cancel
	t.done = done
	t.mu.Unlock()

	go func() {
		scanner := bufio.NewScanner(pr)
		scanner.Buffer(make([]byte, 0, 16*1024), 128*1024)
		for scanner.Scan() {
			line := strings.TrimSpace(scanner.Text())
			if line == "" {
				continue
			}
			t.appendLog(line)
			lower := strings.ToLower(line)
			if strings.Contains(lower, "registered tunnel connection") || strings.Contains(lower, "connection ") && strings.Contains(lower, "registered") {
				readyOnce.Do(func() { readyCh <- struct{}{} })
			}
		}
		_ = pr.Close()
	}()

	go func() {
		waitErr := cmd.Wait()
		_ = pw.Close()
		t.mu.Lock()
		t.running = false
		if waitErr != nil && ctx.Err() == nil {
			t.errMsg = waitErr.Error()
		}
		t.mu.Unlock()
		close(done)
	}()

	timer := time.NewTimer(6 * time.Second)
	defer timer.Stop()
	select {
	case <-readyCh:
		return cleanURL, nil
	case <-done:
		_, _, _, errMsg, logs := t.snapshot()
		if errMsg == "" && len(logs) > 0 {
			errMsg = logs[len(logs)-1]
		}
		if errMsg == "" {
			errMsg = "cloudflared named tunnel exited immediately (check tunnel token)"
		}
		return "", errors.New(errMsg)
	case <-timer.C:
		// Still running cleanly after 6s — consider connected.
		return cleanURL, nil
	}
}

func (t *tunnelProcess) stop() {
	t.mu.Lock()
	cancel := t.cancel
	done := t.done
	t.cancel = nil
	t.done = nil
	t.running = false
	t.mode = ""
	t.url = ""
	t.mu.Unlock()

	if cancel != nil {
		cancel()
	}
	if done != nil {
		select {
		case <-done:
		case <-time.After(3 * time.Second):
		}
	}
}

