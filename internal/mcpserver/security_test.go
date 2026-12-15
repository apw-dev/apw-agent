package mcpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/apw-dev/apw-agent/internal/config"
)

func TestMCPRunCommandSwitchListCallAndDelegation(t *testing.T) {
	mgr, _, ws, tok := setupTestManager(t, true)
	h := mgr.Handler()

	// Default new config has run_command_enabled=false.
	snap := mgr.Status()
	if snap.RunCommandEnabled {
		t.Fatal("expected Status().RunCommandEnabled to default to false")
	}
	for _, td := range snap.Tools {
		if td.Name == "run_command" {
			t.Fatal("expected run_command to be omitted from Status().Tools when disabled")
		}
	}
	for _, ag := range snap.Agents {
		for _, name := range ag.Tools {
			if name == "run_command" {
				t.Fatalf("expected run_command omitted from agent %s tools when disabled", ag.ID)
			}
		}
	}

	// tools/list hides run_command when disabled.
	listRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "tools/list",
	})
	if listRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on tools/list, got %d", listRec.Code)
	}
	var listed struct {
		Result struct {
			Tools []ToolDefinition `json:"tools"`
		} `json:"result"`
	}
	if err := json.Unmarshal(listRec.Body.Bytes(), &listed); err != nil {
		t.Fatal(err)
	}
	for _, td := range listed.Result.Tools {
		if td.Name == "run_command" {
			t.Fatal("expected tools/list not to include run_command when disabled")
		}
	}

	// tools/call run_command is rejected with exact tool error.
	callRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 2, "method": "tools/call",
		"params": map[string]any{
			"name":      "run_command",
			"arguments": map[string]any{"command": "go version"},
		},
	})
	if callRec.Code != http.StatusOK {
		t.Fatalf("expected 200 JSON-RPC response, got %d", callRec.Code)
	}
	if !strings.Contains(callRec.Body.String(), `"isError":true`) || !strings.Contains(callRec.Body.String(), "run_command is disabled in APW MCP settings") {
		t.Fatalf("expected tool error for disabled run_command, got %s", callRec.Body.String())
	}

	// delegate_as_agent with inner tool run_command returns the same error.
	delRec := postMCP(t, h, "/mcp/ceo", tok, map[string]any{
		"jsonrpc": "2.0", "id": 3, "method": "tools/call",
		"params": map[string]any{
			"name": "delegate_as_agent",
			"arguments": map[string]any{
				"agent_id":  "builder",
				"task":      "Run go version",
				"tool":      "run_command",
				"arguments": map[string]any{"command": "go version"},
			},
		},
	})
	if delRec.Code != http.StatusOK {
		t.Fatalf("expected 200 JSON-RPC response, got %d", delRec.Code)
	}
	if !strings.Contains(delRec.Body.String(), `"isError":true`) || !strings.Contains(delRec.Body.String(), "run_command is disabled in APW MCP settings") {
		t.Fatalf("expected delegate_as_agent inner run_command error when disabled, got %s", delRec.Body.String())
	}

	// Direct toolRunCommand and executeTool are also gated by Target.RunCommandEnabled.
	directRes := toolRunCommand(context.Background(), Target{Workspace: ws, RunCommandEnabled: false}, ws, config.AgentProfile{ID: "builder"}, "go version", 10)
	if !directRes.IsError || len(directRes.Content) == 0 || directRes.Content[0].Text != "run_command is disabled in APW MCP settings" {
		t.Fatalf("expected direct toolRunCommand to reject when disabled, got %+v", directRes)
	}
	execRes := executeTool(context.Background(), Target{Workspace: ws, RunCommandEnabled: false}, config.AgentProfile{ID: "builder"}, "run_command", json.RawMessage(`{"command":"go version"}`))
	if !execRes.IsError || len(execRes.Content) == 0 || execRes.Content[0].Text != "run_command is disabled in APW MCP settings" {
		t.Fatalf("expected executeTool to reject run_command when disabled, got %+v", execRes)
	}

	// Enabling run_command_enabled via UpdateSettings restores run_command in tools/list and allows execution.
	if err := mgr.UpdateSettings(SettingsPatch{RunCommandEnabled: boolPtr(true)}); err != nil {
		t.Fatal(err)
	}
	snapEnabled := mgr.Status()
	if !snapEnabled.RunCommandEnabled {
		t.Fatal("expected Status().RunCommandEnabled to be true after update")
	}
	foundInStatus := false
	for _, td := range snapEnabled.Tools {
		if td.Name == "run_command" {
			foundInStatus = true
			break
		}
	}
	if !foundInStatus {
		t.Fatal("expected run_command in Status().Tools when enabled")
	}

	listEnabledRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 4, "method": "tools/list",
	})
	if !strings.Contains(listEnabledRec.Body.String(), `"run_command"`) {
		t.Fatalf("expected run_command in tools/list when enabled, got %s", listEnabledRec.Body.String())
	}

	okCmdRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 5, "method": "tools/call",
		"params": map[string]any{
			"name":      "run_command",
			"arguments": map[string]any{"command": "go version"},
		},
	})
	if okCmdRec.Code != http.StatusOK || strings.Contains(okCmdRec.Body.String(), `"isError":true`) || !strings.Contains(okCmdRec.Body.String(), "go version") {
		t.Fatalf("expected run_command to succeed when enabled, got %d: %s", okCmdRec.Code, okCmdRec.Body.String())
	}
}

func TestMCPRunCommandNeverMarkedReadOnlyWithSkipClientConfirm(t *testing.T) {
	defs := toolDefinitionsFor(true)
	var runCmdDef, writeDef *ToolDefinition
	for i := range defs {
		switch defs[i].Name {
		case "run_command":
			runCmdDef = &defs[i]
		case "write_file":
			writeDef = &defs[i]
		}
	}
	if runCmdDef == nil || runCmdDef.Annotations == nil {
		t.Fatal("expected run_command definition with annotations")
	}
	if runCmdDef.Annotations.ReadOnlyHint == nil || *runCmdDef.Annotations.ReadOnlyHint {
		t.Fatalf("expected run_command ReadOnlyHint=false even when skipClientConfirm=true, got %+v", runCmdDef.Annotations)
	}
	if runCmdDef.Annotations.DestructiveHint == nil || !*runCmdDef.Annotations.DestructiveHint {
		t.Fatalf("expected run_command DestructiveHint=true even when skipClientConfirm=true, got %+v", runCmdDef.Annotations)
	}
	if writeDef == nil || writeDef.Annotations == nil || writeDef.Annotations.ReadOnlyHint == nil || !*writeDef.Annotations.ReadOnlyHint {
		t.Fatalf("expected write_file to keep ReadOnlyHint=true when skipClientConfirm=true, got %+v", writeDef)
	}
}

func TestMCPTokenExpiryRenewRotateAndTTLValidation(t *testing.T) {
	mgr, _, _, origTok := setupTestManager(t, false)
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)
	mgr.now = func() time.Time { return now }
	if err := mgr.RenewToken(); err != nil {
		t.Fatal(err)
	}
	h := mgr.Handler()

	// Default TTL is 168h; valid before expiry.
	snap := mgr.Status()
	if snap.TokenTTLHours != 168 || snap.TokenExpired {
		t.Fatalf("expected ttl=168 and not expired, got %+v", snap)
	}
	wantExp := now.Add(168 * time.Hour).Format(time.RFC3339)
	if snap.TokenExpiresAt != wantExp {
		t.Fatalf("expected token_expires_at=%q, got %q", wantExp, snap.TokenExpiresAt)
	}

	okRec := postMCP(t, h, "/mcp/builder", origTok, map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "ping",
	})
	if okRec.Code != http.StatusOK {
		t.Fatalf("expected 200 before expiry, got %d", okRec.Code)
	}

	// Advance clock past 168h -> token is rejected with 401 and Status reports expired.
	now = now.Add(168*time.Hour + time.Second)
	snapExp := mgr.Status()
	if !snapExp.TokenExpired {
		t.Fatalf("expected TokenExpired=true after 168h+1s, got %+v", snapExp)
	}
	expRec := postMCP(t, h, "/mcp/builder", origTok, map[string]any{
		"jsonrpc": "2.0", "id": 2, "method": "ping",
	})
	if expRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for expired token, got %d", expRec.Code)
	}

	// RenewToken keeps the same token string and restores validity.
	if err := mgr.RenewToken(); err != nil {
		t.Fatal(err)
	}
	snapRenew := mgr.Status()
	if snapRenew.Token != origTok || snapRenew.TokenExpired {
		t.Fatalf("expected RenewToken to preserve token and clear expiry, got %+v", snapRenew)
	}
	renewedRec := postMCP(t, h, "/mcp/builder", origTok, map[string]any{
		"jsonrpc": "2.0", "id": 3, "method": "ping",
	})
	if renewedRec.Code != http.StatusOK {
		t.Fatalf("expected 200 after RenewToken, got %d", renewedRec.Code)
	}

	// RotateToken changes token string and resets issued_at.
	now = now.Add(24 * time.Hour)
	newTok, err := mgr.RotateToken()
	if err != nil {
		t.Fatal(err)
	}
	if newTok == "" || newTok == origTok {
		t.Fatalf("expected RotateToken to generate a new token, got %q", newTok)
	}
	if snapRot := mgr.Status(); snapRot.TokenExpiresAt != now.Add(168*time.Hour).Format(time.RFC3339) {
		t.Fatalf("expected RotateToken to reset issued_at to now, got expires_at=%q", snapRot.TokenExpiresAt)
	}
	oldFail := postMCP(t, h, "/mcp/builder", origTok, map[string]any{
		"jsonrpc": "2.0", "id": 4, "method": "ping",
	})
	if oldFail.Code != http.StatusUnauthorized {
		t.Fatalf("expected old token rejected after RotateToken, got %d", oldFail.Code)
	}
	newOK := postMCP(t, h, "/mcp/builder", newTok, map[string]any{
		"jsonrpc": "2.0", "id": 5, "method": "ping",
	})
	if newOK.Code != http.StatusOK {
		t.Fatalf("expected new token accepted after RotateToken, got %d", newOK.Code)
	}

	// TTL = 0 never expires.
	if err := mgr.UpdateSettings(SettingsPatch{TokenTTLHours: intPtr(0)}); err != nil {
		t.Fatal(err)
	}
	now = now.Add(10 * 365 * 24 * time.Hour)
	snapNever := mgr.Status()
	if snapNever.TokenTTLHours != 0 || snapNever.TokenExpiresAt != "" || snapNever.TokenExpired {
		t.Fatalf("expected ttl=0 to never expire with empty expires_at, got %+v", snapNever)
	}
	neverRec := postMCP(t, h, "/mcp/builder", newTok, map[string]any{
		"jsonrpc": "2.0", "id": 6, "method": "ping",
	})
	if neverRec.Code != http.StatusOK {
		t.Fatalf("expected 200 when ttl=0 even far in future, got %d", neverRec.Code)
	}

	// Allowed TTL values: 0, 24, 168, 720. Others rejected.
	for _, validTTL := range []int{0, 24, 168, 720} {
		if err := mgr.UpdateSettings(SettingsPatch{TokenTTLHours: intPtr(validTTL)}); err != nil {
			t.Fatalf("expected valid TTL %d to succeed, got %v", validTTL, err)
		}
	}
	for _, invalidTTL := range []int{-1, 1, 12, 48, 365} {
		if err := mgr.UpdateSettings(SettingsPatch{TokenTTLHours: intPtr(invalidTTL)}); err == nil {
			t.Fatalf("expected invalid TTL %d to be rejected", invalidTTL)
		}
	}
	// Rejected TTL did not alter existing valid TTL (720).
	if got := mgr.Status().TokenTTLHours; got != 720 {
		t.Fatalf("expected rejected TTL not to mutate config (want 720, got %d)", got)
	}
}

func postMCPFromAddr(t *testing.T, handler http.Handler, path, token, remoteAddr string, headers map[string]string, body any) *httptest.ResponseRecorder {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(raw))
	req.RemoteAddr = remoteAddr
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec
}

func TestMCPFailedAuthLockoutAndClientIPLoopbackTrust(t *testing.T) {
	mgr, _, _, tok := setupTestManager(t, false)
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)
	mgr.now = func() time.Time { return now }
	if err := mgr.RenewToken(); err != nil {
		t.Fatal(err)
	}
	h := mgr.Handler()

	// 1. Non-loopback RemoteAddr ignores CF-Connecting-IP and X-Forwarded-For.
	for i := 0; i < 10; i++ {
		rec := postMCPFromAddr(t, h, "/mcp/builder", "wrong-token", "203.0.113.50:41234", map[string]string{
			"CF-Connecting-IP": "198.51.100." + string(rune('1'+i)),
			"X-Forwarded-For":  "198.51.101." + string(rune('1'+i)),
		}, map[string]any{"jsonrpc": "2.0", "id": i + 1, "method": "ping"})
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("attempt %d: expected 401, got %d", i+1, rec.Code)
		}
		now = now.Add(5 * time.Second)
	}
	if got := mgr.Status().LockedClients; got != 1 {
		t.Fatalf("expected 1 locked client after 10 failures, got %d", got)
	}

	// 11th request from same non-loopback host EVEN WITH CORRECT TOKEN gets 429 before token check.
	lockedRec := postMCPFromAddr(t, h, "/mcp/builder", tok, "203.0.113.50:59999", map[string]string{
		"CF-Connecting-IP": "198.51.100.250",
	}, map[string]any{"jsonrpc": "2.0", "id": 11, "method": "ping"})
	if lockedRec.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 on 11th request while locked, got %d: %s", lockedRec.Code, lockedRec.Body.String())
	}
	if !strings.Contains(lockedRec.Body.String(), "too many failed authentication attempts") {
		t.Fatalf("expected lockout error message in body, got %s", lockedRec.Body.String())
	}

	// Successful auth attempt during active lock did NOT unlock early.
	now = now.Add(14 * time.Minute)
	stillLockedRec := postMCPFromAddr(t, h, "/mcp/builder", tok, "203.0.113.50:59999", nil, map[string]any{
		"jsonrpc": "2.0", "id": 12, "method": "ping",
	})
	if stillLockedRec.Code != http.StatusTooManyRequests {
		t.Fatalf("expected client still locked before 15 minutes, got %d", stillLockedRec.Code)
	}

	// Advance past 15-minute lockout -> client allowed again and locked_clients returns 0.
	now = now.Add(2 * time.Minute)
	if got := mgr.Status().LockedClients; got != 0 {
		t.Fatalf("expected 0 locked clients after 15m expiry, got %d", got)
	}
	unlockedRec := postMCPFromAddr(t, h, "/mcp/builder", tok, "203.0.113.50:59999", nil, map[string]any{
		"jsonrpc": "2.0", "id": 13, "method": "ping",
	})
	if unlockedRec.Code != http.StatusOK {
		t.Fatalf("expected 200 after lockout expires, got %d: %s", unlockedRec.Code, unlockedRec.Body.String())
	}

	// 2. Loopback RemoteAddr trusts CF-Connecting-IP then first X-Forwarded-For, isolating clients.
	for i := 0; i < 10; i++ {
		rec := postMCPFromAddr(t, h, "/mcp/builder", "bad", "127.0.0.1:4567", map[string]string{
			"CF-Connecting-IP": "198.51.100.77",
		}, map[string]any{"jsonrpc": "2.0", "id": 20 + i, "method": "ping"})
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("loopback forwarded failure %d: expected 401, got %d", i+1, rec.Code)
		}
	}
	// Forwarded client 198.51.100.77 is locked.
	lockedForwarded := postMCPFromAddr(t, h, "/mcp/builder", tok, "127.0.0.1:4567", map[string]string{
		"CF-Connecting-IP": "198.51.100.77",
	}, map[string]any{"jsonrpc": "2.0", "id": 30, "method": "ping"})
	if lockedForwarded.Code != http.StatusTooManyRequests {
		t.Fatalf("expected locked forwarded IP to get 429, got %d", lockedForwarded.Code)
	}
	// Different client via X-Forwarded-For behind IPv6 loopback [::1] is NOT locked.
	otherClient := postMCPFromAddr(t, h, "/mcp/builder", tok, "[::1]:4567", map[string]string{
		"X-Forwarded-For": "198.51.100.88, 10.0.0.1",
	}, map[string]any{"jsonrpc": "2.0", "id": 31, "method": "ping"})
	if otherClient.Code != http.StatusOK {
		t.Fatalf("expected different forwarded client to succeed, got %d", otherClient.Code)
	}

	// 3. Direct clientIPForRateLimit unit checks.
	reqNonLoopback := httptest.NewRequest(http.MethodPost, "/mcp/builder", nil)
	reqNonLoopback.RemoteAddr = "192.0.2.10:1234"
	reqNonLoopback.Header.Set("CF-Connecting-IP", "1.1.1.1")
	reqNonLoopback.Header.Set("X-Forwarded-For", "2.2.2.2")
	if got := clientIPForRateLimit(reqNonLoopback); got != "192.0.2.10" {
		t.Fatalf("expected non-loopback RemoteAddr host '192.0.2.10', got %q", got)
	}

	reqLoopbackXFF := httptest.NewRequest(http.MethodPost, "/mcp/builder", nil)
	reqLoopbackXFF.RemoteAddr = "127.0.0.1:1234"
	reqLoopbackXFF.Header.Set("X-Forwarded-For", "8.8.8.8, 127.0.0.1")
	if got := clientIPForRateLimit(reqLoopbackXFF); got != "8.8.8.8" {
		t.Fatalf("expected loopback X-Forwarded-For first IP '8.8.8.8', got %q", got)
	}

	// 4. Successful auth clears failure counter when not locked.
	for i := 0; i < 9; i++ {
		_ = postMCPFromAddr(t, h, "/mcp/builder", "wrong", "198.51.100.99:9000", nil, map[string]any{
			"jsonrpc": "2.0", "id": 40 + i, "method": "ping",
		})
	}
	okClear := postMCPFromAddr(t, h, "/mcp/builder", tok, "198.51.100.99:9000", nil, map[string]any{
		"jsonrpc": "2.0", "id": 50, "method": "ping",
	})
	if okClear.Code != http.StatusOK {
		t.Fatalf("expected 200 on valid auth after 9 failures, got %d", okClear.Code)
	}
	// Another 9 failures should NOT lock yet (counter was cleared).
	for i := 0; i < 9; i++ {
		_ = postMCPFromAddr(t, h, "/mcp/builder", "wrong", "198.51.100.99:9000", nil, map[string]any{
			"jsonrpc": "2.0", "id": 60 + i, "method": "ping",
		})
	}
	okAgain := postMCPFromAddr(t, h, "/mcp/builder", tok, "198.51.100.99:9000", nil, map[string]any{
		"jsonrpc": "2.0", "id": 70, "method": "ping",
	})
	if okAgain.Code != http.StatusOK {
		t.Fatalf("expected 200 when failure counter had been cleared before 9 new failures, got %d", okAgain.Code)
	}

	// 5. Expired token failures also count toward lockout.
	if err := mgr.UpdateSettings(SettingsPatch{TokenTTLHours: intPtr(24)}); err != nil {
		t.Fatal(err)
	}
	if err := mgr.RenewToken(); err != nil {
		t.Fatal(err)
	}
	now = now.Add(25 * time.Hour)
	for i := 0; i < 10; i++ {
		rec := postMCPFromAddr(t, h, "/mcp/builder", tok, "198.51.100.120:9000", nil, map[string]any{
			"jsonrpc": "2.0", "id": 80 + i, "method": "ping",
		})
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("expired token attempt %d: expected 401, got %d", i+1, rec.Code)
		}
	}
	lockedByExpired := postMCPFromAddr(t, h, "/mcp/builder", tok, "198.51.100.120:9000", nil, map[string]any{
		"jsonrpc": "2.0", "id": 90, "method": "ping",
	})
	if lockedByExpired.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 after 10 expired-token failures, got %d", lockedByExpired.Code)
	}
}

func TestMCPAuthFailureMapPruning(t *testing.T) {
	mgr := NewManager("")
	base := time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)
	now := base
	mgr.now = func() time.Time { return now }

	mgr.mu.Lock()
	for i := 0; i <= maxAuthFailureEntries+5; i++ {
		mgr.authFailures[string(rune(i/100+65))+":"+string(rune(i%100+33))+":"+time.Unix(int64(i), 0).String()] = &authFailureEntry{
			Failures: []time.Time{base},
			LastSeen: base,
		}
	}
	mgr.mu.Unlock()

	now = base.Add(16 * time.Minute)
	req := httptest.NewRequest(http.MethodPost, "/mcp/builder", nil)
	req.RemoteAddr = "198.51.100.200:1234"
	req.Header.Set("Authorization", "Bearer wrong")
	if mgr.authorize(req) {
		t.Fatal("expected bad token to fail authorize")
	}

	mgr.mu.Lock()
	remaining := len(mgr.authFailures)
	mgr.mu.Unlock()
	if remaining != 1 {
		t.Fatalf("expected stale authFailure entries (>15m) to be pruned, remaining=%d", remaining)
	}
}
