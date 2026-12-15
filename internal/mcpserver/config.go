package mcpserver

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/apw-dev/apw-agent/internal/surgeon"
)

const (
	defaultMCPPort       = 18790
	defaultTokenTTLHours = 168
)

// Config persists the user's MCP Server exposure settings under %APPDATA%\APW\mcp.json.
type Config struct {
	Port               int             `json:"port"`
	RequireAuth        bool            `json:"require_auth"`
	RequireAPWApproval bool            `json:"require_apw_approval"`
	SkipClientConfirm  bool            `json:"skip_client_confirm"`
	RunCommandEnabled  *bool           `json:"run_command_enabled,omitempty"`
	Token              string          `json:"token"`
	TokenTTLHours      *int            `json:"token_ttl_hours,omitempty"`
	TokenIssuedAt      time.Time       `json:"token_issued_at,omitempty"`
	AutoStart          bool            `json:"auto_start,omitempty"`
	CustomPublicURL    string          `json:"custom_public_url,omitempty"`
	TunnelToken        string          `json:"tunnel_token,omitempty"`
	EnabledAgents      map[string]bool `json:"enabled_agents,omitempty"`
}

func intPtr(v int) *int { return &v }

// RunCommandAllowed reports whether MCP run_command tool execution is enabled.
func (c Config) RunCommandAllowed() bool {
	if c.RunCommandEnabled == nil {
		return false
	}
	return *c.RunCommandEnabled
}

// TokenTTLHoursValue returns the configured token lifetime in hours (0 means never expires).
func (c Config) TokenTTLHoursValue() int {
	if c.TokenTTLHours == nil {
		return defaultTokenTTLHours
	}
	return *c.TokenTTLHours
}

// DefaultConfigPath returns %APPDATA%\APW\mcp.json (or APW_MCP_CONFIG_PATH when overridden).
func DefaultConfigPath() (string, error) {
	if override := strings.TrimSpace(os.Getenv("APW_MCP_CONFIG_PATH")); override != "" {
		return override, nil
	}
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "APW", "mcp.json"), nil
}

func generateToken() string {
	var raw [24]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "apw-mcp-fallback-token"
	}
	return "apw_mcp_" + hex.EncodeToString(raw[:])
}

func defaultConfig() Config {
	return Config{
		Port:               defaultMCPPort,
		RequireAuth:        true,
		RequireAPWApproval: true,
		SkipClientConfirm:  false,
		RunCommandEnabled:  boolPtr(false),
		Token:              generateToken(),
		TokenTTLHours:      intPtr(defaultTokenTTLHours),
		TokenIssuedAt:      time.Now().UTC(),
		EnabledAgents:      map[string]bool{},
	}
}

func isJSONNull(raw json.RawMessage) bool {
	return bytes.Equal(bytes.TrimSpace(raw), []byte("null"))
}

// LoadConfig reads the persisted MCP configuration, filling sensible defaults if missing.
func LoadConfig(path string) (Config, error) {
	cfg, _, err := loadConfig(path)
	return cfg, err
}

func loadConfig(path string) (Config, bool, error) {
	cfg := defaultConfig()
	if strings.TrimSpace(path) == "" {
		return cfg, false, nil
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return cfg, false, nil
	}
	if err != nil {
		return cfg, false, err
	}
	if len(strings.TrimSpace(string(data))) == 0 {
		return cfg, false, nil
	}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(data, &raw); err != nil {
		return cfg, false, err
	}
	if err := json.Unmarshal(data, &cfg); err != nil {
		return cfg, false, err
	}

	needsSave := false
	if raw != nil {
		// Migrate legacy configs that predate run_command_enabled by keeping run_command enabled.
		if rawRunCmd, hasRunCmd := raw["run_command_enabled"]; !hasRunCmd || isJSONNull(rawRunCmd) || cfg.RunCommandEnabled == nil {
			cfg.RunCommandEnabled = boolPtr(true)
			needsSave = true
		}
		if rawApproval, hasApproval := raw["require_apw_approval"]; !hasApproval || isJSONNull(rawApproval) {
			cfg.RequireAPWApproval = true
			needsSave = true
		}
		if rawTTL, hasTTL := raw["token_ttl_hours"]; !hasTTL || isJSONNull(rawTTL) || cfg.TokenTTLHours == nil || *cfg.TokenTTLHours < 0 {
			cfg.TokenTTLHours = intPtr(defaultTokenTTLHours)
			needsSave = true
		}
		if rawIssuedAt, hasIssuedAt := raw["token_issued_at"]; !hasIssuedAt || isJSONNull(rawIssuedAt) || cfg.TokenIssuedAt.IsZero() {
			cfg.TokenIssuedAt = time.Now().UTC()
			needsSave = true
		}
		if rawTok, hasTok := raw["token"]; !hasTok || isJSONNull(rawTok) || strings.TrimSpace(cfg.Token) == "" {
			cfg.Token = generateToken()
			cfg.TokenIssuedAt = time.Now().UTC()
			needsSave = true
		}
	} else {
		needsSave = true
		if cfg.RunCommandEnabled == nil {
			cfg.RunCommandEnabled = boolPtr(true)
		}
		if cfg.TokenTTLHours == nil || *cfg.TokenTTLHours < 0 {
			cfg.TokenTTLHours = intPtr(defaultTokenTTLHours)
		}
		if cfg.TokenIssuedAt.IsZero() {
			cfg.TokenIssuedAt = time.Now().UTC()
		}
	}
	if cfg.Port <= 0 || cfg.Port > 65535 {
		cfg.Port = defaultMCPPort
	}
	if strings.TrimSpace(cfg.Token) == "" {
		cfg.Token = generateToken()
		cfg.TokenIssuedAt = time.Now().UTC()
		needsSave = true
	}
	if cfg.TokenIssuedAt.IsZero() {
		cfg.TokenIssuedAt = time.Now().UTC()
		needsSave = true
	}
	if cfg.EnabledAgents == nil {
		cfg.EnabledAgents = map[string]bool{}
	}
	return cfg, needsSave, nil
}

// SaveConfig writes the MCP configuration atomically.
func SaveConfig(path string, cfg Config) error {
	if strings.TrimSpace(path) == "" {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	if cfg.Port <= 0 || cfg.Port > 65535 {
		cfg.Port = defaultMCPPort
	}
	if strings.TrimSpace(cfg.Token) == "" {
		cfg.Token = generateToken()
	}
	if cfg.EnabledAgents == nil {
		cfg.EnabledAgents = map[string]bool{}
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	return surgeon.WriteFileAtomic(path, data, 0o600)
}

