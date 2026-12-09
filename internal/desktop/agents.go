package desktop

import (
	"crypto/rand"
	"encoding/hex"
	"net/http"
	"strings"

	"github.com/apiwat/apw-agent/internal/config"
	"github.com/apiwat/apw-agent/internal/daemon"
	"github.com/apiwat/apw-agent/internal/transport"
)

type manageAgentRequest struct {
	Action       string   `json:"action,omitempty"`
	ID           string   `json:"id,omitempty"`
	Name         string   `json:"name,omitempty"`
	Role         string   `json:"role,omitempty"`
	Tier         string   `json:"tier,omitempty"`
	IsLead       bool     `json:"is_lead,omitempty"`
	CanAutoHire  bool     `json:"can_auto_hire,omitempty"`
	Capabilities []string `json:"capabilities,omitempty"`
	Avatar       string   `json:"avatar,omitempty"`
	Expression   string   `json:"expression,omitempty"`
	Color        string   `json:"color,omitempty"`
	Provider     string   `json:"provider,omitempty"`
	Fallbacks    []string `json:"fallbacks,omitempty"`
	SystemPrompt string   `json:"system_prompt,omitempty"`
	AutoHired    bool     `json:"auto_hired,omitempty"`
	Ephemeral    bool     `json:"ephemeral,omitempty"`
}

func resolveLeadID(cfg *config.Config, agents []config.AgentProfile) string {
	if cfg != nil && strings.TrimSpace(cfg.LeadAgentID) != "" {
		want := strings.TrimSpace(cfg.LeadAgentID)
		for _, ag := range agents {
			if ag.ID == want {
				return want
			}
		}
	}
	for _, ag := range agents {
		tier := strings.ToLower(strings.TrimSpace(ag.Tier))
		if ag.IsLead || tier == "ceo" || tier == "lead" {
			return ag.ID
		}
	}
	return ""
}

func (s *Server) handleGetAgents(w http.ResponseWriter, r *http.Request) {
	globalAgents, err := config.LoadGlobalAgents()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "config_error", err.Error())
		return
	}
	cfg, _, err := daemon.LoadConfig(s.ConfigPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "config_error", err.Error())
		return
	}
	agents := config.MergeAgents(globalAgents, cfg.Agents)
	writeJSON(w, map[string]any{
		"agents":        agents,
		"lead_agent_id": resolveLeadID(cfg, agents),
	})
}

func removeWorkspaceAgentID(cfg *config.Config, id string) bool {
	if cfg == nil || len(cfg.Agents) == 0 {
		return false
	}
	filtered := make([]config.AgentProfile, 0, len(cfg.Agents))
	removed := false
	for _, ag := range cfg.Agents {
		if ag.ID == id {
			removed = true
			continue
		}
		filtered = append(filtered, ag)
	}
	if removed {
		cfg.Agents = filtered
	}
	return removed
}

func (s *Server) handleManageAgents(w http.ResponseWriter, r *http.Request) {
	var req manageAgentRequest
	if err := transport.Decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}

	s.sessionMu.Lock()
	defer s.sessionMu.Unlock()

	globalAgents, err := config.LoadGlobalAgents()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "config_error", err.Error())
		return
	}
	cfg, cfgFile, err := daemon.LoadConfig(s.ConfigPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "config_error", err.Error())
		return
	}
	merged := config.MergeAgents(globalAgents, cfg.Agents)

	action := strings.ToLower(strings.TrimSpace(req.Action))
	if action == "" {
		action = "save"
	}

	switch action {
	case "delete":
		id := strings.TrimSpace(req.ID)
		if id == "" {
			writeError(w, http.StatusBadRequest, "invalid_agent", "agent id is required")
			return
		}
		filtered := make([]config.AgentProfile, 0, len(merged))
		found := false
		for _, ag := range merged {
			if ag.ID == id {
				found = true
				continue
			}
			filtered = append(filtered, ag)
		}
		if !found {
			writeError(w, http.StatusNotFound, "agent_not_found", "agent not found")
			return
		}
		if err := config.SaveGlobalAgents(filtered); err != nil {
			writeError(w, http.StatusInternalServerError, "config_error", err.Error())
			return
		}
		if removeWorkspaceAgentID(cfg, id) {
			if err := cfg.Save(cfgFile); err != nil {
				writeError(w, http.StatusInternalServerError, "config_error", err.Error())
				return
			}
		}
		writeJSON(w, map[string]any{
			"agents":        filtered,
			"lead_agent_id": resolveLeadID(cfg, filtered),
		})

	case "set_lead":
		id := strings.TrimSpace(req.ID)
		if id == "" {
			writeError(w, http.StatusBadRequest, "invalid_agent", "agent id is required")
			return
		}
		foundIdx := -1
		for i, ag := range merged {
			if ag.ID == id {
				foundIdx = i
				break
			}
		}
		if foundIdx < 0 {
			writeError(w, http.StatusNotFound, "agent_not_found", "agent not found")
			return
		}
		for i := range merged {
			if i == foundIdx {
				merged[i].IsLead = true
				merged[i].CanAutoHire = true
				if strings.TrimSpace(req.Tier) != "" {
					merged[i].Tier = strings.TrimSpace(req.Tier)
				} else if merged[i].Tier == "" || merged[i].Tier == "specialist" {
					merged[i].Tier = "ceo"
				}
			} else if merged[i].IsLead || merged[i].Tier == "ceo" {
				merged[i].IsLead = false
				if merged[i].Tier == "ceo" {
					merged[i].Tier = "specialist"
				}
			}
		}
		if err := config.SaveGlobalAgents(merged); err != nil {
			writeError(w, http.StatusInternalServerError, "config_error", err.Error())
			return
		}
		cfg.LeadAgentID = id
		if p := strings.TrimSpace(merged[foundIdx].Provider); p != "" {
			if _, ok := cfg.Providers[p]; ok {
				cfg.Roles.Architect = p
				cfg.Roles.Reflex = p
			}
		}
		if err := cfg.Save(cfgFile); err != nil {
			writeError(w, http.StatusInternalServerError, "config_error", err.Error())
			return
		}
		writeJSON(w, map[string]any{
			"agents":        merged,
			"agent":         merged[foundIdx],
			"lead_agent_id": id,
		})

	case "bootstrap_ceo":
		primary := cfg.EffectiveLeadProvider()
		ceo := config.DefaultCEOTemplate(primary)
		if strings.TrimSpace(req.Name) != "" {
			ceo.Name = strings.TrimSpace(req.Name)
		}
		if strings.TrimSpace(req.Provider) != "" {
			if _, ok := cfg.Providers[req.Provider]; !ok {
				writeError(w, http.StatusBadRequest, "invalid_provider", "selected provider is not configured in this workspace")
				return
			}
			ceo.Provider = strings.TrimSpace(req.Provider)
		}
		updated := false
		for i, existing := range merged {
			if existing.ID == ceo.ID {
				merged[i] = ceo
				updated = true
				break
			}
		}
		if !updated {
			merged = append([]config.AgentProfile{ceo}, merged...)
		}
		if err := config.SaveGlobalAgents(merged); err != nil {
			writeError(w, http.StatusInternalServerError, "config_error", err.Error())
			return
		}
		cfg.LeadAgentID = ceo.ID
		if err := cfg.Save(cfgFile); err != nil {
			writeError(w, http.StatusInternalServerError, "config_error", err.Error())
			return
		}
		writeJSON(w, map[string]any{
			"agents":        merged,
			"agent":         ceo,
			"lead_agent_id": ceo.ID,
		})

	case "save":
		name := strings.TrimSpace(req.Name)
		if name == "" {
			writeError(w, http.StatusBadRequest, "invalid_agent", "agent name is required")
			return
		}
		id := strings.ToLower(strings.TrimSpace(req.ID))
		if id == "" {
			id = generateAgentID(name, merged)
		}
		if !config.ValidAgentID(id) {
			writeError(w, http.StatusBadRequest, "invalid_agent", "agent id must be 1-48 lowercase letters, digits, '-' or '_' and cannot be architect or reflex")
			return
		}
		provider := strings.TrimSpace(req.Provider)
		if provider != "" {
			if _, ok := cfg.Providers[provider]; !ok {
				writeError(w, http.StatusBadRequest, "invalid_provider", "selected provider is not configured in this workspace")
				return
			}
		}
		tier := strings.ToLower(strings.TrimSpace(req.Tier))
		if tier == "" {
			if req.IsLead {
				tier = "ceo"
			} else {
				tier = "specialist"
			}
		}
		isLead := req.IsLead || tier == "ceo" || tier == "lead"
		profile := config.AgentProfile{
			ID:           id,
			Name:         name,
			Role:         strings.TrimSpace(req.Role),
			Tier:         tier,
			IsLead:       isLead,
			CanAutoHire:  req.CanAutoHire || isLead,
			Capabilities: req.Capabilities,
			Avatar:       strings.TrimSpace(req.Avatar),
			Expression:   strings.TrimSpace(req.Expression),
			Color:        strings.TrimSpace(req.Color),
			Provider:     provider,
			Fallbacks:    req.Fallbacks,
			SystemPrompt: strings.TrimSpace(req.SystemPrompt),
			AutoHired:    req.AutoHired,
			Ephemeral:    false, // explicitly saved/promoted to permanent roster
		}
		if isLead {
			for i := range merged {
				if merged[i].ID != id && (merged[i].IsLead || merged[i].Tier == "ceo") {
					merged[i].IsLead = false
					if merged[i].Tier == "ceo" {
						merged[i].Tier = "specialist"
					}
				}
			}
		}
		updated := false
		for i, existing := range merged {
			if existing.ID == id {
				merged[i] = profile
				updated = true
				break
			}
		}
		if !updated {
			merged = append(merged, profile)
		}
		if err := config.SaveGlobalAgents(merged); err != nil {
			writeError(w, http.StatusInternalServerError, "config_error", err.Error())
			return
		}
		cfgChanged := removeWorkspaceAgentID(cfg, id)
		if isLead && cfg.LeadAgentID != id {
			cfg.LeadAgentID = id
			cfgChanged = true
		}
		if cfgChanged {
			if err := cfg.Save(cfgFile); err != nil {
				writeError(w, http.StatusInternalServerError, "config_error", err.Error())
				return
			}
		}
		writeJSON(w, map[string]any{
			"agents":        merged,
			"agent":         profile,
			"lead_agent_id": resolveLeadID(cfg, merged),
		})

	default:
		writeError(w, http.StatusBadRequest, "invalid_action", "action must be save, set_lead, bootstrap_ceo, or delete")
	}
}

func generateAgentID(name string, existing []config.AgentProfile) string {
	var b strings.Builder
	lastDash := false
	for _, r := range strings.ToLower(name) {
		switch {
		case (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9'):
			b.WriteRune(r)
			lastDash = false
		case (r == '-' || r == '_' || r == ' ') && b.Len() > 0 && !lastDash:
			b.WriteByte('-')
			lastDash = true
		}
	}
	base := strings.Trim(b.String(), "-_")
	if base == "" || base == "architect" || base == "reflex" {
		var rnd [3]byte
		_, _ = rand.Read(rnd[:])
		base = "agent-" + hex.EncodeToString(rnd[:])
	}
	if len(base) > 40 {
		base = base[:40]
	}
	used := make(map[string]bool, len(existing))
	for _, ag := range existing {
		used[ag.ID] = true
	}
	if !used[base] {
		return base
	}
	for i := 2; i < 100; i++ {
		cand := base + "-" + strings.Repeat("x", 0)
		cand = cand + string(rune('0'+i/10)) + string(rune('0'+i%10))
		if i < 10 {
			cand = base + "-" + string(rune('0'+i))
		}
		if !used[cand] {
			return cand
		}
	}
	var rnd [4]byte
	_, _ = rand.Read(rnd[:])
	return "agent-" + hex.EncodeToString(rnd[:])
}
