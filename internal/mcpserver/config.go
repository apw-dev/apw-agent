package mcpserver

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"

	"github.com/apiwat/apw-agent/internal/surgeon"
)

const defaultMCPPort = 18790

// Config persists the user's MCP Server exposure settings under %APPDATA%\APW\mcp.json.
type Config struct {
	Port               int             `json:"port"`
	RequireAuth        bool            `json:"require_auth"`
	RequireAPWApproval bool            `json:"require_apw_approval,omitempty"`
	SkipClientConfirm  bool            `json:"skip_client_confirm"`
	Token              string          `json:"token"`
	AutoStart          bool            `json:"auto_start,omitempty"`
	CustomPublicURL    string          `json:"custom_public_url,omitempty"`
	TunnelToken        string          `json:"tunnel_token,omitempty"`
	EnabledAgents      map[string]bool `json:"enabled_agents,omitempty"`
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
		Port:              defaultMCPPort,
		RequireAuth:       true,
		SkipClientConfirm: true,
		Token:             generateToken(),
		EnabledAgents:     map[string]bool{},
	}
}

// LoadConfig reads the persisted MCP configuration, filling sensible defaults if missing.
func LoadConfig(path string) (Config, error) {
	cfg := defaultConfig()
	if strings.TrimSpace(path) == "" {
		return cfg, nil
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return cfg, nil
	}
	if err != nil {
		return cfg, err
	}
	if len(strings.TrimSpace(string(data))) == 0 {
		return cfg, nil
	}
	if err := json.Unmarshal(data, &cfg); err != nil {
		return cfg, err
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
	return cfg, nil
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

