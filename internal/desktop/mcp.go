package desktop

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/apw-dev/apw-agent/internal/mcpserver"
	"github.com/apw-dev/apw-agent/internal/transport"
)

type manageMCPRequest struct {
	Action             string  `json:"action"`
	AgentID            string  `json:"agent_id,omitempty"`
	Enabled            *bool   `json:"enabled,omitempty"`
	Port               *int    `json:"port,omitempty"`
	RequireAuth        *bool   `json:"require_auth,omitempty"`
	RequireAPWApproval *bool   `json:"require_apw_approval,omitempty"`
	SkipClientConfirm  *bool   `json:"skip_client_confirm,omitempty"`
	RunCommandEnabled  *bool   `json:"run_command_enabled,omitempty"`
	TokenTTLHours      *int    `json:"token_ttl_hours,omitempty"`
	AutoStart          *bool   `json:"auto_start,omitempty"`
	CustomPublicURL    *string `json:"custom_public_url,omitempty"`
	TunnelToken        *string `json:"tunnel_token,omitempty"`
}

func (s *Server) mcpManager() *mcpserver.Manager {
	s.mcpOnce.Do(func() {
		if s.MCP == nil {
			cfgPath, _ := mcpserver.DefaultConfigPath()
			s.MCP = mcpserver.NewManager(cfgPath)
		}
	})
	return s.MCP
}

// SyncMCPTarget points the shared MCP manager at this server's workspace, backend, and approval gatekeeper.
func (s *Server) SyncMCPTarget() {
	mgr := s.mcpManager()
	mgr.SetTarget(mcpserver.Target{
		ConfigPath: s.ConfigPath,
		Backend:    s.Backend,
		Approver:   s.gatekeeper(),
	})
}

func (s *Server) handleGetMCP(w http.ResponseWriter, r *http.Request) {
	s.SyncMCPTarget()
	writeJSON(w, s.mcpManager().Status())
}

// handleGetMCPThread returns one MCP thread and its recorded calls in chronological order (oldest first).
func (s *Server) handleGetMCPThread(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.URL.Query().Get("id"))
	if id == "" {
		writeError(w, http.StatusBadRequest, "invalid_request", "thread id is required")
		return
	}
	s.SyncMCPTarget()
	thread, calls, ok := s.mcpManager().GetThread(id)
	if !ok {
		writeError(w, http.StatusNotFound, "thread_not_found", "mcp thread not found")
		return
	}
	writeJSON(w, map[string]any{
		"thread": thread,
		"calls":  calls,
	})
}

// handleDeleteMCPThread deletes an MCP thread and its recorded calls unless a call is running.
func (s *Server) handleDeleteMCPThread(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeError(w, http.StatusBadRequest, "invalid_id", "mcp thread id is required")
		return
	}
	s.SyncMCPTarget()
	if err := s.mcpManager().DeleteThread(id); err != nil {
		switch {
		case errors.Is(err, mcpserver.ErrThreadNotFound):
			writeError(w, http.StatusNotFound, "thread_not_found", err.Error())
		case errors.Is(err, mcpserver.ErrThreadRunning):
			writeError(w, http.StatusConflict, "thread_running", err.Error())
		default:
			writeError(w, http.StatusInternalServerError, "mcp_error", err.Error())
		}
		return
	}
	writeJSON(w, map[string]any{"id": id, "deleted": true})
}

// handleStreamMCP pushes live MCP status & streaming command output updates over SSE (0ms lag).
func (s *Server) handleStreamMCP(w http.ResponseWriter, r *http.Request) {
	s.SyncMCPTarget()
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, http.StatusInternalServerError, "streaming_unsupported", "HTTP streaming not supported")
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	mgr := s.mcpManager()
	ch, unsub := mgr.Subscribe()
	defer unsub()

	sendSnapshot := func() bool {
		payload, err := json.Marshal(mgr.Status())
		if err != nil {
			return true
		}
		if _, err := fmt.Fprintf(w, "event: mcp\ndata: %s\n\n", payload); err != nil {
			return false
		}
		flusher.Flush()
		return true
	}

	if !sendSnapshot() {
		return
	}

	keepalive := time.NewTicker(15 * time.Second)
	defer keepalive.Stop()

	for {
		select {
		case <-r.Context().Done():
			return
		case <-ch:
			if !sendSnapshot() {
				return
			}
		case <-keepalive.C:
			if _, err := fmt.Fprint(w, ": keepalive\n\n"); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}

func (s *Server) handleManageMCP(w http.ResponseWriter, r *http.Request) {
	var req manageMCPRequest
	if err := transport.Decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}
	s.SyncMCPTarget()
	mgr := s.mcpManager()
	action := strings.ToLower(strings.TrimSpace(req.Action))

	switch action {
	case "start":
		if _, err := mgr.Start(); err != nil {
			writeError(w, http.StatusBadRequest, "mcp_start_failed", err.Error())
			return
		}
	case "stop":
		mgr.Stop()
	case "start_tunnel":
		if _, err := mgr.StartTunnel(context.Background()); err != nil {
			writeError(w, http.StatusBadRequest, "tunnel_start_failed", err.Error())
			return
		}
	case "stop_tunnel":
		mgr.StopTunnel()
	case "toggle_agent":
		enabled := true
		if req.Enabled != nil {
			enabled = *req.Enabled
		}
		if err := mgr.SetAgentEnabled(req.AgentID, enabled); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_agent", err.Error())
			return
		}
	case "rotate_token":
		if _, err := mgr.RotateToken(); err != nil {
			writeError(w, http.StatusInternalServerError, "mcp_config_error", err.Error())
			return
		}
	case "renew_token":
		if err := mgr.RenewToken(); err != nil {
			writeError(w, http.StatusInternalServerError, "mcp_config_error", err.Error())
			return
		}
	case "update_settings":
		if err := mgr.UpdateSettings(mcpserver.SettingsPatch{
			Port:               req.Port,
			RequireAuth:        req.RequireAuth,
			RequireAPWApproval: req.RequireAPWApproval,
			SkipClientConfirm:  req.SkipClientConfirm,
			RunCommandEnabled:  req.RunCommandEnabled,
			TokenTTLHours:      req.TokenTTLHours,
			AutoStart:          req.AutoStart,
			CustomPublicURL:    req.CustomPublicURL,
			TunnelToken:        req.TunnelToken,
		}); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_settings", err.Error())
			return
		}
	case "new_thread":
		thread, err := mgr.NewThread(req.AgentID)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_agent", err.Error())
			return
		}
		writeJSON(w, map[string]any{
			"thread": thread,
		})
		return
	default:
		writeError(w, http.StatusBadRequest, "invalid_action", "unsupported mcp action")
		return
	}

	writeJSON(w, mgr.Status())
}

