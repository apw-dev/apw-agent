package desktop

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/apiwat/apw-agent/internal/config"
)

func newAgentsTestServer(t *testing.T) (*Server, http.Handler) {
	t.Helper()
	if os.Getenv("APW_GLOBAL_AGENTS_PATH") == "" {
		t.Setenv("APW_GLOBAL_AGENTS_PATH", filepath.Join(t.TempDir(), "agents.json"))
	}
	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "apw.json")
	cfg := `{
  "workspace": ".",
  "providers": {
    "m": {"type": "mock", "model": "APW Engine"},
    "fast": {"type": "mock", "model": "Fast Mock"}
  },
  "roles": {"architect": "m", "reflex": "fast"}
}`
	if err := os.WriteFile(cfgPath, []byte(cfg), 0o600); err != nil {
		t.Fatal(err)
	}
	srv := NewServer(cfgPath, "test")
	return srv, srv.Handler()
}

func doAuthedJSON(t *testing.T, h http.Handler, token, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, "http://127.0.0.1"+path, strings.NewReader(body))
	req.RemoteAddr = "127.0.0.1:54321"
	req.Header.Set("Authorization", "Bearer "+token)
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestAgentsCRUDAndCustomSession(t *testing.T) {
	srv, h := newAgentsTestServer(t)

	// 1. Initially empty slice
	rec := doAuthedJSON(t, h, srv.Token, http.MethodGet, "/api/agents", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/agents = %d: %s", rec.Code, rec.Body.String())
	}
	var listRes struct {
		Agents []config.AgentProfile `json:"agents"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &listRes); err != nil {
		t.Fatal(err)
	}
	if len(listRes.Agents) != 0 {
		t.Fatalf("expected 0 initial agents, got %+v", listRes.Agents)
	}

	// 2. Create custom OpenBot-style agent (with Thai name to test fallback slug generation)
	rec = doAuthedJSON(t, h, srv.Token, http.MethodPost, "/api/agents", `{
		"name": "OpenBot Reviewer",
		"role": "Security & API Auditor",
		"avatar": "OB",
		"color": "#10b981",
		"provider": "fast",
		"system_prompt": "Always check auth and input validation first."
	}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /api/agents create = %d: %s", rec.Code, rec.Body.String())
	}
	var saveRes struct {
		Agents []config.AgentProfile `json:"agents"`
		Agent  config.AgentProfile   `json:"agent"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &saveRes); err != nil {
		t.Fatal(err)
	}
	if saveRes.Agent.ID != "openbot-reviewer" || saveRes.Agent.Provider != "fast" {
		t.Fatalf("unexpected saved agent: %+v", saveRes.Agent)
	}
	if len(saveRes.Agents) != 1 {
		t.Fatalf("expected 1 agent, got %+v", saveRes.Agents)
	}

	// 3. Create direct session targeting the custom agent -> inherits provider "fast"
	rec = doAuthedJSON(t, h, srv.Token, http.MethodPost, "/api/sessions", `{
		"kind": "direct",
		"agent": "openbot-reviewer",
		"reuse": true
	}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /api/sessions custom agent = %d: %s", rec.Code, rec.Body.String())
	}
	var sessRes struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &sessRes); err != nil || sessRes.ID == "" {
		t.Fatalf("unexpected session create response: %s (%v)", rec.Body.String(), err)
	}

	// Verify listed session keeps custom agent id and inherited provider
	rec = doAuthedJSON(t, h, srv.Token, http.MethodGet, "/api/sessions", "")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"agent":"openbot-reviewer"`) || !strings.Contains(rec.Body.String(), `"provider":"fast"`) {
		t.Fatalf("GET /api/sessions missing custom agent fields: %s", rec.Body.String())
	}

	// 4. Reject reserved ID "architect"
	rec = doAuthedJSON(t, h, srv.Token, http.MethodPost, "/api/agents", `{"id":"architect","name":"Fake"}`)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for reserved id architect, got %d", rec.Code)
	}

	// 5. Update agent
	rec = doAuthedJSON(t, h, srv.Token, http.MethodPost, "/api/agents", `{
		"id": "openbot-reviewer",
		"name": "OpenBot Pro",
		"role": "Updated role"
	}`)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"OpenBot Pro"`) {
		t.Fatalf("POST /api/agents update failed: %d %s", rec.Code, rec.Body.String())
	}

	// 6. Delete agent
	rec = doAuthedJSON(t, h, srv.Token, http.MethodPost, "/api/agents", `{"action":"delete","id":"openbot-reviewer"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /api/agents delete failed: %d %s", rec.Code, rec.Body.String())
	}
	rec = doAuthedJSON(t, h, srv.Token, http.MethodGet, "/api/agents", "")
	if !strings.Contains(rec.Body.String(), `"agents":[]`) {
		t.Fatalf("expected empty agents after delete, got %s", rec.Body.String())
	}
}

func TestAgentsSharedGloballyAcrossWorkspaces(t *testing.T) {
	t.Setenv("APW_GLOBAL_AGENTS_PATH", filepath.Join(t.TempDir(), "global-agents.json"))

	dirA := t.TempDir()
	cfgPathA := filepath.Join(dirA, "apw.json")
	if err := os.WriteFile(cfgPathA, []byte(`{
  "workspace": ".",
  "providers": {
    "m": {"type": "mock", "model": "APW Engine"},
    "fast": {"type": "mock", "model": "Fast Mock"}
  },
  "roles": {"architect": "m", "reflex": "fast"}
}`), 0o600); err != nil {
		t.Fatal(err)
	}
	srvA := NewServer(cfgPathA, "test-a")
	hA := srvA.Handler()

	dirB := t.TempDir()
	cfgPathB := filepath.Join(dirB, "apw.json")
	if err := os.WriteFile(cfgPathB, []byte(`{
  "workspace": ".",
  "providers": {
    "m": {"type": "mock", "model": "APW Engine"}
  },
  "roles": {"architect": "m", "reflex": "m"},
  "agents": [
    {"id": "legacy-local", "name": "Legacy Local", "role": "From workspace config"}
  ]
}`), 0o600); err != nil {
		t.Fatal(err)
	}
	srvB := NewServer(cfgPathB, "test-b")
	hB := srvB.Handler()

	// Create custom assistant while viewing Project A
	rec := doAuthedJSON(t, hA, srvA.Token, http.MethodPost, "/api/agents", `{
		"name": "Thai Writer",
		"role": "สรุปเอกสารภาษาไทย",
		"provider": "fast"
	}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /api/agents in A = %d: %s", rec.Code, rec.Body.String())
	}

	// Project B should immediately list both global "thai-writer" and legacy "legacy-local"
	rec = doAuthedJSON(t, hB, srvB.Token, http.MethodGet, "/api/agents", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/agents in B = %d: %s", rec.Code, rec.Body.String())
	}
	var listRes struct {
		Agents []config.AgentProfile `json:"agents"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &listRes); err != nil {
		t.Fatal(err)
	}
	if len(listRes.Agents) != 2 {
		t.Fatalf("expected 2 merged agents in Project B, got %+v", listRes.Agents)
	}

	// Project B can start a direct session with the global assistant (falling back cleanly if "fast" isn't in B)
	rec = doAuthedJSON(t, hB, srvB.Token, http.MethodPost, "/api/sessions", `{
		"kind": "direct",
		"agent": "thai-writer",
		"reuse": true
	}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /api/sessions in B = %d: %s", rec.Code, rec.Body.String())
	}

	// Deleting legacy-local from Project B removes it cleanly from both global and Project B's apw.json
	rec = doAuthedJSON(t, hB, srvB.Token, http.MethodPost, "/api/agents", `{"action":"delete","id":"legacy-local"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("delete legacy-local in B = %d: %s", rec.Code, rec.Body.String())
	}
	rec = doAuthedJSON(t, hB, srvB.Token, http.MethodGet, "/api/agents", "")
	if strings.Contains(rec.Body.String(), `"legacy-local"`) || !strings.Contains(rec.Body.String(), `"thai-writer"`) {
		t.Fatalf("unexpected agents after deleting legacy-local: %s", rec.Body.String())
	}
}

func TestAgentsBootstrapCEOAndSetLead(t *testing.T) {
	srv, h := newAgentsTestServer(t)

	// Bootstrap CEO Agent
	rec := doAuthedJSON(t, h, srv.Token, http.MethodPost, "/api/agents", `{"action":"bootstrap_ceo","provider":"m"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("bootstrap_ceo = %d: %s", rec.Code, rec.Body.String())
	}
	var bootRes struct {
		LeadAgentID string                `json:"lead_agent_id"`
		Agent       config.AgentProfile   `json:"agent"`
		Agents      []config.AgentProfile `json:"agents"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &bootRes); err != nil {
		t.Fatal(err)
	}
	if bootRes.LeadAgentID != "ceo" || !bootRes.Agent.IsLead || !bootRes.Agent.CanAutoHire || bootRes.Agent.Tier != "ceo" {
		t.Fatalf("unexpected bootstrapped CEO: %+v", bootRes)
	}

	// Create a specialist and promote it via set_lead
	rec = doAuthedJSON(t, h, srv.Token, http.MethodPost, "/api/agents", `{"id":"director","name":"Tech Director","tier":"specialist","avatar":"diamond","color":"#A78BFA","provider":"fast"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("save director = %d: %s", rec.Code, rec.Body.String())
	}
	rec = doAuthedJSON(t, h, srv.Token, http.MethodPost, "/api/agents", `{"action":"set_lead","id":"director"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("set_lead = %d: %s", rec.Code, rec.Body.String())
	}
	var leadRes struct {
		LeadAgentID string                `json:"lead_agent_id"`
		Agents      []config.AgentProfile `json:"agents"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &leadRes); err != nil {
		t.Fatal(err)
	}
	if leadRes.LeadAgentID != "director" {
		t.Fatalf("expected lead_agent_id=director, got %q", leadRes.LeadAgentID)
	}
	for _, ag := range leadRes.Agents {
		if ag.ID == "ceo" && ag.IsLead {
			t.Fatalf("expected old CEO IsLead cleared after set_lead: %+v", ag)
		}
		if ag.ID == "director" && (!ag.IsLead || !ag.CanAutoHire) {
			t.Fatalf("expected director promoted cleanly: %+v", ag)
		}
	}
}
