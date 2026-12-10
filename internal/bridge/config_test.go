package bridge

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestLoadConfig_SpecExampleAndDefaults(t *testing.T) {
	t.Run("full spec example", func(t *testing.T) {
		dir := t.TempDir()
		cfgPath := filepath.Join(dir, "bridge.json")
		raw := `{
  "drive_root": "G:\\My Drive\\APW-Bridge",
  "settle_seconds": 5,
  "poll_seconds": 10,
  "max_active": 2,
  "limits": { "per_hour": 10, "per_day": 40 },
  "bridge_key_env": "APW_BRIDGE_KEY",
  "repos": {
    "apw-agent": {
      "config": "D:\\APW_Project\\apw-agent\\apw.json",
      "allowed_modes": ["review", "preview"],
      "include_diff": false
    }
  }
}`
		if err := os.WriteFile(cfgPath, []byte(raw), 0o600); err != nil {
			t.Fatal(err)
		}
		cfg, err := LoadConfig(cfgPath)
		if err != nil {
			t.Fatalf("LoadConfig failed: %v", err)
		}
		if cfg.DriveRoot != `G:\My Drive\APW-Bridge` || cfg.BridgeKeyEnv != "APW_BRIDGE_KEY" {
			t.Fatalf("unexpected config: %+v", cfg)
		}
		repo, ok := cfg.Repos["apw-agent"]
		if !ok || len(repo.AllowedModes) != 2 {
			t.Fatalf("unexpected repo config: %+v", cfg.Repos)
		}
	})

	t.Run("defaults applied when zero or missing and paths not checked on disk", func(t *testing.T) {
		t.Setenv("APW_BRIDGE_KEY", "should-not-be-needed-or-read")
		dir := t.TempDir()
		cfgPath := filepath.Join(dir, "bridge.json")
		raw := `{
  "drive_root": "Z:\\DoesNotExist\\APW-Bridge",
  "bridge_key_env": "UNSET_BRIDGE_KEY_ENV",
  "repos": {
    "my_repo-1": {
      "config": "Z:\\DoesNotExist\\apw.json",
      "allowed_modes": ["review"]
    }
  }
}`
		if err := os.WriteFile(cfgPath, []byte(raw), 0o600); err != nil {
			t.Fatal(err)
		}
		cfg, err := LoadConfig(cfgPath)
		if err != nil {
			t.Fatalf("LoadConfig failed: %v", err)
		}
		if cfg.SettleSeconds != 5 {
			t.Errorf("SettleSeconds = %d, want 5", cfg.SettleSeconds)
		}
		if cfg.PollSeconds != 10 {
			t.Errorf("PollSeconds = %d, want 10", cfg.PollSeconds)
		}
		if cfg.MaxActive != 2 {
			t.Errorf("MaxActive = %d, want 2", cfg.MaxActive)
		}
		if cfg.Limits.PerHour != 10 {
			t.Errorf("Limits.PerHour = %d, want 10", cfg.Limits.PerHour)
		}
		if cfg.Limits.PerDay != 40 {
			t.Errorf("Limits.PerDay = %d, want 40", cfg.Limits.PerDay)
		}
	})
}

func TestLoadConfig_ValidationErrors(t *testing.T) {
	cases := []struct {
		name    string
		json    string
		wantErr string
	}{
		{
			name:    "empty drive_root",
			json:    `{"drive_root": "   "}`,
			wantErr: "drive_root",
		},
		{
			name:    "unknown top-level field",
			json:    `{"drive_root": "C:\\bridge", "unexpected": 123}`,
			wantErr: "unknown field",
		},
		{
			name:    "unknown repo field",
			json:    `{"drive_root": "C:\\bridge", "repos": {"apw": {"allowed_modes": ["review"], "extra": true}}}`,
			wantErr: "unknown field",
		},
		{
			name:    "execute mode refused",
			json:    `{"drive_root": "C:\\bridge", "repos": {"apw": {"allowed_modes": ["review", "execute"]}}}`,
			wantErr: "execute",
		},
		{
			name:    "verify mode refused",
			json:    `{"drive_root": "C:\\bridge", "repos": {"apw": {"allowed_modes": ["verify"]}}}`,
			wantErr: "verify",
		},
		{
			name:    "empty allowed_modes refused",
			json:    `{"drive_root": "C:\\bridge", "repos": {"apw": {"allowed_modes": []}}}`,
			wantErr: "allowed_modes",
		},
		{
			name:    "bad repo alias slash",
			json:    `{"drive_root": "C:\\bridge", "repos": {"bad/alias": {"allowed_modes": ["review"]}}}`,
			wantErr: "alias",
		},
		{
			name:    "bad repo alias too long",
			json:    `{"drive_root": "C:\\bridge", "repos": {"` + strings.Repeat("a", 41) + `": {"allowed_modes": ["review"]}}}`,
			wantErr: "alias",
		},
		{
			name:    "negative settle_seconds refused",
			json:    `{"drive_root": "C:\\bridge", "settle_seconds": -1}`,
			wantErr: "settle_seconds",
		},
		{
			name:    "negative poll_seconds refused",
			json:    `{"drive_root": "C:\\bridge", "poll_seconds": -5}`,
			wantErr: "poll_seconds",
		},
		{
			name:    "negative max_active refused",
			json:    `{"drive_root": "C:\\bridge", "max_active": -1}`,
			wantErr: "max_active",
		},
		{
			name:    "negative per_hour refused",
			json:    `{"drive_root": "C:\\bridge", "limits": {"per_hour": -1}}`,
			wantErr: "per_hour",
		},
		{
			name:    "negative per_day refused",
			json:    `{"drive_root": "C:\\bridge", "limits": {"per_day": -1}}`,
			wantErr: "per_day",
		},
		{
			name:    "trailing JSON data refused",
			json:    `{"drive_root": "C:\\bridge"}{"extra": 1}`,
			wantErr: "trailing",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := ParseConfig([]byte(tc.json))
			if err == nil {
				t.Fatalf("expected error containing %q, got nil", tc.wantErr)
			}
			if !strings.Contains(strings.ToLower(err.Error()), strings.ToLower(tc.wantErr)) {
				t.Fatalf("error = %q, want substring %q", err.Error(), tc.wantErr)
			}
		})
	}

	t.Run("missing file returns error", func(t *testing.T) {
		if _, err := LoadConfig(filepath.Join(t.TempDir(), "missing.json")); err == nil {
			t.Fatal("expected error for missing config file")
		}
	})
}
