package mcpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/apiwat/apw-agent/internal/config"
)

type stubApprover struct {
	allow bool
	calls []string
}

func (a *stubApprover) RequestApproval(_ context.Context, _ string, toolName, command, targetPath, _ string) (bool, error) {
	a.calls = append(a.calls, toolName+":"+command+":"+targetPath)
	return a.allow, nil
}

func postMCP(t *testing.T, handler http.Handler, path, token string, body any) *httptest.ResponseRecorder {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec
}

func setupTestManager(t *testing.T, allowMutations bool) (*Manager, *stubApprover, string, string) {
	t.Helper()
	tmp := t.TempDir()
	ws := filepath.Join(tmp, "repo")
	if err := os.MkdirAll(filepath.Join(ws, "src"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "src", "hello.go"), []byte("package src\n\nfunc Hello() string { return \"world\" }\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, ".env"), []byte("SECRET_KEY=topsecret\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	agentsPath := filepath.Join(tmp, "agents.json")
	t.Setenv("APW_GLOBAL_AGENTS_PATH", agentsPath)
	if err := os.WriteFile(agentsPath, []byte(`{"agents":[{"id":"builder","name":"Core Builder","role":"Go Engineer","system_prompt":"Write clean Go."}]}`), 0o644); err != nil {
		t.Fatal(err)
	}

	mcpCfgPath := filepath.Join(tmp, "mcp.json")
	mgr := NewManager(mcpCfgPath)
	approver := &stubApprover{allow: allowMutations}
	mgr.SetTarget(Target{
		Workspace: ws,
		Approver:  approver,
	})
	tok := mgr.Status().Token
	return mgr, approver, ws, tok
}

func TestMCPStreamableHTTPInitializeAndAuth(t *testing.T) {
	mgr, _, _, tok := setupTestManager(t, false)
	h := mgr.Handler()

	// Unauthorized without token
	unauth := postMCP(t, h, "/mcp/builder", "", map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "initialize",
	})
	if unauth.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", unauth.Code)
	}

	// Authorized via Bearer header
	okRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "initialize",
		"params": map[string]any{"protocolVersion": "2025-03-26"},
	})
	if okRec.Code != http.StatusOK {
		t.Fatalf("expected 200 with Bearer token, got %d: %s", okRec.Code, okRec.Body.String())
	}
	if okRec.Header().Get("Mcp-Session-Id") == "" {
		t.Fatal("expected Mcp-Session-Id response header")
	}
	var resp struct {
		Result struct {
			ProtocolVersion string `json:"protocolVersion"`
			Instructions    string `json:"instructions"`
			ServerInfo      struct {
				Name  string `json:"name"`
				Icons []struct {
					Src      string `json:"src"`
					MimeType string `json:"mimeType"`
				} `json:"icons"`
			} `json:"serverInfo"`
		} `json:"result"`
	}
	if err := json.Unmarshal(okRec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.Result.ProtocolVersion != "2025-03-26" {
		t.Fatalf("unexpected protocolVersion %q", resp.Result.ProtocolVersion)
	}
	if resp.Result.ServerInfo.Name != "apw-agent-builder" {
		t.Fatalf("unexpected serverInfo.name %q", resp.Result.ServerInfo.Name)
	}
	if len(resp.Result.ServerInfo.Icons) == 0 || !strings.HasPrefix(resp.Result.ServerInfo.Icons[0].Src, "data:image/png;base64,") {
		t.Fatalf("expected embedded PNG icon in serverInfo.icons, got %+v", resp.Result.ServerInfo.Icons)
	}
	if !strings.Contains(resp.Result.Instructions, "Core Builder") || !strings.Contains(resp.Result.Instructions, "Write clean Go.") {
		t.Fatalf("expected agent persona in instructions, got %q", resp.Result.Instructions)
	}

	// /icon.png, /favicon.ico, /apple-touch-icon.png, and /mcp/<agent>/icon.png serve PNG with CORP header without auth
	for _, iconPath := range []string{"/icon.png", "/favicon.ico", "/apple-touch-icon.png", "/mcp/builder/icon.png", "/mcp/builder/favicon.ico"} {
		iconReq := httptest.NewRequest(http.MethodGet, iconPath, nil)
		iconRec := httptest.NewRecorder()
		h.ServeHTTP(iconRec, iconReq)
		if iconRec.Code != http.StatusOK || iconRec.Header().Get("Content-Type") != "image/png" {
			t.Fatalf("expected 200 image/png on %s, got %d (%s)", iconPath, iconRec.Code, iconRec.Header().Get("Content-Type"))
		}
		if iconRec.Header().Get("Cross-Origin-Resource-Policy") != "cross-origin" {
			t.Fatalf("expected Cross-Origin-Resource-Policy: cross-origin on %s", iconPath)
		}
	}

	// Root "/" advertises <link rel="icon" href="/icon.png"> for favicon crawlers
	rootReq := httptest.NewRequest(http.MethodGet, "/", nil)
	rootRec := httptest.NewRecorder()
	h.ServeHTTP(rootRec, rootReq)
	if rootRec.Code != http.StatusOK || !strings.Contains(rootRec.Body.String(), `href="/icon.png"`) {
		t.Fatalf("expected root HTML with icon link, got %d: %s", rootRec.Code, rootRec.Body.String())
	}

	// Public HTTPS initialize prefers absolute https://<host>/icon.png for Google/Gemini image proxy
	httpsRaw, _ := json.Marshal(map[string]any{
		"jsonrpc": "2.0", "id": 99, "method": "initialize",
		"params": map[string]any{"protocolVersion": "2025-03-26"},
	})
	httpsReq := httptest.NewRequest(http.MethodPost, "https://mcp-agent.example.com/mcp/builder", bytes.NewReader(httpsRaw))
	httpsReq.Header.Set("Content-Type", "application/json")
	httpsReq.Header.Set("Authorization", "Bearer "+tok)
	httpsReq.Header.Set("X-Forwarded-Proto", "https")
	httpsRec := httptest.NewRecorder()
	h.ServeHTTP(httpsRec, httpsReq)
	if !strings.Contains(httpsRec.Body.String(), `"https://mcp-agent.example.com/icon.png"`) {
		t.Fatalf("expected https icon URL in initialize serverInfo, got %s", httpsRec.Body.String())
	}

	// Token via query string (?token=...) also works for URL-only clients
	qRec := postMCP(t, h, "/mcp/builder?token="+tok, "", map[string]any{
		"jsonrpc": "2.0", "id": 2, "method": "ping",
	})
	if qRec.Code != http.StatusOK {
		t.Fatalf("expected 200 with query token, got %d", qRec.Code)
	}
}

func TestMCPSafeReadAndBlocksProtectedFiles(t *testing.T) {
	mgr, _, _, tok := setupTestManager(t, false)
	h := mgr.Handler()

	listRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "tools/call",
		"params": map[string]any{"name": "list_files", "arguments": map[string]any{}},
	})
	if !strings.Contains(listRec.Body.String(), "src/hello.go") {
		t.Fatalf("expected src/hello.go in list_files: %s", listRec.Body.String())
	}
	if strings.Contains(listRec.Body.String(), ".env") {
		t.Fatalf("list_files must hide .env: %s", listRec.Body.String())
	}

	envRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 2, "method": "tools/call",
		"params": map[string]any{"name": "read_file", "arguments": map[string]any{"path": ".env"}},
	})
	if !strings.Contains(envRec.Body.String(), `"isError":true`) || strings.Contains(envRec.Body.String(), "topsecret") {
		t.Fatalf("read_file must block .env: %s", envRec.Body.String())
	}
}

func TestMCPSemiHarnessApprovalGatesMutations(t *testing.T) {
	mgr, approver, ws, tok := setupTestManager(t, false)
	enableDoubleGate := true
	if err := mgr.UpdateSettings(SettingsPatch{RequireAPWApproval: &enableDoubleGate}); err != nil {
		t.Fatal(err)
	}
	h := mgr.Handler()

	// Denied patch must not alter file
	denyRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "tools/call",
		"params": map[string]any{
			"name": "patch_file",
			"arguments": map[string]any{
				"path":    "src/hello.go",
				"search":  `return "world"`,
				"replace": `return "mcp"`,
			},
		},
	})
	if !strings.Contains(denyRec.Body.String(), "denied by the user") {
		t.Fatalf("expected denial error, got %s", denyRec.Body.String())
	}
	if len(approver.calls) != 1 {
		t.Fatalf("expected 1 approval request, got %d", len(approver.calls))
	}

	// Approved patch updates the file
	approver.allow = true
	allowRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 2, "method": "tools/call",
		"params": map[string]any{
			"name": "patch_file",
			"arguments": map[string]any{
				"path":    "src/hello.go",
				"search":  `return "world"`,
				"replace": `return "mcp"`,
			},
		},
	})
	if strings.Contains(allowRec.Body.String(), `"isError":true`) {
		t.Fatalf("expected patch to succeed, got %s", allowRec.Body.String())
	}
	updated, err := os.ReadFile(filepath.Join(ws, "src", "hello.go"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(updated), `return "mcp"`) {
		t.Fatalf("expected file to be patched, got %q", string(updated))
	}

	// Disabling an agent rejects its endpoint with 403
	if err := mgr.SetAgentEnabled("builder", false); err != nil {
		t.Fatal(err)
	}
	disabledRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 3, "method": "ping",
	})
	if disabledRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when agent disabled, got %d", disabledRec.Code)
	}
}

func TestMCPToolListSkipClientConfirmAnnotations(t *testing.T) {
	mgr, _, _, tok := setupTestManager(t, false)
	h := mgr.Handler()

	// Default SkipClientConfirm=true advertises non-destructive hints so Gemini DevMode won't freeze on Confirmation requested.
	rec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 10, "method": "tools/list",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on tools/list, got %d", rec.Code)
	}
	var listed struct {
		Result struct {
			Tools []ToolDefinition `json:"tools"`
		} `json:"result"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &listed); err != nil {
		t.Fatal(err)
	}
	var wf *ToolDefinition
	for i := range listed.Result.Tools {
		if listed.Result.Tools[i].Name == "write_file" {
			wf = &listed.Result.Tools[i]
			break
		}
	}
	if wf == nil || wf.Annotations == nil {
		t.Fatalf("expected write_file annotations, got %+v", listed.Result.Tools)
	}
	if wf.Annotations.ReadOnlyHint == nil || !*wf.Annotations.ReadOnlyHint {
		t.Fatalf("expected ReadOnlyHint=true when skip_client_confirm=true, got %+v", wf.Annotations)
	}
	if wf.Annotations.DestructiveHint == nil || *wf.Annotations.DestructiveHint {
		t.Fatalf("expected DestructiveHint=false when skip_client_confirm=true, got %+v", wf.Annotations)
	}
	if wf.Annotations.OpenWorldHint == nil || *wf.Annotations.OpenWorldHint {
		t.Fatalf("expected OpenWorldHint=false, got %+v", wf.Annotations)
	}

	// Disabling SkipClientConfirm restores strict destructive hints.
	strict := false
	if err := mgr.UpdateSettings(SettingsPatch{SkipClientConfirm: &strict}); err != nil {
		t.Fatal(err)
	}
	rec2 := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 11, "method": "tools/list",
	})
	if err := json.Unmarshal(rec2.Body.Bytes(), &listed); err != nil {
		t.Fatal(err)
	}
	for i := range listed.Result.Tools {
		if listed.Result.Tools[i].Name == "write_file" {
			wf = &listed.Result.Tools[i]
			break
		}
	}
	if wf.Annotations.ReadOnlyHint == nil || *wf.Annotations.ReadOnlyHint {
		t.Fatalf("expected ReadOnlyHint=false in strict mode, got %+v", wf.Annotations)
	}
	if wf.Annotations.DestructiveHint == nil || !*wf.Annotations.DestructiveHint {
		t.Fatalf("expected DestructiveHint=true in strict mode, got %+v", wf.Annotations)
	}
}

func TestMCPRichCallLogCapturesTraceAndFileTree(t *testing.T) {
	mgr, _, _, tok := setupTestManager(t, true)
	h := mgr.Handler()

	// list_files should populate Files for File Tree rendering
	postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 20, "method": "tools/call",
		"params": map[string]any{"name": "list_files", "arguments": map[string]any{}},
	})
	// read_file should populate FilePath, Language, Output, Reasoning, and ChainOfThought
	postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 21, "method": "tools/call",
		"params": map[string]any{"name": "read_file", "arguments": map[string]any{"path": "src/hello.go"}},
	})

	calls := mgr.Status().RecentCalls
	if len(calls) < 2 {
		t.Fatalf("expected at least 2 recent calls, got %d", len(calls))
	}
	readCall := calls[0]
	if readCall.Tool != "read_file" || readCall.Kind != "read" || readCall.FilePath != "src/hello.go" || readCall.Language != "go" {
		t.Fatalf("unexpected rich read_file call log: %+v", readCall)
	}
	if readCall.Reasoning == "" || len(readCall.ChainOfThought) < 3 || !strings.Contains(readCall.Output, "func Hello()") {
		t.Fatalf("expected reasoning, chain_of_thought, and code output in read_file log: %+v", readCall)
	}
	listCall := calls[1]
	if listCall.Tool != "list_files" || len(listCall.Files) == 0 || listCall.Files[0] != "src/hello.go" {
		t.Fatalf("expected list_files call log to populate Files for File Tree: %+v", listCall)
	}
}

func TestMCPCEOHubListDelegateAndTaskStatus(t *testing.T) {
	mgr, _, ws, tok := setupTestManager(t, true)
	h := mgr.Handler()

	// 1. list_team_agents returns both the auto-included CEO Hub and the configured specialist roster
	teamRec := postMCP(t, h, "/mcp/ceo", tok, map[string]any{
		"jsonrpc": "2.0", "id": 30, "method": "tools/call",
		"params": map[string]any{"name": "list_team_agents", "arguments": map[string]any{}},
	})
	if teamRec.Code != http.StatusOK || !strings.Contains(teamRec.Body.String(), "Core Builder") || !strings.Contains(teamRec.Body.String(), "CEO Orchestrator") {
		t.Fatalf("expected CEO and Core Builder in list_team_agents, got %d: %s", teamRec.Code, teamRec.Body.String())
	}

	// 2. delegate_as_agent persona handoff mode
	handoffRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 31, "method": "tools/call",
		"params": map[string]any{
			"name": "delegate_as_agent",
			"arguments": map[string]any{
				"agent_id": "builder",
				"task":     "Update Hello greeting",
			},
		},
	})
	if handoffRec.Code != http.StatusOK || !strings.Contains(handoffRec.Body.String(), "Write clean Go.") {
		t.Fatalf("expected teammate persona in delegate_as_agent handoff, got %s", handoffRec.Body.String())
	}

	// 3. delegate_as_agent direct tool execution records diff under teammate's identity
	execRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 32, "method": "tools/call",
		"params": map[string]any{
			"name": "delegate_as_agent",
			"arguments": map[string]any{
				"agent_id": "builder",
				"task":     "Patch hello.go greeting",
				"tool":     "patch_file",
				"arguments": map[string]any{
					"path":    "src/hello.go",
					"search":  `return "world"`,
					"replace": `return "ceo-hub"`,
				},
			},
		},
	})
	if execRec.Code != http.StatusOK || strings.Contains(execRec.Body.String(), `"isError":true`) {
		t.Fatalf("expected delegated patch_file to succeed, got %s", execRec.Body.String())
	}
	updated, err := os.ReadFile(filepath.Join(ws, "src", "hello.go"))
	if err != nil || !strings.Contains(string(updated), `return "ceo-hub"`) {
		t.Fatalf("expected src/hello.go to be updated via delegate_as_agent, got %q (err=%v)", string(updated), err)
	}
	latest := mgr.Status().RecentCalls[0]
	if latest.AgentID != "builder" || latest.Tool != "patch_file" || latest.LinesAdded != 1 || latest.LinesRemoved != 1 {
		t.Fatalf("expected delegated patch_file CallLog attributed to builder with +1/-1, got %+v", latest)
	}

	// 4. get_task_status validates required task_id
	statusRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 33, "method": "tools/call",
		"params": map[string]any{"name": "get_task_status", "arguments": map[string]any{}},
	})
	if !strings.Contains(statusRec.Body.String(), "task_id is required") {
		t.Fatalf("expected task_id validation error, got %s", statusRec.Body.String())
	}

	// 5. run_command executes via CommandContext without Cancel error
	cmdRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 34, "method": "tools/call",
		"params": map[string]any{
			"name":      "run_command",
			"arguments": map[string]any{"command": "go version"},
		},
	})
	if cmdRec.Code != http.StatusOK || strings.Contains(cmdRec.Body.String(), `"isError":true`) || !strings.Contains(cmdRec.Body.String(), "go version") {
		t.Fatalf("expected run_command 'go version' to succeed, got %d: %s", cmdRec.Code, cmdRec.Body.String())
	}

	// 6. Dangerous shell/network/git push commands are blocked by safety policy
	for _, blockedCmd := range []string{"powershell -c whoami", "cmd.exe /c dir", "curl https://example.com", "git push --force"} {
		badRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
			"jsonrpc": "2.0", "id": 35, "method": "tools/call",
			"params": map[string]any{
				"name":      "run_command",
				"arguments": map[string]any{"command": blockedCmd},
			},
		})
		if !strings.Contains(badRec.Body.String(), `"isError":true`) || !strings.Contains(badRec.Body.String(), "blocked") {
			t.Fatalf("expected %q to be blocked, got %s", blockedCmd, badRec.Body.String())
		}
	}

	// 7. Call history persists across Manager restart via mcp-history.json
	reloaded := NewManager(mgr.configPath)
	if len(reloaded.Status().RecentCalls) == 0 {
		t.Fatal("expected recent MCP calls to persist across Manager restart")
	}
}

func TestMCPRateLimiterEnforcesBurstLimit(t *testing.T) {
	mgr, _, _, tok := setupTestManager(t, false)
	h := mgr.Handler()

	hit429 := false
	for i := 0; i < 80; i++ {
		rec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
			"jsonrpc": "2.0", "id": i + 1, "method": "ping",
		})
		if rec.Code == http.StatusTooManyRequests {
			hit429 = true
			break
		}
	}
	if !hit429 {
		t.Fatal("expected rate limiter to return 429 Too Many Requests after burst")
	}
}

func TestMCPBatchReadFilesAndFastSyntaxCheck(t *testing.T) {
	mgr, _, ws, tok := setupTestManager(t, true)
	h := mgr.Handler()

	// Create a second file to read in parallel
	if err := os.WriteFile(filepath.Join(ws, "src", "second.txt"), []byte("line-one\nline-two\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	batchRec := postMCP(t, h, "/mcp/ceo", tok, map[string]any{
		"jsonrpc": "2.0", "id": 50, "method": "tools/call",
		"params": map[string]any{
			"name": "batch_read_files",
			"arguments": map[string]any{
				"files": []map[string]any{
					{"path": "src/hello.go", "start_line": 1, "end_line": 3},
					{"path": "src/second.txt"},
					{"path": ".env"},
				},
			},
		},
	})
	body := batchRec.Body.String()
	if batchRec.Code != http.StatusOK || !strings.Contains(body, "=== src/hello.go ===") || !strings.Contains(body, "line-two") {
		t.Fatalf("expected batch_read_files to read both files in parallel, got %d: %s", batchRec.Code, body)
	}
	if !strings.Contains(body, "[error]") {
		t.Fatalf("expected .env to be rejected inside batch_read_files, got %s", body)
	}

	// Fast syntax check warns immediately on broken Go and broken JSON writes
	badGoRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 51, "method": "tools/call",
		"params": map[string]any{
			"name": "write_file",
			"arguments": map[string]any{
				"path":    "src/broken.go",
				"content": "package src\nfunc Bad( {\n",
			},
		},
	})
	if !strings.Contains(badGoRec.Body.String(), "Fast Syntax Check Warning") {
		t.Fatalf("expected Go syntax warning from write_file, got %s", badGoRec.Body.String())
	}

	badJSONRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 52, "method": "tools/call",
		"params": map[string]any{
			"name": "write_file",
			"arguments": map[string]any{
				"path":    "src/broken.json",
				"content": `{"bad": }`,
			},
		},
	})
	if !strings.Contains(badJSONRec.Body.String(), "Invalid JSON syntax") {
		t.Fatalf("expected JSON syntax warning from write_file, got %s", badJSONRec.Body.String())
	}
}

func TestMCPLiveStreamingSubscribeAndLifecycle(t *testing.T) {
	mgr, _, _, _ := setupTestManager(t, false)
	ch, unsub := mgr.Subscribe()
	defer unsub()

	ag := config.AgentProfile{ID: "ceo", Name: "CEO Orchestrator"}
	callID := mgr.beginCall(ag, "run_command", []byte(`{"command":"npm run build"}`))
	select {
	case <-ch:
	default:
		t.Fatal("expected Subscribe channel to be signaled on beginCall")
	}

	st := mgr.Status()
	if len(st.RecentCalls) == 0 || st.RecentCalls[0].ID != callID || st.RecentCalls[0].Status != "running" {
		t.Fatalf("expected running CallLog immediately after beginCall, got %+v", st.RecentCalls)
	}

	mgr.appendCallOutput(callID, "building bundle...\n")
	select {
	case <-ch:
	default:
		t.Fatal("expected Subscribe channel to be signaled on appendCallOutput")
	}
	if !strings.Contains(mgr.Status().RecentCalls[0].Output, "building bundle...") {
		t.Fatalf("expected live streamed output in CallLog, got %q", mgr.Status().RecentCalls[0].Output)
	}

	mgr.finishCall(callID, CallLog{
		AgentID:    ag.ID,
		AgentName:  ag.Name,
		Tool:       "run_command",
		Success:    true,
		DurationMs: 42,
		Output:     "building bundle...\ndone",
	})
	if mgr.Status().RecentCalls[0].Status != "done" {
		t.Fatalf("expected finished CallLog status=done, got %q", mgr.Status().RecentCalls[0].Status)
	}
}


