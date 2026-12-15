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

	"github.com/apw-dev/apw-agent/internal/process"
)

var (
	tryCloudflareURLRe      = regexp.MustCompile(`https://[a-zA-Z0-9-]+\.trycloudflare\.com`)
	cloudflaredTimestampRe  = regexp.MustCompile(`^\d{4}[-/]\d{2}[-/]\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\s*`)
	cloudflaredLevelRe      = regexp.MustCompile(`^(?:\[?(?:ERR|ERROR|WRN|WARN|WARNING|INF|INFO|DBG|DEBUG|FTL|FATAL|TRC|TRACE)\]?|level=(?:error|warn|warning|info|debug|fatal|trace))(?:\s*[:\-]\s*|\s+)`)
	cloudflaredErrorLevelRe = regexp.MustCompile(`^(?:\[?(?:ERR|ERROR|FTL|FATAL)\]?|level=(?:error|fatal))(?:\s*[:\-]\s*|\s+|$)`)
	tunnelJWTRe             = regexp.MustCompile(`\beyJ(?:[A-Za-z0-9_+/=-]+(?:\.[A-Za-z0-9_+/=-]+)+|[A-Za-z0-9_+/=-]{8,})`)
)

const (
	tunnelErrMaxConnections = "max_connections"
	tunnelErrInvalidToken   = "invalid_token"
)

// redactTunnelSecrets masks JWT/base64 tunnel tokens and any explicitly supplied secret values.
func redactTunnelSecrets(text string, secrets ...string) string {
	out := text
	for _, sec := range secrets {
		clean := strings.TrimSpace(sec)
		if len(clean) >= 4 {
			out = strings.ReplaceAll(out, clean, "[REDACTED]")
		}
	}
	return tunnelJWTRe.ReplaceAllString(out, "[REDACTED]")
}

func cleanCloudflaredLogLine(line string, secrets ...string) string {
	s := redactTunnelSecrets(strings.TrimSpace(line), secrets...)
	s = cloudflaredTimestampRe.ReplaceAllString(s, "")
	s = strings.TrimSpace(s)
	s = cloudflaredLevelRe.ReplaceAllString(s, "")
	return strings.TrimSpace(s)
}

func hasErrorLogLevel(line string) bool {
	s := strings.TrimSpace(line)
	s = cloudflaredTimestampRe.ReplaceAllString(s, "")
	s = strings.TrimSpace(s)
	return cloudflaredErrorLevelRe.MatchString(s)
}

func classifyTunnelError(cleaned string) string {
	lower := strings.ToLower(strings.TrimSpace(cleaned))
	if lower == "" {
		return ""
	}
	if strings.Contains(lower, "maximum number of connections") {
		return tunnelErrMaxConnections
	}
	if strings.Contains(lower, "unauthorized") ||
		strings.Contains(lower, "provided tunnel token is not valid") ||
		strings.Contains(lower, "invalid tunnel token") ||
		strings.Contains(lower, "invalid token") ||
		strings.Contains(lower, "token is not valid") ||
		strings.Contains(lower, "token is invalid") ||
		strings.Contains(lower, "invalid credentials") ||
		strings.Contains(lower, "authentication error") ||
		strings.Contains(lower, "unable to authenticate") ||
		(strings.Contains(lower, "tunnel token") && (strings.Contains(lower, "invalid") ||
			strings.Contains(lower, "not valid") ||
			strings.Contains(lower, "malformed") ||
			strings.Contains(lower, "decode") ||
			strings.Contains(lower, "parse") ||
			strings.Contains(lower, "unmarshal") ||
			strings.Contains(lower, "expired") ||
			strings.Contains(lower, "rejected") ||
			strings.Contains(lower, "empty") ||
			strings.Contains(lower, "error") ||
			strings.Contains(lower, "fail") ||
			strings.Contains(lower, "check"))) ||
		(strings.Contains(lower, "401") && (strings.Contains(lower, "unauth") ||
			strings.Contains(lower, "token") ||
			strings.Contains(lower, "status"))) {
		return tunnelErrInvalidToken
	}
	return ""
}

func summarizeTunnelError(logs []string, waitErr error, secrets ...string) (string, string) {
	var fallback string
	for i := len(logs) - 1; i >= 0; i-- {
		cleaned := cleanCloudflaredLogLine(logs[i], secrets...)
		if cleaned == "" {
			continue
		}
		if fallback == "" {
			fallback = cleaned
		}
		code := classifyTunnelError(cleaned)
		if hasErrorLogLevel(logs[i]) || code != "" {
			return cleaned, code
		}
	}
	if fallback != "" {
		return fallback, classifyTunnelError(fallback)
	}
	if waitErr != nil {
		cleaned := cleanCloudflaredLogLine(waitErr.Error(), secrets...)
		return cleaned, classifyTunnelError(cleaned)
	}
	return "", ""
}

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

type tunnelSnapshot struct {
	running bool
	mode    string
	url     string
	errMsg  string
	errCode string
	logs    []string
}

type tunnelProcess struct {
	pidPath string
	pidMu   sync.Mutex

	mu      sync.Mutex
	running bool
	mode    string // "quick" | "named"
	url     string
	errMsg  string
	errCode string
	logs    []string
	cancel  context.CancelFunc
	done    chan struct{}
	job     *process.Job
	pid     int
}

func (t *tunnelProcess) snapshot() tunnelSnapshot {
	t.mu.Lock()
	defer t.mu.Unlock()
	copied := make([]string, len(t.logs))
	copy(copied, t.logs)
	return tunnelSnapshot{
		running: t.running,
		mode:    t.mode,
		url:     t.url,
		errMsg:  t.errMsg,
		errCode: t.errCode,
		logs:    copied,
	}
}

func (t *tunnelProcess) appendLog(line string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.logs = append(t.logs, line)
	if len(t.logs) > 40 {
		t.logs = t.logs[len(t.logs)-40:]
	}
}

func (t *tunnelProcess) cleanupOrphans() {
	if strings.TrimSpace(t.pidPath) == "" {
		return
	}
	t.pidMu.Lock()
	defer t.pidMu.Unlock()
	_ = cleanupOrphanTunnelPIDs(t.pidPath, os.Getpid(), inspectTunnelPID, terminateTunnelPID)
}

func (t *tunnelProcess) recordPID(pid int) {
	if strings.TrimSpace(t.pidPath) == "" || pid <= 0 {
		return
	}
	t.pidMu.Lock()
	defer t.pidMu.Unlock()
	_ = addTunnelPIDToFile(t.pidPath, pid)
}

func (t *tunnelProcess) removePID(pid int) {
	if strings.TrimSpace(t.pidPath) == "" || pid <= 0 {
		return
	}
	t.pidMu.Lock()
	defer t.pidMu.Unlock()
	_ = removeTunnelPIDFromFile(t.pidPath, pid)
}

type tunnelLaunchSpec struct {
	mode        string
	args        []string
	initialURL  string
	secret      string
	waitTimeout time.Duration
	onLine      func(line string) (readyURL string, ready bool)
	onTimeout   func() (string, error)
	emptyExit   string
}

func (t *tunnelProcess) launch(parentCtx context.Context, spec tunnelLaunchSpec) (string, error) {
	t.stop()

	bin, ok := FindCloudflared()
	if !ok {
		return "", errors.New("cloudflared is not installed or not found on PATH")
	}

	t.cleanupOrphans()

	ctx, cancel := context.WithCancel(parentCtx)
	cmd := exec.CommandContext(ctx, bin, spec.args...)
	process.HideWindow(cmd)

	pr, pw := io.Pipe()
	cmd.Stdout = pw
	cmd.Stderr = pw

	job, err := process.StartInJob(cmd)
	if err != nil {
		cancel()
		_ = pw.Close()
		_ = pr.Close()
		label := "cloudflared"
		if spec.mode == "named" {
			label = "cloudflared named tunnel"
		}
		return "", errors.New(redactTunnelSecrets(fmt.Sprintf("failed to start %s: %v", label, err), spec.secret))
	}

	pid := 0
	if cmd.Process != nil {
		pid = cmd.Process.Pid
	}
	t.recordPID(pid)

	done := make(chan struct{})
	readDone := make(chan struct{})
	readyCh := make(chan string, 1)
	var readyOnce sync.Once

	t.mu.Lock()
	t.running = true
	t.mode = spec.mode
	t.url = spec.initialURL
	t.errMsg = ""
	t.errCode = ""
	t.logs = nil
	t.cancel = cancel
	t.done = done
	t.job = job
	t.pid = pid
	t.mu.Unlock()

	go func() {
		defer close(readDone)
		scanner := bufio.NewScanner(pr)
		scanner.Buffer(make([]byte, 0, 16*1024), 128*1024)
		for scanner.Scan() {
			rawLine := strings.TrimSpace(scanner.Text())
			if rawLine == "" {
				continue
			}
			safeLine := redactTunnelSecrets(rawLine, spec.secret)
			t.appendLog(safeLine)
			if spec.onLine != nil {
				if u, ready := spec.onLine(safeLine); ready {
					if u != "" {
						t.mu.Lock()
						if t.done == done {
							t.url = u
						}
						t.mu.Unlock()
					}
					readyOnce.Do(func() { readyCh <- u })
				}
			}
		}
		_ = pr.Close()
	}()

	go func() {
		waitErr := cmd.Wait()
		_ = pw.Close()
		_ = job.Close()
		<-readDone
		t.removePID(pid)

		t.mu.Lock()
		if t.done == done {
			t.running = false
			t.mode = ""
			t.url = ""
			t.job = nil
			t.pid = 0
			if waitErr != nil && ctx.Err() == nil {
				msg, code := summarizeTunnelError(t.logs, waitErr, spec.secret)
				t.errMsg = msg
				t.errCode = code
			}
		}
		t.mu.Unlock()
		close(done)
	}()

	timer := time.NewTimer(spec.waitTimeout)
	defer timer.Stop()
	select {
	case readyURL := <-readyCh:
		if readyURL != "" {
			return readyURL, nil
		}
		return spec.initialURL, nil
	case <-done:
		snap := t.snapshot()
		errMsg := snap.errMsg
		if errMsg == "" {
			var code string
			errMsg, code = summarizeTunnelError(snap.logs, nil, spec.secret)
			if errMsg == "" {
				errMsg = spec.emptyExit
				code = classifyTunnelError(errMsg)
			}
			t.mu.Lock()
			if t.errMsg == "" {
				t.errMsg = errMsg
				t.errCode = code
			}
			t.mu.Unlock()
		}
		return "", errors.New(redactTunnelSecrets(errMsg, spec.secret))
	case <-timer.C:
		return spec.onTimeout()
	}
}

func (t *tunnelProcess) start(parentCtx context.Context, localURL string) (string, error) {
	return t.launch(parentCtx, tunnelLaunchSpec{
		mode:        "quick",
		args:        []string{"tunnel", "--url", localURL, "--no-autoupdate"},
		waitTimeout: 20 * time.Second,
		onLine: func(line string) (string, bool) {
			if match := tryCloudflareURLRe.FindString(line); match != "" {
				return match, true
			}
			return "", false
		},
		onTimeout: func() (string, error) {
			return "", errors.New("timed out waiting for cloudflared public URL")
		},
		emptyExit: "cloudflared exited before producing a public URL",
	})
}

// startNamed launches a persistent Cloudflare Named Tunnel using a Zero Trust tunnel token
// so the public HTTPS hostname stays identical across restarts.
func (t *tunnelProcess) startNamed(parentCtx context.Context, token, publicURL string) (string, error) {
	cleanToken := strings.TrimSpace(token)
	if cleanToken == "" {
		return "", errors.New("cloudflare named tunnel token is empty")
	}
	cleanURL := strings.TrimRight(strings.TrimSpace(publicURL), "/")

	return t.launch(parentCtx, tunnelLaunchSpec{
		mode:        "named",
		args:        []string{"tunnel", "--no-autoupdate", "run", "--token", cleanToken},
		initialURL:  cleanURL,
		secret:      cleanToken,
		waitTimeout: 6 * time.Second,
		onLine: func(line string) (string, bool) {
			lower := strings.ToLower(line)
			if strings.Contains(lower, "registered tunnel connection") || (strings.Contains(lower, "connection ") && strings.Contains(lower, "registered")) {
				return "", true
			}
			return "", false
		},
		onTimeout: func() (string, error) {
			// Still running cleanly after 6s — consider connected.
			return cleanURL, nil
		},
		emptyExit: "cloudflared named tunnel exited immediately (check tunnel token)",
	})
}

func (t *tunnelProcess) stop() {
	t.mu.Lock()
	cancel := t.cancel
	done := t.done
	job := t.job
	pid := t.pid
	t.cancel = nil
	t.done = nil
	t.job = nil
	t.pid = 0
	t.running = false
	t.mode = ""
	t.url = ""
	t.errMsg = ""
	t.errCode = ""
	t.mu.Unlock()

	if cancel != nil {
		cancel()
	}
	if job != nil {
		_ = job.Kill()
	}
	if done != nil {
		select {
		case <-done:
		case <-time.After(3 * time.Second):
		}
	}
	if job != nil {
		_ = job.Close()
	}
	if pid > 0 {
		t.removePID(pid)
	}
}
