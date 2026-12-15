package desktop

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/apw-dev/apw-agent/internal/app"
	"github.com/apw-dev/apw-agent/internal/config"
	"github.com/apw-dev/apw-agent/internal/daemon"
	"github.com/apw-dev/apw-agent/internal/session"
)

// desktopOwner is the job owner of everything the Desktop and CLI submit.
const desktopOwner = "local"

var conversationIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

type sessionSummary struct {
	ID               string    `json:"id"`
	UpdatedAt        time.Time `json:"updated_at"`
	TurnCount        int       `json:"turn_count"`
	FirstInstruction string    `json:"first_instruction,omitempty"`
	LastInstruction  string    `json:"last_instruction"`
	Kind             string    `json:"kind,omitempty"`
	Agent            string    `json:"agent,omitempty"`
	Provider         string    `json:"provider,omitempty"`
}

type turnView struct {
	Index       int       `json:"index"`
	TaskID      string    `json:"task_id,omitempty"`
	AgentID     string    `json:"agent_id,omitempty"`
	Timestamp   time.Time `json:"timestamp"`
	Instruction string    `json:"instruction"`
	Success     bool      `json:"success"`
	Applied     bool      `json:"applied"`
	Summary     string    `json:"summary"`
}

type createSessionRequest struct {
	Kind       string `json:"kind,omitempty"`
	Agent      string `json:"agent,omitempty"`
	Provider   string `json:"provider,omitempty"`
	Reuse      bool   `json:"reuse,omitempty"`
	ReuseEmpty bool   `json:"reuse_empty,omitempty"`
}

// handleCreateSession persists room settings before the first message is sent.
func (s *Server) handleCreateSession(w http.ResponseWriter, r *http.Request) {
	var req createSessionRequest
	persistSettings := false
	if r.Body != nil {
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil && !errors.Is(err, io.EOF) {
			writeError(w, http.StatusBadRequest, "invalid_request", "invalid session settings")
			return
		}
		persistSettings = req.Reuse || req.ReuseEmpty || req.Kind != "" || req.Agent != "" || req.Provider != ""
	}
	if req.Kind == "" {
		req.Kind = "direct"
	}
	if req.Kind != "direct" && req.Kind != "group" {
		writeError(w, http.StatusBadRequest, "invalid_kind", "kind must be direct or group")
		return
	}
	if persistSettings {
		s.sessionMu.Lock()
		defer s.sessionMu.Unlock()
	}
	cfg, _, err := daemon.LoadConfig(s.ConfigPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "config_error", err.Error())
		return
	}
	var customAgent config.AgentProfile
	var hasCustomAgent bool
	if req.Kind == "direct" {
		if req.Agent == "" {
			if lead, ok := cfg.EffectiveLeadAgent(); ok {
				req.Agent = lead.ID
			} else {
				req.Agent = "ceo"
			}
		}
		if req.Agent != "ceo" && req.Agent != "architect" && req.Agent != "reflex" {
			customAgent, hasCustomAgent = cfg.FindAgent(req.Agent)
			if !hasCustomAgent {
				writeError(w, http.StatusBadRequest, "invalid_agent", "agent must be ceo or a configured custom agent")
				return
			}
		}
		if req.Provider == "" && hasCustomAgent && customAgent.Provider != "" {
			if _, ok := cfg.Providers[customAgent.Provider]; ok {
				req.Provider = customAgent.Provider
			}
		}
	} else {
		req.Agent = ""
		req.Provider = ""
	}
	if req.Reuse || req.ReuseEmpty {
		if id := findReusableConversation(cfg.Workspace, req.Kind, req.Agent, req.ReuseEmpty && !req.Reuse); id != "" {
			writeJSON(w, map[string]string{"id": id})
			return
		}
	}
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		writeError(w, http.StatusInternalServerError, "internal", err.Error())
		return
	}
	id := "conv-" + hex.EncodeToString(b[:])
	if !persistSettings {
		writeJSON(w, map[string]string{"id": id})
		return
	}
	if req.Provider != "" {
		if _, ok := cfg.Providers[req.Provider]; !ok || req.Kind != "direct" {
			writeError(w, http.StatusBadRequest, "invalid_provider", "provider is unavailable for this chat")
			return
		}
	}
	sess := session.New(cfg.Workspace)
	sess.ID = app.SessionFileID(desktopOwner, id)
	sess.Owner, sess.Conversation = desktopOwner, id
	sess.Kind, sess.Agent, sess.Provider = req.Kind, req.Agent, req.Provider
	if err := sess.Save(); err != nil {
		writeError(w, http.StatusInternalServerError, "session_error", err.Error())
		return
	}
	writeJSON(w, map[string]string{"id": id})
}

func findReusableConversation(workspace, kind, agent string, emptyOnly bool) string {
	entries, err := os.ReadDir(filepath.Join(workspace, ".apw", "sessions"))
	if err != nil {
		return ""
	}
	var best *session.Session
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		candidate, err := session.Load(workspace, strings.TrimSuffix(entry.Name(), ".json"))
		if err != nil || candidate.Owner != desktopOwner || candidate.Conversation == "" || candidate.Kind != kind {
			continue
		}
		if kind == "direct" && candidate.Agent != agent {
			continue
		}
		if emptyOnly && len(candidate.History) != 0 {
			continue
		}
		if best == nil || candidate.UpdatedAt.After(best.UpdatedAt) {
			best = candidate
		}
	}
	if best == nil {
		return ""
	}
	return best.Conversation
}

// handleListSessions lists the Desktop/CLI conversations, newest first. Sessions of other owners
// (for example Telegram users) and sessions without a conversation id are never listed.
func (s *Server) handleListSessions(w http.ResponseWriter, r *http.Request) {
	cfg, _, err := daemon.LoadConfig(s.ConfigPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "config_error", err.Error())
		return
	}
	out := []sessionSummary{}
	entries, err := os.ReadDir(filepath.Join(cfg.Workspace, ".apw", "sessions"))
	if err != nil {
		writeJSON(w, out)
		return
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		sess, err := session.Load(cfg.Workspace, strings.TrimSuffix(e.Name(), ".json"))
		if err != nil || sess.Owner != desktopOwner || sess.Conversation == "" {
			continue
		}
		first := ""
		last := ""
		if n := len(sess.History); n > 0 {
			for _, turn := range sess.History {
				cand := strings.TrimSpace(turn.Instruction)
				if cand != "" && cand != "." {
					first = cand
					break
				}
			}
			for i := n - 1; i >= 0; i-- {
				cand := strings.TrimSpace(sess.History[i].Instruction)
				if cand != "" && cand != "." {
					last = cand
					break
				}
			}
		}
		out = append(out, sessionSummary{
			ID:               sess.Conversation,
			UpdatedAt:        sess.UpdatedAt,
			TurnCount:        len(sess.History),
			FirstInstruction: first,
			LastInstruction:  last,
			Kind:             sess.Kind,
			Agent:            sess.Agent,
			Provider:         sess.Provider,
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].UpdatedAt.After(out[j].UpdatedAt) })
	writeJSON(w, out)
}

func (s *Server) handleUpdateSessionProvider(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !conversationIDPattern.MatchString(id) {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid conversation id")
		return
	}
	var request struct {
		Provider string `json:"provider"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&request); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", "invalid provider selection")
		return
	}
	cfg, _, err := daemon.LoadConfig(s.ConfigPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "config_error", err.Error())
		return
	}
	if request.Provider != "" {
		if _, ok := cfg.Providers[request.Provider]; !ok {
			writeError(w, http.StatusBadRequest, "invalid_provider", "provider is not configured for this workspace")
			return
		}
	}
	sess, err := session.Load(cfg.Workspace, app.SessionFileID(desktopOwner, id))
	if err != nil || sess.Owner != desktopOwner || sess.Kind != "direct" {
		writeError(w, http.StatusNotFound, "session_not_found", "direct conversation not found")
		return
	}
	sess.Provider = request.Provider
	if err := sess.Save(); err != nil {
		writeError(w, http.StatusInternalServerError, "session_error", err.Error())
		return
	}
	writeJSON(w, map[string]string{"id": id, "provider": sess.Provider})
}

func (s *Server) handleGetSession(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !conversationIDPattern.MatchString(id) {
		writeError(w, http.StatusBadRequest, "invalid_id", "conversation id must be 1-64 letters, digits, '_' or '-'")
		return
	}
	cfg, _, err := daemon.LoadConfig(s.ConfigPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "config_error", err.Error())
		return
	}
	turns := []turnView{}
	sess, err := session.Load(cfg.Workspace, app.SessionFileID(desktopOwner, id))
	switch {
	case err == nil:
		for _, t := range sess.History {
			turns = append(turns, turnView{Index: t.Index, TaskID: t.TaskID, AgentID: t.AgentID, Timestamp: t.Timestamp, Instruction: t.Instruction, Success: t.Success, Applied: t.Applied, Summary: t.Summary})
		}
	case errors.Is(err, os.ErrNotExist):
	default:
		writeError(w, http.StatusInternalServerError, "session_error", err.Error())
		return
	}
	writeJSON(w, map[string]any{"id": id, "turns": turns})
}

func (s *Server) handleDeleteSession(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !conversationIDPattern.MatchString(id) {
		writeError(w, http.StatusBadRequest, "invalid_id", "conversation id must be 1-64 letters, digits, '_' or '-'")
		return
	}
	cfg, _, err := daemon.LoadConfig(s.ConfigPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "config_error", err.Error())
		return
	}
	if err := session.Delete(cfg.Workspace, app.SessionFileID(desktopOwner, id)); err != nil {
		writeError(w, http.StatusInternalServerError, "session_error", err.Error())
		return
	}
	writeJSON(w, map[string]any{"id": id, "deleted": true})
}
