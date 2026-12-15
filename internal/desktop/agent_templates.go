package desktop

import (
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/apw-dev/apw-agent/internal/config"
	"github.com/apw-dev/apw-agent/internal/transport"
)

type manageAgentTemplateRequest struct {
	Action   string                `json:"action,omitempty"`
	ID       string                `json:"id,omitempty"`
	Template *config.AgentTemplate `json:"template,omitempty"`
}

func (s *Server) handleGetAgentTemplates(w http.ResponseWriter, r *http.Request) {
	s.sessionMu.Lock()
	defer s.sessionMu.Unlock()

	templates, err := config.LoadAgentTemplates()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "config_error", err.Error())
		return
	}
	if templates == nil {
		templates = []config.AgentTemplate{}
	}
	writeJSON(w, map[string]any{
		"templates": templates,
	})
}

func (s *Server) handleManageAgentTemplates(w http.ResponseWriter, r *http.Request) {
	var req manageAgentTemplateRequest
	if err := transport.Decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}

	s.sessionMu.Lock()
	defer s.sessionMu.Unlock()

	templates, err := config.LoadAgentTemplates()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "config_error", err.Error())
		return
	}

	action := strings.ToLower(strings.TrimSpace(req.Action))
	if action == "" {
		action = "save"
	}

	switch action {
	case "save":
		var input config.AgentTemplate
		if req.Template != nil {
			input = *req.Template
		}
		if strings.TrimSpace(input.ID) == "" && strings.TrimSpace(req.ID) != "" {
			input.ID = req.ID
		}
		name := strings.TrimSpace(input.Name)
		if name == "" {
			writeError(w, http.StatusBadRequest, "invalid_template", "template name is required")
			return
		}
		if utf8.RuneCountInString(name) > 80 {
			writeError(w, http.StatusBadRequest, "invalid_template", "template name must be 80 characters or fewer")
			return
		}

		id := strings.ToLower(strings.TrimSpace(input.ID))
		if id == "" {
			id = generateTemplateID(name, templates)
		} else if !validTemplateID(id) {
			writeError(w, http.StatusBadRequest, "invalid_template", "template id must be 1-64 lowercase letters, digits, '-' or '_'")
			return
		}

		foundIdx := -1
		for i, existing := range templates {
			if existing.ID == id {
				foundIdx = i
				break
			}
		}

		createdAt := input.CreatedAt
		if createdAt.IsZero() && foundIdx >= 0 {
			createdAt = templates[foundIdx].CreatedAt
		}
		if createdAt.IsZero() {
			createdAt = time.Now().UTC()
		}

		saved := config.AgentTemplate{
			ID:           id,
			Name:         name,
			Role:         strings.TrimSpace(input.Role),
			Tier:         normalizeTemplateTier(input.Tier),
			Capabilities: cleanTemplateCapabilities(input.Capabilities),
			Provider:     strings.TrimSpace(input.Provider),
			SystemPrompt: strings.TrimSpace(input.SystemPrompt),
			Avatar:       strings.TrimSpace(input.Avatar),
			Expression:   strings.TrimSpace(input.Expression),
			Color:        strings.TrimSpace(input.Color),
			CreatedAt:    createdAt,
		}

		if foundIdx >= 0 {
			templates[foundIdx] = saved
		} else {
			templates = append(templates, saved)
		}
		if err := config.SaveAgentTemplates(templates); err != nil {
			writeError(w, http.StatusInternalServerError, "config_error", err.Error())
			return
		}
		writeJSON(w, map[string]any{
			"templates": templates,
			"template":  saved,
		})

	case "delete":
		id := strings.TrimSpace(req.ID)
		if id == "" && req.Template != nil {
			id = strings.TrimSpace(req.Template.ID)
		}
		if id == "" {
			writeError(w, http.StatusBadRequest, "invalid_template", "template id is required")
			return
		}
		filtered := make([]config.AgentTemplate, 0, len(templates))
		found := false
		for _, tpl := range templates {
			if tpl.ID == id {
				found = true
				continue
			}
			filtered = append(filtered, tpl)
		}
		if !found {
			writeError(w, http.StatusNotFound, "template_not_found", "template not found")
			return
		}
		if err := config.SaveAgentTemplates(filtered); err != nil {
			writeError(w, http.StatusInternalServerError, "config_error", err.Error())
			return
		}
		writeJSON(w, map[string]any{
			"templates": filtered,
		})

	default:
		writeError(w, http.StatusBadRequest, "invalid_action", "action must be save or delete")
	}
}

func normalizeTemplateTier(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "ceo", "lead", "specialist":
		return strings.ToLower(strings.TrimSpace(raw))
	default:
		return "specialist"
	}
}

func cleanTemplateCapabilities(caps []string) []string {
	if len(caps) == 0 {
		return nil
	}
	out := make([]string, 0, len(caps))
	for _, cap := range caps {
		if trimmed := strings.TrimSpace(cap); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func generateTemplateID(name string, existing []config.AgentTemplate) string {
	used := make(map[string]bool, len(existing))
	for _, tpl := range existing {
		used[tpl.ID] = true
	}
	return generateSlugID(name, used, "template-")
}

func validTemplateID(id string) bool {
	if id == "" || len(id) > 64 {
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
