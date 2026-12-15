package desktop

import (
	"encoding/json"
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"github.com/apw-dev/apw-agent/internal/config"
)

func TestAgentTemplatesGetSaveUpsertDeleteAndValidation(t *testing.T) {
	appData := t.TempDir()
	t.Setenv("APW_GLOBAL_AGENTS_PATH", filepath.Join(appData, "agents.json"))
	srv, h := newAgentsTestServer(t)

	// 1. Initial GET returns empty templates list
	rec := doAuthedJSON(t, h, srv.Token, http.MethodGet, "/api/agent-templates", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/agent-templates = %d: %s", rec.Code, rec.Body.String())
	}
	var listRes struct {
		Templates []config.AgentTemplate `json:"templates"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &listRes); err != nil {
		t.Fatal(err)
	}
	if len(listRes.Templates) != 0 {
		t.Fatalf("expected 0 initial templates, got %+v", listRes.Templates)
	}

	// 2. Save with empty or whitespace name fails validation
	rec = doAuthedJSON(t, h, srv.Token, http.MethodPost, "/api/agent-templates", `{"action":"save","template":{"name":"   "}}`)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty template name, got %d: %s", rec.Code, rec.Body.String())
	}

	// 3. Save with name > 80 characters fails validation
	longName := strings.Repeat("a", 81)
	rec = doAuthedJSON(t, h, srv.Token, http.MethodPost, "/api/agent-templates", `{"action":"save","template":{"name":"`+longName+`"}}`)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for >80 char template name, got %d: %s", rec.Code, rec.Body.String())
	}

	// 4. Save valid template with portable unknown provider and unknown tier -> tier normalized to specialist, provider preserved
	rec = doAuthedJSON(t, h, srv.Token, http.MethodPost, "/api/agent-templates", `{
		"action": "save",
		"template": {
			"name": "  Security Auditor  ",
			"role": "AppSec",
			"tier": "unknown-tier",
			"capabilities": ["audit", " ", "review"],
			"provider": "portable-other-workspace-provider",
			"system_prompt": "Check auth and SQL injection.",
			"avatar": "diamond",
			"expression": "sparkle",
			"color": "#A855F7"
		}
	}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("save template = %d: %s", rec.Code, rec.Body.String())
	}
	var saveRes struct {
		Templates []config.AgentTemplate `json:"templates"`
		Template  config.AgentTemplate   `json:"template"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &saveRes); err != nil {
		t.Fatal(err)
	}
	if saveRes.Template.ID != "security-auditor" || saveRes.Template.Name != "Security Auditor" {
		t.Fatalf("unexpected saved template identity: %+v", saveRes.Template)
	}
	if saveRes.Template.Tier != "specialist" || saveRes.Template.Provider != "portable-other-workspace-provider" {
		t.Fatalf("unexpected tier/provider normalization: %+v", saveRes.Template)
	}
	if len(saveRes.Template.Capabilities) != 2 || saveRes.Template.CreatedAt.IsZero() {
		t.Fatalf("unexpected capabilities/created_at: %+v", saveRes.Template)
	}

	// 5. Save second template with same name and empty id -> unique slug generated ("security-auditor-2")
	rec = doAuthedJSON(t, h, srv.Token, http.MethodPost, "/api/agent-templates", `{
		"action": "save",
		"template": {"name": "Security Auditor", "tier": "CEO"}
	}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("save duplicate-name template = %d: %s", rec.Code, rec.Body.String())
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &saveRes); err != nil {
		t.Fatal(err)
	}
	if saveRes.Template.ID != "security-auditor-2" || saveRes.Template.Tier != "ceo" || len(saveRes.Templates) != 2 {
		t.Fatalf("expected unique id security-auditor-2 and tier ceo, got %+v", saveRes)
	}

	// 6. Upsert existing template by id preserves count and updates fields
	rec = doAuthedJSON(t, h, srv.Token, http.MethodPost, "/api/agent-templates", `{
		"action": "save",
		"template": {"id": "security-auditor", "name": "Security Lead", "tier": "lead", "provider": ""}
	}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("upsert template = %d: %s", rec.Code, rec.Body.String())
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &saveRes); err != nil {
		t.Fatal(err)
	}
	if len(saveRes.Templates) != 2 || saveRes.Template.Name != "Security Lead" || saveRes.Template.Tier != "lead" {
		t.Fatalf("unexpected upsert result: %+v", saveRes)
	}

	// 7. GET reflects saved templates
	rec = doAuthedJSON(t, h, srv.Token, http.MethodGet, "/api/agent-templates", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/agent-templates = %d: %s", rec.Code, rec.Body.String())
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &listRes); err != nil {
		t.Fatal(err)
	}
	if len(listRes.Templates) != 2 {
		t.Fatalf("expected 2 templates, got %+v", listRes.Templates)
	}

	// 8. Delete validation: missing id -> 400, unknown id -> 404
	rec = doAuthedJSON(t, h, srv.Token, http.MethodPost, "/api/agent-templates", `{"action":"delete","id":""}`)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty delete id, got %d: %s", rec.Code, rec.Body.String())
	}
	rec = doAuthedJSON(t, h, srv.Token, http.MethodPost, "/api/agent-templates", `{"action":"delete","id":"does-not-exist"}`)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for missing delete id, got %d: %s", rec.Code, rec.Body.String())
	}

	// 9. Delete existing template removes it cleanly
	rec = doAuthedJSON(t, h, srv.Token, http.MethodPost, "/api/agent-templates", `{"action":"delete","id":"security-auditor"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("delete template = %d: %s", rec.Code, rec.Body.String())
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &listRes); err != nil {
		t.Fatal(err)
	}
	if len(listRes.Templates) != 1 || listRes.Templates[0].ID != "security-auditor-2" {
		t.Fatalf("unexpected templates after delete: %+v", listRes.Templates)
	}

	// 10. Invalid action returns 400
	rec = doAuthedJSON(t, h, srv.Token, http.MethodPost, "/api/agent-templates", `{"action":"bogus"}`)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid action, got %d: %s", rec.Code, rec.Body.String())
	}
}
