package desktop

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"github.com/apw-dev/apw-agent/internal/auth"
	"github.com/apw-dev/apw-agent/internal/config"
	"github.com/apw-dev/apw-agent/internal/daemon"
	"github.com/apw-dev/apw-agent/internal/transport"
)

type providerOption struct {
	Key   string              `json:"key"`
	Type  config.ProviderType `json:"type"`
	Model string              `json:"model"`
}

type managedProvider struct {
	Key              string              `json:"key"`
	Type             config.ProviderType `json:"type"`
	Endpoint         string              `json:"endpoint,omitempty"`
	Model            string              `json:"model"`
	CredentialSet    bool                `json:"credential_set"`
	CredentialMasked string              `json:"credential_masked,omitempty"`
}

type connectionOption struct {
	Name       string `json:"name"`
	Source     string `json:"source"`
	Connected  bool   `json:"connected"`
	AuthMethod string `json:"auth_method"`
	Detail     string `json:"detail"`
}

type providersPayload struct {
	Providers   []managedProvider  `json:"providers"`
	Connections []connectionOption `json:"connections"`
}

type modelsPayload struct {
	LeadAgentID        string           `json:"lead_agent_id,omitempty"`
	LeadProvider       string           `json:"lead_provider,omitempty"`
	Architect          string           `json:"architect"`
	Reflex             string           `json:"reflex"`
	ArchitectFallbacks []string         `json:"architect_fallbacks"`
	ReflexFallbacks    []string         `json:"reflex_fallbacks"`
	Approval           string           `json:"approval"`
	SandboxMode        string           `json:"sandbox_mode"`
	Providers          []providerOption `json:"providers"`
}

type telegramChannelPayload struct {
	Enabled         bool    `json:"enabled"`
	TokenEnv        string  `json:"token_env"`
	TokenConfigured bool    `json:"token_configured"`
	TokenMasked     string  `json:"token_masked"`
	AllowUsers      []int64 `json:"allow_users"`
}

type channelsPayload struct {
	Telegram telegramChannelPayload `json:"telegram"`
}

func buildModelsPayload(cfg *config.Config) modelsPayload {
	keys := make([]string, 0, len(cfg.Providers))
	for k := range cfg.Providers {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	providers := make([]providerOption, 0, len(keys))
	for _, k := range keys {
		p := cfg.Providers[k]
		modelName := p.Model
		if modelName == "" {
			modelName = k
		}
		providers = append(providers, providerOption{
			Key:   k,
			Type:  p.Type,
			Model: modelName,
		})
	}
	approval := cfg.Approval
	if approval == "" {
		approval = "ask"
	}
	sandboxMode := cfg.Sandbox.Mode
	if sandboxMode == "" {
		sandboxMode = "off"
	}
	archFallbacks := append([]string{}, cfg.Failover.Architect...)
	if archFallbacks == nil {
		archFallbacks = []string{}
	}
	reflexFallbacks := append([]string{}, cfg.Failover.Reflex...)
	if reflexFallbacks == nil {
		reflexFallbacks = []string{}
	}
	return modelsPayload{
		LeadAgentID:        cfg.LeadAgentID,
		LeadProvider:       cfg.EffectiveLeadProvider(),
		Architect:          cfg.Roles.Architect,
		Reflex:             cfg.Roles.Reflex,
		ArchitectFallbacks: archFallbacks,
		ReflexFallbacks:    reflexFallbacks,
		Approval:           approval,
		SandboxMode:        sandboxMode,
		Providers:          providers,
	}
}

func buildChannelsPayload(cfg *config.Config, credentialRoot string) channelsPayload {
	tg := cfg.Channels.Telegram
	tok := tg.ResolveToken(credentialRoot)
	allow := tg.AllowUsers
	if allow == nil {
		allow = []int64{}
	}
	return channelsPayload{
		Telegram: telegramChannelPayload{
			Enabled:         tg.Enabled,
			TokenEnv:        tg.EffectiveTokenEnv(),
			TokenConfigured: tok != "",
			TokenMasked:     config.MaskSecret(tok),
			AllowUsers:      allow,
		},
	}
}

func resolveCredentialRoot(cfg *config.Config, cfgFile string) string {
	root := cfg.Workspace
	if !filepath.IsAbs(root) {
		root = filepath.Join(filepath.Dir(cfgFile), root)
	}
	return root
}

func (s *Server) handleGetModels(w http.ResponseWriter, r *http.Request) {
	cfg, cfgFile, err := daemon.LoadConfig(s.ConfigPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "config_error", err.Error())
		return
	}
	forceRefresh := r.URL.Query().Get("refresh") == "1" || r.URL.Query().Get("refresh") == "true"
	if forceRefresh {
		wsRoot := resolveCredentialRoot(cfg, cfgFile)
		auth.SyncConfigWithDiscovered(wsRoot, cfg, true)
		_ = cfg.Save(cfgFile)
	}
	writeJSON(w, buildModelsPayload(cfg))
}

func buildProvidersPayload(cfg *config.Config, credentialRoot string, statuses []auth.ConnectionStatus) providersPayload {
	keys := make([]string, 0, len(cfg.Providers))
	for key := range cfg.Providers {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	providers := make([]managedProvider, 0, len(keys))
	for _, key := range keys {
		p := cfg.Providers[key]
		secret := ""
		if p.APIKeyEnv != "" {
			secret = strings.TrimSpace(os.Getenv(p.APIKeyEnv))
			if secret == "" {
				secret = config.LoadSavedKey(credentialRoot, p.APIKeyEnv)
			}
		}
		providers = append(providers, managedProvider{Key: key, Type: p.Type, Endpoint: p.Endpoint, Model: p.Model, CredentialSet: secret != "", CredentialMasked: config.MaskSecret(secret)})
	}
	connections := make([]connectionOption, 0, len(statuses))
	for _, st := range statuses {
		connections = append(connections, connectionOption{Name: st.Name, Source: st.Source, Connected: st.Connected, AuthMethod: st.AuthMethod, Detail: st.Detail})
	}
	return providersPayload{Providers: providers, Connections: connections}
}

func (s *Server) handleGetProviders(w http.ResponseWriter, r *http.Request) {
	cfg, cfgFile, err := daemon.LoadConfig(s.ConfigPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "config_error", err.Error())
		return
	}
	root := resolveCredentialRoot(cfg, cfgFile)
	var statuses []auth.ConnectionStatus
	if r.URL.Query().Get("refresh") == "1" || r.URL.Query().Get("refresh") == "true" {
		statuses = auth.DiscoverAll(root, true)
		auth.SyncConfigWithDiscovered(root, cfg, true)
		_ = cfg.Save(cfgFile)
	}
	writeJSON(w, buildProvidersPayload(cfg, root, statuses))
}

func (s *Server) handleUpdateProviders(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Action   string              `json:"action"`
		Key      string              `json:"key"`
		Type     config.ProviderType `json:"type"`
		Endpoint string              `json:"endpoint"`
		Model    string              `json:"model"`
		APIKey   string              `json:"api_key"`
	}
	if err := transport.Decode(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}
	cfg, cfgFile, err := daemon.LoadConfig(s.ConfigPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "config_error", err.Error())
		return
	}
	root := resolveCredentialRoot(cfg, cfgFile)
	if body.Action == "clear_auto" {
		cfg.Providers = cloneProviders(cfg.Providers)
		if _, ok := cfg.Providers[config.BuiltinProvider]; !ok {
			cfg.Providers[config.BuiltinProvider] = config.ProviderConfig{
				Type:       config.ProviderMock,
				Model:      "APW Engine",
				TimeoutSec: 30,
			}
		}
		removedKeys := map[string]bool{}
		for k, p := range cfg.Providers {
			if isAutoDiscoveredProvider(k, p.Type) {
				delete(cfg.Providers, k)
				removedKeys[k] = true
			}
		}
		if removedKeys[cfg.Roles.Architect] || cfg.Providers[cfg.Roles.Architect].Type == "" {
			cfg.Roles.Architect = config.BuiltinProvider
		}
		if removedKeys[cfg.Roles.Reflex] || cfg.Providers[cfg.Roles.Reflex].Type == "" {
			cfg.Roles.Reflex = config.BuiltinProvider
		}
		cfg.Failover.Architect = filterOutKeys(cfg.Failover.Architect, removedKeys)
		cfg.Failover.Reflex = filterOutKeys(cfg.Failover.Reflex, removedKeys)
		if err := cfg.Save(cfgFile); err != nil {
			writeError(w, http.StatusInternalServerError, "config_error", err.Error())
			return
		}
		writeJSON(w, buildProvidersPayload(cfg, root, nil))
		return
	}
	key := strings.TrimSpace(body.Key)
	if key == "" {
		writeError(w, http.StatusBadRequest, "invalid_provider", "Provider name is required")
		return
	}
	current, exists := cfg.Providers[key]
	envName := current.APIKeyEnv
	if envName == "" {
		envName = providerKeyEnv(key)
	}
	secretToSave := ""
	credentialToDelete := ""
	switch body.Action {
	case "delete":
		if !exists {
			writeError(w, http.StatusNotFound, "provider_not_found", "Provider not found")
			return
		}
		if cfg.Roles.Architect == key || cfg.Roles.Reflex == key || contains(cfg.Failover.Architect, key) || contains(cfg.Failover.Reflex, key) {
			writeError(w, http.StatusConflict, "provider_in_use", "Select another model before removing this provider")
			return
		}
		delete(cfg.Providers, key)
		credentialToDelete = current.APIKeyEnv
	case "", "save":
		if body.Type != config.ProviderAPI && body.Type != config.ProviderOpenAI && body.Type != config.ProviderLocal {
			writeError(w, http.StatusBadRequest, "invalid_provider_type", "Choose Anthropic API, OpenAI-compatible API, or Local")
			return
		}
		provider := config.ProviderConfig{Type: body.Type, Endpoint: strings.TrimSpace(body.Endpoint), Model: strings.TrimSpace(body.Model), APIKeyEnv: "", TimeoutSec: 120}
		if body.Type == config.ProviderAPI || body.Type == config.ProviderOpenAI {
			provider.APIKeyEnv = envName
			secretToSave = strings.TrimSpace(body.APIKey)
			if provider.APIKeyEnv == "" || (secretToSave == "" && config.LoadSavedKey(root, envName) == "" && strings.TrimSpace(os.Getenv(envName)) == "") {
				writeError(w, http.StatusBadRequest, "credential_required", "Enter an API key for this provider")
				return
			}
		} else {
			credentialToDelete = current.APIKeyEnv
			if strings.TrimSpace(provider.Endpoint) == "" {
				provider.Endpoint = "http://127.0.0.1:11434"
			}
		}
		cfg.Providers = cloneProviders(cfg.Providers)
		cfg.Providers[key] = provider
		if cfg.Roles.Architect == config.BuiltinProvider || cfg.Roles.Architect == "" {
			cfg.Roles.Architect = key
		}
		if cfg.Roles.Reflex == config.BuiltinProvider || cfg.Roles.Reflex == "" {
			cfg.Roles.Reflex = key
		}
	default:
		writeError(w, http.StatusBadRequest, "invalid_action", "Unsupported provider action")
		return
	}
	if err := cfg.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_config", err.Error())
		return
	}
	if secretToSave != "" {
		if err := config.SaveAuthKey(root, envName, secretToSave); err != nil {
			writeError(w, http.StatusInternalServerError, "credential_error", "Could not save provider credential")
			return
		}
	}
	if err := cfg.Save(cfgFile); err != nil {
		writeError(w, http.StatusInternalServerError, "config_error", err.Error())
		return
	}
	if credentialToDelete != "" {
		if err := config.DeleteAuthKey(root, credentialToDelete); err != nil {
			writeError(w, http.StatusInternalServerError, "credential_error", "Provider was saved but its old credential could not be removed")
			return
		}
	}
	writeJSON(w, buildProvidersPayload(cfg, root, nil))
}

func isAutoDiscoveredProvider(key string, pType config.ProviderType) bool {
	if strings.HasPrefix(key, "agy:") || strings.HasPrefix(key, "claude-sub:") || strings.HasPrefix(key, "chatgpt-sub:") {
		return true
	}
	switch pType {
	case config.ProviderAGY, config.ProviderClaudeCLI, config.ProviderCodexCLI:
		return true
	}
	return false
}

func filterOutKeys(list []string, removed map[string]bool) []string {
	if len(list) == 0 {
		return nil
	}
	out := make([]string, 0, len(list))
	for _, item := range list {
		if !removed[item] {
			out = append(out, item)
		}
	}
	return out
}

var providerEnvUnsafe = regexp.MustCompile(`[^A-Z0-9]+`)

func providerKeyEnv(key string) string {
	clean := providerEnvUnsafe.ReplaceAllString(strings.ToUpper(key), "_")
	clean = strings.Trim(clean, "_")
	if clean == "" {
		clean = "PROVIDER"
	}
	if len(clean) > 40 {
		clean = clean[:40]
	}
	digest := sha256.Sum256([]byte(strings.TrimSpace(key)))
	return "APW_PROVIDER_" + clean + "_" + hex.EncodeToString(digest[:4]) + "_API_KEY"
}

func contains(items []string, target string) bool {
	for _, item := range items {
		if item == target {
			return true
		}
	}
	return false
}

func cloneProviders(in map[string]config.ProviderConfig) map[string]config.ProviderConfig {
	out := make(map[string]config.ProviderConfig, len(in)+1)
	for k, v := range in {
		out[k] = v
	}
	return out
}

func (s *Server) handleUpdateModels(w http.ResponseWriter, r *http.Request) {
	var body struct {
		LeadAgentID        string    `json:"lead_agent_id,omitempty"`
		LeadProvider       string    `json:"lead_provider,omitempty"`
		Architect          string    `json:"architect,omitempty"`
		Reflex             string    `json:"reflex,omitempty"`
		ArchitectFallbacks *[]string `json:"architect_fallbacks,omitempty"`
		ReflexFallbacks    *[]string `json:"reflex_fallbacks,omitempty"`
		Approval           string    `json:"approval,omitempty"`
		SandboxMode        string    `json:"sandbox_mode,omitempty"`
	}
	if err := transport.Decode(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}
	cfg, cfgFile, err := daemon.LoadConfig(s.ConfigPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "config_error", err.Error())
		return
	}
	if v := strings.TrimSpace(body.LeadAgentID); v != "" {
		cfg.LeadAgentID = v
	}
	if v := strings.TrimSpace(body.LeadProvider); v != "" {
		cfg.Roles.Architect = v
		cfg.Roles.Reflex = v
	}
	if v := strings.TrimSpace(body.Architect); v != "" {
		cfg.Roles.Architect = v
	}
	if v := strings.TrimSpace(body.Reflex); v != "" {
		cfg.Roles.Reflex = v
	}
	if body.ArchitectFallbacks != nil {
		var clean []string
		for _, k := range *body.ArchitectFallbacks {
			k = strings.TrimSpace(k)
			if k != "" && k != cfg.Roles.Architect {
				clean = append(clean, k)
			}
		}
		cfg.Failover.Architect = clean
	}
	if body.ReflexFallbacks != nil {
		var clean []string
		for _, k := range *body.ReflexFallbacks {
			k = strings.TrimSpace(k)
			if k != "" && k != cfg.Roles.Reflex {
				clean = append(clean, k)
			}
		}
		cfg.Failover.Reflex = clean
	}
	if v := strings.TrimSpace(body.Approval); v != "" {
		cfg.Approval = v
	}
	if v := strings.TrimSpace(body.SandboxMode); v != "" {
		cfg.Sandbox.Mode = v
	}
	if err := cfg.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_config", err.Error())
		return
	}
	if err := cfg.Save(cfgFile); err != nil {
		writeError(w, http.StatusInternalServerError, "config_error", err.Error())
		return
	}
	writeJSON(w, buildModelsPayload(cfg))
}

func (s *Server) handleGetChannels(w http.ResponseWriter, r *http.Request) {
	cfg, cfgFile, err := daemon.LoadConfig(s.ConfigPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "config_error", err.Error())
		return
	}
	writeJSON(w, buildChannelsPayload(cfg, resolveCredentialRoot(cfg, cfgFile)))
}

func (s *Server) handleUpdateChannels(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Telegram *struct {
			Enabled    *bool   `json:"enabled,omitempty"`
			Token      string  `json:"token,omitempty"`
			ClearToken bool    `json:"clear_token,omitempty"`
			AllowUsers []int64 `json:"allow_users,omitempty"`
		} `json:"telegram,omitempty"`
	}
	if err := transport.Decode(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}
	cfg, cfgFile, err := daemon.LoadConfig(s.ConfigPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "config_error", err.Error())
		return
	}
	credentialRoot := resolveCredentialRoot(cfg, cfgFile)

	if body.Telegram != nil {
		envName := cfg.Channels.Telegram.EffectiveTokenEnv()
		if body.Telegram.ClearToken {
			if err := config.DeleteAuthKey(credentialRoot, envName); err != nil {
				writeError(w, http.StatusInternalServerError, "config_error", err.Error())
				return
			}
			_ = os.Unsetenv(envName)
		} else if tok := strings.TrimSpace(body.Telegram.Token); tok != "" {
			if err := config.SaveAuthKey(credentialRoot, envName, tok); err != nil {
				writeError(w, http.StatusInternalServerError, "config_error", err.Error())
				return
			}
			_ = os.Setenv(envName, tok)
			cfg.Channels.Telegram.TokenEnv = envName
		}
		if body.Telegram.AllowUsers != nil {
			cfg.Channels.Telegram.AllowUsers = body.Telegram.AllowUsers
		}
		if body.Telegram.Enabled != nil {
			cfg.Channels.Telegram.Enabled = *body.Telegram.Enabled
		}
		if cfg.Channels.Telegram.Enabled && cfg.Channels.Telegram.ResolveToken(credentialRoot) == "" {
			writeError(w, http.StatusBadRequest, "invalid_config", "Telegram Bot Token is required when enabling the Telegram channel")
			return
		}
	}

	if err := cfg.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_config", err.Error())
		return
	}
	if err := cfg.Save(cfgFile); err != nil {
		writeError(w, http.StatusInternalServerError, "config_error", err.Error())
		return
	}
	writeJSON(w, buildChannelsPayload(cfg, credentialRoot))
}
