package config

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
)

type globalAgentsFile struct {
	Agents []AgentProfile `json:"agents"`
}

// GlobalAgentsPath returns the path to the user-level custom assistants file (%APPDATA%\APW\agents.json).
func GlobalAgentsPath() (string, error) {
	if override := strings.TrimSpace(os.Getenv("APW_GLOBAL_AGENTS_PATH")); override != "" {
		return override, nil
	}
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "APW", "agents.json"), nil
}

// LoadGlobalAgents reads user-level custom assistants from GlobalAgentsPath.
// Missing files return an empty slice without error.
func LoadGlobalAgents() ([]AgentProfile, error) {
	path, err := GlobalAgentsPath()
	if err != nil {
		return nil, err
	}
	data, err := readGlobalJSONBytes(path)
	if err != nil {
		return nil, err
	}
	if len(data) == 0 {
		return []AgentProfile{}, nil
	}
	if data[0] == '[' {
		var list []AgentProfile
		if err := json.Unmarshal(data, &list); err != nil {
			return nil, err
		}
		if list == nil {
			list = []AgentProfile{}
		}
		return list, nil
	}
	var doc globalAgentsFile
	if err := json.Unmarshal(data, &doc); err != nil {
		return nil, err
	}
	if doc.Agents == nil {
		doc.Agents = []AgentProfile{}
	}
	return doc.Agents, nil
}

// SaveGlobalAgents persists user-level custom assistants atomically to GlobalAgentsPath.
func SaveGlobalAgents(agents []AgentProfile) error {
	path, err := GlobalAgentsPath()
	if err != nil {
		return err
	}
	if agents == nil {
		agents = []AgentProfile{}
	}
	return writeGlobalJSONAtomic(path, ".agents-*.json", globalAgentsFile{Agents: agents})
}

func readGlobalJSONBytes(path string) ([]byte, error) {
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	data = bytes.TrimSpace(bytes.TrimPrefix(data, []byte("\xef\xbb\xbf")))
	if len(data) == 0 {
		return nil, nil
	}
	return data, nil
}

func writeGlobalJSONAtomic(path, tempPattern string, payload any) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(payload, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	tmp, err := os.CreateTemp(dir, tempPattern)
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return nil
}

// MergeAgents combines global and legacy workspace agents without duplicate IDs (global wins).
func MergeAgents(globalAgents, workspaceAgents []AgentProfile) []AgentProfile {
	merged := make([]AgentProfile, 0, len(globalAgents)+len(workspaceAgents))
	seen := make(map[string]struct{}, len(globalAgents)+len(workspaceAgents))
	for _, ag := range globalAgents {
		if ag.ID == "" {
			continue
		}
		if _, ok := seen[ag.ID]; ok {
			continue
		}
		seen[ag.ID] = struct{}{}
		merged = append(merged, ag)
	}
	for _, ag := range workspaceAgents {
		if ag.ID == "" {
			continue
		}
		if _, ok := seen[ag.ID]; ok {
			continue
		}
		seen[ag.ID] = struct{}{}
		merged = append(merged, ag)
	}
	return merged
}

// DefaultCEOTemplate returns a starter CEO/Lead Orchestrator persona for teams without a lead agent yet.
func DefaultCEOTemplate(primaryProvider string) AgentProfile {
	return AgentProfile{
		ID:           "ceo",
		Name:         "CEO Orchestrator",
		Role:         "Lead Coordinator, Auto-Hirer & Verification Gate",
		Tier:         "ceo",
		IsLead:       true,
		CanAutoHire:  true,
		Capabilities: []string{"plan", "coordinate", "hire", "verify", "review"},
		Avatar:       "dolphin",
		Expression:   "pill",
		Color:        "#5EB2F7",
		Provider:     strings.TrimSpace(primaryProvider),
		SystemPrompt: "You are the CEO & Lead Engineering Coordinator. Understand the user's goal, consult or delegate to specialist team members, auto-hire ephemeral specialists when a skill gap exists, and run verification & code review loops until everything passes cleanly.",
	}
}

// AllAgents returns global custom agents merged with workspace agents.
func (c *Config) AllAgents() []AgentProfile {
	globalAgents, err := LoadGlobalAgents()
	if err != nil {
		globalAgents = nil
	}
	var ws []AgentProfile
	if c != nil {
		ws = c.Agents
	}
	return MergeAgents(globalAgents, ws)
}

// EffectiveLeadAgent selects the configured Lead/CEO agent: LeadAgentID first, then any agent with
// IsLead=true or Tier="ceo"/"lead".
func (c *Config) EffectiveLeadAgent() (AgentProfile, bool) {
	all := c.AllAgents()
	if c != nil && strings.TrimSpace(c.LeadAgentID) != "" {
		want := strings.TrimSpace(c.LeadAgentID)
		for _, ag := range all {
			if ag.ID == want {
				return ag, true
			}
		}
	}
	for _, ag := range all {
		tier := strings.ToLower(strings.TrimSpace(ag.Tier))
		if ag.IsLead || tier == "ceo" || tier == "lead" {
			return ag, true
		}
	}
	return AgentProfile{}, false
}

// EffectiveLeadProvider returns the primary model/provider key driving the Lead/CEO orchestrator.
func (c *Config) EffectiveLeadProvider() string {
	if lead, ok := c.EffectiveLeadAgent(); ok && strings.TrimSpace(lead.Provider) != "" {
		if _, exists := c.Providers[lead.Provider]; exists {
			return lead.Provider
		}
	}
	if c != nil && strings.TrimSpace(c.Roles.Architect) != "" {
		return c.Roles.Architect
	}
	return ""
}
