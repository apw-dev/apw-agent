package mcpserver

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestConfigNewDefaultsAndExplicitPersistence(t *testing.T) {
	tmp := t.TempDir()
	cfgPath := filepath.Join(tmp, "mcp.json")

	before := time.Now().UTC().Add(-2 * time.Second)
	cfg, err := LoadConfig(cfgPath)
	after := time.Now().UTC().Add(2 * time.Second)
	if err != nil {
		t.Fatalf("LoadConfig new file failed: %v", err)
	}

	if cfg.RunCommandAllowed() {
		t.Fatal("expected new config RunCommandAllowed() to be false")
	}
	if cfg.RunCommandEnabled == nil || *cfg.RunCommandEnabled {
		t.Fatalf("expected new config RunCommandEnabled pointer to be *false, got %v", cfg.RunCommandEnabled)
	}
	if !cfg.RequireAPWApproval {
		t.Fatal("expected new config RequireAPWApproval to be true")
	}
	if cfg.SkipClientConfirm {
		t.Fatal("expected new config SkipClientConfirm to be false")
	}
	if cfg.TokenTTLHoursValue() != 168 {
		t.Fatalf("expected new config TokenTTLHours to be 168, got %d", cfg.TokenTTLHoursValue())
	}
	if cfg.TokenIssuedAt.IsZero() || cfg.TokenIssuedAt.Before(before) || cfg.TokenIssuedAt.After(after) {
		t.Fatalf("expected new config TokenIssuedAt near now, got %v", cfg.TokenIssuedAt)
	}

	// Explicit false for RequireAPWApproval, false for RunCommandEnabled, and 0 for TokenTTLHours
	// must survive SaveConfig -> LoadConfig round-trips.
	cfg.RequireAPWApproval = false
	cfg.RunCommandEnabled = boolPtr(false)
	cfg.TokenTTLHours = intPtr(0)
	if err := SaveConfig(cfgPath, cfg); err != nil {
		t.Fatalf("SaveConfig failed: %v", err)
	}

	rawBytes, err := os.ReadFile(cfgPath)
	if err != nil {
		t.Fatal(err)
	}
	rawStr := string(rawBytes)
	if !strings.Contains(rawStr, `"require_apw_approval": false`) {
		t.Fatalf("expected explicit require_apw_approval: false in saved JSON:\n%s", rawStr)
	}
	if !strings.Contains(rawStr, `"run_command_enabled": false`) {
		t.Fatalf("expected explicit run_command_enabled: false in saved JSON:\n%s", rawStr)
	}
	if !strings.Contains(rawStr, `"token_ttl_hours": 0`) {
		t.Fatalf("expected explicit token_ttl_hours: 0 in saved JSON:\n%s", rawStr)
	}

	reloaded, err := LoadConfig(cfgPath)
	if err != nil {
		t.Fatalf("LoadConfig reload failed: %v", err)
	}
	if reloaded.RequireAPWApproval {
		t.Fatal("expected explicit require_apw_approval=false to remain false after reload")
	}
	if reloaded.RunCommandAllowed() {
		t.Fatal("expected explicit run_command_enabled=false to remain false after reload")
	}
	if reloaded.TokenTTLHoursValue() != 0 {
		t.Fatalf("expected explicit token_ttl_hours=0 to remain 0 after reload, got %d", reloaded.TokenTTLHoursValue())
	}
}

func TestConfigMigrationFromLegacyJSON(t *testing.T) {
	tmp := t.TempDir()
	cfgPath := filepath.Join(tmp, "mcp.json")

	legacyJSON := `{
  "port": 18790,
  "require_auth": true,
  "skip_client_confirm": true,
  "token": "apw_mcp_legacy_token"
}
`
	if err := os.WriteFile(cfgPath, []byte(legacyJSON), 0o600); err != nil {
		t.Fatal(err)
	}

	before := time.Now().UTC().Add(-2 * time.Second)
	cfg, err := LoadConfig(cfgPath)
	after := time.Now().UTC().Add(2 * time.Second)
	if err != nil {
		t.Fatalf("LoadConfig legacy file failed: %v", err)
	}

	if !cfg.RunCommandAllowed() {
		t.Fatal("expected migrated legacy config without run_command_enabled to allow run_command (true)")
	}
	if !cfg.RequireAPWApproval {
		t.Fatal("expected migrated legacy config without require_apw_approval to default to true")
	}
	if !cfg.SkipClientConfirm {
		t.Fatal("expected explicit skip_client_confirm=true in legacy config to be preserved")
	}
	if cfg.TokenTTLHoursValue() != 168 {
		t.Fatalf("expected migrated legacy config without token_ttl_hours to default to 168, got %d", cfg.TokenTTLHoursValue())
	}
	if cfg.TokenIssuedAt.IsZero() || cfg.TokenIssuedAt.Before(before) || cfg.TokenIssuedAt.After(after) {
		t.Fatalf("expected migrated legacy config without token_issued_at to initialize TokenIssuedAt to now, got %v", cfg.TokenIssuedAt)
	}

	// Next save explicitly persists migrated fields.
	if err := SaveConfig(cfgPath, cfg); err != nil {
		t.Fatalf("SaveConfig after migration failed: %v", err)
	}
	raw, err := os.ReadFile(cfgPath)
	if err != nil {
		t.Fatal(err)
	}
	var disk map[string]any
	if err := json.Unmarshal(raw, &disk); err != nil {
		t.Fatal(err)
	}
	if v, ok := disk["run_command_enabled"].(bool); !ok || !v {
		t.Fatalf("expected run_command_enabled=true saved explicitly after migration, got %v", disk["run_command_enabled"])
	}
	if v, ok := disk["require_apw_approval"].(bool); !ok || !v {
		t.Fatalf("expected require_apw_approval=true saved explicitly after migration, got %v", disk["require_apw_approval"])
	}
}

func TestNewManagerPersistsLegacyMigrationWithoutRewritingCompleteOrMissingFiles(t *testing.T) {
	tmp := t.TempDir()

	// 1. Missing file: NewManager must not create it on disk.
	missingPath := filepath.Join(tmp, "missing-mcp.json")
	_ = NewManager(missingPath)
	if _, err := os.Stat(missingPath); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected NewManager not to create missing config file, got err=%v", err)
	}

	// 2. Legacy file missing new keys: NewManager migrates and saves once; second NewManager keeps token_issued_at unchanged.
	legacyPath := filepath.Join(tmp, "legacy-mcp.json")
	legacyJSON := `{
  "port": 18790,
  "require_auth": true,
  "skip_client_confirm": true,
  "token": "apw_mcp_legacy_persist_test"
}
`
	if err := os.WriteFile(legacyPath, []byte(legacyJSON), 0o600); err != nil {
		t.Fatal(err)
	}

	m1 := NewManager(legacyPath)
	migratedBytes, err := os.ReadFile(legacyPath)
	if err != nil {
		t.Fatalf("expected migrated config on disk, read err=%v", err)
	}
	var disk map[string]any
	if err := json.Unmarshal(migratedBytes, &disk); err != nil {
		t.Fatalf("failed to parse migrated JSON: %v", err)
	}
	if v, ok := disk["run_command_enabled"].(bool); !ok || !v {
		t.Fatalf("expected persisted run_command_enabled=true, got %v", disk["run_command_enabled"])
	}
	if v, ok := disk["require_apw_approval"].(bool); !ok || !v {
		t.Fatalf("expected persisted require_apw_approval=true, got %v", disk["require_apw_approval"])
	}
	if v, ok := disk["token_ttl_hours"].(float64); !ok || int(v) != 168 {
		t.Fatalf("expected persisted token_ttl_hours=168, got %v", disk["token_ttl_hours"])
	}
	issuedRaw, _ := disk["token_issued_at"].(string)
	if strings.TrimSpace(issuedRaw) == "" {
		t.Fatalf("expected non-empty token_issued_at on disk, got %v", disk["token_issued_at"])
	}
	parsedIssued, err := time.Parse(time.RFC3339Nano, issuedRaw)
	if err != nil || parsedIssued.IsZero() {
		t.Fatalf("expected valid non-zero token_issued_at on disk, got %q (err=%v)", issuedRaw, err)
	}

	// Backdate mtime to detect any unwanted rewrite on subsequent NewManager calls.
	past := time.Now().Add(-10 * time.Second).Truncate(time.Second)
	if err := os.Chtimes(legacyPath, past, past); err != nil {
		t.Fatal(err)
	}

	m2 := NewManager(legacyPath)
	if !m2.cfg.TokenIssuedAt.Equal(m1.cfg.TokenIssuedAt) {
		t.Fatalf("expected second NewManager to keep token_issued_at unchanged: first=%v second=%v", m1.cfg.TokenIssuedAt, m2.cfg.TokenIssuedAt)
	}
	afterSecondBytes, err := os.ReadFile(legacyPath)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(migratedBytes, afterSecondBytes) {
		t.Fatalf("expected second NewManager not to rewrite migrated file")
	}
	stAfterSecond, err := os.Stat(legacyPath)
	if err != nil {
		t.Fatal(err)
	}
	if !stAfterSecond.ModTime().Equal(past) {
		t.Fatalf("expected second NewManager not to modify file mtime: want %v, got %v", past, stAfterSecond.ModTime())
	}

	// 3. File already complete (including custom formatting/values): NewManager must not rewrite it.
	completePath := filepath.Join(tmp, "complete-mcp.json")
	completeRaw := []byte(`{
  "port": 18790,
  "require_auth": true,
  "require_apw_approval": false,
  "skip_client_confirm": false,
  "run_command_enabled": false,
  "token": "apw_mcp_complete_token",
  "token_ttl_hours": 24,
  "token_issued_at": "2026-12-10T08:00:00Z",
  "custom_formatting_check": true
}
`)
	if err := os.WriteFile(completePath, completeRaw, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(completePath, past, past); err != nil {
		t.Fatal(err)
	}

	_ = NewManager(completePath)
	gotCompleteRaw, err := os.ReadFile(completePath)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(completeRaw, gotCompleteRaw) {
		t.Fatalf("expected NewManager not to rewrite complete config file:\nwant:\n%s\ngot:\n%s", string(completeRaw), string(gotCompleteRaw))
	}
	stComplete, err := os.Stat(completePath)
	if err != nil {
		t.Fatal(err)
	}
	if !stComplete.ModTime().Equal(past) {
		t.Fatalf("expected complete file mtime unchanged: want %v, got %v", past, stComplete.ModTime())
	}

	// 4. Invalid/empty values (null approval, negative TTL, zero issued_at, empty token) trigger needsSave=true and persist fixes.
	invalidPath := filepath.Join(tmp, "invalid-fields-mcp.json")
	invalidJSON := `{
  "port": 18790,
  "require_auth": true,
  "require_apw_approval": null,
  "skip_client_confirm": false,
  "run_command_enabled": false,
  "token": "   ",
  "token_ttl_hours": -5,
  "token_issued_at": "0001-01-01T00:00:00Z"
}
`
	if err := os.WriteFile(invalidPath, []byte(invalidJSON), 0o600); err != nil {
		t.Fatal(err)
	}
	mInvalid := NewManager(invalidPath)
	if !mInvalid.cfg.RequireAPWApproval || mInvalid.cfg.TokenTTLHoursValue() != 168 || mInvalid.cfg.TokenIssuedAt.IsZero() || strings.TrimSpace(mInvalid.cfg.Token) == "" {
		t.Fatalf("expected invalid fields repaired in memory, got %+v", mInvalid.cfg)
	}
	repairedCfg, needsSaveAfter, err := loadConfig(invalidPath)
	if err != nil {
		t.Fatalf("loadConfig after repair failed: %v", err)
	}
	if needsSaveAfter {
		t.Fatal("expected needsSave=false after NewManager persisted repaired config")
	}
	if !repairedCfg.RequireAPWApproval || repairedCfg.TokenTTLHoursValue() != 168 || repairedCfg.TokenIssuedAt.IsZero() || repairedCfg.Token != mInvalid.cfg.Token {
		t.Fatalf("unexpected repaired config reloaded from disk: %+v", repairedCfg)
	}
}
