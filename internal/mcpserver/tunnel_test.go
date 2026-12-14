package mcpserver

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestTunnelPIDFilePathAndReadWriteRemove(t *testing.T) {
	if got := tunnelPIDFilePath(""); got != "" {
		t.Fatalf("expected empty pid file path for empty configPath, got %q", got)
	}
	if got := tunnelPIDFilePath("   "); got != "" {
		t.Fatalf("expected empty pid file path for whitespace configPath, got %q", got)
	}

	tmp := t.TempDir()
	cfgPath := filepath.Join(tmp, "APW", "mcp.json")
	pidPath := tunnelPIDFilePath(cfgPath)
	wantDir := filepath.Dir(cfgPath)
	if filepath.Dir(pidPath) != wantDir {
		t.Fatalf("expected pid file in %q, got %q", wantDir, pidPath)
	}

	// Reading missing file yields empty slice without error
	initial, err := readTunnelPIDFile(pidPath)
	if err != nil || len(initial) != 0 {
		t.Fatalf("expected empty slice for missing pid file, got %v (err=%v)", initial, err)
	}

	// Add PIDs (ignoring <=0 and duplicates)
	if err := addTunnelPIDToFile(pidPath, 0); err != nil {
		t.Fatal(err)
	}
	if err := addTunnelPIDToFile(pidPath, -5); err != nil {
		t.Fatal(err)
	}
	if err := addTunnelPIDToFile(pidPath, 1001); err != nil {
		t.Fatal(err)
	}
	if err := addTunnelPIDToFile(pidPath, 1002); err != nil {
		t.Fatal(err)
	}
	if err := addTunnelPIDToFile(pidPath, 1001); err != nil {
		t.Fatal(err)
	}

	got, err := readTunnelPIDFile(pidPath)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, []int{1001, 1002}) {
		t.Fatalf("expected [1001 1002], got %v", got)
	}

	raw, err := os.ReadFile(pidPath)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "eyJ") || strings.Contains(string(raw), "token") {
		t.Fatal("pid file must only store numeric PIDs, never tokens")
	}

	// Remove one entry, keeping the other
	if err := removeTunnelPIDFromFile(pidPath, 1001); err != nil {
		t.Fatal(err)
	}
	got, err = readTunnelPIDFile(pidPath)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, []int{1002}) {
		t.Fatalf("expected [1002] after removing 1001, got %v", got)
	}

	// Remove remaining entry
	if err := removeTunnelPIDFromFile(pidPath, 1002); err != nil {
		t.Fatal(err)
	}
	got, err = readTunnelPIDFile(pidPath)
	if err != nil || len(got) != 0 {
		t.Fatalf("expected empty pids after removing 1002, got %v (err=%v)", got, err)
	}
}

func TestCleanupOrphanTunnelPIDsFiltersSafely(t *testing.T) {
	tmp := t.TempDir()
	pidPath := filepath.Join(tmp, tunnelPIDFileName)

	// Seed with:
	// - 1111: self PID (must never be killed)
	// - 2222: dead PID (alive=false)
	// - 3333: live non-cloudflared process (notepad.exe -> must NOT be killed)
	// - 4444: live impostor binary name (cloudflared-updater.exe -> must NOT be killed)
	// - 5555: live cloudflared.exe (Windows path -> MUST be killed)
	// - 6666: live cloudflared (POSIX path -> MUST be killed)
	// - 7777: live cloudflared whose terminate fails (must remain in pid file)
	if err := writeTunnelPIDFile(pidPath, []int{1111, 2222, 3333, 4444, 5555, 6666, 7777}); err != nil {
		t.Fatal(err)
	}

	var inspected []int
	var killed []int
	inspect := func(pid int) (bool, string) {
		inspected = append(inspected, pid)
		switch pid {
		case 2222:
			return false, ""
		case 3333:
			return true, `C:\Windows\System32\notepad.exe`
		case 4444:
			return true, `C:\Tools\cloudflared-updater.exe`
		case 5555:
			return true, `C:\Program Files (x86)\cloudflared\CLOUDFLARED.EXE`
		case 6666:
			return true, `/usr/local/bin/cloudflared (deleted)`
		case 7777:
			return true, `cloudflared.exe`
		default:
			return true, `apw-desktop.exe`
		}
	}
	terminate := func(pid int) error {
		killed = append(killed, pid)
		if pid == 7777 {
			return errors.New("access denied")
		}
		return nil
	}

	if err := cleanupOrphanTunnelPIDs(pidPath, 1111, inspect, terminate); err != nil {
		t.Fatal(err)
	}

	if !reflect.DeepEqual(killed, []int{5555, 6666, 7777}) {
		t.Fatalf("expected only cloudflared PIDs [5555 6666 7777] to be terminated, got %v", killed)
	}
	for _, pid := range inspected {
		if pid == 1111 {
			t.Fatal("selfPID 1111 must not be inspected or terminated")
		}
	}

	remaining, err := readTunnelPIDFile(pidPath)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(remaining, []int{7777}) {
		t.Fatalf("expected only failed-to-kill [7777] remaining in pid file, got %v", remaining)
	}
}

func TestCleanupOrphanTunnelPIDsHandlesCorruptFile(t *testing.T) {
	tmp := t.TempDir()
	pidPath := filepath.Join(tmp, tunnelPIDFileName)
	if err := os.WriteFile(pidPath, []byte("{not-json"), 0o600); err != nil {
		t.Fatal(err)
	}

	called := false
	err := cleanupOrphanTunnelPIDs(pidPath, 100, func(int) (bool, string) {
		called = true
		return false, ""
	}, nil)
	if err != nil {
		t.Fatalf("expected corrupt pid file recovery without error, got %v", err)
	}
	if called {
		t.Fatal("inspector should not run for corrupt pid file")
	}
	got, err := readTunnelPIDFile(pidPath)
	if err != nil || len(got) != 0 {
		t.Fatalf("expected reset empty pid file, got %v (err=%v)", got, err)
	}
}

func TestSummarizeTunnelErrorMappingAndPrefixStripping(t *testing.T) {
	cases := []struct {
		name     string
		logs     []string
		waitErr  error
		wantMsg  string
		wantCode string
	}{
		{
			name: "max connections with timestamp and ERR prefix",
			logs: []string{
				"2026-12-14T08:00:00Z INF Starting tunnel tunnelID=abc",
				"2026-12-14T08:00:01.412Z ERR control stream error: tunnel already reached the maximum number of connections in this metal",
			},
			waitErr:  errors.New("exit status 1"),
			wantMsg:  "control stream error: tunnel already reached the maximum number of connections in this metal",
			wantCode: tunnelErrMaxConnections,
		},
		{
			name: "invalid token error prefers ERR over trailing INF",
			logs: []string{
				"2026-12-14T08:00:00+07:00 ERR Provided Tunnel token is not valid",
				"2026-12-14T08:00:00+07:00 INF Initiating graceful shutdown",
			},
			waitErr:  errors.New("exit status 1"),
			wantMsg:  "Provided Tunnel token is not valid",
			wantCode: tunnelErrInvalidToken,
		},
		{
			name: "unauthorized 401 error",
			logs: []string{
				"2026-12-14 08:00:00 ERR edge handshake rejected: status code: 401 Unauthorized",
			},
			waitErr:  errors.New("exit status 1"),
			wantMsg:  "edge handshake rejected: status code: 401 Unauthorized",
			wantCode: tunnelErrInvalidToken,
		},
		{
			name: "other cleaned error line",
			logs: []string{
				"2026-12-14T08:00:00Z WRN Cannot determine default origin certificate path",
				"2026-12-14T08:00:01Z ERR Failed to dial edge with quic: i/o timeout",
			},
			waitErr:  errors.New("exit status 1"),
			wantMsg:  "Failed to dial edge with quic: i/o timeout",
			wantCode: "",
		},
		{
			name: "non-ERR fallback uses last log line",
			logs: []string{
				"2026-12-14T08:00:00Z INF Starting metrics server",
				"2026-12-14T08:00:01Z WRN origin unreachable on 127.0.0.1:18790",
			},
			waitErr:  errors.New("exit status 1"),
			wantMsg:  "origin unreachable on 127.0.0.1:18790",
			wantCode: "",
		},
		{
			name:     "empty logs fall back to waitErr",
			logs:     nil,
			waitErr:  errors.New("exit status 1"),
			wantMsg:  "exit status 1",
			wantCode: "",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			gotMsg, gotCode := summarizeTunnelError(tc.logs, tc.waitErr)
			if gotMsg != tc.wantMsg || gotCode != tc.wantCode {
				t.Fatalf("got (%q, %q), want (%q, %q)", gotMsg, gotCode, tc.wantMsg, tc.wantCode)
			}
		})
	}
}

func TestTunnelSecretAndJWTRedaction(t *testing.T) {
	jwtSample := "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ0dW5uZWwiOiJzZWNyZXQifQ.sig12345"
	cfTokenSample := "eyJhIjoiMTIzNDU2Nzg5MCIsInQiOiJ0dW5uZWwtaWQiLCJzIjoiYWJjZGVmZ2hpamsifQ=="

	logs := []string{
		"2026-12-14T08:00:00Z ERR invalid tunnel token --token=" + jwtSample + " and " + cfTokenSample,
	}
	msg, code := summarizeTunnelError(logs, errors.New("exit status 1"), cfTokenSample)
	if code != tunnelErrInvalidToken {
		t.Fatalf("expected invalid_token code, got %q", code)
	}
	if strings.Contains(msg, "eyJ") || strings.Contains(msg, "sig12345") || strings.Contains(msg, "MTIzNDU2") {
		t.Fatal("redacted error message must not contain JWT or tunnel token material")
	}
	if !strings.Contains(msg, "[REDACTED]") {
		t.Fatalf("expected [REDACTED] placeholder in message, got %q", msg)
	}

	// Ensure StatusSnapshot hides TunnelURL when TunnelRunning is false and exposes TunnelErrorCode
	mgr := NewManager(filepath.Join(t.TempDir(), "mcp.json"))
	mgr.mu.Lock()
	mgr.cfg.CustomPublicURL = "https://mcp.example.com"
	mgr.mu.Unlock()
	mgr.tunnel.mu.Lock()
	mgr.tunnel.running = false
	mgr.tunnel.url = "https://mcp.example.com" // stale URL must never leak when not running
	mgr.tunnel.errMsg = msg
	mgr.tunnel.errCode = code
	mgr.tunnel.logs = []string{redactTunnelSecrets(logs[0], cfTokenSample)}
	mgr.tunnel.mu.Unlock()

	snap := mgr.Status()
	if snap.TunnelRunning {
		t.Fatal("expected TunnelRunning=false")
	}
	if snap.TunnelURL != "" {
		t.Fatalf("expected empty TunnelURL when tunnel is not running, got %q", snap.TunnelURL)
	}
	if snap.TunnelErrorCode != tunnelErrInvalidToken {
		t.Fatalf("expected TunnelErrorCode=%q, got %q", tunnelErrInvalidToken, snap.TunnelErrorCode)
	}
	for _, l := range snap.TunnelLogs {
		if strings.Contains(l, "eyJ") {
			t.Fatal("TunnelLogs must not contain unredacted JWT")
		}
	}
}
