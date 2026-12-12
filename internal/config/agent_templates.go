package config

import (
	"encoding/json"
	"path/filepath"
	"time"
)

// AgentTemplate defines a reusable user-saved agent persona template.
type AgentTemplate struct {
	ID           string    `json:"id"`
	Name         string    `json:"name"`
	Role         string    `json:"role,omitempty"`
	Tier         string    `json:"tier,omitempty"`
	Capabilities []string  `json:"capabilities,omitempty"`
	Provider     string    `json:"provider,omitempty"`
	SystemPrompt string    `json:"system_prompt,omitempty"`
	Avatar       string    `json:"avatar,omitempty"`
	Expression   string    `json:"expression,omitempty"`
	Color        string    `json:"color,omitempty"`
	CreatedAt    time.Time `json:"created_at,omitzero"`
}

type agentTemplatesFile struct {
	Templates []AgentTemplate `json:"templates"`
}

// AgentTemplatesPath returns the path to the user-level agent templates file (%APPDATA%\APW\agent-templates.json).
func AgentTemplatesPath() (string, error) {
	globalPath, err := GlobalAgentsPath()
	if err != nil {
		return "", err
	}
	return filepath.Join(filepath.Dir(globalPath), "agent-templates.json"), nil
}

// LoadAgentTemplates reads user-level agent templates from AgentTemplatesPath.
// Missing files return an empty slice without error.
func LoadAgentTemplates() ([]AgentTemplate, error) {
	path, err := AgentTemplatesPath()
	if err != nil {
		return nil, err
	}
	data, err := readGlobalJSONBytes(path)
	if err != nil {
		return nil, err
	}
	if len(data) == 0 {
		return []AgentTemplate{}, nil
	}
	if data[0] == '[' {
		var list []AgentTemplate
		if err := json.Unmarshal(data, &list); err != nil {
			return nil, err
		}
		if list == nil {
			list = []AgentTemplate{}
		}
		return list, nil
	}
	var doc agentTemplatesFile
	if err := json.Unmarshal(data, &doc); err != nil {
		return nil, err
	}
	if doc.Templates == nil {
		doc.Templates = []AgentTemplate{}
	}
	return doc.Templates, nil
}

// SaveAgentTemplates persists user-level agent templates atomically to AgentTemplatesPath.
func SaveAgentTemplates(templates []AgentTemplate) error {
	path, err := AgentTemplatesPath()
	if err != nil {
		return err
	}
	if templates == nil {
		templates = []AgentTemplate{}
	}
	return writeGlobalJSONAtomic(path, ".agent-templates-*.json", agentTemplatesFile{Templates: templates})
}
