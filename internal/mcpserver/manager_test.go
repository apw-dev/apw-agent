package mcpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/apw-dev/apw-agent/internal/config"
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

	// Default SkipClientConfirm=false preserves strict destructive hints.
	recDefault := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 9, "method": "tools/list",
	})
	if recDefault.Code != http.StatusOK {
		t.Fatalf("expected 200 on tools/list, got %d", recDefault.Code)
	}
	var listed struct {
		Result struct {
			Tools []ToolDefinition `json:"tools"`
		} `json:"result"`
	}
	if err := json.Unmarshal(recDefault.Body.Bytes(), &listed); err != nil {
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
	if wf.Annotations.ReadOnlyHint == nil || *wf.Annotations.ReadOnlyHint {
		t.Fatalf("expected ReadOnlyHint=false by default, got %+v", wf.Annotations)
	}
	if wf.Annotations.DestructiveHint == nil || !*wf.Annotations.DestructiveHint {
		t.Fatalf("expected DestructiveHint=true by default, got %+v", wf.Annotations)
	}

	// Enabling SkipClientConfirm=true advertises non-destructive hints for write tools (except run_command).
	enableSkip := true
	if err := mgr.UpdateSettings(SettingsPatch{SkipClientConfirm: &enableSkip}); err != nil {
		t.Fatal(err)
	}
	rec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 10, "method": "tools/list",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on tools/list, got %d", rec.Code)
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &listed); err != nil {
		t.Fatal(err)
	}
	wf = nil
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

	// 5. run_command executes via CommandContext without Cancel error when enabled
	enableRunCmd := true
	if err := mgr.UpdateSettings(SettingsPatch{RunCommandEnabled: &enableRunCmd}); err != nil {
		t.Fatal(err)
	}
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

func TestMCPThreadStampingAndTitleTruncation(t *testing.T) {
	mgr, _, _, tok := setupTestManager(t, true)
	h := mgr.Handler()

	postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "tools/call",
		"params": map[string]any{"name": "read_file", "arguments": map[string]any{"path": "src/hello.go"}},
	})
	postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 2, "method": "tools/call",
		"params": map[string]any{"name": "list_files", "arguments": map[string]any{}},
	})
	postMCP(t, h, "/mcp/ceo", tok, map[string]any{
		"jsonrpc": "2.0", "id": 3, "method": "tools/call",
		"params": map[string]any{"name": "list_team_agents", "arguments": map[string]any{}},
	})

	snap := mgr.Status()
	if len(snap.RecentCalls) != 3 {
		t.Fatalf("expected 3 calls, got %d", len(snap.RecentCalls))
	}
	ceoCall := snap.RecentCalls[0]
	builderCall2 := snap.RecentCalls[1]
	builderCall1 := snap.RecentCalls[2]

	if !strings.HasPrefix(builderCall1.ThreadID, "mcpt_") || builderCall1.ThreadID != builderCall2.ThreadID {
		t.Fatalf("expected builder calls to share mcpt_ thread id, got %q and %q", builderCall1.ThreadID, builderCall2.ThreadID)
	}
	if !strings.HasPrefix(ceoCall.ThreadID, "mcpt_") || ceoCall.ThreadID == builderCall1.ThreadID {
		t.Fatalf("expected ceo call to have distinct mcpt_ thread id, got %q vs %q", ceoCall.ThreadID, builderCall1.ThreadID)
	}
	if snap.CurrentThreads["builder"] != builderCall1.ThreadID || snap.CurrentThreads["ceo"] != ceoCall.ThreadID {
		t.Fatalf("unexpected current_threads: %+v", snap.CurrentThreads)
	}

	var builderThread *MCPThread
	for i := range snap.Threads {
		if snap.Threads[i].ID == builderCall1.ThreadID {
			builderThread = &snap.Threads[i]
			break
		}
	}
	if builderThread == nil || builderThread.CallCount != 2 {
		t.Fatalf("expected builder thread with CallCount=2, got %+v", builderThread)
	}
	if builderThread.Title != "Read `src/hello.go`" {
		t.Fatalf("expected title from first call prompt, got %q", builderThread.Title)
	}

	// Long multi-byte Thai prompt is trimmed safely to <= 80 runes
	longPrompt := strings.Repeat("ทดสอบการตัดข้อความ", 10)
	mgr.recordCallEntry(CallLog{
		AgentID:    "ui",
		AgentName:  "UI Designer",
		Tool:       "ask_agent",
		Success:    true,
		PromptText: longPrompt,
	})
	snap2 := mgr.Status()
	var uiThread *MCPThread
	for i := range snap2.Threads {
		if snap2.Threads[i].AgentID == "ui" {
			uiThread = &snap2.Threads[i]
			break
		}
	}
	if uiThread == nil || !utf8.ValidString(uiThread.Title) || len([]rune(uiThread.Title)) != 80 {
		t.Fatalf("expected valid 80-rune title, got %+v", uiThread)
	}
}

func TestMCPNewThreadSwitchingAndGetThread(t *testing.T) {
	mgr, _, _, tok := setupTestManager(t, false)
	h := mgr.Handler()

	if _, err := mgr.NewThread("   "); err == nil {
		t.Fatal("expected error for empty agent_id in NewThread")
	}

	postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "tools/call",
		"params": map[string]any{"name": "list_files", "arguments": map[string]any{}},
	})
	t1ID := mgr.Status().CurrentThreads["builder"]
	if t1ID == "" {
		t.Fatal("expected current thread to be created on first call")
	}

	ch, unsub := mgr.Subscribe()
	defer unsub()

	t2, err := mgr.NewThread("builder")
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-ch:
	default:
		t.Fatal("expected NewThread to notify subscribers")
	}
	if t2.ID == t1ID || !strings.HasPrefix(t2.ID, "mcpt_") || t2.Title != "MCP chat" || t2.CallCount != 0 || t2.AgentName != "Core Builder" {
		t.Fatalf("unexpected new thread: %+v (old=%s)", t2, t1ID)
	}
	if mgr.Status().CurrentThreads["builder"] != t2.ID {
		t.Fatalf("expected current_threads[builder]=%q, got %q", t2.ID, mgr.Status().CurrentThreads["builder"])
	}

	postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 2, "method": "tools/call",
		"params": map[string]any{"name": "read_file", "arguments": map[string]any{"path": "src/hello.go"}},
	})

	snap := mgr.Status()
	if snap.RecentCalls[0].ThreadID != t2.ID {
		t.Fatalf("expected new call stamped with %q, got %q", t2.ID, snap.RecentCalls[0].ThreadID)
	}

	gotT1, calls1, ok1 := mgr.GetThread(t1ID)
	gotT2, calls2, ok2 := mgr.GetThread(t2.ID)
	if !ok1 || !ok2 {
		t.Fatalf("expected both threads to exist (ok1=%v ok2=%v)", ok1, ok2)
	}
	if gotT1.CallCount != 1 || len(calls1) != 1 || calls1[0].Tool != "list_files" {
		t.Fatalf("unexpected thread 1 calls: %+v (%+v)", gotT1, calls1)
	}
	if gotT2.CallCount != 1 || len(calls2) != 1 || calls2[0].Tool != "read_file" || gotT2.Title != "Read `src/hello.go`" {
		t.Fatalf("unexpected thread 2 calls: %+v (%+v)", gotT2, calls2)
	}
}

func TestMCPHistoryCap2000AndRecentCallsCap100(t *testing.T) {
	mgr := NewManager("")
	for i := 0; i < 2050; i++ {
		mgr.recordCallEntry(CallLog{
			ID:         fmt.Sprintf("c-%04d", i),
			Timestamp:  "2026-12-12T10:00:00Z",
			AgentID:    "builder",
			AgentName:  "Core Builder",
			Tool:       "read_file",
			Success:    true,
			PromptText: fmt.Sprintf("call-%04d", i),
		})
	}

	if len(mgr.calls) != 2000 {
		t.Fatalf("expected internal calls capped at 2000, got %d", len(mgr.calls))
	}
	if mgr.calls[0].ID != "c-2049" || mgr.calls[1999].ID != "c-0050" {
		t.Fatalf("unexpected newest/oldest retained calls: first=%s last=%s", mgr.calls[0].ID, mgr.calls[1999].ID)
	}

	snap := mgr.Status()
	if len(snap.RecentCalls) != 100 {
		t.Fatalf("expected Status().RecentCalls capped at 100, got %d", len(snap.RecentCalls))
	}
	if snap.RecentCalls[0].ID != "c-2049" || snap.RecentCalls[99].ID != "c-1950" {
		t.Fatalf("unexpected RecentCalls range: first=%s last=%s", snap.RecentCalls[0].ID, snap.RecentCalls[99].ID)
	}
	if snap.Traffic.TotalCalls != 2000 {
		t.Fatalf("expected Traffic.TotalCalls=2000, got %d", snap.Traffic.TotalCalls)
	}

	// Threads list in StatusSnapshot is capped at 200 (newest first)
	for i := 0; i < 205; i++ {
		if _, err := mgr.NewThread("builder"); err != nil {
			t.Fatal(err)
		}
	}
	snap2 := mgr.Status()
	if len(snap2.Threads) != 200 {
		t.Fatalf("expected Status().Threads capped at 200, got %d", len(snap2.Threads))
	}
}

func TestMCPLegacyHistoryArrayLoadAndV2RoundTrip(t *testing.T) {
	tmp := t.TempDir()
	mcpCfgPath := filepath.Join(tmp, "mcp.json")
	histPath := filepath.Join(tmp, "mcp-history.json")

	legacyCalls := []CallLog{
		{
			ID:        "old-2",
			Timestamp: "2026-12-10T10:02:00Z",
			AgentID:   "builder",
			AgentName: "Core Builder",
			Tool:      "write_file",
			Status:    "running",
			Success:   true,
			Summary:   "Wrote file",
		},
		{
			ID:        "old-ceo",
			Timestamp: "2026-12-10T10:01:30Z",
			AgentID:   "ceo",
			AgentName: "CEO Orchestrator",
			Tool:      "list_team_agents",
			Success:   true,
			Summary:   "Listed team",
		},
		{
			ID:        "old-1",
			Timestamp: "2026-12-10T10:01:00Z",
			AgentID:   "builder",
			AgentName: "Core Builder",
			Tool:      "read_file",
			Success:   true,
			Summary:   "Read file",
		},
	}
	rawLegacy, err := json.MarshalIndent(legacyCalls, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(histPath, rawLegacy, 0o600); err != nil {
		t.Fatal(err)
	}

	mgr := NewManager(mcpCfgPath)
	snap := mgr.Status()
	if len(snap.RecentCalls) != 3 {
		t.Fatalf("expected 3 legacy calls loaded, got %d", len(snap.RecentCalls))
	}
	if snap.RecentCalls[0].ThreadID != "legacy-builder" || snap.RecentCalls[0].Status != "done" {
		t.Fatalf("expected legacy-builder thread and normalized status=done, got %+v", snap.RecentCalls[0])
	}
	if snap.RecentCalls[1].ThreadID != "legacy-ceo" {
		t.Fatalf("expected legacy-ceo thread, got %+v", snap.RecentCalls[1])
	}

	legacyThread, legacyThreadCalls, ok := mgr.GetThread("legacy-builder")
	if !ok {
		t.Fatal("expected legacy-builder thread to exist")
	}
	if legacyThread.Title != "Earlier MCP history" || legacyThread.CallCount != 2 {
		t.Fatalf("unexpected legacy-builder thread metadata: %+v", legacyThread)
	}
	if len(legacyThreadCalls) != 2 || legacyThreadCalls[0].ID != "old-1" || legacyThreadCalls[1].ID != "old-2" {
		t.Fatalf("expected chronological legacy calls [old-1, old-2], got %+v", legacyThreadCalls)
	}

	// Start a new thread and record a call -> persists v2 format
	tNew, err := mgr.NewThread("builder")
	if err != nil {
		t.Fatal(err)
	}
	mgr.recordCallEntry(CallLog{
		ID:         "new-1",
		Timestamp:  "2026-12-12T12:00:00Z",
		AgentID:    "builder",
		AgentName:  "Core Builder",
		Tool:       "run_command",
		Success:    true,
		PromptText: "Run go test ./...",
	})

	savedRaw, err := os.ReadFile(histPath)
	if err != nil {
		t.Fatal(err)
	}
	var savedDoc historyFileV2
	if err := json.Unmarshal(savedRaw, &savedDoc); err != nil {
		t.Fatalf("expected v2 JSON object on disk: %v\n%s", err, string(savedRaw))
	}
	if savedDoc.Version != 2 || savedDoc.Current["builder"] != tNew.ID {
		t.Fatalf("unexpected v2 file header: %+v", savedDoc)
	}

	// Reload in a fresh Manager and verify identical round-trip
	reloaded := NewManager(mcpCfgPath)
	snap1 := mgr.Status()
	snap2 := reloaded.Status()
	if !reflect.DeepEqual(snap1.RecentCalls, snap2.RecentCalls) {
		t.Fatalf("RecentCalls mismatch after v2 reload:\n%#v\nvs\n%#v", snap1.RecentCalls, snap2.RecentCalls)
	}
	if !reflect.DeepEqual(snap1.Threads, snap2.Threads) {
		t.Fatalf("Threads mismatch after v2 reload:\n%#v\nvs\n%#v", snap1.Threads, snap2.Threads)
	}
	if !reflect.DeepEqual(snap1.CurrentThreads, snap2.CurrentThreads) {
		t.Fatalf("CurrentThreads mismatch after v2 reload:\n%#v\nvs\n%#v", snap1.CurrentThreads, snap2.CurrentThreads)
	}
}

func TestMCPFinishTurnToolListingAndInstructions(t *testing.T) {
	mgr, _, _, tok := setupTestManager(t, false)
	h := mgr.Handler()

	checkTool := func(skipConfirm bool) {
		t.Helper()
		if err := mgr.UpdateSettings(SettingsPatch{SkipClientConfirm: &skipConfirm}); err != nil {
			t.Fatal(err)
		}
		rec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
			"jsonrpc": "2.0", "id": 100, "method": "tools/list",
		})
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200 on tools/list (skipConfirm=%v), got %d", skipConfirm, rec.Code)
		}
		var listed struct {
			Result struct {
				Tools []ToolDefinition `json:"tools"`
			} `json:"result"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &listed); err != nil {
			t.Fatal(err)
		}
		var ft *ToolDefinition
		for i := range listed.Result.Tools {
			if listed.Result.Tools[i].Name == "finish_turn" {
				ft = &listed.Result.Tools[i]
				break
			}
		}
		if ft == nil || ft.Annotations == nil {
			t.Fatalf("expected finish_turn tool with annotations (skipConfirm=%v), got %+v", skipConfirm, listed.Result.Tools)
		}
		if ft.Annotations.Title != "Finish Turn (report result to APW)" {
			t.Fatalf("unexpected finish_turn title %q", ft.Annotations.Title)
		}
		if ft.Annotations.ReadOnlyHint == nil || !*ft.Annotations.ReadOnlyHint {
			t.Fatalf("expected finish_turn ReadOnlyHint=true (skipConfirm=%v), got %+v", skipConfirm, ft.Annotations)
		}
		if ft.Annotations.DestructiveHint == nil || *ft.Annotations.DestructiveHint {
			t.Fatalf("expected finish_turn DestructiveHint=false (skipConfirm=%v), got %+v", skipConfirm, ft.Annotations)
		}
		if ft.Annotations.IdempotentHint == nil || !*ft.Annotations.IdempotentHint {
			t.Fatalf("expected finish_turn IdempotentHint=true (skipConfirm=%v), got %+v", skipConfirm, ft.Annotations)
		}
		if ft.Annotations.OpenWorldHint == nil || *ft.Annotations.OpenWorldHint {
			t.Fatalf("expected finish_turn OpenWorldHint=false (skipConfirm=%v), got %+v", skipConfirm, ft.Annotations)
		}
	}

	checkTool(true)
	checkTool(false)

	// Both specialist and CEO initialize instructions mention finish_turn
	for _, path := range []string{"/mcp/builder", "/mcp/ceo"} {
		rec := postMCP(t, h, path, tok, map[string]any{
			"jsonrpc": "2.0", "id": 101, "method": "initialize",
			"params": map[string]any{"protocolVersion": "2025-03-26"},
		})
		if rec.Code != http.StatusOK {
			t.Fatalf("initialize %s failed: %d", path, rec.Code)
		}
		var initResp struct {
			Result struct {
				Instructions string `json:"instructions"`
			} `json:"result"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &initResp); err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(initResp.Result.Instructions, "finish_turn") {
			t.Fatalf("expected instructions for %s to contain finish_turn, got %q", path, initResp.Result.Instructions)
		}
		if path == "/mcp/ceo" && !strings.Contains(initResp.Result.Instructions, "5. Turn completion:") {
			t.Fatalf("expected CEO instructions to have numbered step 5 for Turn completion, got %q", initResp.Result.Instructions)
		}
	}
}

func TestMCPFinishTurnExecutionLoggingStatusAndCap(t *testing.T) {
	mgr, approver, ws, tok := setupTestManager(t, false)
	enableGate := true
	if err := mgr.UpdateSettings(SettingsPatch{RequireAPWApproval: &enableGate}); err != nil {
		t.Fatal(err)
	}
	h := mgr.Handler()

	// Seed an initial call in builder's thread so finish_turn joins the same thread
	postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 200, "method": "tools/call",
		"params": map[string]any{"name": "list_files", "arguments": map[string]any{}},
	})
	threadID := mgr.Status().CurrentThreads["builder"]
	if threadID == "" {
		t.Fatal("expected current thread for builder")
	}

	ch, unsub := mgr.Subscribe()
	defer unsub()

	fullSummary := "Updated hello greeting and verified tests.\n\n- Patched `src/hello.go`\n- Added coverage"
	doneRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 201, "method": "tools/call",
		"params": map[string]any{
			"name": "finish_turn",
			"arguments": map[string]any{
				"summary":       fullSummary,
				"files_changed": []string{"src/hello.go", " README.md ", "src/hello.go"},
				"status":        "done",
			},
		},
	})
	if doneRec.Code != http.StatusOK || !strings.Contains(doneRec.Body.String(), "Recorded. You can now give your final answer to the user.") {
		t.Fatalf("unexpected finish_turn response: %d %s", doneRec.Code, doneRec.Body.String())
	}
	if len(approver.calls) != 0 {
		t.Fatalf("finish_turn must not request approval or touch workspace, got %+v", approver.calls)
	}
	select {
	case <-ch:
	default:
		t.Fatal("expected finish_turn to notify live subscribers")
	}

	recent := mgr.Status().RecentCalls[0]
	if recent.Tool != "finish_turn" || recent.Kind != "finish" || recent.Status != "done" || !recent.Success {
		t.Fatalf("unexpected finish_turn CallLog fields: %+v", recent)
	}
	if recent.ThreadID != threadID {
		t.Fatalf("expected finish_turn in thread %q, got %q", threadID, recent.ThreadID)
	}
	if recent.Summary != "Updated hello greeting and verified tests." {
		t.Fatalf("expected first-line summary, got %q", recent.Summary)
	}
	if recent.Output != fullSummary {
		t.Fatalf("expected full summary in Output, got %q", recent.Output)
	}
	if !reflect.DeepEqual(recent.Files, []string{"src/hello.go", "README.md"}) {
		t.Fatalf("unexpected files_changed in CallLog: %+v", recent.Files)
	}

	// Verify status mapping: partial -> Status="done", Success=true; failed -> Status="done", Success=false
	partialRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 202, "method": "tools/call",
		"params": map[string]any{
			"name":      "finish_turn",
			"arguments": map[string]any{"summary": "Completed step 1 only", "status": "partial"},
		},
	})
	if partialRec.Code != http.StatusOK || strings.Contains(partialRec.Body.String(), `"isError":true`) {
		t.Fatalf("expected partial finish_turn to succeed, got %s", partialRec.Body.String())
	}
	partialLog := mgr.Status().RecentCalls[0]
	if partialLog.Kind != "finish" || partialLog.Status != "done" || !partialLog.Success {
		t.Fatalf("expected partial status mapping Status=done Success=true, got %+v", partialLog)
	}

	failedRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 203, "method": "tools/call",
		"params": map[string]any{
			"name":      "finish_turn",
			"arguments": map[string]any{"summary": "Build failed due to missing dependency", "status": "failed"},
		},
	})
	if failedRec.Code != http.StatusOK || strings.Contains(failedRec.Body.String(), `"isError":true`) {
		t.Fatalf("expected failed finish_turn report to record cleanly, got %s", failedRec.Body.String())
	}
	failedLog := mgr.Status().RecentCalls[0]
	if failedLog.Kind != "finish" || failedLog.Status != "done" || failedLog.Success {
		t.Fatalf("expected failed status mapping Status=done Success=false, got %+v", failedLog)
	}

	// Long multi-byte summary is capped safely at maxFinishSummaryChars (8000 runes)
	longSummary := strings.Repeat("ก", 8500)
	capRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 204, "method": "tools/call",
		"params": map[string]any{
			"name":      "finish_turn",
			"arguments": map[string]any{"summary": longSummary},
		},
	})
	if capRec.Code != http.StatusOK || strings.Contains(capRec.Body.String(), `"isError":true`) {
		t.Fatalf("expected long summary finish_turn to succeed, got %s", capRec.Body.String())
	}
	capLog := mgr.Status().RecentCalls[0]
	if !utf8.ValidString(capLog.Output) || len([]rune(capLog.Output)) > maxFinishSummaryChars {
		t.Fatalf("expected capped valid UTF-8 Output <= %d runes, got %d runes", maxFinishSummaryChars, len([]rune(capLog.Output)))
	}
	if !strings.Contains(capLog.Output, "... (truncated)") {
		t.Fatalf("expected truncation marker in long Output")
	}
	if !utf8.ValidString(capLog.Summary) || len([]rune(capLog.Summary)) > 123 {
		t.Fatalf("expected capped short Summary, got %d runes", len([]rune(capLog.Summary)))
	}

	// Missing summary returns validation error and does not record kind=finish
	emptyRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 205, "method": "tools/call",
		"params": map[string]any{
			"name":      "finish_turn",
			"arguments": map[string]any{"summary": "   "},
		},
	})
	if !strings.Contains(emptyRec.Body.String(), `"isError":true`) {
		t.Fatalf("expected validation error for empty summary, got %s", emptyRec.Body.String())
	}
	errLog := mgr.Status().RecentCalls[0]
	if errLog.Kind == "finish" || errLog.Status != "error" || errLog.Success {
		t.Fatalf("expected validation failure not to close turn as kind=finish, got %+v", errLog)
	}

	// Workspace file was untouched
	helloRaw, err := os.ReadFile(filepath.Join(ws, "src", "hello.go"))
	if err != nil || !strings.Contains(string(helloRaw), `return "world"`) {
		t.Fatalf("expected workspace to remain untouched, got %q (err=%v)", string(helloRaw), err)
	}
}

func postMCPWithHeaders(t *testing.T, handler http.Handler, path, token string, headers map[string]string, body any) *httptest.ResponseRecorder {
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
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec
}

func TestMCPClientInfoAssociationSanitizationAndPersistence(t *testing.T) {
	mgr, _, _, tok := setupTestManager(t, true)
	h := mgr.Handler()

	// 1. Initialize with Gemini CLI clientInfo, then call finish_turn with Mcp-Session-Id
	initRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 300, "method": "initialize",
		"params": map[string]any{
			"protocolVersion": "2025-03-26",
			"clientInfo": map[string]any{
				"name":    "Gemini CLI",
				"version": "1.2.3",
			},
		},
	})
	if initRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on initialize, got %d: %s", initRec.Code, initRec.Body.String())
	}
	geminiSID := initRec.Header().Get("Mcp-Session-Id")
	if geminiSID == "" {
		t.Fatal("expected Mcp-Session-Id on initialize")
	}

	readRec := postMCPWithHeaders(t, h, "/mcp/builder", tok, map[string]string{"Mcp-Session-Id": geminiSID}, map[string]any{
		"jsonrpc": "2.0", "id": 301, "method": "tools/call",
		"params": map[string]any{
			"name":      "read_file",
			"arguments": map[string]any{"path": "src/hello.go"},
		},
	})
	if readRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on read_file, got %d", readRec.Code)
	}

	finishRec := postMCPWithHeaders(t, h, "/mcp/builder", tok, map[string]string{"Mcp-Session-Id": geminiSID}, map[string]any{
		"jsonrpc": "2.0", "id": 302, "method": "tools/call",
		"params": map[string]any{
			"name":      "finish_turn",
			"arguments": map[string]any{"summary": "Completed check via Gemini CLI"},
		},
	})
	if finishRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on finish_turn, got %d", finishRec.Code)
	}

	recent := mgr.Status().RecentCalls
	if len(recent) < 2 {
		t.Fatalf("expected at least 2 calls, got %d", len(recent))
	}
	if recent[0].Tool != "finish_turn" || recent[0].ClientName != "Gemini CLI" || recent[0].ClientVersion != "1.2.3" {
		t.Fatalf("expected finish_turn client_name='Gemini CLI' version='1.2.3', got %+v", recent[0])
	}
	if recent[1].Tool != "read_file" || recent[1].ClientName != "Gemini CLI" {
		t.Fatalf("expected read_file client_name='Gemini CLI', got %+v", recent[1])
	}

	// 2. Calling without Mcp-Session-Id falls back to caller connection key
	noHeaderRec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 303, "method": "tools/call",
		"params": map[string]any{
			"name":      "finish_turn",
			"arguments": map[string]any{"summary": "Fallback without session header"},
		},
	})
	if noHeaderRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on fallback finish_turn, got %d", noHeaderRec.Code)
	}
	if got := mgr.Status().RecentCalls[0].ClientName; got != "Gemini CLI" {
		t.Fatalf("expected fallback client_name='Gemini CLI', got %q", got)
	}

	// 3. Second concurrent session with a different clientInfo stays isolated via Mcp-Session-Id
	initClaude := postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 304, "method": "initialize",
		"params": map[string]any{
			"protocolVersion": "2025-03-26",
			"clientInfo":      map[string]any{"name": "claude-code"},
		},
	})
	claudeSID := initClaude.Header().Get("Mcp-Session-Id")
	if claudeSID == "" || claudeSID == geminiSID {
		t.Fatalf("expected distinct Mcp-Session-Id for second client, got %q", claudeSID)
	}

	postMCPWithHeaders(t, h, "/mcp/builder", tok, map[string]string{"Mcp-Session-Id": claudeSID}, map[string]any{
		"jsonrpc": "2.0", "id": 305, "method": "tools/call",
		"params": map[string]any{
			"name":      "finish_turn",
			"arguments": map[string]any{"summary": "Claude session summary"},
		},
	})
	if got := mgr.Status().RecentCalls[0].ClientName; got != "claude-code" {
		t.Fatalf("expected claude session client_name='claude-code', got %q", got)
	}

	// Session 1 still resolves Gemini CLI when sending its own Mcp-Session-Id
	postMCPWithHeaders(t, h, "/mcp/builder", tok, map[string]string{"Mcp-Session-Id": geminiSID}, map[string]any{
		"jsonrpc": "2.0", "id": 306, "method": "tools/call",
		"params": map[string]any{
			"name":      "finish_turn",
			"arguments": map[string]any{"summary": "Gemini session still preserved"},
		},
	})
	if got := mgr.Status().RecentCalls[0].ClientName; got != "Gemini CLI" {
		t.Fatalf("expected first session to retain 'Gemini CLI', got %q", got)
	}

	// 4. Persisted history preserves client_name across Manager reload
	reloaded := NewManager(mgr.configPath)
	reloadedCalls := reloaded.Status().RecentCalls
	if len(reloadedCalls) == 0 || reloadedCalls[0].ClientName != "Gemini CLI" {
		t.Fatalf("expected persisted client_name='Gemini CLI' after reload, got %+v", reloadedCalls)
	}

	// 5. No clientInfo -> client_name is empty and omitted from JSON
	mgrNoInfo, _, _, tokNoInfo := setupTestManager(t, false)
	hNoInfo := mgrNoInfo.Handler()
	initEmpty := postMCP(t, hNoInfo, "/mcp/builder", tokNoInfo, map[string]any{
		"jsonrpc": "2.0", "id": 400, "method": "initialize",
		"params": map[string]any{"protocolVersion": "2025-03-26"},
	})
	emptySID := initEmpty.Header().Get("Mcp-Session-Id")
	postMCPWithHeaders(t, hNoInfo, "/mcp/builder", tokNoInfo, map[string]string{"Mcp-Session-Id": emptySID}, map[string]any{
		"jsonrpc": "2.0", "id": 401, "method": "tools/call",
		"params": map[string]any{
			"name":      "finish_turn",
			"arguments": map[string]any{"summary": "Anonymous client report"},
		},
	})
	noInfoCall := mgrNoInfo.Status().RecentCalls[0]
	if noInfoCall.ClientName != "" {
		t.Fatalf("expected empty client_name when clientInfo omitted, got %q", noInfoCall.ClientName)
	}
	encodedNoInfo, err := json.Marshal(noInfoCall)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encodedNoInfo), `"client_name"`) {
		t.Fatalf("expected empty client_name to be omitted from JSON, got %s", string(encodedNoInfo))
	}

	// 6. Very long clientInfo.name and control characters are sanitized (trimmed, printable only, max 64 runes)
	dirtyName := "  \x00\x1bMy\tDirty\nClient_" + strings.Repeat("ก", 80) + "  "
	initDirty := postMCP(t, hNoInfo, "/mcp/builder", tokNoInfo, map[string]any{
		"jsonrpc": "2.0", "id": 402, "method": "initialize",
		"params": map[string]any{
			"protocolVersion": "2025-03-26",
			"clientInfo":      map[string]any{"name": dirtyName},
		},
	})
	dirtySID := initDirty.Header().Get("Mcp-Session-Id")
	postMCPWithHeaders(t, hNoInfo, "/mcp/builder", tokNoInfo, map[string]string{"Mcp-Session-Id": dirtySID}, map[string]any{
		"jsonrpc": "2.0", "id": 403, "method": "tools/call",
		"params": map[string]any{
			"name":      "finish_turn",
			"arguments": map[string]any{"summary": "Sanitized client name check"},
		},
	})
	sanitized := mgrNoInfo.Status().RecentCalls[0].ClientName
	if sanitized == "" {
		t.Fatal("expected sanitized non-empty client_name")
	}
	if !utf8.ValidString(sanitized) {
		t.Fatalf("expected valid UTF-8 sanitized client_name, got %q", sanitized)
	}
	if runeCount := len([]rune(sanitized)); runeCount != 64 {
		t.Fatalf("expected sanitized client_name capped at 64 runes, got %d (%q)", runeCount, sanitized)
	}
	if strings.ContainsAny(sanitized, "\x00\x1b\t\n\r") {
		t.Fatalf("expected control chars stripped from client_name, got %q", sanitized)
	}
	if strings.HasPrefix(sanitized, " ") || strings.HasSuffix(sanitized, " ") {
		t.Fatalf("expected client_name trimmed, got %q", sanitized)
	}

	// 7. Control/whitespace-only clientInfo.name sanitizes to empty
	initBlank := postMCP(t, hNoInfo, "/mcp/builder", tokNoInfo, map[string]any{
		"jsonrpc": "2.0", "id": 404, "method": "initialize",
		"params": map[string]any{
			"protocolVersion": "2025-03-26",
			"clientInfo":      map[string]any{"name": " \n\t\x00\x7f "},
		},
	})
	blankSID := initBlank.Header().Get("Mcp-Session-Id")
	postMCPWithHeaders(t, hNoInfo, "/mcp/builder", tokNoInfo, map[string]string{"Mcp-Session-Id": blankSID}, map[string]any{
		"jsonrpc": "2.0", "id": 405, "method": "tools/call",
		"params": map[string]any{
			"name":      "finish_turn",
			"arguments": map[string]any{"summary": "Blank client name check"},
		},
	})
	if got := mgrNoInfo.Status().RecentCalls[0].ClientName; got != "" {
		t.Fatalf("expected empty client_name for control/whitespace-only input, got %q", got)
	}
}

func TestMCPDelegatedCallsStayInCallerThreadAndParticipants(t *testing.T) {
	mgr, _, ws, tok := setupTestManager(t, true)
	agentsPath := os.Getenv("APW_GLOBAL_AGENTS_PATH")
	if err := os.WriteFile(agentsPath, []byte(`{"agents":[
		{"id":"builder","name":"Core Builder","role":"Go Engineer","system_prompt":"Write clean Go."},
		{"id":"ui","name":"UI","role":"Frontend Designer","system_prompt":"Polish UI components."},
		{"id":"auditor","name":"Quality Auditor","role":"Reviewer","system_prompt":"Verify diffs and tests."}
	]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	h := mgr.Handler()

	// 1. Handoff call from /mcp/ceo before any CEO thread exists creates CEO's thread and lands there
	handoffRec := postMCP(t, h, "/mcp/ceo", tok, map[string]any{
		"jsonrpc": "2.0", "id": 500, "method": "tools/call",
		"params": map[string]any{
			"name": "delegate_as_agent",
			"arguments": map[string]any{
				"agent_id": "ui",
				"task":     "Improve sidebar spacing",
			},
		},
	})
	if handoffRec.Code != http.StatusOK || strings.Contains(handoffRec.Body.String(), `"isError":true`) {
		t.Fatalf("expected handoff to succeed, got %d: %s", handoffRec.Code, handoffRec.Body.String())
	}

	snap1 := mgr.Status()
	ceoThreadID := snap1.CurrentThreads["ceo"]
	if ceoThreadID == "" {
		t.Fatalf("expected CEO current thread to be created, got %+v", snap1.CurrentThreads)
	}
	if snap1.CurrentThreads["ui"] != "" {
		t.Fatalf("expected delegated handoff not to create a thread for ui, got %+v", snap1.CurrentThreads)
	}
	handoffCall := snap1.RecentCalls[0]
	if handoffCall.ThreadID != ceoThreadID || handoffCall.AgentID != "ui" || handoffCall.DelegatedBy != "ceo" || handoffCall.DelegatedByName != "CEO Orchestrator" {
		t.Fatalf("unexpected handoff CallLog: %+v (ceoThreadID=%s)", handoffCall, ceoThreadID)
	}

	// 2. Inner list_team_agents path and inner patch_file path also stay in CEO's thread
	listInnerRec := postMCP(t, h, "/mcp/ceo", tok, map[string]any{
		"jsonrpc": "2.0", "id": 501, "method": "tools/call",
		"params": map[string]any{
			"name": "delegate_as_agent",
			"arguments": map[string]any{
				"agent_id": "ui",
				"task":     "Check team roster",
				"tool":     "list_team_agents",
			},
		},
	})
	if listInnerRec.Code != http.StatusOK || strings.Contains(listInnerRec.Body.String(), `"isError":true`) {
		t.Fatalf("expected delegated list_team_agents to succeed, got %s", listInnerRec.Body.String())
	}
	listInnerCall := mgr.Status().RecentCalls[0]
	if listInnerCall.ThreadID != ceoThreadID || listInnerCall.AgentID != "ui" || listInnerCall.DelegatedBy != "ceo" || listInnerCall.DelegatedByName != "CEO Orchestrator" {
		t.Fatalf("unexpected delegated list_team_agents CallLog: %+v", listInnerCall)
	}

	patchInnerRec := postMCP(t, h, "/mcp/ceo", tok, map[string]any{
		"jsonrpc": "2.0", "id": 502, "method": "tools/call",
		"params": map[string]any{
			"name": "delegate_as_agent",
			"arguments": map[string]any{
				"agent_id": "ui",
				"task":     "Patch hello greeting",
				"tool":     "patch_file",
				"arguments": map[string]any{
					"path":    "src/hello.go",
					"search":  `return "world"`,
					"replace": `return "team-room"`,
				},
			},
		},
	})
	if patchInnerRec.Code != http.StatusOK || strings.Contains(patchInnerRec.Body.String(), `"isError":true`) {
		t.Fatalf("expected delegated patch_file to succeed, got %s", patchInnerRec.Body.String())
	}
	patchCall := mgr.Status().RecentCalls[0]
	if patchCall.ThreadID != ceoThreadID || patchCall.AgentID != "ui" || patchCall.DelegatedBy != "ceo" || patchCall.DelegatedByName != "CEO Orchestrator" || patchCall.Tool != "patch_file" {
		t.Fatalf("unexpected delegated patch_file CallLog: %+v", patchCall)
	}
	if _, err := os.ReadFile(filepath.Join(ws, "src", "hello.go")); err != nil {
		t.Fatal(err)
	}

	// 3. Live delegated call started via beginCallWithDelegation lands in caller thread while running
	uiAg := config.AgentProfile{ID: "ui", Name: "UI"}
	liveID := mgr.beginCallWithDelegation(uiAg, "run_command", []byte(`{"command":"npm test"}`), mcpClientInfo{Name: "Gemini CLI"}, ceoThreadID, "ceo", "CEO Orchestrator")
	liveSnap := mgr.Status()
	if liveSnap.RecentCalls[0].ID != liveID || liveSnap.RecentCalls[0].Status != "running" || liveSnap.RecentCalls[0].ThreadID != ceoThreadID || liveSnap.RecentCalls[0].DelegatedBy != "ceo" {
		t.Fatalf("expected running delegated call in caller thread, got %+v", liveSnap.RecentCalls[0])
	}
	mgr.finishCall(liveID, CallLog{
		AgentID:   "ui",
		AgentName: "UI",
		Tool:      "run_command",
		Success:   true,
		Output:    "ok",
	})
	finishedLive := mgr.Status().RecentCalls[0]
	if finishedLive.ThreadID != ceoThreadID || finishedLive.DelegatedBy != "ceo" || finishedLive.DelegatedByName != "CEO Orchestrator" {
		t.Fatalf("expected finishCall to preserve caller thread and delegated_by, got %+v", finishedLive)
	}

	// 4. Delegate to second teammate (auditor) and finish_turn as CEO
	auditRec := postMCP(t, h, "/mcp/ceo", tok, map[string]any{
		"jsonrpc": "2.0", "id": 503, "method": "tools/call",
		"params": map[string]any{
			"name": "delegate_as_agent",
			"arguments": map[string]any{
				"agent_id":  "auditor",
				"task":      "Verify hello.go",
				"tool":      "read_file",
				"arguments": map[string]any{"path": "src/hello.go"},
			},
		},
	})
	if auditRec.Code != http.StatusOK || strings.Contains(auditRec.Body.String(), `"isError":true`) {
		t.Fatalf("expected delegated auditor read_file to succeed, got %s", auditRec.Body.String())
	}
	finishRec := postMCP(t, h, "/mcp/ceo", tok, map[string]any{
		"jsonrpc": "2.0", "id": 504, "method": "tools/call",
		"params": map[string]any{
			"name":      "finish_turn",
			"arguments": map[string]any{"summary": "**What was done**\n- Updated greeting"},
		},
	})
	if finishRec.Code != http.StatusOK {
		t.Fatalf("expected finish_turn to succeed, got %d", finishRec.Code)
	}

	ceoThread, ceoCalls, ok := mgr.GetThread(ceoThreadID)
	if !ok {
		t.Fatal("expected CEO thread in GetThread")
	}
	if len(ceoCalls) != 6 {
		t.Fatalf("expected 6 calls in CEO thread, got %d", len(ceoCalls))
	}
	if !reflect.DeepEqual(ceoThread.Participants, []string{"ceo", "ui", "auditor"}) {
		t.Fatalf("expected unique lead-first participants [ceo ui auditor], got %+v", ceoThread.Participants)
	}

	// 5. Direct (non-delegated) call to /mcp/ui still uses ui's own separate thread without delegated_by
	directRec := postMCP(t, h, "/mcp/ui", tok, map[string]any{
		"jsonrpc": "2.0", "id": 505, "method": "tools/call",
		"params": map[string]any{
			"name":      "read_file",
			"arguments": map[string]any{"path": "src/hello.go"},
		},
	})
	if directRec.Code != http.StatusOK {
		t.Fatalf("expected direct /mcp/ui call to succeed, got %d", directRec.Code)
	}
	snapAfterDirect := mgr.Status()
	uiThreadID := snapAfterDirect.CurrentThreads["ui"]
	if uiThreadID == "" || uiThreadID == ceoThreadID {
		t.Fatalf("expected distinct thread for direct /mcp/ui call, got ui=%q ceo=%q", uiThreadID, ceoThreadID)
	}
	directCall := snapAfterDirect.RecentCalls[0]
	if directCall.ThreadID != uiThreadID || directCall.DelegatedBy != "" || directCall.DelegatedByName != "" {
		t.Fatalf("expected direct call without delegated_by in ui thread, got %+v", directCall)
	}
	encodedDirect, err := json.Marshal(directCall)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encodedDirect), `"delegated_by"`) {
		t.Fatalf("expected empty delegated_by omitted from JSON, got %s", string(encodedDirect))
	}
	uiThread, _, okUI := mgr.GetThread(uiThreadID)
	if !okUI || !reflect.DeepEqual(uiThread.Participants, []string{"ui"}) {
		t.Fatalf("expected direct ui thread participants [ui], got %+v (ok=%v)", uiThread.Participants, okUI)
	}
}

func TestMCPOldHistoryWithoutNewFieldsLoads(t *testing.T) {
	tmp := t.TempDir()
	mcpCfgPath := filepath.Join(tmp, "mcp.json")
	histPath := filepath.Join(tmp, "mcp-history.json")

	// Simulate an older v2 mcp-history.json written before delegated_by / participants existed,
	// alongside a thread that already specifies participants (which must remain untouched).
	oldV2JSON := `{
  "version": 2,
  "calls": [
    {
      "id": "call-3",
      "timestamp": "2026-12-10T10:03:00Z",
      "agent_id": "auditor",
      "agent_name": "Quality Auditor",
      "thread_id": "mcpt_existing_participants",
      "tool": "git_diff",
      "status": "done",
      "success": true,
      "duration_ms": 9
    },
    {
      "id": "call-2",
      "timestamp": "2026-12-10T10:02:00Z",
      "agent_id": "ui",
      "agent_name": "UI",
      "thread_id": "mcpt_old_ceo",
      "tool": "read_file",
      "status": "done",
      "success": true,
      "duration_ms": 12
    },
    {
      "id": "call-1",
      "timestamp": "2026-12-10T10:01:00Z",
      "agent_id": "ceo",
      "agent_name": "CEO Orchestrator",
      "thread_id": "mcpt_old_ceo",
      "tool": "list_team_agents",
      "status": "done",
      "success": true,
      "duration_ms": 5
    }
  ],
  "threads": [
    {
      "id": "mcpt_existing_participants",
      "agent_id": "ceo",
      "agent_name": "CEO Orchestrator",
      "title": "Thread with existing participants",
      "started_at": "2026-12-10T10:03:00Z",
      "last_at": "2026-12-10T10:03:00Z",
      "call_count": 1,
      "participants": ["ceo", "builder"]
    },
    {
      "id": "mcpt_old_ceo",
      "agent_id": "ceo",
      "agent_name": "CEO Orchestrator",
      "title": "Old thread without participants",
      "started_at": "2026-12-10T10:01:00Z",
      "last_at": "2026-12-10T10:02:00Z",
      "call_count": 2
    }
  ],
  "current": {
    "ceo": "mcpt_old_ceo"
  }
}`
	if err := os.WriteFile(histPath, []byte(oldV2JSON), 0o600); err != nil {
		t.Fatal(err)
	}

	mgr := NewManager(mcpCfgPath)
	th, calls, ok := mgr.GetThread("mcpt_old_ceo")
	if !ok {
		t.Fatal("expected old v2 thread without participants field to load")
	}
	if len(calls) != 2 || calls[0].DelegatedBy != "" {
		t.Fatalf("unexpected calls loaded from old v2 history: %+v", calls)
	}
	if !reflect.DeepEqual(th.Participants, []string{"ceo", "ui"}) {
		t.Fatalf("expected derived participants [ceo ui], got %+v", th.Participants)
	}

	existingTh, _, okExisting := mgr.GetThread("mcpt_existing_participants")
	if !okExisting {
		t.Fatal("expected thread with existing participants to load")
	}
	if !reflect.DeepEqual(existingTh.Participants, []string{"ceo", "builder"}) {
		t.Fatalf("expected existing participants [ceo builder] untouched, got %+v", existingTh.Participants)
	}
}

func TestMCPTeamThreadTitleAndPreviewNeverLeakRawToolNames(t *testing.T) {
	mgr, _, _, tok := setupTestManager(t, true)
	agentsPath := os.Getenv("APW_GLOBAL_AGENTS_PATH")
	if err := os.WriteFile(agentsPath, []byte(`{"agents":[
		{"id":"builder","name":"Core Builder","role":"Go Engineer","system_prompt":"Write clean Go."},
		{"id":"ui","name":"UI","role":"Frontend Designer","system_prompt":"Polish UI components."},
		{"id":"auditor","name":"Quality Auditor","role":"Reviewer","system_prompt":"Verify diffs and tests."}
	]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	h := mgr.Handler()

	// 1. Thread starts with list_team_agents: provisional title & preview must be humanized, never raw snake_case.
	rosterRec := postMCP(t, h, "/mcp/ceo", tok, map[string]any{
		"jsonrpc": "2.0", "id": 600, "method": "tools/call",
		"params": map[string]any{
			"name":      "list_team_agents",
			"arguments": map[string]any{},
		},
	})
	if rosterRec.Code != http.StatusOK || strings.Contains(rosterRec.Body.String(), `"isError":true`) {
		t.Fatalf("expected list_team_agents to succeed, got %s", rosterRec.Body.String())
	}

	snap1 := mgr.Status()
	ceoThreadID := snap1.CurrentThreads["ceo"]
	if ceoThreadID == "" {
		t.Fatal("expected ceo thread to be created")
	}
	rosterCall := snap1.RecentCalls[0]
	if isRawSnakeCaseToolName(rosterCall.PromptText) || strings.Contains(rosterCall.PromptText, "list_team_agents") {
		t.Fatalf("expected humanized prompt_text for list_team_agents, got %q", rosterCall.PromptText)
	}
	th1, _, ok := mgr.GetThread(ceoThreadID)
	if !ok {
		t.Fatal("expected ceo thread in GetThread")
	}
	if th1.Title == "" || isRawSnakeCaseToolName(th1.Title) || strings.Contains(th1.Title, "list_team_agents") {
		t.Fatalf("expected non-raw provisional thread title after list_team_agents, got %q", th1.Title)
	}
	if th1.Preview == "" || isRawSnakeCaseToolName(th1.Preview) || strings.Contains(th1.Preview, "list_team_agents") {
		t.Fatalf("expected non-raw provisional thread preview after list_team_agents, got %q", th1.Preview)
	}

	// 2. First handoff upgrades provisional title & preview to the first handoff task.
	handoff1Rec := postMCP(t, h, "/mcp/ceo", tok, map[string]any{
		"jsonrpc": "2.0", "id": 601, "method": "tools/call",
		"params": map[string]any{
			"name": "delegate_as_agent",
			"arguments": map[string]any{
				"agent_id": "ui",
				"task":     "Fix sidebar truncation",
			},
		},
	})
	if handoff1Rec.Code != http.StatusOK || strings.Contains(handoff1Rec.Body.String(), `"isError":true`) {
		t.Fatalf("expected first handoff to succeed, got %s", handoff1Rec.Body.String())
	}
	th2, _, _ := mgr.GetThread(ceoThreadID)
	if th2.Title != "Fix sidebar truncation" {
		t.Fatalf("expected thread title to upgrade to first handoff task, got %q", th2.Title)
	}
	if th2.Preview != "Fix sidebar truncation" {
		t.Fatalf("expected thread preview to match latest handoff, got %q", th2.Preview)
	}

	// 3. Inner read_file delegated call keeps first handoff title and avoids raw tool name in preview.
	readInnerRec := postMCP(t, h, "/mcp/ceo", tok, map[string]any{
		"jsonrpc": "2.0", "id": 602, "method": "tools/call",
		"params": map[string]any{
			"name": "delegate_as_agent",
			"arguments": map[string]any{
				"agent_id":  "ui",
				"task":      "Inspect hello.go",
				"tool":      "read_file",
				"arguments": map[string]any{"path": "src/hello.go"},
			},
		},
	})
	if readInnerRec.Code != http.StatusOK || strings.Contains(readInnerRec.Body.String(), `"isError":true`) {
		t.Fatalf("expected delegated read_file to succeed, got %s", readInnerRec.Body.String())
	}
	th3, _, _ := mgr.GetThread(ceoThreadID)
	if th3.Title != "Fix sidebar truncation" {
		t.Fatalf("expected thread title to stay on first handoff task, got %q", th3.Title)
	}
	if isRawSnakeCaseToolName(th3.Preview) || strings.Contains(th3.Preview, "read_file") {
		t.Fatalf("expected thread preview not to leak raw read_file, got %q", th3.Preview)
	}

	// 4. Second handoff updates preview to latest handoff while preserving first handoff as title.
	handoff2Rec := postMCP(t, h, "/mcp/ceo", tok, map[string]any{
		"jsonrpc": "2.0", "id": 603, "method": "tools/call",
		"params": map[string]any{
			"name": "delegate_as_agent",
			"arguments": map[string]any{
				"agent_id": "auditor",
				"task":     "Verify tests",
			},
		},
	})
	if handoff2Rec.Code != http.StatusOK || strings.Contains(handoff2Rec.Body.String(), `"isError":true`) {
		t.Fatalf("expected second handoff to succeed, got %s", handoff2Rec.Body.String())
	}
	th4, _, _ := mgr.GetThread(ceoThreadID)
	if th4.Title != "Fix sidebar truncation" {
		t.Fatalf("expected second handoff NOT to overwrite first handoff title, got %q", th4.Title)
	}
	if th4.Preview != "Verify tests" {
		t.Fatalf("expected second handoff to update preview, got %q", th4.Preview)
	}

	// 5. Inner search_code keeps title and avoids raw snake_case preview.
	searchRec := postMCP(t, h, "/mcp/ceo", tok, map[string]any{
		"jsonrpc": "2.0", "id": 604, "method": "tools/call",
		"params": map[string]any{
			"name": "delegate_as_agent",
			"arguments": map[string]any{
				"agent_id":  "auditor",
				"task":      "Search Hello symbol",
				"tool":      "search_code",
				"arguments": map[string]any{"query": "Hello"},
			},
		},
	})
	if searchRec.Code != http.StatusOK || strings.Contains(searchRec.Body.String(), `"isError":true`) {
		t.Fatalf("expected delegated search_code to succeed, got %s", searchRec.Body.String())
	}
	th5, _, _ := mgr.GetThread(ceoThreadID)
	if th5.Title != "Fix sidebar truncation" {
		t.Fatalf("expected title preserved after search_code, got %q", th5.Title)
	}
	if isRawSnakeCaseToolName(th5.Preview) || strings.Contains(th5.Preview, "search_code") {
		t.Fatalf("expected preview not to leak raw search_code, got %q", th5.Preview)
	}

	// 6. finish_turn updates preview to the first meaningful bullet line (skipping "**ทำอะไร**" heading).
	finishRec := postMCP(t, h, "/mcp/ceo", tok, map[string]any{
		"jsonrpc": "2.0", "id": 605, "method": "tools/call",
		"params": map[string]any{
			"name": "finish_turn",
			"arguments": map[string]any{
				"summary": "**ทำอะไร**\n- ปรับป้ายทีมในแถบข้าง\n\n**ตรวจแล้ว**\n- ผ่าน",
			},
		},
	})
	if finishRec.Code != http.StatusOK || strings.Contains(finishRec.Body.String(), `"isError":true`) {
		t.Fatalf("expected finish_turn to succeed, got %s", finishRec.Body.String())
	}
	th6, _, _ := mgr.GetThread(ceoThreadID)
	if th6.Title != "Fix sidebar truncation" {
		t.Fatalf("expected finish_turn not to overwrite thread title, got %q", th6.Title)
	}
	if th6.Preview != "ปรับป้ายทีมในแถบข้าง" {
		t.Fatalf("expected finish_turn preview to skip heading and strip markdown, got %q", th6.Preview)
	}

	// 7. Loading legacy v2 history with raw tool name titles sanitizes Title and backfills Preview.
	tmpHist := t.TempDir()
	mcpCfgPath := filepath.Join(tmpHist, "mcp.json")
	histPath := filepath.Join(tmpHist, "mcp-history.json")
	legacyRawV2 := `{
  "version": 2,
  "calls": [
    {
      "id": "c-finish",
      "timestamp": "2026-12-14T09:04:00Z",
      "agent_id": "ceo",
      "agent_name": "CEO Orchestrator",
      "thread_id": "mcpt_raw_team",
      "tool": "finish_turn",
      "status": "done",
      "success": true,
      "summary": "**What was done**\n- Polished team chip"
    },
    {
      "id": "c-handoff",
      "timestamp": "2026-12-14T09:02:00Z",
      "agent_id": "ui",
      "agent_name": "UI",
      "delegated_by": "ceo",
      "delegated_by_name": "CEO Orchestrator",
      "thread_id": "mcpt_raw_team",
      "tool": "delegate_as_agent",
      "status": "done",
      "success": true,
      "args_preview": "{\"agent_id\":\"ui\",\"task\":\"Update sidebar\"}"
    },
    {
      "id": "c-roster",
      "timestamp": "2026-12-14T09:01:00Z",
      "agent_id": "ceo",
      "agent_name": "CEO Orchestrator",
      "thread_id": "mcpt_raw_team",
      "tool": "list_team_agents",
      "prompt_text": "list_team_agents",
      "status": "done",
      "success": true
    },
    {
      "id": "c-solo-roster",
      "timestamp": "2026-12-14T08:01:00Z",
      "agent_id": "ceo",
      "agent_name": "CEO Orchestrator",
      "thread_id": "mcpt_raw_solo",
      "tool": "list_team_agents",
      "prompt_text": "list_team_agents",
      "status": "done",
      "success": true
    }
  ],
  "threads": [
    {
      "id": "mcpt_raw_team",
      "agent_id": "ceo",
      "agent_name": "CEO Orchestrator",
      "title": "list_team_agents",
      "started_at": "2026-12-14T09:01:00Z",
      "last_at": "2026-12-14T09:04:00Z",
      "call_count": 3
    },
    {
      "id": "mcpt_raw_solo",
      "agent_id": "ceo",
      "agent_name": "CEO Orchestrator",
      "title": "list_team_agents",
      "started_at": "2026-12-14T08:01:00Z",
      "last_at": "2026-12-14T08:01:00Z",
      "call_count": 1
    }
  ]
}`
	if err := os.WriteFile(histPath, []byte(legacyRawV2), 0o644); err != nil {
		t.Fatal(err)
	}
	reloaded := NewManager(mcpCfgPath)
	teamTh, _, okTeam := reloaded.GetThread("mcpt_raw_team")
	if !okTeam {
		t.Fatal("expected mcpt_raw_team to load")
	}
	if teamTh.Title != "Update sidebar" {
		t.Fatalf("expected sanitized thread title 'Update sidebar', got %q", teamTh.Title)
	}
	if teamTh.Preview != "Polished team chip" {
		t.Fatalf("expected derived thread preview 'Polished team chip', got %q", teamTh.Preview)
	}
	soloTh, _, okSolo := reloaded.GetThread("mcpt_raw_solo")
	if !okSolo {
		t.Fatal("expected mcpt_raw_solo to load")
	}
	if isRawSnakeCaseToolName(soloTh.Title) || strings.Contains(soloTh.Title, "list_team_agents") {
		t.Fatalf("expected sanitized solo thread title without raw list_team_agents, got %q", soloTh.Title)
	}
	if isRawSnakeCaseToolName(soloTh.Preview) || strings.Contains(soloTh.Preview, "list_team_agents") {
		t.Fatalf("expected sanitized solo thread preview without raw list_team_agents, got %q", soloTh.Preview)
	}
}

func TestMCPFinishTurnDescriptionMentionsStructuredSections(t *testing.T) {
	mgr, _, _, tok := setupTestManager(t, false)
	h := mgr.Handler()

	rec := postMCP(t, h, "/mcp/ceo", tok, map[string]any{
		"jsonrpc": "2.0", "id": 600, "method": "tools/list",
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
	var ft *ToolDefinition
	for i := range listed.Result.Tools {
		if listed.Result.Tools[i].Name == "finish_turn" {
			ft = &listed.Result.Tools[i]
			break
		}
	}
	if ft == nil {
		t.Fatal("expected finish_turn tool definition")
	}

	for _, needle := range []string{"What was done", "ทำอะไร", "Verified", "ตรวจแล้ว", "Remaining", "ยังเหลือ"} {
		if !strings.Contains(ft.Description, needle) {
			t.Fatalf("expected finish_turn Description to mention %q, got %q", needle, ft.Description)
		}
	}

	props, _ := ft.InputSchema["properties"].(map[string]any)
	summaryProp, _ := props["summary"].(map[string]any)
	summaryDesc, _ := summaryProp["description"].(string)
	for _, needle := range []string{"What was done", "ทำอะไร", "Verified", "ตรวจแล้ว", "Remaining", "ยังเหลือ", "not verified", "none"} {
		if !strings.Contains(summaryDesc, needle) {
			t.Fatalf("expected finish_turn summary description to mention %q, got %q", needle, summaryDesc)
		}
	}
}

func TestMCPDeleteThreadRemovesPersistsAndGuardsRunningAndUnknown(t *testing.T) {
	mgr, _, _, tok := setupTestManager(t, false)
	h := mgr.Handler()

	// 1. Unknown and blank thread IDs return ErrThreadNotFound
	for _, missingID := range []string{"", "   ", "mcpt_unknown"} {
		if err := mgr.DeleteThread(missingID); !errors.Is(err, ErrThreadNotFound) {
			t.Fatalf("expected ErrThreadNotFound for %q, got %v", missingID, err)
		}
	}

	// Seed an unrelated thread for ceo that must remain intact
	postMCP(t, h, "/mcp/ceo", tok, map[string]any{
		"jsonrpc": "2.0", "id": 700, "method": "tools/call",
		"params": map[string]any{"name": "list_team_agents", "arguments": map[string]any{}},
	})
	ceoThreadID := mgr.Status().CurrentThreads["ceo"]
	if ceoThreadID == "" {
		t.Fatal("expected ceo current thread")
	}

	// Seed builder thread with one completed call and one running call
	postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 701, "method": "tools/call",
		"params": map[string]any{"name": "list_files", "arguments": map[string]any{}},
	})
	builderThreadID := mgr.Status().CurrentThreads["builder"]
	if builderThreadID == "" || builderThreadID == ceoThreadID {
		t.Fatalf("expected distinct builder thread, got %q", builderThreadID)
	}

	runningCallID := mgr.beginCall(config.AgentProfile{ID: "builder", Name: "Core Builder"}, "run_command", []byte(`{"command":"go test ./..."}`))

	// 2. Running thread is refused with ErrThreadRunning and leaves state unchanged
	if err := mgr.DeleteThread(builderThreadID); !errors.Is(err, ErrThreadRunning) {
		t.Fatalf("expected ErrThreadRunning while call running, got %v", err)
	}
	if _, callsWhileRunning, ok := mgr.GetThread(builderThreadID); !ok || len(callsWhileRunning) != 2 {
		t.Fatalf("expected builder thread and 2 calls preserved after refused delete, ok=%v len=%d", ok, len(callsWhileRunning))
	}

	// Finish the running call so the thread can be deleted
	mgr.finishCall(runningCallID, CallLog{
		AgentID:    "builder",
		AgentName:  "Core Builder",
		Tool:       "run_command",
		Success:    true,
		DurationMs: 15,
		Output:     "ok",
	})

	ch, unsub := mgr.Subscribe()
	defer unsub()

	// 3. Delete succeeds, removes thread + calls + currentThread pointer, notifies subscribers, and persists
	if err := mgr.DeleteThread(builderThreadID); err != nil {
		t.Fatalf("DeleteThread(%q) failed: %v", builderThreadID, err)
	}
	select {
	case <-ch:
	default:
		t.Fatal("expected DeleteThread to notify subscribers")
	}

	if _, _, ok := mgr.GetThread(builderThreadID); ok {
		t.Fatalf("expected deleted thread %q to be absent from GetThread", builderThreadID)
	}
	snap := mgr.Status()
	if snap.CurrentThreads["builder"] != "" {
		t.Fatalf("expected current_threads[builder] cleared, got %q", snap.CurrentThreads["builder"])
	}
	for _, th := range snap.Threads {
		if th.ID == builderThreadID {
			t.Fatalf("deleted thread %q still present in Status().Threads", builderThreadID)
		}
	}
	for _, c := range snap.RecentCalls {
		if c.ThreadID == builderThreadID {
			t.Fatalf("call %q for deleted thread %q still present in Status().RecentCalls", c.ID, builderThreadID)
		}
	}
	// Unrelated ceo thread and calls remain intact
	if snap.CurrentThreads["ceo"] != ceoThreadID {
		t.Fatalf("expected ceo current thread %q intact, got %q", ceoThreadID, snap.CurrentThreads["ceo"])
	}

	// 4. Persisted history stays deleted across Manager reload
	reloaded := NewManager(mgr.configPath)
	reloadedSnap := reloaded.Status()
	if _, _, ok := reloaded.GetThread(builderThreadID); ok {
		t.Fatalf("expected deleted thread %q to stay absent after reload", builderThreadID)
	}
	if reloadedSnap.CurrentThreads["builder"] != "" {
		t.Fatalf("expected current_threads[builder] cleared after reload, got %q", reloadedSnap.CurrentThreads["builder"])
	}
	for _, c := range reloadedSnap.RecentCalls {
		if c.ThreadID == builderThreadID {
			t.Fatalf("deleted thread call %q returned after reload", c.ID)
		}
	}
	if _, ceoCalls, ok := reloaded.GetThread(ceoThreadID); !ok || len(ceoCalls) != 1 {
		t.Fatalf("expected ceo thread preserved after reload, ok=%v calls=%d", ok, len(ceoCalls))
	}

	// 5. Next call from builder starts a fresh thread ID
	postMCP(t, h, "/mcp/builder", tok, map[string]any{
		"jsonrpc": "2.0", "id": 702, "method": "tools/call",
		"params": map[string]any{"name": "list_files", "arguments": map[string]any{}},
	})
	nextBuilderThreadID := mgr.Status().CurrentThreads["builder"]
	if nextBuilderThreadID == "" || nextBuilderThreadID == builderThreadID {
		t.Fatalf("expected new builder thread ID after delete, got %q (old=%q)", nextBuilderThreadID, builderThreadID)
	}
}

func TestMCPWorkspaceIsolationSwitchingAndPersistence(t *testing.T) {
	tmp := t.TempDir()
	wsA := filepath.Join(tmp, "project-alpha")
	wsB := filepath.Join(tmp, "project-beta")
	for _, ws := range []string{wsA, wsB} {
		if err := os.MkdirAll(filepath.Join(ws, "src"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(ws, "src", "main.go"), []byte("package src\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	cfgAPath := filepath.Join(wsA, "apw.json")
	cfgAJSON := `{"workspace": ` + strconv.Quote(wsA) + `, "providers": {"m": {"type": "mock", "model": "APW Engine"}}, "roles": {"architect": "m", "reflex": "m"}}`
	if err := os.WriteFile(cfgAPath, []byte(cfgAJSON), 0o644); err != nil {
		t.Fatal(err)
	}

	agentsPath := filepath.Join(tmp, "agents.json")
	t.Setenv("APW_GLOBAL_AGENTS_PATH", agentsPath)
	if err := os.WriteFile(agentsPath, []byte(`{"agents":[{"id":"builder","name":"Core Builder","role":"Go Engineer"}]}`), 0o644); err != nil {
		t.Fatal(err)
	}

	mcpCfgPath := filepath.Join(tmp, "mcp.json")
	mgr := NewManager(mcpCfgPath)
	defer mgr.Stop()
	h := mgr.Handler()
	tok := mgr.Status().Token

	callBuilder := func(id int, path string) {
		t.Helper()
		rec := postMCP(t, h, "/mcp/builder", tok, map[string]any{
			"jsonrpc": "2.0", "id": id, "method": "tools/call",
			"params": map[string]any{"name": "read_file", "arguments": map[string]any{"path": path}},
		})
		if rec.Code != http.StatusOK || strings.Contains(rec.Body.String(), `"isError":true`) {
			t.Fatalf("unexpected MCP call result (%d): %s", rec.Code, rec.Body.String())
		}
	}

	// 1. Calls under workspace A create a thread and call tagged with A
	mgr.SetTarget(Target{Workspace: wsA})
	callBuilder(1, "src/main.go")

	snapA := mgr.Status()
	threadA := snapA.CurrentThreads["builder"]
	if threadA == "" {
		t.Fatalf("expected current_threads[builder] under workspace A, got %+v", snapA.CurrentThreads)
	}
	if len(snapA.Threads) != 1 || !sameWorkspace(snapA.Threads[0].Workspace, wsA) {
		t.Fatalf("expected 1 thread tagged with A, got %+v", snapA.Threads)
	}
	if len(snapA.RecentCalls) != 1 || !sameWorkspace(snapA.RecentCalls[0].Workspace, wsA) {
		t.Fatalf("expected 1 call tagged with A, got %+v", snapA.RecentCalls)
	}
	if snapA.Traffic.TotalCalls != 1 {
		t.Fatalf("expected Traffic.TotalCalls=1 under A, got %d", snapA.Traffic.TotalCalls)
	}

	// 2. Switching to workspace B hides A's threads/calls/metrics and GetThread(threadA) returns not found
	mgr.SetTarget(Target{Workspace: wsB})
	snapBEmpty := mgr.Status()
	if len(snapBEmpty.Threads) != 0 || len(snapBEmpty.RecentCalls) != 0 || len(snapBEmpty.CurrentThreads) != 0 || snapBEmpty.Traffic.TotalCalls != 0 {
		t.Fatalf("expected empty threads/calls/current/traffic under B before any calls, got %+v", snapBEmpty)
	}
	if _, _, ok := mgr.GetThread(threadA); ok {
		t.Fatalf("expected GetThread(%q) under B to return not found", threadA)
	}

	// 3. Call for the same agent under B creates a NEW thread tagged B
	callBuilder(2, "src/main.go")
	callBuilder(3, "src/main.go")

	snapB := mgr.Status()
	threadB := snapB.CurrentThreads["builder"]
	if threadB == "" || threadB == threadA {
		t.Fatalf("expected new distinct current_threads[builder] under B, got %q (A=%q)", threadB, threadA)
	}
	if len(snapB.CurrentThreads) != 1 {
		t.Fatalf("expected only B's current thread entries, got %+v", snapB.CurrentThreads)
	}
	if len(snapB.Threads) != 1 || snapB.Threads[0].ID != threadB || !sameWorkspace(snapB.Threads[0].Workspace, wsB) || snapB.Threads[0].CallCount != 2 {
		t.Fatalf("expected only B's thread with CallCount=2, got %+v", snapB.Threads)
	}
	if len(snapB.RecentCalls) != 2 {
		t.Fatalf("expected 2 recent calls under B, got %d", len(snapB.RecentCalls))
	}
	for _, c := range snapB.RecentCalls {
		if c.ThreadID != threadB || !sameWorkspace(c.Workspace, wsB) {
			t.Fatalf("unexpected call under B: %+v", c)
		}
	}
	if snapB.Traffic.TotalCalls != 2 {
		t.Fatalf("expected Traffic.TotalCalls=2 under B, got %d", snapB.Traffic.TotalCalls)
	}
	if _, _, ok := mgr.GetThread(threadA); ok {
		t.Fatalf("expected GetThread(%q) under B to remain not found", threadA)
	}
	if gotB, gotBCalls, ok := mgr.GetThread(threadB); !ok || gotB.ID != threadB || len(gotBCalls) != 2 {
		t.Fatalf("expected GetThread(%q) under B to succeed with 2 calls, ok=%v got=%+v len=%d", threadB, ok, gotB, len(gotBCalls))
	}

	// 4. Switching back to A (including via ConfigPath fallback) restores A's view and CurrentThreads[builder]
	mgr.SetTarget(Target{ConfigPath: cfgAPath})
	snapBackA := mgr.Status()
	if snapBackA.CurrentThreads["builder"] != threadA {
		t.Fatalf("expected current_threads[builder] to point back to A's thread %q, got %+v", threadA, snapBackA.CurrentThreads)
	}
	if len(snapBackA.Threads) != 1 || snapBackA.Threads[0].ID != threadA {
		t.Fatalf("expected only A's thread %q after switching back, got %+v", threadA, snapBackA.Threads)
	}
	if len(snapBackA.RecentCalls) != 1 || snapBackA.RecentCalls[0].ThreadID != threadA || snapBackA.Traffic.TotalCalls != 1 {
		t.Fatalf("expected only A's call and traffic=1, got calls=%+v traffic=%+v", snapBackA.RecentCalls, snapBackA.Traffic)
	}
	if _, _, ok := mgr.GetThread(threadB); ok {
		t.Fatalf("expected GetThread(%q) under A to return not found", threadB)
	}
	// Follow-up call under A continues in threadA
	callBuilder(4, "src/main.go")
	if gotA, gotACalls, ok := mgr.GetThread(threadA); !ok || gotA.CallCount != 2 || len(gotACalls) != 2 {
		t.Fatalf("expected follow-up call under A to reuse %q, ok=%v th=%+v calls=%d", threadA, ok, gotA, len(gotACalls))
	}

	// 5. NewThread in B only changes B's current thread and persists cleanly across reload
	mgr.SetTarget(Target{Workspace: wsB})
	threadB2, err := mgr.NewThread("builder")
	if err != nil {
		t.Fatal(err)
	}
	if !sameWorkspace(threadB2.Workspace, wsB) {
		t.Fatalf("expected NewThread under B to carry workspace B, got %q", threadB2.Workspace)
	}

	reloaded := NewManager(mcpCfgPath)
	defer reloaded.Stop()
	reloaded.SetTarget(Target{Workspace: wsA})
	if got := reloaded.Status().CurrentThreads["builder"]; got != threadA {
		t.Fatalf("expected reloaded A current_threads[builder]=%q, got %q", threadA, got)
	}
	reloaded.SetTarget(Target{Workspace: wsB})
	if got := reloaded.Status().CurrentThreads["builder"]; got != threadB2.ID {
		t.Fatalf("expected reloaded B current_threads[builder]=%q, got %q", threadB2.ID, got)
	}

	// 6. Delegated CEO calls (ensureCurrentThreadForAgent) and in-flight beginCall->SetTarget->finishCall stay workspace-scoped
	callCEO := func(id int, task string) {
		t.Helper()
		rec := postMCP(t, h, "/mcp/ceo", tok, map[string]any{
			"jsonrpc": "2.0", "id": id, "method": "tools/call",
			"params": map[string]any{
				"name":      "delegate_as_agent",
				"arguments": map[string]any{"agent_id": "builder", "task": task},
			},
		})
		if rec.Code != http.StatusOK || strings.Contains(rec.Body.String(), `"isError":true`) {
			t.Fatalf("unexpected delegated MCP call result (%d): %s", rec.Code, rec.Body.String())
		}
	}
	mgr.SetTarget(Target{Workspace: wsA})
	callCEO(5, "Inspect alpha")
	ceoThreadA := mgr.Status().CurrentThreads["ceo"]
	if ceoThreadA == "" {
		t.Fatal("expected ceo current thread in A")
	}

	// Start a call in A, switch target to B, then finish the call -> remains in A and hidden from B
	inFlightID := mgr.beginCall(config.AgentProfile{ID: "builder", Name: "Core Builder"}, "list_files", []byte(`{}`))
	mgr.SetTarget(Target{Workspace: wsB})
	mgr.finishCall(inFlightID, CallLog{
		AgentID:   "builder",
		AgentName: "Core Builder",
		Tool:      "list_files",
		Success:   true,
	})
	callCEO(6, "Inspect beta")
	ceoThreadB := mgr.Status().CurrentThreads["ceo"]
	if ceoThreadB == "" || ceoThreadB == ceoThreadA {
		t.Fatalf("expected distinct ceo current thread in B, got %q (A=%q)", ceoThreadB, ceoThreadA)
	}
	for _, c := range mgr.Status().RecentCalls {
		if c.ID == inFlightID {
			t.Fatalf("expected in-flight call started in A not to leak into B: %+v", c)
		}
	}
	mgr.SetTarget(Target{Workspace: wsA})
	if gotA, gotACalls, ok := mgr.GetThread(threadA); !ok || gotA.CallCount != 3 || len(gotACalls) != 3 {
		t.Fatalf("expected in-flight call finished after switch to remain in A's thread %q, ok=%v th=%+v calls=%d", threadA, ok, gotA, len(gotACalls))
	}

	// 7. DeleteThread still deletes by ID regardless of active workspace
	mgr.SetTarget(Target{Workspace: wsB})
	if err := mgr.DeleteThread(ceoThreadA); err != nil {
		t.Fatalf("expected DeleteThread(%q) to succeed by ID while B active: %v", ceoThreadA, err)
	}
	mgr.SetTarget(Target{Workspace: wsA})
	if _, _, ok := mgr.GetThread(ceoThreadA); ok {
		t.Fatalf("expected deleted thread %q to be absent under A", ceoThreadA)
	}
}

func TestMCPWorkspaceFilteringBeforeSnapshotCaps(t *testing.T) {
	tmp := t.TempDir()
	wsA := filepath.Join(tmp, "wsA")
	wsB := filepath.Join(tmp, "wsB")

	mgr := NewManager("")
	mgr.SetTarget(Target{Workspace: wsB})
	for i := 0; i < 2; i++ {
		if _, err := mgr.NewThread("builder"); err != nil {
			t.Fatal(err)
		}
		mgr.recordCallEntry(CallLog{
			ID:        fmt.Sprintf("b-%d", i),
			Timestamp: "2026-12-18T10:00:00Z",
			AgentID:   "builder",
			AgentName: "Core Builder",
			Tool:      "read_file",
			Success:   true,
		})
	}

	// Create more than maxSnapshotThreads (200) and maxRecentCallLogs (100) in workspace A afterwards.
	mgr.SetTarget(Target{Workspace: wsA})
	for i := 0; i < maxSnapshotThreads+5; i++ {
		if _, err := mgr.NewThread("builder"); err != nil {
			t.Fatal(err)
		}
	}
	for i := 0; i < maxRecentCallLogs+20; i++ {
		mgr.recordCallEntry(CallLog{
			ID:        fmt.Sprintf("a-%d", i),
			Timestamp: "2026-12-18T10:05:00Z",
			AgentID:   "builder",
			AgentName: "Core Builder",
			Tool:      "read_file",
			Success:   true,
		})
	}

	snapA := mgr.Status()
	if len(snapA.Threads) != maxSnapshotThreads || len(snapA.RecentCalls) != maxRecentCallLogs {
		t.Fatalf("expected A capped at %d threads and %d calls, got %d and %d", maxSnapshotThreads, maxRecentCallLogs, len(snapA.Threads), len(snapA.RecentCalls))
	}

	// Switching to B still returns B's 2 threads and 2 calls because filtering runs before capping.
	mgr.SetTarget(Target{Workspace: wsB})
	snapB := mgr.Status()
	if len(snapB.Threads) != 2 || len(snapB.RecentCalls) != 2 {
		t.Fatalf("expected B's 2 threads and 2 calls preserved after filtering, got %d threads and %d calls", len(snapB.Threads), len(snapB.RecentCalls))
	}
}

func TestMCPWorkspaceLegacyDataHiddenAndPreserved(t *testing.T) {
	tmp := t.TempDir()
	wsA := filepath.Join(tmp, "wsA")
	if err := os.MkdirAll(wsA, 0o755); err != nil {
		t.Fatal(err)
	}
	mcpCfgPath := filepath.Join(tmp, "mcp.json")
	histPath := filepath.Join(tmp, "mcp-history.json")

	legacyJSON := `{
  "version": 2,
  "calls": [
    {
      "id": "legacy-call-1",
      "timestamp": "2026-12-10T10:00:00Z",
      "agent_id": "builder",
      "agent_name": "Core Builder",
      "thread_id": "mcpt_legacy_1",
      "tool": "read_file",
      "status": "done",
      "success": true
    }
  ],
  "threads": [
    {
      "id": "mcpt_legacy_1",
      "agent_id": "builder",
      "agent_name": "Core Builder",
      "title": "Legacy thread",
      "started_at": "2026-12-10T10:00:00Z",
      "last_at": "2026-12-10T10:00:00Z",
      "call_count": 1
    }
  ],
  "current": {
    "builder": "mcpt_legacy_1"
  }
}`
	if err := os.WriteFile(histPath, []byte(legacyJSON), 0o600); err != nil {
		t.Fatal(err)
	}

	mgr := NewManager(mcpCfgPath)
	defer mgr.Stop()

	// Without an active workspace, legacy data remains visible (standalone CLI compatibility).
	noWSSnap := mgr.Status()
	if len(noWSSnap.Threads) != 1 || len(noWSSnap.RecentCalls) != 1 || noWSSnap.CurrentThreads["builder"] != "mcpt_legacy_1" {
		t.Fatalf("expected legacy data visible without active workspace, got %+v", noWSSnap)
	}

	// With workspace A active, legacy thread/call/current pointer are hidden.
	mgr.SetTarget(Target{Workspace: wsA})
	snapA := mgr.Status()
	if len(snapA.Threads) != 0 || len(snapA.RecentCalls) != 0 || len(snapA.CurrentThreads) != 0 || snapA.Traffic.TotalCalls != 0 {
		t.Fatalf("expected legacy data hidden under workspace A, got %+v", snapA)
	}
	if _, _, ok := mgr.GetThread("mcpt_legacy_1"); ok {
		t.Fatal("expected GetThread(mcpt_legacy_1) to return not found under workspace A")
	}

	// Recording a new call under A creates a new thread and persists without deleting legacy entries.
	mgr.recordCallEntry(CallLog{
		ID:        "a-call-1",
		Timestamp: "2026-12-18T11:00:00Z",
		AgentID:   "builder",
		AgentName: "Core Builder",
		Tool:      "list_files",
		Success:   true,
	})
	snapAfter := mgr.Status()
	if len(snapAfter.Threads) != 1 || snapAfter.Threads[0].ID == "mcpt_legacy_1" {
		t.Fatalf("expected new thread for workspace A without reusing legacy thread, got %+v", snapAfter.Threads)
	}

	savedRaw, err := os.ReadFile(histPath)
	if err != nil {
		t.Fatal(err)
	}
	var savedDoc historyFileV2
	if err := json.Unmarshal(savedRaw, &savedDoc); err != nil {
		t.Fatal(err)
	}
	foundLegacyCall := false
	foundLegacyThread := false
	foundACall := false
	for _, c := range savedDoc.Calls {
		if c.ID == "legacy-call-1" && c.Workspace == "" {
			foundLegacyCall = true
		}
		if c.ID == "a-call-1" && sameWorkspace(c.Workspace, wsA) {
			foundACall = true
		}
	}
	for _, th := range savedDoc.Threads {
		if th.ID == "mcpt_legacy_1" && th.Workspace == "" {
			foundLegacyThread = true
		}
	}
	if !foundLegacyCall || !foundLegacyThread || !foundACall {
		t.Fatalf("expected legacy data preserved alongside workspace-tagged data in history file, got calls=%+v threads=%+v", savedDoc.Calls, savedDoc.Threads)
	}
}

func TestMCPWorkspacePathNormalizationEquivalence(t *testing.T) {
	tmp := t.TempDir()
	ws := filepath.Join(tmp, "MyProject")
	if err := os.MkdirAll(ws, 0o755); err != nil {
		t.Fatal(err)
	}

	mgr := NewManager("")
	mgr.SetTarget(Target{Workspace: ws})
	mgr.recordCallEntry(CallLog{
		ID:        "c-norm-1",
		Timestamp: "2026-12-18T11:10:00Z",
		AgentID:   "builder",
		AgentName: "Core Builder",
		Tool:      "list_files",
		Success:   true,
	})
	origThreadID := mgr.Status().CurrentThreads["builder"]
	if origThreadID == "" {
		t.Fatal("expected initial thread ID")
	}

	variants := []string{
		ws + string(filepath.Separator),
		filepath.ToSlash(ws) + "/",
		filepath.Join(ws, "."),
	}
	if runtime.GOOS == "windows" {
		variants = append(variants,
			strings.ToLower(ws),
			strings.ToUpper(filepath.ToSlash(ws))+"/",
		)
	}

	for i, variant := range variants {
		mgr.SetTarget(Target{Workspace: variant})
		snap := mgr.Status()
		if len(snap.Threads) != 1 || snap.Threads[0].ID != origThreadID {
			t.Fatalf("variant %d (%q): expected thread %q, got %+v", i, variant, origThreadID, snap.Threads)
		}
		if snap.CurrentThreads["builder"] != origThreadID {
			t.Fatalf("variant %d (%q): expected current_threads[builder]=%q, got %+v", i, variant, origThreadID, snap.CurrentThreads)
		}
		if _, _, ok := mgr.GetThread(origThreadID); !ok {
			t.Fatalf("variant %d (%q): expected GetThread(%q) to succeed", i, variant, origThreadID)
		}
		mgr.recordCallEntry(CallLog{
			ID:        fmt.Sprintf("c-norm-v-%d", i),
			Timestamp: "2026-12-18T11:11:00Z",
			AgentID:   "builder",
			AgentName: "Core Builder",
			Tool:      "read_file",
			Success:   true,
		})
		if got := mgr.Status().CurrentThreads["builder"]; got != origThreadID {
			t.Fatalf("variant %d (%q): expected call to reuse thread %q, got %q", i, variant, origThreadID, got)
		}
	}
}




