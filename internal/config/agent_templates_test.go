package config

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestAgentTemplatesPathAndPersistence(t *testing.T) {
	appData := t.TempDir()
	t.Setenv("APW_GLOBAL_AGENTS_PATH", "")
	t.Setenv("APPDATA", appData)
	t.Setenv("XDG_CONFIG_HOME", appData)

	globalPath, err := GlobalAgentsPath()
	if err != nil {
		t.Fatal(err)
	}
	tplPath, err := AgentTemplatesPath()
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Dir(tplPath) != filepath.Dir(globalPath) {
		t.Fatalf("AgentTemplatesPath dir = %q, want %q", filepath.Dir(tplPath), filepath.Dir(globalPath))
	}
	if filepath.Base(tplPath) != "agent-templates.json" {
		t.Fatalf("AgentTemplatesPath base = %q, want agent-templates.json", filepath.Base(tplPath))
	}

	// Missing file returns empty slice without error
	loaded, err := LoadAgentTemplates()
	if err != nil {
		t.Fatalf("LoadAgentTemplates on missing file = %v", err)
	}
	if len(loaded) != 0 {
		t.Fatalf("expected 0 templates, got %+v", loaded)
	}

	now := time.Date(2026, 12, 13, 0, 15, 0, 0, time.UTC)
	want := []AgentTemplate{
		{
			ID:           "security-reviewer",
			Name:         "Security Reviewer",
			Role:         "AppSec Auditor",
			Tier:         "specialist",
			Capabilities: []string{"audit", "review"},
			Provider:     "portable-claude",
			SystemPrompt: "Inspect auth boundaries carefully.",
			Avatar:       "diamond",
			Expression:   "sparkle",
			Color:        "#A855F7",
			CreatedAt:    now,
		},
	}
	if err := SaveAgentTemplates(want); err != nil {
		t.Fatalf("SaveAgentTemplates = %v", err)
	}
	if _, err := os.Stat(tplPath); err != nil {
		t.Fatalf("expected saved file at %q: %v", tplPath, err)
	}

	got, err := LoadAgentTemplates()
	if err != nil {
		t.Fatalf("LoadAgentTemplates = %v", err)
	}
	if len(got) != 1 || got[0].ID != want[0].ID || got[0].Name != want[0].Name || got[0].Provider != want[0].Provider || !got[0].CreatedAt.Equal(now) {
		t.Fatalf("loaded templates = %+v, want %+v", got, want)
	}

	// Overwrite atomically with empty slice
	if err := SaveAgentTemplates(nil); err != nil {
		t.Fatalf("SaveAgentTemplates(nil) = %v", err)
	}
	gotEmpty, err := LoadAgentTemplates()
	if err != nil {
		t.Fatalf("LoadAgentTemplates after nil save = %v", err)
	}
	if len(gotEmpty) != 0 {
		t.Fatalf("expected empty templates after saving nil, got %+v", gotEmpty)
	}
}

func TestAgentTemplatesPathFollowsGlobalAgentsOverride(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("APW_GLOBAL_AGENTS_PATH", filepath.Join(dir, "agents.json"))

	tplPath, err := AgentTemplatesPath()
	if err != nil {
		t.Fatal(err)
	}
	want := filepath.Join(dir, "agent-templates.json")
	if tplPath != want {
		t.Fatalf("AgentTemplatesPath = %q, want %q", tplPath, want)
	}
}
