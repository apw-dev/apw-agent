package desktop

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/apw-dev/apw-agent/internal/app"
	"github.com/apw-dev/apw-agent/internal/config"
	"github.com/apw-dev/apw-agent/internal/session"
	"github.com/apw-dev/apw-agent/internal/store"
)

func stubDiscovery(t *testing.T, keys ...string) *int {
	t.Helper()
	calls := 0
	prev := discoverModels
	discoverModels = func(_ string, cfg *config.Config) {
		calls++
		for _, k := range keys {
			cfg.Providers[k] = config.ProviderConfig{Type: config.ProviderAGY, Model: strings.TrimPrefix(k, "agy:")}
		}
	}
	t.Cleanup(func() { discoverModels = prev })
	return &calls
}

func TestDiscoverProvidersOnFirstLaunchAddsModelsAndKeepsRoles(t *testing.T) {
	t.Setenv("ANTHROPIC_API_KEY", "")
	stubDiscovery(t, "agy:gemini-3.8-flash-high")
	cfgPath := filepath.Join(t.TempDir(), "apw.json") // no file yet: a first launch
	added, err := DiscoverProviders(cfgPath)
	if err != nil {
		t.Fatal(err)
	}
	if len(added) != 1 || added[0] != "agy:gemini-3.8-flash-high" {
		t.Fatalf("added = %v", added)
	}
	cfg, err := config.Load(cfgPath)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := cfg.Providers["agy:gemini-3.8-flash-high"]; !ok {
		t.Fatalf("discovered model not saved: %v", cfg.Providers)
	}
	if cfg.Roles.Architect != config.BuiltinProvider || cfg.Roles.Reflex != config.BuiltinProvider {
		t.Fatalf("discovery must leave roles for the user: %+v", cfg.Roles)
	}
}

func TestDiscoverProvidersLeavesConfiguredWorkspaceAlone(t *testing.T) {
	calls := stubDiscovery(t, "agy:new-model")
	cfgPath := filepath.Join(t.TempDir(), "apw.json")
	body := `{"workspace": ".", "providers": {"m": {"type": "agy", "model": "gemini-3.8-flash-high"}}, "roles": {"architect": "m", "reflex": "m"}}`
	if err := os.WriteFile(cfgPath, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	if added, err := DiscoverProviders(cfgPath); err != nil || len(added) != 0 || *calls != 0 {
		t.Fatalf("added=%v err=%v calls=%d", added, err, *calls)
	}
	if got, _ := os.ReadFile(cfgPath); string(got) != body {
		t.Fatalf("configured workspace was rewritten:\n%s", got)
	}
}

// noModelBackend rejects submissions the way app.Service does without a connected model.
type noModelBackend struct{ stubBackend }

func (b *noModelBackend) Submit(context.Context, string, app.Request) (*store.Job, error) {
	return nil, fmt.Errorf("%w: the architect and reflex role uses the built-in placeholder", app.ErrNoModelConnected)
}

func TestRunWithoutModelReportsNoModel(t *testing.T) {
	ws := t.TempDir()
	cfgPath := filepath.Join(t.TempDir(), "apw.json")
	if err := os.WriteFile(cfgPath, []byte(`{"workspace": `+mustQuote(ws)+`, "policy": {"trusted": true}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	e := serve(t, ws, cfgPath, &noModelBackend{stubBackend{jobs: map[string]*store.Job{}}})
	status, body := e.do("POST", "/api/run", `{"request_id":"r1","instruction":"x","mode":"review"}`)
	if status != http.StatusConflict || !strings.Contains(string(body), `"no_model"`) || !strings.Contains(string(body), "no model is connected") {
		t.Fatalf("status=%d body=%s", status, body)
	}
}

func TestProviderSettingsStoreEachAPIKeyOutsideWorkspaceConfig(t *testing.T) {
	e := newEnv(t, true, "")
	secret := "test-provider-secret-12345"
	status, response := e.do("POST", "/api/providers", `{"key":"personal-openai","type":"openai","endpoint":"https://api.openai.com/v1","model":"gpt-4.1-mini","api_key":"`+secret+`"}`)
	if status != http.StatusOK {
		t.Fatalf("save provider status=%d body=%s", status, response)
	}
	if strings.Contains(string(response), secret) {
		t.Fatal("provider response exposed the raw API key")
	}
	cfg, err := config.Load(e.cfgPath)
	if err != nil {
		t.Fatal(err)
	}
	provider := cfg.Providers["personal-openai"]
	if provider.APIKeyEnv == "" || provider.APIKeyEnv == "OPENAI_API_KEY" {
		t.Fatalf("provider key must use a distinct credential reference: %+v", provider)
	}
	if got := config.LoadSavedKey(e.ws, provider.APIKeyEnv); got != secret {
		t.Fatalf("saved key = %q", got)
	}
	configData, err := os.ReadFile(e.cfgPath)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(configData), secret) {
		t.Fatal("apw.json contains the raw API key")
	}
	status, payload := e.do("GET", "/api/providers", "")
	if status != http.StatusOK || !strings.Contains(string(payload), `"credential_set":true`) {
		t.Fatalf("provider status endpoint status=%d body=%s", status, payload)
	}
}

func TestProviderSettingsCannotDeleteProviderUsedByRole(t *testing.T) {
	e := newEnv(t, true, "")
	status, body := e.do("POST", "/api/providers", `{"action":"delete","key":"m"}`)
	if status != http.StatusConflict || !strings.Contains(string(body), "provider_in_use") {
		t.Fatalf("status=%d body=%s", status, body)
	}
}

func TestAgentConversationButtonsReuseTheirExistingRoom(t *testing.T) {
	e := newEnv(t, true, "")
	create := func(request string) string {
		t.Helper()
		status, body := e.do("POST", "/api/sessions", request)
		if status != http.StatusOK {
			t.Fatalf("create conversation status=%d body=%s", status, body)
		}
		id, _ := asMap(t, body)["id"].(string)
		if id == "" {
			t.Fatalf("missing conversation ID: %s", body)
		}
		return id
	}
	reflex := create(`{"kind":"direct","agent":"reflex","reuse":true}`)
	if got := create(`{"kind":"direct","agent":"reflex","reuse":true}`); got != reflex {
		t.Fatalf("Reflex chat created twice: %q then %q", reflex, got)
	}
	architect := create(`{"kind":"direct","agent":"architect","reuse":true}`)
	if architect == reflex {
		t.Fatal("Architect and Reflex must have separate conversations")
	}
	group := create(`{"kind":"group","reuse":true}`)
	if got := create(`{"kind":"group","reuse":true}`); got != group {
		t.Fatalf("group chat created twice: %q then %q", group, got)
	}
}

func TestNewConversationReusesBlankRoomUntilFirstMessage(t *testing.T) {
	e := newEnv(t, true, "")
	create := func() string {
		t.Helper()
		status, body := e.do("POST", "/api/sessions", `{"kind":"direct","agent":"architect","reuse_empty":true}`)
		if status != http.StatusOK {
			t.Fatalf("create conversation status=%d body=%s", status, body)
		}
		return asMap(t, body)["id"].(string)
	}
	first := create()
	if second := create(); second != first {
		t.Fatalf("repeated New Conversation created another blank room: %q then %q", first, second)
	}
	sess, err := session.Load(e.ws, app.SessionFileID(desktopOwner, first))
	if err != nil {
		t.Fatal(err)
	}
	sess.RecordTurn(session.Turn{Instruction: "first message"})
	if err := sess.Save(); err != nil {
		t.Fatal(err)
	}
	third := create()
	if third == first {
		t.Fatal("New Conversation should create a fresh room after the blank room has a message")
	}
	if fourth := create(); fourth != third {
		t.Fatalf("repeated New Conversation created a second blank room: %q then %q", third, fourth)
	}
}
