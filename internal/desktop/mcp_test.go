package desktop

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/apw-dev/apw-agent/internal/mcpserver"
)

func TestDesktopMCPStartStopAndCopyURL(t *testing.T) {
	tmp := t.TempDir()
	ws := filepath.Join(tmp, "repo")
	if err := os.MkdirAll(ws, 0o755); err != nil {
		t.Fatal(err)
	}
	cfgPath := filepath.Join(ws, "apw.json")
	cfgJSON := `{"workspace": ` + strconv.Quote(ws) + `, "providers": {"m": {"type": "mock", "model": "APW Engine"}}, "roles": {"architect": "m", "reflex": "m"}}`
	if err := os.WriteFile(cfgPath, []byte(cfgJSON), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("APW_GLOBAL_AGENTS_PATH", filepath.Join(tmp, "agents.json"))

	srv := NewServer(cfgPath, "test")
	zeroPort := 0
	mgr := mcpserver.NewManager(filepath.Join(tmp, "mcp.json"))
	_ = mgr.UpdateSettings(mcpserver.SettingsPatch{Port: &zeroPort})
	srv.MCP = mgr
	defer mgr.Stop()

	h := srv.Handler()
	post := func(body any) *httptest.ResponseRecorder {
		raw, _ := json.Marshal(body)
		req := httptest.NewRequest(http.MethodPost, "/api/mcp", bytes.NewReader(raw))
		req.Host = "127.0.0.1:8080"
		req.Header.Set("Authorization", "Bearer "+srv.Token)
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	rec := post(map[string]any{"action": "start"})
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /api/mcp start, got %d: %s", rec.Code, rec.Body.String())
	}
	var snap mcpserver.StatusSnapshot
	if err := json.Unmarshal(rec.Body.Bytes(), &snap); err != nil {
		t.Fatal(err)
	}
	if !snap.Running || snap.Port == 0 || len(snap.Agents) == 0 {
		t.Fatalf("expected running MCP snapshot with agents, got %+v", snap)
	}
	if snap.Agents[0].PlugURL == "" || snap.Agents[0].ClientConfig == "" {
		t.Fatalf("expected PlugURL and ClientConfig, got %+v", snap.Agents[0])
	}

	stopRec := post(map[string]any{"action": "stop"})
	if stopRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on stop, got %d", stopRec.Code)
	}
}

func TestDesktopMCPNewThreadAndGetThreadEndpoint(t *testing.T) {
	tmp := t.TempDir()
	ws := filepath.Join(tmp, "repo")
	if err := os.MkdirAll(ws, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "README.md"), []byte("# Test Repo\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	cfgPath := filepath.Join(ws, "apw.json")
	cfgJSON := `{"workspace": ` + strconv.Quote(ws) + `, "providers": {"m": {"type": "mock", "model": "APW Engine"}}, "roles": {"architect": "m", "reflex": "m"}}`
	if err := os.WriteFile(cfgPath, []byte(cfgJSON), 0o644); err != nil {
		t.Fatal(err)
	}
	agentsPath := filepath.Join(tmp, "agents.json")
	t.Setenv("APW_GLOBAL_AGENTS_PATH", agentsPath)
	if err := os.WriteFile(agentsPath, []byte(`{"agents":[{"id":"builder","name":"Core Builder","role":"Go Engineer"}]}`), 0o644); err != nil {
		t.Fatal(err)
	}

	srv := NewServer(cfgPath, "test")
	mgr := mcpserver.NewManager(filepath.Join(tmp, "mcp.json"))
	srv.MCP = mgr
	defer mgr.Stop()

	h := srv.Handler()
	doAuthed := func(method, path string, body any) *httptest.ResponseRecorder {
		var rdr *bytes.Reader
		if body != nil {
			raw, _ := json.Marshal(body)
			rdr = bytes.NewReader(raw)
		} else {
			rdr = bytes.NewReader(nil)
		}
		req := httptest.NewRequest(method, path, rdr)
		req.Host = "127.0.0.1:8080"
		req.Header.Set("Authorization", "Bearer "+srv.Token)
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	ch, unsub := mgr.Subscribe()
	defer unsub()

	// Empty agent_id is rejected
	badRec := doAuthed(http.MethodPost, "/api/mcp", map[string]any{"action": "new_thread", "agent_id": ""})
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty agent_id, got %d", badRec.Code)
	}

	// new_thread action returns new thread and notifies subscribers
	newRec := doAuthed(http.MethodPost, "/api/mcp", map[string]any{"action": "new_thread", "agent_id": "builder"})
	if newRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on new_thread, got %d: %s", newRec.Code, newRec.Body.String())
	}
	var newResp struct {
		Thread mcpserver.MCPThread `json:"thread"`
	}
	if err := json.Unmarshal(newRec.Body.Bytes(), &newResp); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(newResp.Thread.ID, "mcpt_") || newResp.Thread.AgentID != "builder" || newResp.Thread.CallCount != 0 {
		t.Fatalf("unexpected new_thread response: %+v", newResp)
	}
	select {
	case <-ch:
	default:
		t.Fatal("expected new_thread to notify MCP subscribers")
	}

	// Execute two MCP calls against /mcp/builder
	mcpTok := mgr.Status().Token
	mcpHandler := mgr.Handler()
	callMCP := func(id int, tool string, args map[string]any) {
		raw, _ := json.Marshal(map[string]any{
			"jsonrpc": "2.0",
			"id":      id,
			"method":  "tools/call",
			"params":  map[string]any{"name": tool, "arguments": args},
		})
		req := httptest.NewRequest(http.MethodPost, "/mcp/builder", bytes.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+mcpTok)
		rec := httptest.NewRecorder()
		mcpHandler.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("MCP tool %s failed: %d %s", tool, rec.Code, rec.Body.String())
		}
	}
	callMCP(1, "list_files", map[string]any{})
	callMCP(2, "read_file", map[string]any{"path": "README.md"})

	// GET /api/mcp/thread validates query param and returns chronological calls
	missingRec := doAuthed(http.MethodGet, "/api/mcp/thread", nil)
	if missingRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 when thread id missing, got %d", missingRec.Code)
	}
	notFoundRec := doAuthed(http.MethodGet, "/api/mcp/thread?id=mcpt_missing", nil)
	if notFoundRec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for unknown thread id, got %d", notFoundRec.Code)
	}

	getRec := doAuthed(http.MethodGet, "/api/mcp/thread?id="+newResp.Thread.ID, nil)
	if getRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on GET /api/mcp/thread, got %d: %s", getRec.Code, getRec.Body.String())
	}
	var detail struct {
		Thread mcpserver.MCPThread `json:"thread"`
		Calls  []mcpserver.CallLog `json:"calls"`
	}
	if err := json.Unmarshal(getRec.Body.Bytes(), &detail); err != nil {
		t.Fatal(err)
	}
	if detail.Thread.ID != newResp.Thread.ID || detail.Thread.CallCount != 2 {
		t.Fatalf("unexpected thread detail: %+v", detail.Thread)
	}
	if len(detail.Calls) != 2 || detail.Calls[0].Tool != "list_files" || detail.Calls[1].Tool != "read_file" {
		t.Fatalf("expected 2 chronological calls [list_files, read_file], got %+v", detail.Calls)
	}
}

func TestDesktopMCPDeleteThreadEndpoint(t *testing.T) {
	tmp := t.TempDir()
	ws := filepath.Join(tmp, "repo")
	if err := os.MkdirAll(ws, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "README.md"), []byte("# Test Repo\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	cfgPath := filepath.Join(ws, "apw.json")
	cfgJSON := `{"workspace": ` + strconv.Quote(ws) + `, "providers": {"m": {"type": "mock", "model": "APW Engine"}}, "roles": {"architect": "m", "reflex": "m"}}`
	if err := os.WriteFile(cfgPath, []byte(cfgJSON), 0o644); err != nil {
		t.Fatal(err)
	}
	agentsPath := filepath.Join(tmp, "agents.json")
	t.Setenv("APW_GLOBAL_AGENTS_PATH", agentsPath)
	if err := os.WriteFile(agentsPath, []byte(`{"agents":[{"id":"builder","name":"Core Builder","role":"Go Engineer"}]}`), 0o644); err != nil {
		t.Fatal(err)
	}

	srv := NewServer(cfgPath, "test")
	mgr := mcpserver.NewManager(filepath.Join(tmp, "mcp.json"))
	srv.MCP = mgr
	defer mgr.Stop()

	h := srv.Handler()
	doAuthed := func(method, path string, body any) *httptest.ResponseRecorder {
		var rdr *bytes.Reader
		if body != nil {
			raw, _ := json.Marshal(body)
			rdr = bytes.NewReader(raw)
		} else {
			rdr = bytes.NewReader(nil)
		}
		req := httptest.NewRequest(method, path, rdr)
		req.Host = "127.0.0.1:8080"
		req.Header.Set("Authorization", "Bearer "+srv.Token)
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	// Unauthenticated request is rejected with 401
	unauthReq := httptest.NewRequest(http.MethodPost, "/api/mcp/threads/mcpt_missing/delete", nil)
	unauthReq.Host = "127.0.0.1:8080"
	unauthRec := httptest.NewRecorder()
	h.ServeHTTP(unauthRec, unauthReq)
	if unauthRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", unauthRec.Code)
	}

	// Unknown thread returns 404
	missingRec := doAuthed(http.MethodPost, "/api/mcp/threads/mcpt_missing/delete", map[string]any{})
	if missingRec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for unknown thread, got %d: %s", missingRec.Code, missingRec.Body.String())
	}

	// Seed a builder thread and enable APW approval gate so a write_file call stays running while awaiting approval
	enableGate := true
	if err := mgr.UpdateSettings(mcpserver.SettingsPatch{RequireAPWApproval: &enableGate}); err != nil {
		t.Fatal(err)
	}
	srv.SyncMCPTarget()

	mcpTok := mgr.Status().Token
	mcpHandler := mgr.Handler()

	type mcpCallResult struct {
		code int
		body string
	}
	doneCh := make(chan mcpCallResult, 1)
	go func() {
		raw, _ := json.Marshal(map[string]any{
			"jsonrpc": "2.0",
			"id":      1,
			"method":  "tools/call",
			"params": map[string]any{
				"name":      "write_file",
				"arguments": map[string]any{"path": "notes.txt", "content": "hello"},
			},
		})
		req := httptest.NewRequest(http.MethodPost, "/mcp/builder", bytes.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+mcpTok)
		rec := httptest.NewRecorder()
		mcpHandler.ServeHTTP(rec, req)
		doneCh <- mcpCallResult{code: rec.Code, body: rec.Body.String()}
	}()

	// Wait for the approval gatekeeper to receive the pending request (call is now "running")
	var approvalID string
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		select {
		case early := <-doneCh:
			t.Fatalf("MCP write_file returned before reaching approval gatekeeper (code=%d): %s", early.code, early.body)
		default:
		}
		pending := srv.gatekeeper().ListPending()
		if len(pending) > 0 {
			approvalID = pending[0].ID
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if approvalID == "" {
		t.Fatal("timed out waiting for pending approval while MCP call is running")
	}

	runningThreadID := mgr.Status().CurrentThreads["builder"]
	if runningThreadID == "" {
		t.Fatal("expected running builder thread id")
	}

	// Deleting a running thread returns 409 Conflict
	conflictRec := doAuthed(http.MethodPost, "/api/mcp/threads/"+runningThreadID+"/delete", map[string]any{})
	if conflictRec.Code != http.StatusConflict {
		t.Fatalf("expected 409 for running thread, got %d: %s", conflictRec.Code, conflictRec.Body.String())
	}

	// Deny approval so the running call settles cleanly
	if _, err := srv.gatekeeper().Resolve(approvalID, DecisionDeny); err != nil {
		t.Fatal(err)
	}
	select {
	case res := <-doneCh:
		if res.code != http.StatusOK {
			t.Fatalf("expected 200 JSON-RPC response after approval resolve, got %d: %s", res.code, res.body)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for MCP tool call goroutine to complete")
	}

	// Deleting the settled thread succeeds with 200 and removes it from GET /api/mcp/thread and GET /api/mcp
	delRec := doAuthed(http.MethodPost, "/api/mcp/threads/"+runningThreadID+"/delete", map[string]any{})
	if delRec.Code != http.StatusOK {
		t.Fatalf("expected 200 deleting settled thread, got %d: %s", delRec.Code, delRec.Body.String())
	}
	var delResp struct {
		ID      string `json:"id"`
		Deleted bool   `json:"deleted"`
	}
	if err := json.Unmarshal(delRec.Body.Bytes(), &delResp); err != nil {
		t.Fatal(err)
	}
	if delResp.ID != runningThreadID || !delResp.Deleted {
		t.Fatalf("unexpected delete response: %+v", delResp)
	}

	afterGet := doAuthed(http.MethodGet, "/api/mcp/thread?id="+runningThreadID, nil)
	if afterGet.Code != http.StatusNotFound {
		t.Fatalf("expected 404 after deleting thread, got %d", afterGet.Code)
	}

	statusRec := doAuthed(http.MethodGet, "/api/mcp", nil)
	if statusRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on GET /api/mcp, got %d", statusRec.Code)
	}
	var snap mcpserver.StatusSnapshot
	if err := json.Unmarshal(statusRec.Body.Bytes(), &snap); err != nil {
		t.Fatal(err)
	}
	if len(snap.Threads) != 0 || len(snap.RecentCalls) != 0 || snap.CurrentThreads["builder"] != "" {
		t.Fatalf("expected threads, calls, and current pointer cleared after delete, got %+v", snap)
	}
}

func TestDesktopMCPSecuritySettingsAndRenewToken(t *testing.T) {
	tmp := t.TempDir()
	ws := filepath.Join(tmp, "repo")
	if err := os.MkdirAll(ws, 0o755); err != nil {
		t.Fatal(err)
	}
	cfgPath := filepath.Join(ws, "apw.json")
	cfgJSON := `{"workspace": ` + strconv.Quote(ws) + `, "providers": {"m": {"type": "mock", "model": "APW Engine"}}, "roles": {"architect": "m", "reflex": "m"}}`
	if err := os.WriteFile(cfgPath, []byte(cfgJSON), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("APW_GLOBAL_AGENTS_PATH", filepath.Join(tmp, "agents.json"))

	srv := NewServer(cfgPath, "test")
	mgr := mcpserver.NewManager(filepath.Join(tmp, "mcp.json"))
	srv.MCP = mgr
	defer mgr.Stop()

	h := srv.Handler()
	post := func(body any) *httptest.ResponseRecorder {
		raw, _ := json.Marshal(body)
		req := httptest.NewRequest(http.MethodPost, "/api/mcp", bytes.NewReader(raw))
		req.Host = "127.0.0.1:8080"
		req.Header.Set("Authorization", "Bearer "+srv.Token)
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	// Default security snapshot values.
	getReq := httptest.NewRequest(http.MethodGet, "/api/mcp", nil)
	getReq.Host = "127.0.0.1:8080"
	getReq.Header.Set("Authorization", "Bearer "+srv.Token)
	getRec := httptest.NewRecorder()
	h.ServeHTTP(getRec, getReq)
	if getRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on GET /api/mcp, got %d", getRec.Code)
	}
	var initSnap mcpserver.StatusSnapshot
	if err := json.Unmarshal(getRec.Body.Bytes(), &initSnap); err != nil {
		t.Fatal(err)
	}
	if initSnap.RunCommandEnabled {
		t.Fatal("expected run_command_enabled=false by default")
	}
	if !initSnap.RequireAPWApproval {
		t.Fatal("expected require_apw_approval=true by default")
	}
	if initSnap.SkipClientConfirm {
		t.Fatal("expected skip_client_confirm=false by default")
	}
	if initSnap.TokenTTLHours != 168 || initSnap.TokenExpiresAt == "" || initSnap.TokenExpired {
		t.Fatalf("expected default token ttl 168 with non-empty expiry, got %+v", initSnap)
	}

	// Toggle run_command_enabled via update_settings.
	enableRec := post(map[string]any{"action": "update_settings", "run_command_enabled": true})
	if enableRec.Code != http.StatusOK {
		t.Fatalf("expected 200 enabling run_command_enabled, got %d: %s", enableRec.Code, enableRec.Body.String())
	}
	var snap1 mcpserver.StatusSnapshot
	if err := json.Unmarshal(enableRec.Body.Bytes(), &snap1); err != nil {
		t.Fatal(err)
	}
	if !snap1.RunCommandEnabled {
		t.Fatal("expected run_command_enabled=true after update_settings")
	}
	hasRunCmd := false
	for _, td := range snap1.Tools {
		if td.Name == "run_command" {
			hasRunCmd = true
			break
		}
	}
	if !hasRunCmd {
		t.Fatal("expected run_command tool in snapshot after enabling")
	}

	// Update token_ttl_hours to 24.
	ttlRec := post(map[string]any{"action": "update_settings", "token_ttl_hours": 24})
	if ttlRec.Code != http.StatusOK {
		t.Fatalf("expected 200 setting token_ttl_hours=24, got %d: %s", ttlRec.Code, ttlRec.Body.String())
	}
	var snap2 mcpserver.StatusSnapshot
	if err := json.Unmarshal(ttlRec.Body.Bytes(), &snap2); err != nil {
		t.Fatal(err)
	}
	if snap2.TokenTTLHours != 24 || snap2.TokenExpiresAt == "" {
		t.Fatalf("expected token_ttl_hours=24 and non-empty token_expires_at, got %+v", snap2)
	}

	// Invalid token_ttl_hours returns 400.
	badTTLRec := post(map[string]any{"action": "update_settings", "token_ttl_hours": 42})
	if badTTLRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid token_ttl_hours, got %d: %s", badTTLRec.Code, badTTLRec.Body.String())
	}

	// renew_token keeps the same token string and refreshes expiry.
	origToken := snap2.Token
	renewRec := post(map[string]any{"action": "renew_token"})
	if renewRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on renew_token, got %d: %s", renewRec.Code, renewRec.Body.String())
	}
	var snap3 mcpserver.StatusSnapshot
	if err := json.Unmarshal(renewRec.Body.Bytes(), &snap3); err != nil {
		t.Fatal(err)
	}
	if snap3.Token != origToken {
		t.Fatalf("expected renew_token to preserve token string, got %q vs %q", snap3.Token, origToken)
	}
	if snap3.TokenExpired || snap3.TokenExpiresAt == "" {
		t.Fatalf("expected valid non-expired expiry after renew_token, got %+v", snap3)
	}
}

func TestDesktopMCPFullAllowKeepsPendingApprovalsAndPreservesAuthAndRunCommand(t *testing.T) {
	tmp := t.TempDir()
	ws := filepath.Join(tmp, "repo")
	if err := os.MkdirAll(ws, 0o755); err != nil {
		t.Fatal(err)
	}
	cfgPath := filepath.Join(ws, "apw.json")
	cfgJSON := `{"workspace": ` + strconv.Quote(ws) + `, "providers": {"m": {"type": "mock", "model": "APW Engine"}}, "roles": {"architect": "m", "reflex": "m"}}`
	if err := os.WriteFile(cfgPath, []byte(cfgJSON), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("APW_GLOBAL_AGENTS_PATH", filepath.Join(tmp, "agents.json"))
	if err := os.WriteFile(filepath.Join(tmp, "agents.json"), []byte(`{"agents":[{"id":"builder","name":"Core Builder","role":"Go Engineer"}]}`), 0o644); err != nil {
		t.Fatal(err)
	}

	srv := NewServer(cfgPath, "test")
	mgr := mcpserver.NewManager(filepath.Join(tmp, "mcp.json"))
	srv.MCP = mgr
	defer mgr.Stop()
	srv.SyncMCPTarget()

	h := srv.Handler()
	doAuthed := func(method, path string, body any) *httptest.ResponseRecorder {
		var reader *bytes.Reader
		if body != nil {
			raw, _ := json.Marshal(body)
			reader = bytes.NewReader(raw)
		} else {
			reader = bytes.NewReader(nil)
		}
		req := httptest.NewRequest(method, path, reader)
		req.Host = "127.0.0.1:8080"
		req.Header.Set("Authorization", "Bearer "+srv.Token)
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	snap := mgr.Status()
	mcpHandler := mgr.Handler()

	type callResult struct {
		code int
		body string
	}
	callWrite := func(relPath string) <-chan callResult {
		ch := make(chan callResult, 1)
		go func() {
			payload, _ := json.Marshal(map[string]any{
				"jsonrpc": "2.0",
				"id":      1,
				"method":  "tools/call",
				"params": map[string]any{
					"name": "write_file",
					"arguments": map[string]any{
						"path":    relPath,
						"content": "package main\n",
					},
				},
			})
			req := httptest.NewRequest(http.MethodPost, "/mcp/builder", bytes.NewReader(payload))
			req.Header.Set("Authorization", "Bearer "+snap.Token)
			req.Header.Set("Content-Type", "application/json")
			rec := httptest.NewRecorder()
			mcpHandler.ServeHTTP(rec, req)
			ch <- callResult{code: rec.Code, body: rec.Body.String()}
		}()
		return ch
	}

	firstDone := callWrite("pending_before_full_allow.go")
	var pendingID string
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		select {
		case early := <-firstDone:
			t.Fatalf("write_file returned before reaching gatekeeper: %d %s", early.code, early.body)
		default:
		}
		if list := srv.gatekeeper().ListPending(); len(list) > 0 {
			pendingID = list[0].ID
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if pendingID == "" {
		t.Fatal("timed out waiting for pending approval before full allow")
	}

	// Enabling full allow (require_apw_approval=false) must NOT change require_auth or run_command_enabled,
	// and must leave already-pending approval requests unanswered.
	updRec := doAuthed(http.MethodPost, "/api/mcp", map[string]any{
		"action":               "update_settings",
		"require_apw_approval": false,
	})
	if updRec.Code != http.StatusOK {
		t.Fatalf("expected 200 turning on full allow, got %d: %s", updRec.Code, updRec.Body.String())
	}
	var afterUpd mcpserver.StatusSnapshot
	if err := json.Unmarshal(updRec.Body.Bytes(), &afterUpd); err != nil {
		t.Fatal(err)
	}
	if afterUpd.RequireAPWApproval {
		t.Fatal("expected require_apw_approval=false")
	}
	if !afterUpd.RequireAuth {
		t.Fatal("expected require_auth to stay true when full allow toggles")
	}
	if afterUpd.RunCommandEnabled {
		t.Fatal("expected run_command_enabled to stay false when full allow toggles")
	}
	stillPending := srv.gatekeeper().ListPending()
	if len(stillPending) != 1 || stillPending[0].ID != pendingID {
		t.Fatalf("expected already-pending request %q to remain pending, got %+v", pendingID, stillPending)
	}

	// Cleanly resolve the earlier pending request as denied.
	if _, err := srv.gatekeeper().Resolve(pendingID, DecisionDeny); err != nil {
		t.Fatal(err)
	}
	select {
	case res := <-firstDone:
		if res.code != http.StatusOK || !strings.Contains(res.body, "denied") {
			t.Fatalf("unexpected result for pre-existing request: %+v", res)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for denied pre-existing call")
	}

	// Subsequent file write with full allow enabled proceeds without creating a pending request.
	secondDone := callWrite("after_full_allow.go")
	select {
	case res := <-secondDone:
		if res.code != http.StatusOK || strings.Contains(res.body, `"isError":true`) {
			t.Fatalf("expected write_file under full allow to succeed, got %+v", res)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for write_file under full allow")
	}
	if len(srv.gatekeeper().ListPending()) != 0 {
		t.Fatalf("expected no pending approvals while full allow is active")
	}
}

