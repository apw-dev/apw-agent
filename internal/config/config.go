package config

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// ProviderType identifies the backend type for a model provider.
type ProviderType string

const (
	ProviderAPI       ProviderType = "api"
	ProviderOpenAI    ProviderType = "openai"
	ProviderLocal     ProviderType = "local"
	ProviderAGY       ProviderType = "agy"
	ProviderClaudeCLI ProviderType = "claude-cli"
	ProviderCodexCLI  ProviderType = "codex-cli"
	ProviderMock      ProviderType = "mock"
)

// ProviderConfig defines connection and model settings for a single provider.
type ProviderConfig struct {
	Workspace  string       `json:"-"` // resolved credential root; never stored as provider config
	Type       ProviderType `json:"type"`
	Endpoint   string       `json:"endpoint,omitempty"`
	Model      string       `json:"model"`
	APIKeyEnv  string       `json:"api_key_env,omitempty"` // env var name, never the raw key
	TimeoutSec int          `json:"timeout_sec,omitempty"` // default 120
	MaxRetries *int         `json:"max_retries,omitempty"` // nil uses provider default (3)
}

// APIKey resolves the secret key from the environment variable named in APIKeyEnv, or from .apw/auth.json.
func (p ProviderConfig) APIKey() (string, error) {
	envName := strings.TrimSpace(p.APIKeyEnv)
	if envName == "" {
		return "", errors.New("config: api_key_env is not set")
	}
	if val := os.Getenv(envName); val != "" {
		return val, nil
	}
	root := p.Workspace
	if root == "" {
		root = "."
	}
	if val := LoadSavedKey(root, envName); val != "" {
		return val, nil
	}
	return "", fmt.Errorf("config: environment variable %q is not set or empty", envName)
}

// SaveAuthKey stores an API key reference locally in .apw/auth.json (which is gitignored).
func SaveAuthKey(workspace, envName, secret string) error {
	dir := filepath.Join(workspace, ".apw")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	authPath := filepath.Join(dir, "auth.json")
	keys := make(map[string]string)
	if data, err := os.ReadFile(authPath); err == nil {
		if err := json.Unmarshal(data, &keys); err != nil {
			return fmt.Errorf("read saved credentials: %w", err)
		}
		if keys == nil {
			return errors.New("saved credentials must contain a JSON object")
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	keys[strings.TrimSpace(envName)] = strings.TrimSpace(secret)
	out, err := json.MarshalIndent(keys, "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(authPath, out, 0600)
}

// LoadSavedKey reads a saved API key from .apw/auth.json if present.
func LoadSavedKey(workspace, envName string) string {
	authPath := filepath.Join(workspace, ".apw", "auth.json")
	data, err := os.ReadFile(authPath)
	if err != nil {
		return ""
	}
	var keys map[string]string
	if err := json.Unmarshal(data, &keys); err != nil {
		return ""
	}
	return strings.TrimSpace(keys[strings.TrimSpace(envName)])
}

// DeleteAuthKey removes a saved secret key from .apw/auth.json if present.
func DeleteAuthKey(workspace, envName string) error {
	authPath := filepath.Join(workspace, ".apw", "auth.json")
	data, err := os.ReadFile(authPath)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	var keys map[string]string
	if err := json.Unmarshal(data, &keys); err != nil {
		return fmt.Errorf("read saved credentials: %w", err)
	}
	delete(keys, strings.TrimSpace(envName))
	out, err := json.MarshalIndent(keys, "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(authPath, out, 0600)
}

// DefaultTelegramTokenEnv is the default environment variable and .apw/auth.json key for the Telegram bot token.
const DefaultTelegramTokenEnv = "APW_TELEGRAM_TOKEN"

// ChannelsConfig holds external messaging channel settings.
type ChannelsConfig struct {
	Telegram TelegramConfig `json:"telegram,omitzero"`
}

// TelegramConfig configures the Telegram bot channel. The raw bot token is stored in .apw/auth.json
// or read from the environment variable named in TokenEnv (default APW_TELEGRAM_TOKEN), never in apw.json.
type TelegramConfig struct {
	Enabled    bool    `json:"enabled,omitempty"`
	TokenEnv   string  `json:"token_env,omitempty"`
	AllowUsers []int64 `json:"allow_users,omitempty"`
}

// EffectiveTokenEnv returns TokenEnv or DefaultTelegramTokenEnv when unset.
func (t TelegramConfig) EffectiveTokenEnv() string {
	if env := strings.TrimSpace(t.TokenEnv); env != "" {
		return env
	}
	return DefaultTelegramTokenEnv
}

// ResolveToken resolves the Telegram bot token from the environment or .apw/auth.json.
func (t TelegramConfig) ResolveToken(workspace string) string {
	envName := t.EffectiveTokenEnv()
	if val := strings.TrimSpace(os.Getenv(envName)); val != "" {
		return val
	}
	root := workspace
	if root == "" {
		root = "."
	}
	return LoadSavedKey(root, envName)
}

// MaskSecret returns a redacted preview of a token for safe display in CLI and Desktop UI.
func MaskSecret(secret string) string {
	secret = strings.TrimSpace(secret)
	if secret == "" {
		return ""
	}
	if len(secret) <= 8 {
		return "****"
	}
	return secret[:4] + "..." + secret[len(secret)-3:]
}

// AgentProfile defines an agent persona (CEO/Lead or specialist), 3D visual identity, capabilities,
// and optional model/provider override.
type AgentProfile struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Role         string   `json:"role,omitempty"`
	Tier         string   `json:"tier,omitempty"` // "ceo" | "lead" | "specialist"
	IsLead       bool     `json:"is_lead,omitempty"`
	CanAutoHire  bool     `json:"can_auto_hire,omitempty"`
	Capabilities []string `json:"capabilities,omitempty"`
	Avatar       string   `json:"avatar,omitempty"`     // "dolphin" | "cube" | "diamond" | "blob" | "cone" | "cloud"
	Expression   string   `json:"expression,omitempty"` // "pill" | "happy" | "bubbles" | "excited" | "wink" | "sparkle" | "sleepy"
	Color        string   `json:"color,omitempty"`
	Provider     string   `json:"provider,omitempty"`
	Fallbacks    []string `json:"fallbacks,omitempty"`
	SystemPrompt string   `json:"system_prompt,omitempty"`
	AutoHired    bool     `json:"auto_hired,omitempty"`
	Ephemeral    bool     `json:"ephemeral,omitempty"`
}

// Config holds the top-level configuration for apw.
type Config struct {
	Workspace   string                    `json:"workspace"`
	Providers   map[string]ProviderConfig `json:"providers"`
	Agents      []AgentProfile            `json:"agents,omitempty"`
	LeadAgentID string                    `json:"lead_agent_id,omitempty"`
	Failover    FailoverConfig            `json:"failover,omitempty"`
	Policy      struct {
		Trusted bool `json:"trusted"`
	} `json:"policy"`
	Roles struct {
		Architect string `json:"architect"` // key in Providers
		Reflex    string `json:"reflex"`
	} `json:"roles"`
	Budget struct {
		MaxRepairs     int `json:"max_repairs"`      // default 3
		TaskTimeoutSec int `json:"task_timeout_sec"` // default 600
	} `json:"budget"`
	Retention RetentionConfig `json:"retention,omitzero"`
	Verify    VerifyConfig    `json:"verify,omitzero"`
	// WorktreeRoot is an absolute directory outside the workspace that holds task worktrees
	// (one subdirectory per workspace). Empty selects APW_WORKTREE_ROOT, else the user cache directory.
	WorktreeRoot string `json:"worktree_root,omitempty"`
	// Sandbox isolates repository commands that verification runs (install, build, test).
	Sandbox SandboxConfig `json:"sandbox,omitzero"`
	// Research lets the Architect read allowlisted documentation before planning.
	Research ResearchConfig `json:"research,omitzero"`
	// Planning asks several architect models for plans and ranks them.
	Planning PlanningConfig `json:"planning,omitzero"`
	// Orchestrator selects and bounds the Antigravity-style coordinator loop.
	Orchestrator OrchestratorConfig `json:"orchestrator,omitzero"`
	// Channels configures external messaging gateways such as Telegram.
	Channels ChannelsConfig `json:"channels,omitzero"`
	// Approval is the interactive CLI's default mode for free-text requests: "ask" (default) runs
	// and verifies, then asks before applying; "auto" applies verified changes without asking;
	// "plan" only plans; "unverified" patches without running build or test and asks before applying.
	Approval string `json:"approval,omitempty"`
}

// SandboxConfig selects how verification commands are isolated. Mode "off" (default) runs them as
// the current user; "restricted" uses a low-integrity Windows token with job limits or bubblewrap on
// Linux; "docker" runs each stage in a container with only the worktree mounted.
type SandboxConfig struct {
	Mode     string   `json:"mode,omitempty"`      // off, restricted, docker
	Image    string   `json:"image,omitempty"`     // docker image with the project toolchain
	Network  string   `json:"network,omitempty"`   // install (default): only dependency install; none; all
	MemoryMB int      `json:"memory_mb,omitempty"` // whole-stage memory cap; 0 = unlimited
	PassEnv  []string `json:"pass_env,omitempty"`  // credential-like variables to pass anyway (e.g. NPM_TOKEN)
}

// ResearchConfig enables read-only documentation lookup for planning. Fetches are HTTPS GET requests
// without credentials to allowlisted hosts only.
type ResearchConfig struct {
	Enabled      bool     `json:"enabled,omitempty"`
	Hosts        []string `json:"hosts,omitempty"`          // added to the built-in documentation allowlist
	Search       string   `json:"search,omitempty"`         // "" (none) or "brave"
	SearchKeyEnv string   `json:"search_key_env,omitempty"` // default BRAVE_API_KEY
	MaxSources   int      `json:"max_sources,omitempty"`    // default 4
}

// PlanningConfig controls multi-model planning. Proposals > 1 asks that many architect candidates
// (the architect role and its failover list) in parallel and ranks the valid plans.
type PlanningConfig struct {
	Proposals int  `json:"proposals,omitempty"`
	Judge     bool `json:"judge,omitempty"` // ask the primary architect to score the proposals too
	// Lookup offers the Architect read-only grep/glob/read before planning: "auto" (default) when
	// the code context was truncated, "always", or "off".
	Lookup string `json:"lookup,omitempty"`
	// Audit selects the domain auditors that run before planning and review: "model" (default)
	// asks the reflex model to review each domain's files, "static" only counts AST symbols,
	// "off" skips them.
	Audit string `json:"audit,omitempty"`
	// Delegates bounds the read-only subagents the planner and patch steps may start in one task:
	// 0 (default) allows 4, -1 disables delegation.
	Delegates int `json:"delegates,omitempty"`
	// Route answers a plain question (one with a question word and no request to change anything)
	// from the source in one read-only call instead of planning edits: "auto" (default) or "off".
	Route string `json:"route,omitempty"`
}

// OrchestratorConfig controls the Antigravity-style agentic coordinator loop and specialist workers.
type OrchestratorConfig struct {
	Mode       string `json:"mode,omitempty"`        // "agentic" (default) or "triad"
	MaxTurns   int    `json:"max_turns,omitempty"`   // default 12
	MaxWorkers int    `json:"max_workers,omitempty"` // default 4
	ReviewGate *bool  `json:"review_gate,omitempty"` // default true
}

// EffectiveReviewGate reports whether the orchestrator requires verification and acceptance review before finishing.
func (o OrchestratorConfig) EffectiveReviewGate() bool {
	if o.ReviewGate == nil {
		return true
	}
	return *o.ReviewGate
}

// VerifyConfig overrides the detected verification pipeline. It is how a project in
// any language (or with a custom framework) tells Reflex what proves a change works.
// Stages run in order inside the isolated worktree and only after `apw trust`.
type VerifyConfig struct {
	Stages []VerifyStage `json:"stages,omitempty"`
	// Browser controls the headless-browser page check for web projects: "auto" (default) runs it
	// when Edge or Chrome is installed, "off" disables it.
	Browser string `json:"browser,omitempty"`
}

// VerifyStage is one command; Run is an argument vector (no shell).
type VerifyStage struct {
	Name       string            `json:"name"`
	Run        []string          `json:"run"`
	Env        map[string]string `json:"env,omitempty"`
	TimeoutSec int               `json:"timeout_sec,omitempty"`
}

// RetentionConfig bounds retained task state. Zero selects the default; a negative value disables that rule.
type RetentionConfig struct {
	SucceededDays  int      `json:"succeeded_days,omitempty"`   // default 14
	FailedDays     int      `json:"failed_days,omitempty"`      // failed/cancelled/provider_unavailable; default 30
	OutboxSentDays int      `json:"outbox_sent_days,omitempty"` // delivered Telegram replies; default 7
	InboxKeep      int      `json:"inbox_keep,omitempty"`       // newest Telegram update IDs per account; default 1000
	LogMaxMB       int      `json:"log_max_mb,omitempty"`       // daemon.log rotation threshold; default 8
	AutoCleanup    bool     `json:"auto_cleanup,omitempty"`     // conservative pass at daemon startup
	ProtectTasks   []string `json:"protect_tasks,omitempty"`
}

// FailoverConfig lists explicitly allowed fallback providers, in priority order.
// Discovery makes models selectable; it does not authorize using every model.
type FailoverConfig struct {
	Reflex              []string `json:"reflex,omitempty"`
	Architect           []string `json:"architect,omitempty"`
	DirectiveTimeoutSec int      `json:"directive_timeout_sec,omitempty"`
}

// Load reads a JSON config file, applies defaults, and validates the configuration.
func Load(path string) (*Config, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read config %q: %w", path, err)
	}

	var cfg Config
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&cfg); err != nil {
		return nil, fmt.Errorf("parse config %q: %w", path, err)
	}
	if err := dec.Decode(new(any)); err != io.EOF {
		return nil, fmt.Errorf("parse config %q: trailing JSON content", path)
	}

	cfg.applyDefaults()
	cfg.bindProviders(path)
	if err := cfg.Validate(); err != nil {
		return nil, err
	}
	return &cfg, nil
}

// LoadOrDefault loads the config at path, or returns a sensible auto-configured default if the file does not exist.
// BuiltinProvider is the placeholder provider a default configuration uses when no model is
// connected. It is a mock and cannot plan or edit code.
const BuiltinProvider = "apw-builtin"

// PlaceholderRoles names the roles ("architect", "reflex") that still use the built-in
// placeholder provider.
func (c *Config) PlaceholderRoles() []string {
	var roles []string
	for _, r := range []struct{ name, key string }{{"architect", c.Roles.Architect}, {"reflex", c.Roles.Reflex}} {
		if p, ok := c.Providers[r.key]; r.key == BuiltinProvider && (!ok || p.Type == ProviderMock) {
			roles = append(roles, r.name)
		}
	}
	return roles
}

func LoadOrDefault(path string) (*Config, error) {
	if _, err := os.Stat(path); err == nil {
		return Load(path)
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, fmt.Errorf("read config %q: %w", path, err)
	}

	cfg := &Config{
		Workspace: ".",
		Providers: map[string]ProviderConfig{
			BuiltinProvider: {
				Type:       ProviderMock,
				Model:      "APW Engine",
				TimeoutSec: 30,
			},
		},
	}
	if os.Getenv("ANTHROPIC_API_KEY") != "" {
		cfg.Providers["claude-sonnet"] = ProviderConfig{
			Type:       ProviderAPI,
			Endpoint:   "https://api.anthropic.com",
			Model:      "claude-sonnet-4-20250514",
			APIKeyEnv:  "ANTHROPIC_API_KEY",
			TimeoutSec: 120,
		}
		cfg.Roles.Architect = "claude-sonnet"
		cfg.Roles.Reflex = "claude-sonnet"
	} else {
		cfg.Roles.Architect = BuiltinProvider
		cfg.Roles.Reflex = BuiltinProvider
	}
	cfg.applyDefaults()
	cfg.bindProviders(path)
	return cfg, nil
}

// Save writes the configuration to path as formatted JSON.
func (c *Config) Save(path string) error {
	c.applyDefaults()
	if err := c.Validate(); err != nil {
		return err
	}
	data, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal config: %w", err)
	}
	data = append(data, '\n')
	return writeAtomic(path, data, 0644)
}

// bindProviders keeps saved credentials relative to the configured workspace, not cwd.
func (c *Config) bindProviders(path string) {
	root := c.Workspace
	if !filepath.IsAbs(root) {
		root = filepath.Join(filepath.Dir(path), root)
	}
	if abs, err := filepath.Abs(root); err == nil {
		root = abs
	}
	for key, provider := range c.Providers {
		provider.Workspace = root
		c.Providers[key] = provider
	}
}

func writeAtomic(path string, data []byte, mode os.FileMode) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".apw-config-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if err = f.Chmod(mode); err == nil {
		_, err = f.Write(data)
	}
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(f.Name(), path)
}

// DetectStack inspects the workspace directory and returns detected languages/frameworks.
func DetectStack(workspace string) string {
	var stacks []string
	checks := []struct {
		file  string
		label string
	}{
		{"go.mod", "Go"},
		{"tsconfig.json", "TypeScript"},
		{"package.json", "Node.js"},
		{"Cargo.toml", "Rust"},
		{"pyproject.toml", "Python"},
		{"requirements.txt", "Python"},
	}

	seen := make(map[string]bool)
	for _, c := range checks {
		if _, err := os.Stat(filepath.Join(workspace, c.file)); err == nil {
			if c.label == "Node.js" && seen["TypeScript"] {
				continue
			}
			if !seen[c.label] {
				seen[c.label] = true
				stacks = append(stacks, c.label)
			}
		}
	}
	if len(stacks) == 0 {
		return "Go"
	}
	return strings.Join(stacks, " / ")
}

func (c *Config) applyDefaults() {
	if strings.TrimSpace(c.Workspace) == "" {
		c.Workspace = "."
	}
	if c.Budget.MaxRepairs <= 0 {
		c.Budget.MaxRepairs = 3
	}
	if c.Budget.TaskTimeoutSec <= 0 {
		c.Budget.TaskTimeoutSec = 600
	}
	if strings.TrimSpace(c.Orchestrator.Mode) == "" {
		c.Orchestrator.Mode = "agentic"
	}
	if c.Orchestrator.MaxTurns <= 0 {
		c.Orchestrator.MaxTurns = 12
	}
	if c.Orchestrator.MaxWorkers <= 0 {
		c.Orchestrator.MaxWorkers = 4
	}
	// If LeadAgentID / a Lead CEO agent specifies a provider and legacy roles weren't set separately, sync them cleanly.
	if lead, ok := c.EffectiveLeadAgent(); ok && lead.Provider != "" {
		if _, exists := c.Providers[lead.Provider]; exists {
			if c.Roles.Architect == "" {
				c.Roles.Architect = lead.Provider
			}
			if c.Roles.Reflex == "" {
				c.Roles.Reflex = lead.Provider
			}
		}
	}
	if c.Roles.Architect != "" && c.Roles.Reflex == "" {
		c.Roles.Reflex = c.Roles.Architect
	}
	for k, p := range c.Providers {
		if p.TimeoutSec <= 0 {
			p.TimeoutSec = 120
			c.Providers[k] = p
		}
	}
}

// Validate checks that roles reference valid providers and provider settings are complete.
func (c *Config) Validate() error {
	if c.Failover.DirectiveTimeoutSec < 0 {
		return errors.New("config: failover.directive_timeout_sec must not be negative")
	}
	for _, key := range append(append([]string{}, c.Failover.Reflex...), c.Failover.Architect...) {
		if _, ok := c.Providers[key]; !ok {
			return fmt.Errorf("config: failover references unknown provider %q", key)
		}
	}
	if len(c.Providers) == 0 {
		return errors.New("config: at least one provider must be configured")
	}
	if root := c.WorktreeRoot; root != "" {
		if !filepath.IsAbs(root) {
			return fmt.Errorf("config: worktree_root %q must be an absolute path", root)
		}
		if filepath.Dir(filepath.Clean(root)) == filepath.Clean(root) {
			return fmt.Errorf("config: worktree_root %q must not be a volume or file-system root", root)
		}
	}
	switch c.Sandbox.Mode {
	case "", "off", "restricted":
	case "docker":
		if strings.TrimSpace(c.Sandbox.Image) == "" {
			return errors.New("config: sandbox.mode docker requires sandbox.image")
		}
	default:
		return fmt.Errorf("config: sandbox.mode %q must be off, restricted or docker", c.Sandbox.Mode)
	}
	switch c.Sandbox.Network {
	case "", "install", "none", "all":
	default:
		return fmt.Errorf("config: sandbox.network %q must be install, none or all", c.Sandbox.Network)
	}
	if c.Sandbox.MemoryMB < 0 {
		return errors.New("config: sandbox.memory_mb must not be negative")
	}
	switch c.Verify.Browser {
	case "", "auto", "off":
	default:
		return fmt.Errorf("config: verify.browser %q must be auto or off", c.Verify.Browser)
	}
	switch c.Research.Search {
	case "", "brave":
	default:
		return fmt.Errorf("config: research.search %q must be empty or brave", c.Research.Search)
	}
	for _, h := range c.Research.Hosts {
		if h == "" || strings.ContainsAny(h, "/:@ ") {
			return fmt.Errorf("config: research.hosts entry %q must be a bare host name", h)
		}
	}
	if c.Research.MaxSources < 0 || c.Research.MaxSources > 10 {
		return errors.New("config: research.max_sources must be between 0 and 10")
	}
	switch c.Approval {
	case "", "ask", "auto", "plan", "unverified":
	default:
		return fmt.Errorf("config: approval %q must be ask, auto, plan or unverified", c.Approval)
	}
	switch c.Planning.Lookup {
	case "", "auto", "always", "off":
	default:
		return fmt.Errorf("config: planning.lookup %q must be auto, always or off", c.Planning.Lookup)
	}
	switch c.Planning.Audit {
	case "", "model", "static", "off":
	default:
		return fmt.Errorf("config: planning.audit %q must be model, static or off", c.Planning.Audit)
	}
	switch c.Planning.Route {
	case "", "auto", "off":
	default:
		return fmt.Errorf("config: planning.route %q must be auto or off", c.Planning.Route)
	}
	if c.Planning.Delegates < -1 || c.Planning.Delegates > 12 {
		return errors.New("config: planning.delegates must be between -1 (off) and 12")
	}
	if c.Planning.Proposals < 0 || c.Planning.Proposals > 5 {
		return errors.New("config: planning.proposals must be between 0 and 5")
	}
	switch c.Orchestrator.Mode {
	case "", "agentic", "triad":
	default:
		return fmt.Errorf("config: orchestrator.mode %q must be agentic or triad", c.Orchestrator.Mode)
	}
	if c.Orchestrator.MaxTurns < 0 || c.Orchestrator.MaxTurns > 50 {
		return errors.New("config: orchestrator.max_turns must be between 0 and 50")
	}
	if c.Orchestrator.MaxWorkers < 0 || c.Orchestrator.MaxWorkers > 8 {
		return errors.New("config: orchestrator.max_workers must be between 0 and 8")
	}
	for _, uid := range c.Channels.Telegram.AllowUsers {
		if uid <= 0 {
			return fmt.Errorf("config: channels.telegram.allow_users entry %d must be a positive user ID", uid)
		}
	}
	if c.Channels.Telegram.Enabled && len(c.Channels.Telegram.AllowUsers) == 0 {
		return errors.New("config: channels.telegram.enabled requires at least one user ID in allow_users")
	}
	seenStage := map[string]bool{}
	for i, s := range c.Verify.Stages {
		if !validStageName(s.Name) {
			return fmt.Errorf("config: verify.stages[%d].name %q must be lowercase letters, digits, '-', '_' or ':'", i, s.Name)
		}
		if seenStage[s.Name] {
			return fmt.Errorf("config: verify.stages has duplicate name %q", s.Name)
		}
		seenStage[s.Name] = true
		if len(s.Run) == 0 || strings.TrimSpace(s.Run[0]) == "" {
			return fmt.Errorf("config: verify.stages[%d] (%s) requires a run command", i, s.Name)
		}
		if s.TimeoutSec < 0 {
			return fmt.Errorf("config: verify.stages[%d] (%s) timeout_sec must not be negative", i, s.Name)
		}
	}

	for name, p := range c.Providers {
		if p.MaxRetries != nil && *p.MaxRetries < 0 {
			return fmt.Errorf("config: provider %q max_retries cannot be negative", name)
		}
		switch p.Type {
		case ProviderAPI, ProviderOpenAI:
			if strings.TrimSpace(p.APIKeyEnv) == "" {
				return fmt.Errorf("config: provider %q (type %s) requires api_key_env", name, p.Type)
			}
			if strings.TrimSpace(p.Model) == "" {
				return fmt.Errorf("config: provider %q (type %s) requires model", name, p.Type)
			}
		case ProviderLocal, ProviderAGY, ProviderClaudeCLI, ProviderCodexCLI:
			if strings.TrimSpace(p.Model) == "" {
				return fmt.Errorf("config: provider %q (type %s) requires model", name, p.Type)
			}
		case ProviderMock:
		default:
			return fmt.Errorf("config: provider %q has unknown type %q", name, p.Type)
		}
	}

	if c.Roles.Architect == "" {
		return errors.New("config: roles.architect must be set")
	}
	if _, ok := c.Providers[c.Roles.Architect]; !ok {
		return fmt.Errorf("config: roles.architect references unknown provider %q", c.Roles.Architect)
	}

	if c.Roles.Reflex == "" {
		return errors.New("config: roles.reflex must be set")
	}
	if _, ok := c.Providers[c.Roles.Reflex]; !ok {
		return fmt.Errorf("config: roles.reflex references unknown provider %q", c.Roles.Reflex)
	}

	seenAgents := map[string]bool{}
	for i, ag := range c.Agents {
		if !ValidAgentID(ag.ID) {
			return fmt.Errorf("config: agents[%d].id %q must be 1-48 lowercase letters, digits, '-' or '_' and cannot be architect or reflex", i, ag.ID)
		}
		if seenAgents[ag.ID] {
			return fmt.Errorf("config: duplicate agent id %q", ag.ID)
		}
		seenAgents[ag.ID] = true
		if strings.TrimSpace(ag.Name) == "" {
			return fmt.Errorf("config: agents[%d] (%s) requires a name", i, ag.ID)
		}
	}

	return nil
}

// FindAgent returns the custom AgentProfile matching id from global agents first, then workspace config.
func (c *Config) FindAgent(id string) (AgentProfile, bool) {
	if id == "" {
		return AgentProfile{}, false
	}
	if globalAgents, err := LoadGlobalAgents(); err == nil {
		for _, ag := range globalAgents {
			if ag.ID == id {
				return ag, true
			}
		}
	}
	if c == nil {
		return AgentProfile{}, false
	}
	for _, ag := range c.Agents {
		if ag.ID == id {
			return ag, true
		}
	}
	return AgentProfile{}, false
}

// ValidAgentID reports whether id is a valid custom agent identifier.
func ValidAgentID(id string) bool {
	if id == "" || len(id) > 48 || id == "architect" || id == "reflex" {
		return false
	}
	first := id[0]
	if !((first >= 'a' && first <= 'z') || (first >= '0' && first <= '9')) {
		return false
	}
	for _, r := range id {
		if !((r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' || r == '_') {
			return false
		}
	}
	return true
}

// validStageName matches verification stage names usable in plan checks.
func validStageName(name string) bool {
	if name == "" || len(name) > 32 || name[0] < 'a' || name[0] > 'z' {
		return false
	}
	for _, r := range name {
		if !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '-' || r == '_' || r == ':') {
			return false
		}
	}
	return true
}
