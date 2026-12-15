package desktop

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/apw-dev/apw-agent/internal/app"
	"github.com/apw-dev/apw-agent/internal/architect"
	"github.com/apw-dev/apw-agent/internal/config"
	"github.com/apw-dev/apw-agent/internal/core"
	"github.com/apw-dev/apw-agent/internal/store"
)

func TestServer_Endpoints(t *testing.T) {
	ws := t.TempDir()
	if err := os.WriteFile(filepath.Join(ws, "go.mod"), []byte("module example.com/ui\n\ngo 1.24\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "main.go"), []byte("package main\n\nfunc Hello() {}\n"), 0644); err != nil {
		t.Fatal(err)
	}

	cfgPath := filepath.Join(ws, "apw.json")
	cfgJSON := `{"workspace": ` + mustQuote(ws) + `, "providers": {"m": {"type": "mock", "model": "APW Engine"}}, "roles": {"architect": "m", "reflex": "m"}}`
	if err := os.WriteFile(cfgPath, []byte(cfgJSON), 0644); err != nil {
		t.Fatal(err)
	}

	cfg, err := config.Load(cfgPath)
	if err != nil {
		t.Fatal(err)
	}
	backend, err := app.Open(context.Background(), cfg, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer backend.Close()
	srv := NewServer(cfgPath, "0.1.0-alpha")
	srv.Backend = backend
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()
	get := func(path string) (*http.Response, error) {
		req, _ := http.NewRequest("GET", path, nil)
		req.Header.Set("Authorization", "Bearer "+srv.Token)
		return http.DefaultClient.Do(req)
	}
	post := func(path, body string) (*http.Response, error) {
		req, _ := http.NewRequest("POST", path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+srv.Token)
		req.Header.Set("Content-Type", "application/json")
		return http.DefaultClient.Do(req)
	}

	// 1. Index HTML
	resp, err := get(ts.URL + "/")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET / status = %d", resp.StatusCode)
	}

	// 2. Status API
	resp, err = get(ts.URL + "/api/status")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var st statusPayload
	if err := json.NewDecoder(resp.Body).Decode(&st); err != nil {
		t.Fatal(err)
	}
	if st.Brain1Name != "Reflex Engine" || st.DaemonRunning {
		t.Errorf("unexpected status payload: %+v", st)
	}

	// 3. Plan API
	resp2, err := post(ts.URL+"/api/plan", `{"instruction":"add feature"}`)
	if err != nil {
		t.Fatal(err)
	}
	defer resp2.Body.Close()
	if resp2.StatusCode != http.StatusOK {
		t.Fatalf("POST /api/plan status = %d", resp2.StatusCode)
	}

	// 4. Instructions init & status detection
	respInit, err := post(ts.URL+"/api/instructions/init", `{}`)
	if err != nil {
		t.Fatal(err)
	}
	respInit.Body.Close()
	if respInit.StatusCode != http.StatusOK {
		t.Fatalf("POST /api/instructions/init status = %d", respInit.StatusCode)
	}

	respStatus2, err := get(ts.URL + "/api/status")
	if err != nil {
		t.Fatal(err)
	}
	defer respStatus2.Body.Close()
	var st2 statusPayload
	if err := json.NewDecoder(respStatus2.Body).Decode(&st2); err != nil {
		t.Fatal(err)
	}
	if !st2.InstructionsLoaded || st2.InstructionsPath != "APW.md" || st2.InstructionsLines == 0 {
		t.Fatalf("expected APW.md to be loaded in status, got %+v", st2)
	}

	// 5. A new conversation id does not create a session file; the list stays empty.
	respSess, err := post(ts.URL+"/api/sessions", `{}`)
	if err != nil {
		t.Fatal(err)
	}
	respSess.Body.Close()
	if respSess.StatusCode != http.StatusOK {
		t.Fatalf("POST /api/sessions status = %d", respSess.StatusCode)
	}

	respListSess, err := get(ts.URL + "/api/sessions")
	if err != nil {
		t.Fatal(err)
	}
	defer respListSess.Body.Close()
	var sessions []sessionSummary
	if err := json.NewDecoder(respListSess.Body).Decode(&sessions); err != nil {
		t.Fatal(err)
	}
	if len(sessions) != 0 {
		t.Fatalf("expected no sessions before a task is submitted, got %d", len(sessions))
	}

	// 6. Agent Board API (/api/board)
	respBoard, err := get(ts.URL + "/api/board")
	if err != nil {
		t.Fatal(err)
	}
	defer respBoard.Body.Close()
	if respBoard.StatusCode != http.StatusOK {
		t.Fatalf("GET /api/board status = %d", respBoard.StatusCode)
	}
	var boardPayload AgentBoardPayload
	if err := json.NewDecoder(respBoard.Body).Decode(&boardPayload); err != nil {
		t.Fatal(err)
	}
	if !boardPayload.Architecture.ReadOnlyMode || len(boardPayload.Diagram.SequenceNodes) == 0 || len(boardPayload.StructuralDiff) == 0 || len(boardPayload.DecisionLog) == 0 {
		t.Fatalf("unexpected board payload: %+v", boardPayload)
	}
}

func TestApprovalGatekeeper_Decisions(t *testing.T) {
	gk := NewApprovalGatekeeper()

	// 1. "once" (อนุญาตครั้งเดียว) releases the waiter with true, but does not persist always-allow.
	reqOnce, chOnce := gk.EnqueueApproval("task-1", "SystemCommand", "go test ./...", ".", "run tests")
	if reqOnce.Status != "pending" {
		t.Fatalf("expected pending status, got %s", reqOnce.Status)
	}
	if _, err := gk.Resolve(reqOnce.ID, DecisionOnce); err != nil {
		t.Fatal(err)
	}
	if allowed := <-chOnce; !allowed {
		t.Fatal("expected DecisionOnce to send true to the waiter")
	}
	if gk.IsAlwaysAllowed("SystemCommand", "go test ./...") {
		t.Fatal("expected DecisionOnce not to mark command as always allowed")
	}

	// 2. "deny" (ปฏิเสธ) releases the waiter with false.
	reqDeny, chDeny := gk.EnqueueApproval("task-2", "SystemCommand", "rm -rf /tmp/x", ".", "cleanup")
	if _, err := gk.Resolve(reqDeny.ID, DecisionDeny); err != nil {
		t.Fatal(err)
	}
	if allowed := <-chDeny; allowed {
		t.Fatal("expected DecisionDeny to send false to the waiter")
	}

	// 3. "always" (อนุญาตเสมอสำหรับคำสั่งนี้) releases the waiter with true AND auto-approves next call.
	reqAlways, chAlways := gk.EnqueueApproval("task-3", "SystemCommand", "go vet ./...", ".", "vet code")
	if _, err := gk.Resolve(reqAlways.ID, DecisionAlways); err != nil {
		t.Fatal(err)
	}
	if allowed := <-chAlways; !allowed {
		t.Fatal("expected DecisionAlways to send true to the waiter")
	}
	if !gk.IsAlwaysAllowed("SystemCommand", "go vet ./...") {
		t.Fatal("expected DecisionAlways to persist in alwaysAllow map")
	}

	// Subsequent RequestApproval for the same command returns immediately without blocking.
	allowed, err := gk.RequestApproval(context.Background(), "task-4", "SystemCommand", "go vet ./...", ".", "vet again")
	if err != nil || !allowed {
		t.Fatalf("expected immediate auto-approval for always-allowed command, got allowed=%v err=%v", allowed, err)
	}
}

func mustQuote(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

func TestResolveInvalidDecisionKeepsRequestPending(t *testing.T) {
	gk := NewApprovalGatekeeper()
	req, ch := gk.EnqueueApproval("task-1", applyTool, "apply task task-1", ".", "apply")
	if _, err := gk.Resolve(req.ID, ApprovalDecisionType("maybe")); err == nil {
		t.Fatal("invalid decision accepted")
	}
	if len(gk.ListPending()) != 1 {
		t.Fatal("invalid decision removed the pending request")
	}
	if _, err := gk.Resolve(req.ID, DecisionDeny); err != nil {
		t.Fatal(err)
	}
	if allowed := <-ch; allowed {
		t.Fatal("deny released the caller with true")
	}
}

func TestIndexServesStrictCSP(t *testing.T) {
	s := NewServer(filepath.Join(t.TempDir(), "apw.json"), "test")
	rec := httptest.NewRecorder()
	s.handleIndex(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	csp := rec.Header().Get("Content-Security-Policy")
	for _, want := range []string{"default-src 'none'", "script-src 'self'", "font-src 'self'", "connect-src 'self'", "frame-ancestors 'none'", "form-action 'none'"} {
		if !strings.Contains(csp, want) {
			t.Fatalf("CSP %q lacks %q", csp, want)
		}
	}
	if strings.Contains(csp, "script-src 'unsafe-inline'") || strings.Contains(csp, "script-src 'self' 'unsafe-inline'") {
		t.Fatalf("CSP must not allow inline scripts: %q", csp)
	}
	if strings.Contains(rec.Body.String(), "__APW_TOKEN__") || !strings.Contains(rec.Body.String(), `<meta name="apw-token" content="`+s.Token+`"`) {
		t.Fatalf("token not injected into <meta name=\"apw-token\">: %s", rec.Body.String())
	}
}

func TestHandleSearchAndPolyglotSymbols(t *testing.T) {
	ws := t.TempDir()
	cfgPath := filepath.Join(ws, "apw.json")
	cfgJSON := `{"workspace": ` + mustQuote(ws) + `, "providers": {"m": {"type": "mock", "model": "APW Engine"}}, "roles": {"architect": "m", "reflex": "m"}}`
	if err := os.WriteFile(cfgPath, []byte(cfgJSON), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(ws, "src"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "src", "widget.ts"), []byte("export function renderWidget() {\n  return 1;\n}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, ".env"), []byte("SECRET=1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	srv := NewServer(cfgPath, "test")

	rec := httptest.NewRecorder()
	srv.handleSearch(rec, httptest.NewRequest(http.MethodGet, "/api/search?q=widget", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("handleSearch status = %d: %s", rec.Code, rec.Body.String())
	}
	body := rec.Body.String()
	if !strings.Contains(body, "src/widget.ts") || !strings.Contains(body, "renderWidget") || strings.Contains(body, ".env") {
		t.Fatalf("unexpected search payload:\n%s", body)
	}

	recSym := httptest.NewRecorder()
	srv.handleSymbols(recSym, httptest.NewRequest(http.MethodGet, "/api/symbols", nil))
	if recSym.Code != http.StatusOK || !strings.Contains(recSym.Body.String(), "renderWidget") {
		t.Fatalf("handleSymbols = %d: %s", recSym.Code, recSym.Body.String())
	}
}

// An old file in a workspace with more than 100 files must still be found by its name:
// the search is filtered server-side, not capped before the query is applied.
func TestHandleSearchFindsOldFileBeyondFirstHundred(t *testing.T) {
	ws := t.TempDir()
	cfgPath := filepath.Join(ws, "apw.json")
	cfgJSON := `{"workspace": ` + mustQuote(ws) + `, "providers": {"m": {"type": "mock", "model": "APW Engine"}}, "roles": {"architect": "m", "reflex": "m"}}`
	if err := os.WriteFile(cfgPath, []byte(cfgJSON), 0o600); err != nil {
		t.Fatal(err)
	}
	old := filepath.Join(ws, "legacy_target.txt")
	if err := os.WriteFile(old, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	past := time.Now().Add(-48 * time.Hour)
	if err := os.Chtimes(old, past, past); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 150; i++ {
		if err := os.WriteFile(filepath.Join(ws, fmt.Sprintf("recent_%03d.txt", i)), []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	srv := NewServer(cfgPath, "test")

	rec := httptest.NewRecorder()
	srv.handleSearch(rec, httptest.NewRequest(http.MethodGet, "/api/search?q=legacy_tar", nil))
	var got searchPayload
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil || rec.Code != http.StatusOK {
		t.Fatalf("handleSearch = %d %v: %s", rec.Code, err, rec.Body.String())
	}
	if len(got.Files) == 0 || got.Files[0] != "legacy_target.txt" {
		t.Fatalf("old file not found first: %v", got.Files)
	}

	rec = httptest.NewRecorder()
	srv.handleSearch(rec, httptest.NewRequest(http.MethodGet, "/api/search?q=skill:any", nil))
	got = searchPayload{}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Files) != 0 || len(got.Symbols) != 0 {
		t.Fatalf("skill: query must not list files or symbols: %+v", got)
	}
}

// A skill title derived from a long Thai instruction stays valid UTF-8, and a second
// skill with the same slug is refused instead of overwriting the first.
func TestHandleCreateSkillThaiTitleAndNoOverwrite(t *testing.T) {
	ws := t.TempDir()
	cfgPath := filepath.Join(ws, "apw.json")
	cfgJSON := `{"workspace": ` + mustQuote(ws) + `, "providers": {"m": {"type": "mock", "model": "APW Engine"}}, "roles": {"architect": "m", "reflex": "m"}}`
	if err := os.WriteFile(cfgPath, []byte(cfgJSON), 0o600); err != nil {
		t.Fatal(err)
	}
	srv := NewServer(cfgPath, "test")
	instr := "x" + strings.Repeat("ปรับปรุงหน้าตั้งค่า", 10)
	post := func(body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/autonomy/skills", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		srv.handleCreateSkill(rec, req)
		return rec
	}
	body := `{"slug":"thai-skill","instruction":` + mustQuote(instr) + `}`
	if rec := post(body); rec.Code != http.StatusOK {
		t.Fatalf("create skill = %d: %s", rec.Code, rec.Body.String())
	}
	raw, err := os.ReadFile(filepath.Join(ws, ".apw", "skills", "thai-skill", "SKILL.md"))
	if err != nil || !utf8.Valid(raw) {
		t.Fatalf("SKILL.md invalid UTF-8 or missing: %v", err)
	}
	if rec := post(`{"slug":"thai-skill","instruction":"replace it"}`); rec.Code != http.StatusConflict {
		t.Fatalf("overwrite = %d, want 409: %s", rec.Code, rec.Body.String())
	}
	if after, _ := os.ReadFile(filepath.Join(ws, ".apw", "skills", "thai-skill", "SKILL.md")); string(after) != string(raw) {
		t.Fatal("existing skill was overwritten")
	}
}

// Browsers request /favicon.ico on their own, without the API token; answering 401 logs a
// console error on every load. It carries no data, so it is answered without the token.
func TestFaviconNeedsNoToken(t *testing.T) {
	srv := NewServer(filepath.Join(t.TempDir(), "apw.json"), "test")
	rec := httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "http://127.0.0.1:8080/favicon.ico", nil))
	if rec.Code != http.StatusNoContent {
		t.Fatalf("favicon = %d, want 204", rec.Code)
	}
	r := httptest.NewRequest(http.MethodGet, "http://evil.example/favicon.ico", nil)
	r.Host = "evil.example"
	rec = httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, r)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("favicon from a foreign host = %d, want 403", rec.Code)
	}
}

func TestInProcessHostTrustedOnlyWhenConfigured(t *testing.T) {
	srv := NewServer(filepath.Join(t.TempDir(), "apw.json"), "test")
	srv.Backend = &stubBackend{}
	req := func(path string) *http.Request {
		r := httptest.NewRequest(http.MethodGet, "http://wails.localhost"+path, nil)
		r.Host = "wails.localhost"
		return r
	}
	for _, path := range []string{"/", "/api/status", "/v1/health"} {
		r := req(path)
		r.Header.Set("Authorization", "Bearer "+srv.Token)
		rec := httptest.NewRecorder()
		srv.Handler().ServeHTTP(rec, r)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("unset InProcessHost %s: got %d, want 403", path, rec.Code)
		}
	}
	srv.InProcessHost = WailsHost
	rec := httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req("/"))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Header().Get("Content-Security-Policy"), "script-src 'self'") {
		t.Fatalf("in-process index: %d csp=%q", rec.Code, rec.Header().Get("Content-Security-Policy"))
	}
	rec = httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req("/api/status"))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("in-process API without token: got %d, want 401", rec.Code)
	}
	// /v1/ goes through the transport handler's own guard; it must trust the in-process host too.
	v1 := req("/v1/health")
	v1.Header.Set("Authorization", "Bearer "+srv.Token)
	rec = httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, v1)
	if rec.Code != http.StatusOK {
		t.Fatalf("in-process /v1/health with token: got %d %s", rec.Code, rec.Body.String())
	}
	// A foreign Origin on the in-process host is still rejected.
	evil := req("/api/status")
	evil.Header.Set("Origin", "http://attacker.example")
	evil.Header.Set("Authorization", "Bearer "+srv.Token)
	rec = httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, evil)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("foreign origin: got %d, want 403", rec.Code)
	}
}

func TestServer_ChannelsAPI(t *testing.T) {
	t.Setenv(config.DefaultTelegramTokenEnv, "")
	ws := t.TempDir()
	cfgPath := filepath.Join(ws, "apw.json")
	cfgJSON := `{"workspace": ` + mustQuote(ws) + `, "providers": {"m": {"type": "mock", "model": "APW Engine"}}, "roles": {"architect": "m", "reflex": "m"}}`
	if err := os.WriteFile(cfgPath, []byte(cfgJSON), 0644); err != nil {
		t.Fatal(err)
	}
	srv := NewServer(cfgPath, "0.1.0-test")
	srv.Backend = &stubBackend{}
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	doReq := func(method, body string) (*http.Response, channelsPayload) {
		t.Helper()
		var r *http.Request
		if body == "" {
			r, _ = http.NewRequest(method, ts.URL+"/api/channels", nil)
		} else {
			r, _ = http.NewRequest(method, ts.URL+"/api/channels", strings.NewReader(body))
			r.Header.Set("Content-Type", "application/json")
		}
		r.Header.Set("Authorization", "Bearer "+srv.Token)
		resp, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		var payload channelsPayload
		if resp.StatusCode == http.StatusOK {
			if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
				resp.Body.Close()
				t.Fatal(err)
			}
		}
		resp.Body.Close()
		return resp, payload
	}

	// 1. Initial GET returns disabled & unconfigured
	resp, ch := doReq(http.MethodGet, "")
	if resp.StatusCode != http.StatusOK || ch.Telegram.Enabled || ch.Telegram.TokenConfigured {
		t.Fatalf("initial channels = %+v (status %d)", ch, resp.StatusCode)
	}

	// 2. Enabling without token or allow_users returns 400
	resp, _ = doReq(http.MethodPost, `{"telegram":{"enabled":true,"allow_users":[123456]}}`)
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 when enabling without token, got %d", resp.StatusCode)
	}

	// 3. Configure token + allow_users + enabled
	secretTok := "999888777:XYZsecretTokenValue123"
	resp, ch = doReq(http.MethodPost, `{"telegram":{"enabled":true,"token":"`+secretTok+`","allow_users":[123456,789012]}}`)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("POST /api/channels status = %d", resp.StatusCode)
	}
	if !ch.Telegram.Enabled || !ch.Telegram.TokenConfigured || ch.Telegram.TokenMasked != config.MaskSecret(secretTok) || len(ch.Telegram.AllowUsers) != 2 {
		t.Fatalf("unexpected channels payload after save: %+v", ch)
	}

	// Ensure secret is NOT in apw.json
	rawCfg, err := os.ReadFile(cfgPath)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(rawCfg), secretTok) {
		t.Fatal("secret token leaked into apw.json")
	}

	// 4. Clear token disables channel
	resp, ch = doReq(http.MethodPost, `{"telegram":{"enabled":false,"clear_token":true}}`)
	if resp.StatusCode != http.StatusOK || ch.Telegram.Enabled || ch.Telegram.TokenConfigured {
		t.Fatalf("unexpected channels payload after clear: %+v (status %d)", ch, resp.StatusCode)
	}
}

func TestHandleRunUntrustedAllowsSmallTalkAndQuestionsBlocksEdits(t *testing.T) {
	doPost := func(t *testing.T, srv *Server, path, body string) (int, string) {
		t.Helper()
		req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:8080"+path, strings.NewReader(body))
		req.Host = "127.0.0.1:8080"
		req.RemoteAddr = "127.0.0.1:54321"
		req.Header.Set("Origin", "http://127.0.0.1:8080")
		req.Header.Set("Authorization", "Bearer "+srv.Token)
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		srv.Handler().ServeHTTP(rec, req)
		return rec.Code, rec.Body.String()
	}

	t.Run("allows_small_talk_and_questions_blocks_edits_and_verify", func(t *testing.T) {
		ws := t.TempDir()
		cfgPath := filepath.Join(ws, "apw.json")
		cfgJSON := `{"workspace": ` + mustQuote(ws) + `, "policy": {"trusted": false}, "providers": {"m": {"type": "mock", "model": "APW Engine"}}, "roles": {"architect": "m", "reflex": "m"}}`
		if err := os.WriteFile(cfgPath, []byte(cfgJSON), 0o600); err != nil {
			t.Fatal(err)
		}
		cfg, err := config.Load(cfgPath)
		if err != nil {
			t.Fatal(err)
		}
		backend, err := app.Open(context.Background(), cfg, nil)
		if err != nil {
			t.Fatal(err)
		}
		defer backend.Close()

		srv := NewServer(cfgPath, "test")
		srv.Backend = backend

		for i, msg := range []string{"ทดสอบ", "สวัสดีครับ", "How does the cache expire?"} {
			body := fmt.Sprintf(`{"request_id":"req-ok-%d","instruction":%s,"mode":"execute"}`, i, mustQuote(msg))
			code, respBody := doPost(t, srv, "/api/run", body)
			if code != http.StatusOK {
				t.Fatalf("POST /api/run (%q) = %d: %s", msg, code, respBody)
			}
			var job store.Job
			if err := json.Unmarshal([]byte(respBody), &job); err != nil {
				t.Fatalf("decode job (%q): %v (%s)", msg, err, respBody)
			}
			if job.Instruction != msg || core.TaskMode(job.Mode) != core.ModeExecute {
				t.Fatalf("unexpected job for %q: %+v", msg, job)
			}
		}

		for i, msg := range []string{"แก้ปุ่ม login", "add a new feature"} {
			body := fmt.Sprintf(`{"request_id":"req-deny-%d","instruction":%s,"mode":"execute"}`, i, mustQuote(msg))
			code, respBody := doPost(t, srv, "/api/run", body)
			if code != http.StatusConflict || !strings.Contains(respBody, `"untrusted"`) {
				t.Fatalf("expected 409 untrusted for %q, got %d: %s", msg, code, respBody)
			}
		}

		code, respBody := doPost(t, srv, "/api/verify", `{}`)
		if code != http.StatusConflict || !strings.Contains(respBody, `"untrusted"`) {
			t.Fatalf("expected 409 untrusted for /api/verify, got %d: %s", code, respBody)
		}

		if _, err := backend.Submit(context.Background(), "local", app.Request{
			RequestID:   "svc-edit",
			Instruction: "แก้ปุ่ม login",
			Mode:        core.ModeExecute,
		}); err == nil || !strings.Contains(err.Error(), "not trusted") {
			t.Fatalf("expected Submit to reject untrusted execute task, got %v", err)
		}

		if _, err := backend.Submit(context.Background(), "local", app.Request{
			RequestID:   "svc-verify",
			Instruction: "Verify project",
			Mode:        core.ModeVerify,
		}); err == nil || !strings.Contains(err.Error(), "not trusted") {
			t.Fatalf("expected Submit to reject untrusted verify task, got %v", err)
		}
	})

	t.Run("route_off_blocks_small_talk_on_untrusted", func(t *testing.T) {
		ws := t.TempDir()
		cfgPath := filepath.Join(ws, "apw.json")
		cfgJSON := `{"workspace": ` + mustQuote(ws) + `, "policy": {"trusted": false}, "planning": {"route": "off"}, "providers": {"m": {"type": "mock", "model": "APW Engine"}}, "roles": {"architect": "m", "reflex": "m"}}`
		if err := os.WriteFile(cfgPath, []byte(cfgJSON), 0o600); err != nil {
			t.Fatal(err)
		}
		cfg, err := config.Load(cfgPath)
		if err != nil {
			t.Fatal(err)
		}
		backend, err := app.Open(context.Background(), cfg, nil)
		if err != nil {
			t.Fatal(err)
		}
		defer backend.Close()

		srv := NewServer(cfgPath, "test")
		srv.Backend = backend

		code, respBody := doPost(t, srv, "/api/run", `{"request_id":"req-off","instruction":"ทดสอบ","mode":"execute"}`)
		if code != http.StatusConflict || !strings.Contains(respBody, `"untrusted"`) {
			t.Fatalf("expected 409 untrusted when route=off, got %d: %s", code, respBody)
		}

		if _, err := backend.Submit(context.Background(), "local", app.Request{
			RequestID:   "svc-off",
			Instruction: "ทดสอบ",
			Mode:        core.ModeExecute,
		}); err == nil || !strings.Contains(err.Error(), "not trusted") {
			t.Fatalf("expected Submit to reject small talk when route=off, got %v", err)
		}
	})
}

func TestHandleFilesTreeAndSkillViewing(t *testing.T) {
	ws := t.TempDir()
	cfgPath := filepath.Join(ws, "apw.json")
	cfgJSON := `{"workspace": ` + mustQuote(ws) + `, "providers": {"m": {"type": "mock", "model": "APW Engine"}}, "roles": {"architect": "m", "reflex": "m"}}`
	if err := os.WriteFile(cfgPath, []byte(cfgJSON), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(ws, "cmd", "app"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "cmd", "app", "main.go"), []byte("package main\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(ws, ".apw", "skills", "my-skill"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, ".apw", "skills", "my-skill", "SKILL.md"), []byte("# My Skill\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, ".apw", "auth.json"), []byte(`{"secret":"nope"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, ".env"), []byte("SECRET=1\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	srv := NewServer(cfgPath, "test")
	rec := httptest.NewRecorder()
	srv.handleFiles(rec, httptest.NewRequest(http.MethodGet, "/api/files", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("handleFiles = %d: %s", rec.Code, rec.Body.String())
	}
	var tree filesTreePayload
	if err := json.Unmarshal(rec.Body.Bytes(), &tree); err != nil {
		t.Fatal(err)
	}
	var paths []string
	for _, f := range tree.Files {
		paths = append(paths, f.Path)
	}
	joined := strings.Join(paths, ",")
	if !strings.Contains(joined, "cmd/app/main.go") || !strings.Contains(joined, ".apw/skills/my-skill/SKILL.md") {
		t.Fatalf("expected main.go and SKILL.md in file tree, got %v", paths)
	}
	if strings.Contains(joined, ".env") || strings.Contains(joined, "auth.json") {
		t.Fatalf("sensitive files must not appear in file tree: %v", paths)
	}

	// Viewing .apw/skills/my-skill/SKILL.md is allowed, while .apw/auth.json stays 403.
	recSkill := httptest.NewRecorder()
	srv.handleFile(recSkill, httptest.NewRequest(http.MethodGet, "/api/file?path=.apw/skills/my-skill/SKILL.md", nil))
	if recSkill.Code != http.StatusOK || !strings.Contains(recSkill.Body.String(), "# My Skill") {
		t.Fatalf("expected SKILL.md to be viewable, got %d: %s", recSkill.Code, recSkill.Body.String())
	}
	recAuth := httptest.NewRecorder()
	srv.handleFile(recAuth, httptest.NewRequest(http.MethodGet, "/api/file?path=.apw/auth.json", nil))
	if recAuth.Code != http.StatusForbidden {
		t.Fatalf("expected .apw/auth.json to remain 403, got %d", recAuth.Code)
	}
}

type recordingRunAPI struct {
	submitted []app.Request
}

func (a *recordingRunAPI) Plan(context.Context, string, string) (*architect.ExecutionPlan, error) {
	return nil, nil
}
func (a *recordingRunAPI) Submit(_ context.Context, owner string, req app.Request) (*store.Job, error) {
	a.submitted = append(a.submitted, req)
	return &store.Job{
		SessionID: req.SessionID,
		AgentID:   req.AgentID,
		Task: core.Task{
			ID:          "task-recorded",
			Instruction: req.Instruction,
			Mode:        string(req.Mode),
			Status:      core.StatusQueued,
		},
		Owner:     owner,
		RequestID: req.RequestID,
		Action:    "run",
	}, nil
}
func (a *recordingRunAPI) Get(context.Context, string, string) (*store.Job, error) {
	return nil, nil
}
func (a *recordingRunAPI) List(context.Context, string) ([]store.Job, error) { return nil, nil }
func (a *recordingRunAPI) Events(context.Context, string, string, int64) ([]store.Event, error) {
	return nil, nil
}
func (a *recordingRunAPI) Cancel(context.Context, string, string) error { return nil }
func (a *recordingRunAPI) Resume(context.Context, string, string) (*store.Job, error) {
	return nil, nil
}
func (a *recordingRunAPI) Apply(context.Context, string, string) (*store.Job, error) { return nil, nil }

func TestHandleRunPassesAgentID(t *testing.T) {
	ws := t.TempDir()
	cfgPath := filepath.Join(ws, "apw.json")
	cfgJSON := `{"workspace": ` + mustQuote(ws) + `, "policy": {"trusted": true}, "providers": {"m": {"type": "mock", "model": "APW Engine"}}, "roles": {"architect": "m", "reflex": "m"}}`
	if err := os.WriteFile(cfgPath, []byte(cfgJSON), 0o600); err != nil {
		t.Fatal(err)
	}

	recBackend := &recordingRunAPI{}
	srv := NewServer(cfgPath, "test")
	srv.Backend = recBackend

	// 1. Direct chat with explicit agent_id preserves it through Submit and response JSON.
	rec1 := httptest.NewRecorder()
	req1 := httptest.NewRequest(http.MethodPost, "/api/run", strings.NewReader(`{"request_id":"req-1","session_id":"conv-1","agent_id":"nvidia-tester","instruction":"ทดสอบ","mode":"execute"}`))
	srv.handleRun(rec1, req1)
	if rec1.Code != http.StatusOK {
		t.Fatalf("handleRun with agent_id status = %d: %s", rec1.Code, rec1.Body.String())
	}
	if len(recBackend.submitted) != 1 || recBackend.submitted[0].AgentID != "nvidia-tester" || recBackend.submitted[0].SessionID != "conv-1" {
		t.Fatalf("submitted = %+v", recBackend.submitted)
	}
	var returned store.Job
	if err := json.Unmarshal(rec1.Body.Bytes(), &returned); err != nil {
		t.Fatal(err)
	}
	if returned.AgentID != "nvidia-tester" {
		t.Fatalf("returned job.agent_id = %q, want nvidia-tester", returned.AgentID)
	}

	// 2. Backwards-compatible payload without agent_id keeps AgentID empty.
	rec2 := httptest.NewRecorder()
	req2 := httptest.NewRequest(http.MethodPost, "/api/run", strings.NewReader(`{"request_id":"req-2","session_id":"conv-2","instruction":"build check","mode":"preview"}`))
	srv.handleRun(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("handleRun without agent_id status = %d: %s", rec2.Code, rec2.Body.String())
	}
	if len(recBackend.submitted) != 2 || recBackend.submitted[1].AgentID != "" {
		t.Fatalf("submitted[1] = %+v, want empty AgentID", recBackend.submitted[1])
	}
}

func TestApprovalGatekeeper_AgentEditsScopeAndValidation(t *testing.T) {
	gk := NewApprovalGatekeeper()

	write1, chWrite1 := gk.EnqueueApproval("mcp:coder", "MCP Write File", "write a.ts", "a.ts", "write a.ts")
	_, chWrite2 := gk.EnqueueApproval("mcp:coder", "MCP Write File", "write b.ts", "b.ts", "write b.ts")
	_, chPatch1 := gk.EnqueueApproval("mcp:coder", "MCP Patch File", "patch c.ts", "c.ts", "patch c.ts")
	cmdReq, chCmd := gk.EnqueueApproval("mcp:coder", "MCP Run Command", "npm test", "repo", "run tests")
	execReq, chExec := gk.EnqueueApproval("mcp:coder", "MCP Execute Task", "fix bug", "repo", "execute task")
	applyReq, chApply := gk.EnqueueApproval("task-1", applyTool, "apply task-1", "", "apply changes")
	nonMcpWrite, chNonMcp := gk.EnqueueApproval("task-1", "MCP Write File", "write x.ts", "x.ts", "non-mcp write")
	otherAgentWrite, chOtherAgent := gk.EnqueueApproval("mcp:reviewer", "MCP Write File", "write d.ts", "d.ts", "reviewer write")

	// Reject agent_edits on non-file-edit tools and non-MCP tasks without removing them from pending.
	for _, invalid := range []*ToolApprovalRequest{cmdReq, execReq, applyReq, nonMcpWrite} {
		if _, err := gk.Resolve(invalid.ID, DecisionAgentEdits); !errors.Is(err, ErrInvalidApprovalDecision) {
			t.Fatalf("Resolve(%s, agent_edits) err = %v, want ErrInvalidApprovalDecision", invalid.ToolName, err)
		}
	}

	// Approving write1 with agent_edits releases write1 AND queued write2/patch1 for mcp:coder only.
	resolved, err := gk.Resolve(write1.ID, DecisionAgentEdits)
	if err != nil {
		t.Fatalf("Resolve(write1, agent_edits) failed: %v", err)
	}
	if resolved.Status != "approved_agent_edits" {
		t.Fatalf("resolved.Status = %q, want approved_agent_edits", resolved.Status)
	}
	for name, ch := range map[string]<-chan bool{
		"write1": chWrite1,
		"write2": chWrite2,
		"patch1": chPatch1,
	} {
		select {
		case ok := <-ch:
			if !ok {
				t.Fatalf("%s expected allowed=true", name)
			}
		default:
			t.Fatalf("%s should have been released immediately", name)
		}
	}

	// Non-edit tools and other agents must still remain pending.
	pending := gk.ListPending()
	if len(pending) != 5 {
		t.Fatalf("pending count = %d, want 5 (%+v)", len(pending), pending)
	}

	// Subsequent file edits for mcp:coder succeed without blocking or creating pending entries.
	ctx := t.Context()
	okWrite, err := gk.RequestApproval(ctx, "mcp:coder", "MCP Write File", "write new.ts", "new.ts", "write new.ts")
	if err != nil || !okWrite {
		t.Fatalf("RequestApproval subsequent MCP Write File = %v, %v", okWrite, err)
	}
	okPatch, err := gk.RequestApproval(ctx, "mcp:coder", "MCP Patch File", "patch old.ts", "old.ts", "patch old.ts")
	if err != nil || !okPatch {
		t.Fatalf("RequestApproval subsequent MCP Patch File = %v, %v", okPatch, err)
	}
	if len(gk.ListPending()) != 5 {
		t.Fatalf("subsequent mcp:coder file edits unexpectedly queued")
	}

	// Other agent's file write and mcp:coder's command must still block and resolve independently.
	for _, r := range []*ToolApprovalRequest{cmdReq, execReq, applyReq, nonMcpWrite, otherAgentWrite} {
		if _, err := gk.Resolve(r.ID, DecisionDeny); err != nil {
			t.Fatalf("cleanup Resolve(%s, deny) failed: %v", r.ID, err)
		}
	}
	for name, ch := range map[string]<-chan bool{
		"cmd":        chCmd,
		"exec":       chExec,
		"apply":      chApply,
		"nonMcp":     chNonMcp,
		"otherAgent": chOtherAgent,
	} {
		if allowed := <-ch; allowed {
			t.Fatalf("%s should be denied after cleanup", name)
		}
	}
}

func TestApprovalGatekeeper_OldestFirstAndOnPendingListener(t *testing.T) {
	gk := NewApprovalGatekeeper()

	var seen []string
	unsub := gk.OnPending(func(req ToolApprovalRequest) {
		seen = append(seen, req.ID)
	})

	r1, ch1 := gk.EnqueueApproval("mcp:a1", "MCP Write File", "write 1", "1.go", "first")
	r2, ch2 := gk.EnqueueApproval("mcp:a2", "MCP Patch File", "patch 2", "2.go", "second")
	r3, ch3 := gk.EnqueueApproval("mcp:a3", "MCP Run Command", "go test", ".", "third")

	pending := gk.ListPending()
	if len(pending) != 3 {
		t.Fatalf("pending len = %d, want 3", len(pending))
	}
	if pending[0].ID != r1.ID || pending[1].ID != r2.ID || pending[2].ID != r3.ID {
		t.Fatalf("ListPending order = [%s %s %s], want [%s %s %s]",
			pending[0].ID, pending[1].ID, pending[2].ID, r1.ID, r2.ID, r3.ID)
	}
	if len(seen) != 3 || seen[0] != r1.ID || seen[1] != r2.ID || seen[2] != r3.ID {
		t.Fatalf("OnPending seen = %v, want [%s %s %s]", seen, r1.ID, r2.ID, r3.ID)
	}

	unsub()
	r4, ch4 := gk.EnqueueApproval("mcp:a4", "MCP Write File", "write 4", "4.go", "fourth")
	if len(seen) != 3 {
		t.Fatalf("OnPending still fired after unsubscribe: %v", seen)
	}

	for _, id := range []string{r1.ID, r2.ID, r3.ID, r4.ID} {
		_, _ = gk.Resolve(id, DecisionDeny)
	}
	for _, ch := range []<-chan bool{ch1, ch2, ch3, ch4} {
		<-ch
	}
}

func TestHandleDecideApproval_AgentEditsHTTP(t *testing.T) {
	ws := t.TempDir()
	cfgPath := filepath.Join(ws, "apw.json")
	cfgJSON := `{"workspace": ` + mustQuote(ws) + `, "policy": {"trusted": true}, "providers": {"m": {"type": "mock", "model": "APW Engine"}}, "roles": {"architect": "m", "reflex": "m"}}`
	if err := os.WriteFile(cfgPath, []byte(cfgJSON), 0o600); err != nil {
		t.Fatal(err)
	}

	srv := NewServer(cfgPath, "test")
	h := srv.Handler()

	cmdReq, chCmd := srv.gatekeeper().EnqueueApproval("mcp:coder", "MCP Run Command", "npm test", "repo", "run tests")
	writeReq, chWrite := srv.gatekeeper().EnqueueApproval("mcp:coder", "MCP Write File", "write a.ts", "a.ts", "write a.ts")

	postDecide := func(id, decision string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/approvals/"+id+"/decide", strings.NewReader(fmt.Sprintf(`{"decision":%q}`, decision)))
		req.Host = "127.0.0.1:8080"
		req.Header.Set("Authorization", "Bearer "+srv.Token)
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	// Out-of-scope agent_edits returns 400 and keeps request pending.
	badRec := postDecide(cmdReq.ID, "agent_edits")
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for agent_edits on command, got %d: %s", badRec.Code, badRec.Body.String())
	}
	if len(srv.gatekeeper().ListPending()) != 2 {
		t.Fatalf("expected both approvals still pending, got %d", len(srv.gatekeeper().ListPending()))
	}

	// Valid agent_edits on MCP Write File returns 200 and resolves only writeReq.
	okRec := postDecide(writeReq.ID, "agent_edits")
	if okRec.Code != http.StatusOK {
		t.Fatalf("expected 200 for agent_edits on write, got %d: %s", okRec.Code, okRec.Body.String())
	}
	if !(<-chWrite) {
		t.Fatal("writeReq expected allowed=true")
	}
	pending := srv.gatekeeper().ListPending()
	if len(pending) != 1 || pending[0].ID != cmdReq.ID {
		t.Fatalf("expected only cmdReq pending, got %+v", pending)
	}

	if denyRec := postDecide(cmdReq.ID, "deny"); denyRec.Code != http.StatusOK {
		t.Fatalf("expected 200 denying cmdReq, got %d", denyRec.Code)
	}
	if <-chCmd {
		t.Fatal("cmdReq expected denied")
	}
}
