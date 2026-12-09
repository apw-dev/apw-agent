package desktop

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/apiwat/apw-agent/internal/mcpserver"
)

func TestDesktopMCPStartStopAndCopyURL(t *testing.T) {
	tmp := t.TempDir()
	ws := filepath.Join(tmp, "repo")
	if err := os.MkdirAll(ws, 0o755); err != nil {
		t.Fatal(err)
	}
	cfgPath := filepath.Join(ws, "apw.json")
	if err := os.WriteFile(cfgPath, []byte(`{"workspace":"."}`), 0o644); err != nil {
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

