package mcpserver

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/subtle"
	_ "embed"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/apw-dev/apw-agent/internal/config"
	"github.com/apw-dev/apw-agent/internal/daemon"
	"github.com/apw-dev/apw-agent/internal/surgeon"
)

//go:embed icon.png
var embeddedIconPNG []byte

var embeddedIconDataURI = "data:image/png;base64," + base64.StdEncoding.EncodeToString(embeddedIconPNG)

const (
	maxCallLogs           = 2000
	maxRecentCallLogs     = 100
	maxSnapshotThreads    = 200
	maxSessions           = 256
	maxCallerClients      = 256
	maxClientInfoRunes    = 64
	sessionTTL            = 6 * time.Hour
	rateLimitBurst        = 60.0
	rateLimitPerSec       = 2.5
	maxRateBuckets        = 512
	maxRPCBodyBytes       = 4 * 1024 * 1024
	maxLogOutputBytes     = 8 * 1024
	maxLogArgsBytes       = 2 * 1024
	sseKeepaliveEvery     = 20 * time.Second
	authMaxFailures       = 10
	authFailureWindow     = 5 * time.Minute
	authLockoutDuration   = 15 * time.Minute
	maxAuthFailureEntries = 4096
)

type mcpClientInfo struct {
	Name    string
	Version string
}

type mcpSession struct {
	AgentID       string
	ClientName    string
	ClientVersion string
	LastSeen      time.Time
}

type callerClientEntry struct {
	ClientName    string
	ClientVersion string
	LastSeen      time.Time
}

type rateBucket struct {
	Tokens   float64
	LastSeen time.Time
}

type authFailureEntry struct {
	Failures    []time.Time
	LockedUntil time.Time
	LastSeen    time.Time
}

// CommitSnapshot captures lightweight git branch/HEAD metadata for a tool call.
type CommitSnapshot struct {
	Branch  string `json:"branch,omitempty"`
	Hash    string `json:"hash,omitempty"`
	Subject string `json:"subject,omitempty"`
	Dirty   bool   `json:"dirty,omitempty"`
}

// TraceStep represents one structured Chain-of-Thought / execution step.
type TraceStep struct {
	ID         string `json:"id"`
	Label      string `json:"label"`
	Status     string `json:"status"` // done | failed
	Detail     string `json:"detail,omitempty"`
	DurationMs int64  `json:"duration_ms,omitempty"`
}

// CallLog records one MCP tool invocation for live inspection in the Desktop UI and Agent Chat.
type CallLog struct {
	ID              string          `json:"id"`
	Timestamp       string          `json:"timestamp"`
	AgentID         string          `json:"agent_id"`
	AgentName       string          `json:"agent_name"`
	DelegatedBy     string          `json:"delegated_by,omitempty"`
	DelegatedByName string          `json:"delegated_by_name,omitempty"`
	ClientName      string          `json:"client_name,omitempty"`
	ClientVersion   string          `json:"client_version,omitempty"`
	ThreadID        string          `json:"thread_id,omitempty"`
	Workspace       string          `json:"workspace,omitempty"`
	Tool            string          `json:"tool"`
	Kind            string          `json:"kind,omitempty"`
	Status          string          `json:"status,omitempty"` // running | done | error
	Success         bool            `json:"success"`
	DurationMs      int64           `json:"duration_ms"`
	Summary         string          `json:"summary,omitempty"`
	PromptText      string          `json:"prompt_text,omitempty"`
	Reasoning       string          `json:"reasoning,omitempty"`
	ChainOfThought  []TraceStep     `json:"chain_of_thought,omitempty"`
	ArgsPreview     string          `json:"args_preview,omitempty"`
	Output          string          `json:"output,omitempty"`
	FilePath        string          `json:"file_path,omitempty"`
	Files           []string        `json:"files,omitempty"`
	Language        string          `json:"language,omitempty"`
	LinesAdded      int             `json:"lines_added,omitempty"`
	LinesRemoved    int             `json:"lines_removed,omitempty"`
	DiffPreview     string          `json:"diff_preview,omitempty"`
	InputBytes      int             `json:"input_bytes,omitempty"`
	OutputBytes     int             `json:"output_bytes,omitempty"`
	EstInputTokens  int             `json:"est_input_tokens,omitempty"`
	EstOutputTokens int             `json:"est_output_tokens,omitempty"`
	Commit          *CommitSnapshot `json:"commit,omitempty"`
}

// MCPThread groups MCP tool calls for one agent into a named conversation thread.
type MCPThread struct {
	ID           string   `json:"id"`
	AgentID      string   `json:"agent_id"`
	AgentName    string   `json:"agent_name"`
	Workspace    string   `json:"workspace,omitempty"`
	Title        string   `json:"title"`
	Preview      string   `json:"preview,omitempty"`
	StartedAt    string   `json:"started_at"`
	LastAt       string   `json:"last_at"`
	CallCount    int      `json:"call_count"`
	Participants []string `json:"participants,omitempty"`
}

// AgentTrafficStat aggregates MCP traffic & estimated tokens for one agent.
type AgentTrafficStat struct {
	AgentID      string `json:"agent_id"`
	AgentName    string `json:"agent_name"`
	Calls        int    `json:"calls"`
	Errors       int    `json:"errors"`
	EstTokens    int    `json:"est_tokens"`
	AvgLatencyMs int64  `json:"avg_latency_ms"`
}

// ToolTrafficStat aggregates MCP traffic & estimated tokens for one tool.
type ToolTrafficStat struct {
	Tool         string `json:"tool"`
	Calls        int    `json:"calls"`
	Errors       int    `json:"errors"`
	EstTokens    int    `json:"est_tokens"`
	AvgLatencyMs int64  `json:"avg_latency_ms"`
}

// TrafficMetrics summarizes live MCP traffic, bandwidth, latency, and estimated tokens.
type TrafficMetrics struct {
	TotalCalls       int                `json:"total_calls"`
	SucceededCalls   int                `json:"succeeded_calls"`
	FailedCalls      int                `json:"failed_calls"`
	ActiveCalls      int                `json:"active_calls"`
	ActiveSessions   int                `json:"active_sessions"`
	TotalInputBytes  int                `json:"total_input_bytes"`
	TotalOutputBytes int                `json:"total_output_bytes"`
	EstInputTokens   int                `json:"est_input_tokens"`
	EstOutputTokens  int                `json:"est_output_tokens"`
	EstTotalTokens   int                `json:"est_total_tokens"`
	AvgLatencyMs     int64              `json:"avg_latency_ms"`
	ByAgent          []AgentTrafficStat `json:"by_agent"`
	ByTool           []ToolTrafficStat  `json:"by_tool"`
}

// AgentEndpoint describes one Agent's plug-and-play MCP endpoint URLs and status.
type AgentEndpoint struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Role         string   `json:"role,omitempty"`
	Tier         string   `json:"tier,omitempty"`
	Color        string   `json:"color,omitempty"`
	Avatar       string   `json:"avatar,omitempty"`
	Enabled      bool     `json:"enabled"`
	Path         string   `json:"path"`
	LocalURL     string   `json:"local_url,omitempty"`
	PublicURL    string   `json:"public_url,omitempty"`
	PlugURL      string   `json:"plug_url,omitempty"`
	ClientConfig string   `json:"client_config,omitempty"`
	Tools        []string `json:"tools"`
}

// StatusSnapshot is returned by GET /api/mcp and `apw mcp status`.
type StatusSnapshot struct {
	Running              bool              `json:"running"`
	Port                 int               `json:"port"`
	ConfiguredPort       int               `json:"configured_port"`
	LocalBaseURL         string            `json:"local_base_url,omitempty"`
	TunnelRunning        bool              `json:"tunnel_running"`
	TunnelMode           string            `json:"tunnel_mode,omitempty"`
	TunnelTokenSet       bool              `json:"tunnel_token_set"`
	TunnelURL            string            `json:"tunnel_url,omitempty"`
	TunnelError          string            `json:"tunnel_error,omitempty"`
	TunnelErrorCode      string            `json:"tunnel_error_code,omitempty"`
	TunnelLogs           []string          `json:"tunnel_logs,omitempty"`
	CloudflaredInstalled bool              `json:"cloudflared_installed"`
	CloudflaredPath      string            `json:"cloudflared_path,omitempty"`
	CustomPublicURL      string            `json:"custom_public_url,omitempty"`
	RequireAuth          bool              `json:"require_auth"`
	RequireAPWApproval   bool              `json:"require_apw_approval"`
	SkipClientConfirm    bool              `json:"skip_client_confirm"`
	RunCommandEnabled    bool              `json:"run_command_enabled"`
	Token                string            `json:"token"`
	TokenTTLHours        int               `json:"token_ttl_hours"`
	TokenExpiresAt       string            `json:"token_expires_at"`
	TokenExpired         bool              `json:"token_expired"`
	LockedClients        int               `json:"locked_clients"`
	AutoStart            bool              `json:"auto_start"`
	Workspace            string            `json:"workspace,omitempty"`
	Agents               []AgentEndpoint   `json:"agents"`
	Tools                []ToolDefinition  `json:"tools"`
	RecentCalls          []CallLog         `json:"recent_calls"`
	Threads              []MCPThread       `json:"threads"`
	CurrentThreads       map[string]string `json:"current_threads"`
	Traffic              TrafficMetrics    `json:"traffic"`
}

// SettingsPatch updates persisted MCP settings.
type SettingsPatch struct {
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

// Manager hosts the Streamable HTTP MCP server, cloudflared tunnel, and per-agent routing.
type Manager struct {
	configPath string

	mu            sync.Mutex
	saveMu        sync.Mutex
	cfg           Config
	target        Target
	httpServer    *http.Server
	listener      net.Listener
	port          int
	sessions      map[string]mcpSession
	callerClients map[string]callerClientEntry
	rateBuckets   map[string]*rateBucket
	authFailures  map[string]*authFailureEntry
	calls         []CallLog
	threads       []MCPThread
	currentThread map[string]string
	subscribers   map[chan struct{}]struct{}
	now           func() time.Time

	tunnel tunnelProcess
}

// NewManager creates an MCP server manager backed by configPath (empty disables disk persistence).
func NewManager(configPath string) *Manager {
	cfg, needsSave, err := loadConfig(configPath)
	if err != nil {
		cfg = defaultConfig()
		needsSave = false
	}
	if needsSave {
		_ = SaveConfig(configPath, cfg)
	}
	m := &Manager{
		configPath:    configPath,
		cfg:           cfg,
		sessions:      make(map[string]mcpSession),
		callerClients: make(map[string]callerClientEntry),
		rateBuckets:   make(map[string]*rateBucket),
		authFailures:  make(map[string]*authFailureEntry),
		currentThread: make(map[string]string),
		subscribers:   make(map[chan struct{}]struct{}),
		now:           time.Now,
		tunnel:        tunnelProcess{pidPath: tunnelPIDFilePath(configPath)},
	}
	m.loadHistory()
	return m
}

func (m *Manager) currentTime() time.Time {
	if m.now != nil {
		return m.now()
	}
	return time.Now()
}

// Subscribe returns a channel that receives a non-blocking signal whenever MCP call logs
// or streaming command output changes, plus an unsubscribe cleanup function.
func (m *Manager) Subscribe() (<-chan struct{}, func()) {
	ch := make(chan struct{}, 1)
	m.mu.Lock()
	if m.subscribers == nil {
		m.subscribers = make(map[chan struct{}]struct{})
	}
	m.subscribers[ch] = struct{}{}
	m.mu.Unlock()
	unsub := func() {
		m.mu.Lock()
		delete(m.subscribers, ch)
		m.mu.Unlock()
	}
	return ch, unsub
}

func (m *Manager) notifySubscribers() {
	m.mu.Lock()
	for ch := range m.subscribers {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
	m.mu.Unlock()
}

// SetTarget updates the active workspace, daemon backend, and approval gatekeeper.
func (m *Manager) SetTarget(target Target) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.target = target
}

func (m *Manager) getTarget() Target {
	m.mu.Lock()
	defer m.mu.Unlock()
	t := m.target
	t.RequireAPWApproval = m.cfg.RequireAPWApproval
	t.RunCommandEnabled = m.cfg.RunCommandAllowed()
	return t
}

func (m *Manager) saveLocked() error {
	return SaveConfig(m.configPath, m.cfg)
}

func (m *Manager) isAgentEnabledLocked(id string) bool {
	if m.cfg.EnabledAgents == nil {
		return true
	}
	enabled, ok := m.cfg.EnabledAgents[id]
	if !ok {
		return true
	}
	return enabled
}

// SetAgentEnabled enables or disables MCP serving for one agent ID.
func (m *Manager) SetAgentEnabled(agentID string, enabled bool) error {
	id := strings.TrimSpace(agentID)
	if id == "" {
		return errors.New("agent id is required")
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.cfg.EnabledAgents == nil {
		m.cfg.EnabledAgents = make(map[string]bool)
	}
	m.cfg.EnabledAgents[id] = enabled
	return m.saveLocked()
}

// RotateToken generates a fresh Bearer token, resets its issuance timestamp, and saves it.
func (m *Manager) RotateToken() (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.cfg.Token = generateToken()
	m.cfg.TokenIssuedAt = m.currentTime().UTC()
	if err := m.saveLocked(); err != nil {
		return "", err
	}
	return m.cfg.Token, nil
}

// RenewToken refreshes the token issuance timestamp without changing the Bearer token string.
func (m *Manager) RenewToken() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.cfg.TokenIssuedAt = m.currentTime().UTC()
	return m.saveLocked()
}

// UpdateSettings updates port, auth requirement, security toggles, token TTL, auto_start, or tunnel options.
func (m *Manager) UpdateSettings(patch SettingsPatch) error {
	if patch.Port != nil && (*patch.Port < 0 || *patch.Port > 65535) {
		return errors.New("port must be between 0 and 65535")
	}
	if patch.TokenTTLHours != nil {
		switch *patch.TokenTTLHours {
		case 0, 24, 168, 720:
		default:
			return errors.New("token_ttl_hours must be 0, 24, 168, or 720")
		}
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if patch.Port != nil {
		m.cfg.Port = *patch.Port
	}
	if patch.RequireAuth != nil {
		m.cfg.RequireAuth = *patch.RequireAuth
	}
	if patch.RequireAPWApproval != nil {
		m.cfg.RequireAPWApproval = *patch.RequireAPWApproval
	}
	if patch.SkipClientConfirm != nil {
		m.cfg.SkipClientConfirm = *patch.SkipClientConfirm
	}
	if patch.RunCommandEnabled != nil {
		v := *patch.RunCommandEnabled
		m.cfg.RunCommandEnabled = &v
	}
	if patch.TokenTTLHours != nil {
		ttl := *patch.TokenTTLHours
		m.cfg.TokenTTLHours = &ttl
	}
	if patch.AutoStart != nil {
		m.cfg.AutoStart = *patch.AutoStart
	}
	if patch.CustomPublicURL != nil {
		u := strings.TrimRight(strings.TrimSpace(*patch.CustomPublicURL), "/")
		m.cfg.CustomPublicURL = u
	}
	if patch.TunnelToken != nil {
		m.cfg.TunnelToken = strings.TrimSpace(*patch.TunnelToken)
	}
	return m.saveLocked()
}

// Start binds the Streamable HTTP MCP server on 127.0.0.1:<configured_port> (or returns the active URL if already running).
func (m *Manager) Start() (string, error) {
	m.mu.Lock()
	if m.httpServer != nil && m.listener != nil {
		url := fmt.Sprintf("http://127.0.0.1:%d", m.port)
		m.mu.Unlock()
		return url, nil
	}
	port := m.cfg.Port
	if port < 0 || port > 65535 {
		port = defaultMCPPort
	}
	m.mu.Unlock()

	addr := fmt.Sprintf("127.0.0.1:%d", port)
	ln, err := net.Listen("tcp", addr)
	if err != nil && port != 0 {
		// Fall back to an ephemeral port if the default port is occupied.
		ln, err = net.Listen("tcp", "127.0.0.1:0")
	}
	if err != nil {
		return "", fmt.Errorf("failed to bind MCP HTTP listener: %w", err)
	}

	tcpAddr, _ := ln.Addr().(*net.TCPAddr)
	actualPort := port
	if tcpAddr != nil {
		actualPort = tcpAddr.Port
	}

	srv := &http.Server{
		Handler:           m.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	m.mu.Lock()
	m.listener = ln
	m.httpServer = srv
	m.port = actualPort
	m.mu.Unlock()

	go func() {
		_ = srv.Serve(ln)
	}()

	return fmt.Sprintf("http://127.0.0.1:%d", actualPort), nil
}

// Stop shuts down the tunnel and the local MCP HTTP server.
func (m *Manager) Stop() {
	m.tunnel.stop()

	m.mu.Lock()
	srv := m.httpServer
	ln := m.listener
	m.httpServer = nil
	m.listener = nil
	m.port = 0
	m.sessions = make(map[string]mcpSession)
	m.callerClients = make(map[string]callerClientEntry)
	m.mu.Unlock()

	if srv != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_ = srv.Shutdown(ctx)
	}
	if ln != nil {
		_ = ln.Close()
	}
}

// StartTunnel ensures the local MCP server is running and launches either the configured
// Cloudflare Named Tunnel (fixed permanent URL) or a quick trycloudflare tunnel.
func (m *Manager) StartTunnel(ctx context.Context) (string, error) {
	localURL, err := m.Start()
	if err != nil {
		return "", err
	}
	m.mu.Lock()
	tunnelToken := strings.TrimSpace(m.cfg.TunnelToken)
	customURL := strings.TrimRight(strings.TrimSpace(m.cfg.CustomPublicURL), "/")
	m.mu.Unlock()
	if tunnelToken != "" {
		return m.tunnel.startNamed(ctx, tunnelToken, customURL)
	}
	return m.tunnel.start(ctx, localURL)
}

// AutoStartIfConfigured boots the local MCP HTTP server (and Named Tunnel when configured)
// automatically on desktop startup when auto_start is enabled.
func (m *Manager) AutoStartIfConfigured(ctx context.Context) {
	m.mu.Lock()
	autoStart := m.cfg.AutoStart
	hasNamed := strings.TrimSpace(m.cfg.TunnelToken) != ""
	m.mu.Unlock()
	if !autoStart {
		return
	}
	if _, err := m.Start(); err != nil {
		return
	}
	if hasNamed {
		go func() {
			_, _ = m.StartTunnel(ctx)
		}()
	}
}

// StopTunnel stops the active cloudflared subprocess while keeping the local MCP server alive.
func (m *Manager) StopTunnel() {
	m.tunnel.stop()
}

func (m *Manager) loadAgents() ([]config.AgentProfile, string) {
	target := m.getTarget()
	globalAgents, _ := config.LoadGlobalAgents()
	var wsAgents []config.AgentProfile
	var cfg *config.Config
	if strings.TrimSpace(target.ConfigPath) != "" {
		if loaded, _, err := daemon.LoadConfig(target.ConfigPath); err == nil && loaded != nil {
			cfg = loaded
			wsAgents = loaded.Agents
		}
	}
	merged := config.MergeAgents(globalAgents, wsAgents)
	hasCEO := false
	for _, ag := range merged {
		if ag.IsLead || strings.EqualFold(ag.Tier, "ceo") || strings.EqualFold(ag.Tier, "lead") || strings.EqualFold(ag.ID, "ceo") {
			hasCEO = true
			break
		}
	}
	if !hasCEO {
		primary := ""
		if cfg != nil {
			primary = cfg.Roles.Architect
		}
		merged = append([]config.AgentProfile{config.DefaultCEOTemplate(primary)}, merged...)
	}
	leadID := ""
	if cfg != nil && strings.TrimSpace(cfg.LeadAgentID) != "" {
		leadID = strings.TrimSpace(cfg.LeadAgentID)
	}
	if leadID == "" {
		for _, ag := range merged {
			if ag.IsLead || strings.EqualFold(ag.Tier, "ceo") || strings.EqualFold(ag.Tier, "lead") {
				leadID = ag.ID
				break
			}
		}
	}
	if leadID == "" && len(merged) > 0 {
		leadID = merged[0].ID
	}
	return merged, leadID
}

func (m *Manager) resolveAgent(agentID string) (config.AgentProfile, bool) {
	agents, leadID := m.loadAgents()
	want := strings.TrimSpace(agentID)
	if want == "" {
		want = leadID
	}
	for _, ag := range agents {
		if strings.EqualFold(ag.ID, want) {
			return ag, true
		}
	}
	return config.AgentProfile{}, false
}

// Status returns a complete snapshot of MCP server state, tunnel URLs, per-agent URLs, and recent tool calls.
func (m *Manager) Status() StatusSnapshot {
	snap := m.tunnel.snapshot()
	tunnelRunning := snap.running
	tunnelMode := snap.mode
	tunnelURL := snap.url
	if !tunnelRunning {
		tunnelURL = ""
	}
	tunnelErr := snap.errMsg
	tunnelErrCode := snap.errCode
	tunnelLogs := snap.logs
	cfPath, cfInstalled := FindCloudflared()
	agents, _ := m.loadAgents()
	m.mu.Lock()
	skipClientConfirm := m.cfg.SkipClientConfirm
	runCommandEnabled := m.cfg.RunCommandAllowed()
	m.mu.Unlock()
	tools := toolDefinitionsFiltered(skipClientConfirm, runCommandEnabled)
	toolNames := make([]string, 0, len(tools))
	for _, t := range tools {
		toolNames = append(toolNames, t.Name)
	}

	m.mu.Lock()
	running := m.httpServer != nil && m.listener != nil
	port := m.port
	cfg := m.cfg
	ws := m.resolveWorkspaceLocked()

	var allCalls []CallLog
	if ws == "" {
		allCalls = make([]CallLog, len(m.calls))
		copy(allCalls, m.calls)
	} else {
		allCalls = make([]CallLog, 0, len(m.calls))
		for i := range m.calls {
			if sameWorkspace(m.calls[i].Workspace, ws) {
				allCalls = append(allCalls, m.calls[i])
			}
		}
	}
	recentCount := len(allCalls)
	if recentCount > maxRecentCallLogs {
		recentCount = maxRecentCallLogs
	}
	recentCalls := make([]CallLog, recentCount)
	copy(recentCalls, allCalls[:recentCount])

	threadByID := make(map[string]MCPThread, len(m.threads))
	for i := range m.threads {
		threadByID[m.threads[i].ID] = m.threads[i]
	}

	var threads []MCPThread
	if ws == "" {
		threadCount := len(m.threads)
		if threadCount > maxSnapshotThreads {
			threadCount = maxSnapshotThreads
		}
		threads = make([]MCPThread, threadCount)
		for i := 0; i < threadCount; i++ {
			threads[i] = cloneThread(m.threads[i])
		}
	} else {
		threads = make([]MCPThread, 0)
		for i := range m.threads {
			if sameWorkspace(m.threads[i].Workspace, ws) {
				threads = append(threads, cloneThread(m.threads[i]))
				if len(threads) >= maxSnapshotThreads {
					break
				}
			}
		}
	}

	currentThreads := make(map[string]string)
	for k, v := range m.currentThread {
		if v == "" {
			continue
		}
		kWS, agentID := parseCurrentThreadKey(k)
		if !workspaceMatchesScope(kWS, ws) {
			continue
		}
		if th, ok := threadByID[v]; ok && !workspaceMatchesScope(th.Workspace, ws) {
			continue
		}
		currentThreads[agentID] = v
	}

	now := m.currentTime()
	lockedClients := 0
	for _, rec := range m.authFailures {
		if rec != nil && !rec.LockedUntil.IsZero() && now.Before(rec.LockedUntil) {
			lockedClients++
		}
	}

	activeSessions := len(m.sessions)
	enabledMap := make(map[string]bool, len(cfg.EnabledAgents))
	for k, v := range cfg.EnabledAgents {
		enabledMap[k] = v
	}
	m.mu.Unlock()

	ttlHours := cfg.TokenTTLHoursValue()
	tokenExpiresAtStr := ""
	tokenExpired := false
	if expiresAt, hasExpiry := tokenExpiresAt(cfg); hasExpiry {
		tokenExpiresAtStr = expiresAt.Format(time.RFC3339)
		tokenExpired = now.UTC().After(expiresAt)
	}

	localBase := ""
	if running && port > 0 {
		localBase = fmt.Sprintf("http://127.0.0.1:%d", port)
	}
	publicBase := strings.TrimRight(strings.TrimSpace(cfg.CustomPublicURL), "/")
	if publicBase == "" && tunnelURL != "" {
		publicBase = strings.TrimRight(tunnelURL, "/")
	}

	endpoints := make([]AgentEndpoint, 0, len(agents))
	for _, ag := range agents {
		enabled := true
		if v, ok := enabledMap[ag.ID]; ok {
			enabled = v
		}
		path := "/mcp/" + ag.ID
		localURL := ""
		if localBase != "" {
			localURL = localBase + path
		}
		publicURL := ""
		if publicBase != "" && running {
			publicURL = publicBase + path
		}
		plugURL := publicURL
		if plugURL == "" {
			plugURL = localURL
		}
		clientCfg := ""
		if plugURL != "" {
			serverEntry := map[string]any{
				"url": plugURL,
			}
			if cfg.RequireAuth && cfg.Token != "" {
				serverEntry["headers"] = map[string]string{
					"Authorization": "Bearer " + cfg.Token,
				}
			}
			doc := map[string]any{
				"mcpServers": map[string]any{
					"apw-" + ag.ID: serverEntry,
				},
			}
			if b, err := json.MarshalIndent(doc, "", "  "); err == nil {
				clientCfg = string(b)
			}
		}
		endpoints = append(endpoints, AgentEndpoint{
			ID:           ag.ID,
			Name:         ag.Name,
			Role:         ag.Role,
			Tier:         ag.Tier,
			Color:        ag.Color,
			Avatar:       ag.Avatar,
			Enabled:      enabled,
			Path:         path,
			LocalURL:     localURL,
			PublicURL:    publicURL,
			PlugURL:      plugURL,
			ClientConfig: clientCfg,
			Tools:        toolNames,
		})
	}

	return StatusSnapshot{
		Running:              running,
		Port:                 port,
		ConfiguredPort:       cfg.Port,
		LocalBaseURL:         localBase,
		TunnelRunning:        tunnelRunning,
		TunnelMode:           tunnelMode,
		TunnelTokenSet:       strings.TrimSpace(cfg.TunnelToken) != "",
		TunnelURL:            tunnelURL,
		TunnelError:          tunnelErr,
		TunnelErrorCode:      tunnelErrCode,
		TunnelLogs:           tunnelLogs,
		CloudflaredInstalled: cfInstalled,
		CloudflaredPath:      cfPath,
		CustomPublicURL:      cfg.CustomPublicURL,
		RequireAuth:          cfg.RequireAuth,
		RequireAPWApproval:   cfg.RequireAPWApproval,
		SkipClientConfirm:    cfg.SkipClientConfirm,
		RunCommandEnabled:    runCommandEnabled,
		Token:                cfg.Token,
		TokenTTLHours:        ttlHours,
		TokenExpiresAt:       tokenExpiresAtStr,
		TokenExpired:         tokenExpired,
		LockedClients:        lockedClients,
		AutoStart:            cfg.AutoStart,
		Workspace:            ws,
		Agents:               endpoints,
		Tools:                tools,
		RecentCalls:          recentCalls,
		Threads:              threads,
		CurrentThreads:       currentThreads,
		Traffic:              computeTrafficMetrics(allCalls, activeSessions),
	}
}

func estimateTokenCount(nBytes int) int {
	if nBytes <= 0 {
		return 0
	}
	return (nBytes + 3) / 4
}

func computeTrafficMetrics(calls []CallLog, activeSessions int) TrafficMetrics {
	m := TrafficMetrics{
		ActiveSessions: activeSessions,
	}
	type agg struct {
		id      string
		name    string
		calls   int
		errors  int
		tokens  int
		totalMs int64
	}
	byAgent := map[string]*agg{}
	byTool := map[string]*agg{}
	var totalMs int64
	var completedCount int64

	for _, c := range calls {
		m.TotalCalls++
		if c.Status == "running" {
			m.ActiveCalls++
		} else if c.Success {
			m.SucceededCalls++
		} else {
			m.FailedCalls++
		}
		if c.Status != "running" {
			totalMs += c.DurationMs
			completedCount++
		}
		inB := c.InputBytes
		if inB == 0 {
			inB = len(c.ArgsPreview) + len(c.PromptText)
		}
		outB := c.OutputBytes
		if outB == 0 {
			outB = len(c.Output) + len(c.Summary)
		}
		inTok := c.EstInputTokens
		if inTok == 0 {
			inTok = estimateTokenCount(inB)
		}
		outTok := c.EstOutputTokens
		if outTok == 0 {
			outTok = estimateTokenCount(outB)
		}
		m.TotalInputBytes += inB
		m.TotalOutputBytes += outB
		m.EstInputTokens += inTok
		m.EstOutputTokens += outTok

		agKey := strings.TrimSpace(c.AgentID)
		if agKey == "" {
			agKey = "ceo"
		}
		agAgg, ok := byAgent[agKey]
		if !ok {
			agAgg = &agg{id: agKey, name: c.AgentName}
			if agAgg.name == "" {
				agAgg.name = agKey
			}
			byAgent[agKey] = agAgg
		}
		agAgg.calls++
		if !c.Success && c.Status != "running" {
			agAgg.errors++
		}
		agAgg.tokens += inTok + outTok
		agAgg.totalMs += c.DurationMs

		toolKey := strings.TrimSpace(c.Tool)
		if toolKey == "" {
			toolKey = "unknown"
		}
		tAgg, ok := byTool[toolKey]
		if !ok {
			tAgg = &agg{id: toolKey}
			byTool[toolKey] = tAgg
		}
		tAgg.calls++
		if !c.Success && c.Status != "running" {
			tAgg.errors++
		}
		tAgg.tokens += inTok + outTok
		tAgg.totalMs += c.DurationMs
	}

	m.EstTotalTokens = m.EstInputTokens + m.EstOutputTokens
	if completedCount > 0 {
		m.AvgLatencyMs = totalMs / completedCount
	}

	m.ByAgent = make([]AgentTrafficStat, 0, len(byAgent))
	for _, a := range byAgent {
		avg := int64(0)
		if a.calls > 0 {
			avg = a.totalMs / int64(a.calls)
		}
		m.ByAgent = append(m.ByAgent, AgentTrafficStat{
			AgentID:      a.id,
			AgentName:    a.name,
			Calls:        a.calls,
			Errors:       a.errors,
			EstTokens:    a.tokens,
			AvgLatencyMs: avg,
		})
	}
	for i := 0; i < len(m.ByAgent); i++ {
		for j := i + 1; j < len(m.ByAgent); j++ {
			if m.ByAgent[j].EstTokens > m.ByAgent[i].EstTokens {
				m.ByAgent[i], m.ByAgent[j] = m.ByAgent[j], m.ByAgent[i]
			}
		}
	}

	m.ByTool = make([]ToolTrafficStat, 0, len(byTool))
	for _, t := range byTool {
		avg := int64(0)
		if t.calls > 0 {
			avg = t.totalMs / int64(t.calls)
		}
		m.ByTool = append(m.ByTool, ToolTrafficStat{
			Tool:         t.id,
			Calls:        t.calls,
			Errors:       t.errors,
			EstTokens:    t.tokens,
			AvgLatencyMs: avg,
		})
	}
	for i := 0; i < len(m.ByTool); i++ {
		for j := i + 1; j < len(m.ByTool); j++ {
			if m.ByTool[j].EstTokens > m.ByTool[i].EstTokens {
				m.ByTool[i], m.ByTool[j] = m.ByTool[j], m.ByTool[i]
			}
		}
	}
	return m
}

// Handler returns the Streamable HTTP handler serving /mcp and /mcp/{agentID}.
func (m *Manager) Handler() http.Handler {
	mux := http.NewServeMux()
	serveIcon := func(w http.ResponseWriter, r *http.Request) {
		writeCORSHeaders(w)
		w.Header().Set("Cross-Origin-Resource-Policy", "cross-origin")
		w.Header().Set("Content-Type", "image/png")
		w.Header().Set("Cache-Control", "public, max-age=3600")
		if r.Method == http.MethodHead {
			w.WriteHeader(http.StatusOK)
			return
		}
		_, _ = w.Write(embeddedIconPNG)
	}
	mux.HandleFunc("/mcp", m.handleMCP)
	mux.HandleFunc("/mcp/{agentID}", m.handleMCP)
	mux.HandleFunc("/favicon.ico", serveIcon)
	mux.HandleFunc("/favicon.png", serveIcon)
	mux.HandleFunc("/icon.png", serveIcon)
	mux.HandleFunc("/apple-touch-icon.png", serveIcon)
	mux.HandleFunc("/mcp/icon.png", serveIcon)
	mux.HandleFunc("/mcp/favicon.ico", serveIcon)
	mux.HandleFunc("/mcp/{agentID}/icon.png", serveIcon)
	mux.HandleFunc("/mcp/{agentID}/favicon.ico", serveIcon)
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true}`))
	})
	mux.HandleFunc("/{$}", func(w http.ResponseWriter, r *http.Request) {
		writeCORSHeaders(w)
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(`<!doctype html><html><head><meta charset="utf-8"><title>APW Agent MCP Server</title><link rel="icon" type="image/png" href="/icon.png"><link rel="apple-touch-icon" href="/icon.png"></head><body>APW Agent MCP Server</body></html>`))
	})
	return mux
}

func (m *Manager) resolvePublicIconURL(r *http.Request) string {
	m.mu.Lock()
	customURL := strings.TrimRight(strings.TrimSpace(m.cfg.CustomPublicURL), "/")
	m.mu.Unlock()
	if strings.HasPrefix(customURL, "https://") {
		return customURL + "/icon.png"
	}
	snap := m.tunnel.snapshot()
	tunnelURL := ""
	if snap.running {
		tunnelURL = strings.TrimRight(strings.TrimSpace(snap.url), "/")
	}
	if strings.HasPrefix(tunnelURL, "https://") {
		return tunnelURL + "/icon.png"
	}
	if r != nil {
		host := strings.TrimSpace(r.Host)
		proto := strings.ToLower(strings.TrimSpace(r.Header.Get("X-Forwarded-Proto")))
		if proto == "" && r.TLS != nil {
			proto = "https"
		}
		if proto == "https" && host != "" && !strings.HasPrefix(host, "127.0.0.1") && !strings.HasPrefix(host, "localhost") {
			return "https://" + host + "/icon.png"
		}
	}
	return embeddedIconDataURI
}

func writeCORSHeaders(w http.ResponseWriter) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, X-MCP-Token")
	w.Header().Set("Access-Control-Expose-Headers", "Mcp-Session-Id")
}

func tokenExpiresAt(cfg Config) (time.Time, bool) {
	ttl := cfg.TokenTTLHoursValue()
	if ttl <= 0 || cfg.TokenIssuedAt.IsZero() {
		return time.Time{}, false
	}
	return cfg.TokenIssuedAt.UTC().Add(time.Duration(ttl) * time.Hour), true
}

func extractBearerToken(r *http.Request) string {
	if r == nil {
		return ""
	}
	given := strings.TrimSpace(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
	if given == "" {
		given = strings.TrimSpace(r.Header.Get("X-MCP-Token"))
	}
	if given == "" {
		given = strings.TrimSpace(r.URL.Query().Get("token"))
	}
	return given
}

func (m *Manager) isAuthLocked(r *http.Request) (bool, time.Duration) {
	clientKey := clientIPForRateLimit(r)
	now := m.currentTime()
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.authFailures == nil {
		return false, 0
	}
	entry, ok := m.authFailures[clientKey]
	if !ok || entry == nil || entry.LockedUntil.IsZero() {
		return false, 0
	}
	if now.Before(entry.LockedUntil) {
		return true, entry.LockedUntil.Sub(now)
	}
	entry.LockedUntil = time.Time{}
	if len(entry.Failures) == 0 {
		delete(m.authFailures, clientKey)
	}
	return false, 0
}

func (m *Manager) recordAuthFailureLocked(clientKey string, now time.Time) {
	if m.authFailures == nil {
		m.authFailures = make(map[string]*authFailureEntry)
	}
	if len(m.authFailures) > maxAuthFailureEntries {
		for k, entry := range m.authFailures {
			if entry == nil || ((entry.LockedUntil.IsZero() || !now.Before(entry.LockedUntil)) && now.Sub(entry.LastSeen) > authLockoutDuration) {
				delete(m.authFailures, k)
			}
		}
	}
	entry, ok := m.authFailures[clientKey]
	if !ok || entry == nil {
		entry = &authFailureEntry{}
		m.authFailures[clientKey] = entry
	}
	cutoff := now.Add(-authFailureWindow)
	kept := entry.Failures[:0]
	for _, ts := range entry.Failures {
		if !ts.Before(cutoff) {
			kept = append(kept, ts)
		}
	}
	entry.Failures = append(kept, now)
	entry.LastSeen = now
	if len(entry.Failures) >= authMaxFailures {
		entry.LockedUntil = now.Add(authLockoutDuration)
		entry.Failures = nil
	}
}

func (m *Manager) authorize(r *http.Request) bool {
	now := m.currentTime()
	clientKey := clientIPForRateLimit(r)

	m.mu.Lock()
	defer m.mu.Unlock()

	if !m.cfg.RequireAuth {
		return true
	}

	if m.authFailures == nil {
		m.authFailures = make(map[string]*authFailureEntry)
	}
	if entry, ok := m.authFailures[clientKey]; ok && entry != nil && !entry.LockedUntil.IsZero() {
		if now.Before(entry.LockedUntil) {
			return false
		}
		entry.LockedUntil = time.Time{}
	}

	expected := m.cfg.Token
	given := extractBearerToken(r)
	tokenOK := expected != "" && subtle.ConstantTimeCompare([]byte(given), []byte(expected)) == 1
	expired := false
	if exp, hasExp := tokenExpiresAt(m.cfg); hasExp && now.UTC().After(exp) {
		expired = true
	}
	if tokenOK && !expired {
		delete(m.authFailures, clientKey)
		return true
	}

	m.recordAuthFailureLocked(clientKey, now)
	return false
}

func remoteHostFromRequest(r *http.Request) string {
	if r == nil {
		return "local"
	}
	raw := strings.TrimSpace(r.RemoteAddr)
	if raw == "" {
		return "local"
	}
	host, _, err := net.SplitHostPort(raw)
	if err == nil && host != "" {
		return host
	}
	return raw
}

func isLoopbackHost(host string) bool {
	trimmed := strings.TrimSpace(strings.Trim(host, "[]"))
	ip := net.ParseIP(trimmed)
	return ip != nil && ip.IsLoopback()
}

func clientIPForRateLimit(r *http.Request) string {
	host := remoteHostFromRequest(r)
	// Trust forwarded headers only when the TCP peer is loopback (the local cloudflared tunnel).
	if r != nil && isLoopbackHost(host) {
		if cf := strings.TrimSpace(r.Header.Get("CF-Connecting-IP")); cf != "" {
			return cf
		}
		if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
			first := xff
			if idx := strings.IndexByte(xff, ','); idx >= 0 {
				first = xff[:idx]
			}
			if first = strings.TrimSpace(first); first != "" {
				return first
			}
		}
	}
	return host
}

func (m *Manager) allowRate(r *http.Request) bool {
	ip := clientIPForRateLimit(r)
	now := m.currentTime()
	m.mu.Lock()
	defer m.mu.Unlock()

	if len(m.rateBuckets) > maxRateBuckets {
		for k, b := range m.rateBuckets {
			if now.Sub(b.LastSeen) > 10*time.Minute {
				delete(m.rateBuckets, k)
			}
		}
	}
	b, ok := m.rateBuckets[ip]
	if !ok {
		b = &rateBucket{Tokens: rateLimitBurst, LastSeen: now}
		m.rateBuckets[ip] = b
	}
	elapsed := now.Sub(b.LastSeen).Seconds()
	if elapsed > 0 {
		b.Tokens += elapsed * rateLimitPerSec
		if b.Tokens > rateLimitBurst {
			b.Tokens = rateLimitBurst
		}
		b.LastSeen = now
	}
	if b.Tokens < 1.0 {
		return false
	}
	b.Tokens -= 1.0
	return true
}

type clientInfoContextKey struct{}

func withMCPClientInfo(ctx context.Context, info mcpClientInfo) context.Context {
	if info.Name == "" && info.Version == "" {
		return ctx
	}
	return context.WithValue(ctx, clientInfoContextKey{}, info)
}

func mcpClientInfoFromContext(ctx context.Context) mcpClientInfo {
	if ctx == nil {
		return mcpClientInfo{}
	}
	info, _ := ctx.Value(clientInfoContextKey{}).(mcpClientInfo)
	return info
}

func sanitizeClientLabel(raw string, maxRunes int) string {
	if maxRunes <= 0 {
		return ""
	}
	valid := strings.ToValidUTF8(raw, "")
	var b strings.Builder
	b.Grow(len(valid))
	for _, r := range valid {
		if unicode.IsPrint(r) && !unicode.IsControl(r) {
			b.WriteRune(r)
		}
	}
	cleaned := strings.TrimSpace(b.String())
	runes := []rune(cleaned)
	if len(runes) > maxRunes {
		cleaned = strings.TrimSpace(string(runes[:maxRunes]))
	}
	return cleaned
}

func callerClientKey(agentID string, r *http.Request) string {
	id := strings.ToLower(strings.TrimSpace(agentID))
	if r == nil {
		return id
	}
	return id + "|" + clientIPForRateLimit(r)
}

func (m *Manager) registerSessionLocked(sid, agentID string, client mcpClientInfo) {
	if m.sessions == nil {
		m.sessions = make(map[string]mcpSession)
	}
	now := time.Now()
	for id, sess := range m.sessions {
		if now.Sub(sess.LastSeen) > sessionTTL {
			delete(m.sessions, id)
		}
	}
	if len(m.sessions) >= maxSessions {
		var oldestID string
		var oldestTime time.Time
		for id, sess := range m.sessions {
			if oldestID == "" || sess.LastSeen.Before(oldestTime) {
				oldestID = id
				oldestTime = sess.LastSeen
			}
		}
		if oldestID != "" {
			delete(m.sessions, oldestID)
		}
	}
	m.sessions[sid] = mcpSession{
		AgentID:       agentID,
		ClientName:    client.Name,
		ClientVersion: client.Version,
		LastSeen:      now,
	}
}

func (m *Manager) setCallerClientLocked(callerKey string, client mcpClientInfo) {
	if callerKey == "" {
		return
	}
	if m.callerClients == nil {
		m.callerClients = make(map[string]callerClientEntry)
	}
	if client.Name == "" {
		delete(m.callerClients, callerKey)
		return
	}
	now := time.Now()
	for k, entry := range m.callerClients {
		if now.Sub(entry.LastSeen) > sessionTTL {
			delete(m.callerClients, k)
		}
	}
	if _, exists := m.callerClients[callerKey]; !exists && len(m.callerClients) >= maxCallerClients {
		var oldestKey string
		var oldestTime time.Time
		for k, entry := range m.callerClients {
			if oldestKey == "" || entry.LastSeen.Before(oldestTime) {
				oldestKey = k
				oldestTime = entry.LastSeen
			}
		}
		if oldestKey != "" {
			delete(m.callerClients, oldestKey)
		}
	}
	m.callerClients[callerKey] = callerClientEntry{
		ClientName:    client.Name,
		ClientVersion: client.Version,
		LastSeen:      now,
	}
}

func (m *Manager) resolveCallerClient(sessionID, callerKey string) mcpClientInfo {
	m.mu.Lock()
	defer m.mu.Unlock()
	now := time.Now()
	if sid := strings.TrimSpace(sessionID); sid != "" {
		if sess, ok := m.sessions[sid]; ok {
			if now.Sub(sess.LastSeen) <= sessionTTL {
				sess.LastSeen = now
				m.sessions[sid] = sess
				return mcpClientInfo{Name: sess.ClientName, Version: sess.ClientVersion}
			}
			delete(m.sessions, sid)
		}
	}
	if callerKey != "" {
		if entry, ok := m.callerClients[callerKey]; ok {
			if now.Sub(entry.LastSeen) <= sessionTTL {
				entry.LastSeen = now
				m.callerClients[callerKey] = entry
				return mcpClientInfo{Name: entry.ClientName, Version: entry.ClientVersion}
			}
			delete(m.callerClients, callerKey)
		}
	}
	return mcpClientInfo{}
}

func (m *Manager) handleMCP(w http.ResponseWriter, r *http.Request) {
	writeCORSHeaders(w)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if locked, retryAfter := m.isAuthLocked(r); locked {
		secs := int(retryAfter.Seconds())
		if secs < 1 {
			secs = 1
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Retry-After", strconv.Itoa(secs))
		w.WriteHeader(http.StatusTooManyRequests)
		_ = json.NewEncoder(w).Encode(rpcResponse{
			JSONRPC: "2.0",
			Error:   &rpcError{Code: rpcInvalidRequest, Message: "too many failed authentication attempts"},
		})
		return
	}
	if !m.allowRate(r) {
		w.Header().Set("Retry-After", "5")
		http.Error(w, "too many requests", http.StatusTooManyRequests)
		return
	}
	if !m.authorize(r) {
		m.recordCall(config.AgentProfile{ID: strings.TrimSpace(r.PathValue("agentID")), Name: "Auth"}, r.Method+" "+r.URL.Path, false, 0, "401 unauthorized")
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}

	agentID := strings.TrimSpace(r.PathValue("agentID"))
	ag, found := m.resolveAgent(agentID)
	if !found {
		http.Error(w, "agent not found", http.StatusNotFound)
		return
	}

	m.mu.Lock()
	enabled := m.isAgentEnabledLocked(ag.ID)
	m.mu.Unlock()
	if !enabled {
		http.Error(w, "agent MCP endpoint is disabled", http.StatusForbidden)
		return
	}

	switch r.Method {
	case http.MethodDelete:
		if sid := strings.TrimSpace(r.Header.Get("Mcp-Session-Id")); sid != "" {
			callerKey := callerClientKey(ag.ID, r)
			m.mu.Lock()
			if sess, ok := m.sessions[sid]; ok {
				if cur, hasCaller := m.callerClients[callerKey]; hasCaller && cur.ClientName == sess.ClientName {
					delete(m.callerClients, callerKey)
				}
				delete(m.sessions, sid)
			}
			m.mu.Unlock()
		}
		w.WriteHeader(http.StatusNoContent)
		return

	case http.MethodGet:
		if !strings.Contains(strings.ToLower(r.Header.Get("Accept")), "text/event-stream") {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		flusher, ok := w.(http.Flusher)
		if !ok {
			http.Error(w, "streaming unsupported", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Connection", "keep-alive")
		_, _ = fmt.Fprintf(w, ": apw-mcp ready for %s\n\n", ag.ID)
		flusher.Flush()
		ticker := time.NewTicker(sseKeepaliveEvery)
		defer ticker.Stop()
		for {
			select {
			case <-r.Context().Done():
				return
			case <-ticker.C:
				_, _ = fmt.Fprint(w, ": keepalive\n\n")
				flusher.Flush()
			}
		}

	case http.MethodPost:
		body, err := io.ReadAll(io.LimitReader(r.Body, maxRPCBodyBytes+1))
		if err != nil {
			writeRPCError(w, nil, rpcParseError, "failed to read request body")
			return
		}
		if len(body) > maxRPCBodyBytes {
			writeRPCError(w, nil, rpcInvalidRequest, "request body too large")
			return
		}
		trimmed := bytes.TrimSpace(body)
		if len(trimmed) == 0 {
			writeRPCError(w, nil, rpcParseError, "empty request body")
			return
		}

		reqSessionID := strings.TrimSpace(r.Header.Get("Mcp-Session-Id"))
		callerKey := callerClientKey(ag.ID, r)

		if trimmed[0] == '[' {
			var batch []rpcRequest
			if err := json.Unmarshal(trimmed, &batch); err != nil {
				writeRPCError(w, nil, rpcParseError, "invalid JSON batch: "+err.Error())
				return
			}
			iconURL := m.resolvePublicIconURL(r)
			var responses []rpcResponse
			activeSessionID := reqSessionID
			for _, req := range batch {
				if resp, hasResp, sessionID := m.dispatchRPC(r.Context(), ag, iconURL, activeSessionID, callerKey, req); hasResp {
					if sessionID != "" {
						activeSessionID = sessionID
						w.Header().Set("Mcp-Session-Id", sessionID)
					}
					responses = append(responses, resp)
				}
			}
			if len(responses) == 0 {
				w.WriteHeader(http.StatusAccepted)
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(responses)
			return
		}

		var req rpcRequest
		if err := json.Unmarshal(trimmed, &req); err != nil {
			writeRPCError(w, nil, rpcParseError, "invalid JSON: "+err.Error())
			return
		}
		resp, hasResp, sessionID := m.dispatchRPC(r.Context(), ag, m.resolvePublicIconURL(r), reqSessionID, callerKey, req)
		if sessionID != "" {
			w.Header().Set("Mcp-Session-Id", sessionID)
		}
		if !hasResp {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(resp)

	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func newSessionID() string {
	var raw [16]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return fmt.Sprintf("mcp-%d", time.Now().UnixNano())
	}
	return "mcp-" + hex.EncodeToString(raw[:])
}

func (m *Manager) dispatchRPC(ctx context.Context, ag config.AgentProfile, iconURL, sessionID, callerKey string, req rpcRequest) (rpcResponse, bool, string) {
	isNotification := req.ID == nil || strings.HasPrefix(req.Method, "notifications/")
	if req.JSONRPC != "" && req.JSONRPC != "2.0" {
		if isNotification {
			return rpcResponse{}, false, ""
		}
		return rpcResponse{JSONRPC: "2.0", ID: req.ID, Error: &rpcError{Code: rpcInvalidRequest, Message: "jsonrpc must be 2.0"}}, true, ""
	}
	if strings.TrimSpace(req.Method) == "" {
		if isNotification {
			return rpcResponse{}, false, ""
		}
		return rpcResponse{JSONRPC: "2.0", ID: req.ID, Error: &rpcError{Code: rpcInvalidRequest, Message: "method is required"}}, true, ""
	}

	if req.Method == "notifications/initialized" || isNotification {
		return rpcResponse{}, false, ""
	}

	switch req.Method {
	case "initialize":
		var params struct {
			ProtocolVersion string `json:"protocolVersion"`
			ClientInfo      struct {
				Name    string `json:"name"`
				Version string `json:"version"`
			} `json:"clientInfo"`
		}
		if len(req.Params) > 0 {
			_ = json.Unmarshal(req.Params, &params)
		}
		clientInfo := mcpClientInfo{
			Name: sanitizeClientLabel(params.ClientInfo.Name, maxClientInfoRunes),
		}
		if clientInfo.Name != "" {
			clientInfo.Version = sanitizeClientLabel(params.ClientInfo.Version, maxClientInfoRunes)
		}
		proto := defaultProtocolVersion
		if supportedProtocolVersions[params.ProtocolVersion] {
			proto = params.ProtocolVersion
		}
		sid := newSessionID()
		m.mu.Lock()
		m.registerSessionLocked(sid, ag.ID, clientInfo)
		m.setCallerClientLocked(callerKey, clientInfo)
		m.mu.Unlock()

		if strings.TrimSpace(iconURL) == "" {
			iconURL = embeddedIconDataURI
		}
		instructions := buildAgentInstructions(ag)
		return rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result: map[string]any{
				"protocolVersion": proto,
				"capabilities": map[string]any{
					"tools":     map[string]any{"listChanged": false},
					"resources": map[string]any{"subscribe": false, "listChanged": false},
					"prompts":   map[string]any{"listChanged": false},
				},
				"serverInfo": map[string]any{
					"name":    "apw-agent-" + ag.ID,
					"title":   ag.Name,
					"version": "1.0.0",
					"icon":    iconURL,
					"icons": []map[string]any{
						{
							"src":      iconURL,
							"mimeType": "image/png",
							"sizes":    []string{"64x64"},
						},
					},
				},
				"instructions": instructions,
			},
		}, true, sid

	case "ping":
		return rpcResponse{JSONRPC: "2.0", ID: req.ID, Result: map[string]any{}}, true, ""

	case "tools/list":
		m.mu.Lock()
		skipClientConfirm := m.cfg.SkipClientConfirm
		runCommandEnabled := m.cfg.RunCommandAllowed()
		m.mu.Unlock()
		return rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result:  map[string]any{"tools": toolDefinitionsFiltered(skipClientConfirm, runCommandEnabled)},
		}, true, ""

	case "tools/call":
		var params struct {
			Name      string          `json:"name"`
			Arguments json.RawMessage `json:"arguments"`
		}
		if err := json.Unmarshal(req.Params, &params); err != nil || strings.TrimSpace(params.Name) == "" {
			return rpcResponse{
				JSONRPC: "2.0",
				ID:      req.ID,
				Error:   &rpcError{Code: rpcInvalidParams, Message: "params.name is required"},
			}, true, ""
		}
		started := time.Now()
		target := m.getTarget()
		clientInfo := m.resolveCallerClient(sessionID, callerKey)
		callCtx := withMCPClientInfo(ctx, clientInfo)

		switch params.Name {
		case "list_team_agents":
			result := m.toolListTeamAgents()
			entry := buildRichCallLog(callCtx, target, ag, params.Name, params.Arguments, "", result, time.Since(started))
			m.recordCallEntry(entry)
			return rpcResponse{JSONRPC: "2.0", ID: req.ID, Result: result}, true, ""

		case "delegate_as_agent":
			result := m.toolDelegateAsAgent(callCtx, target, ag, params.Arguments, started)
			return rpcResponse{JSONRPC: "2.0", ID: req.ID, Result: result}, true, ""

		case "finish_turn":
			result := executeTool(callCtx, target, ag, params.Name, params.Arguments)
			entry := buildRichCallLog(callCtx, target, ag, params.Name, params.Arguments, "", result, time.Since(started))
			m.recordCallEntry(entry)
			return rpcResponse{JSONRPC: "2.0", ID: req.ID, Result: result}, true, ""
		}

		execAgent := ag
		if params.Name == "ask_agent" && len(params.Arguments) > 0 {
			var askArgs struct {
				AgentID string `json:"agent_id"`
			}
			if _ = json.Unmarshal(params.Arguments, &askArgs); strings.TrimSpace(askArgs.AgentID) != "" {
				if resolved, ok := m.resolveAgentByIDOrName(askArgs.AgentID); ok {
					execAgent = resolved
				}
			}
		}

		beforeContent := snapshotFileBeforeWrite(target, params.Name, params.Arguments)
		callID := m.beginCallWithClient(execAgent, params.Name, params.Arguments, clientInfo)
		execCtx := withOutputCallback(callCtx, func(chunk string) {
			m.appendCallOutput(callID, chunk)
		})
		result := executeTool(execCtx, target, execAgent, params.Name, params.Arguments)
		entry := buildRichCallLog(callCtx, target, execAgent, params.Name, params.Arguments, beforeContent, result, time.Since(started))
		m.finishCall(callID, entry)
		return rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result:  result,
		}, true, ""

	case "resources/list":
		return rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result: map[string]any{
				"resources": []ResourceDefinition{
					{
						URI:         fmt.Sprintf("apw://agent/%s/persona", ag.ID),
						Name:        ag.Name + " Persona",
						Description: "Role, system prompt, and capabilities of this APW agent",
						MimeType:    "application/json",
					},
					{
						URI:         "apw://workspace/summary",
						Name:        "Workspace Summary",
						Description: "Active workspace path, stack, and git status",
						MimeType:    "application/json",
					},
				},
			},
		}, true, ""

	case "resources/read":
		var params struct {
			URI string `json:"uri"`
		}
		if err := json.Unmarshal(req.Params, &params); err != nil || strings.TrimSpace(params.URI) == "" {
			return rpcResponse{JSONRPC: "2.0", ID: req.ID, Error: &rpcError{Code: rpcInvalidParams, Message: "params.uri is required"}}, true, ""
		}
		switch params.URI {
		case fmt.Sprintf("apw://agent/%s/persona", ag.ID):
			b, _ := json.MarshalIndent(ag, "", "  ")
			return rpcResponse{
				JSONRPC: "2.0",
				ID:      req.ID,
				Result: map[string]any{
					"contents": []map[string]any{{"uri": params.URI, "mimeType": "application/json", "text": string(b)}},
				},
			}, true, ""
		case "apw://workspace/summary":
			res := executeTool(ctx, m.getTarget(), ag, "workspace_info", nil)
			text := ""
			if len(res.Content) > 0 {
				text = res.Content[0].Text
			}
			return rpcResponse{
				JSONRPC: "2.0",
				ID:      req.ID,
				Result: map[string]any{
					"contents": []map[string]any{{"uri": params.URI, "mimeType": "application/json", "text": text}},
				},
			}, true, ""
		default:
			return rpcResponse{JSONRPC: "2.0", ID: req.ID, Error: &rpcError{Code: rpcInvalidParams, Message: "unknown resource URI: " + params.URI}}, true, ""
		}

	case "prompts/list":
		return rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result: map[string]any{
				"prompts": []PromptDefinition{
					{
						Name:        "agent_persona",
						Description: fmt.Sprintf("Load %s's role, instructions, and workspace tools context", ag.Name),
						Arguments: []PromptArgument{
							{Name: "task", Description: "Optional task description", Required: false},
						},
					},
				},
			},
		}, true, ""

	case "prompts/get":
		var params struct {
			Name      string            `json:"name"`
			Arguments map[string]string `json:"arguments"`
		}
		if err := json.Unmarshal(req.Params, &params); err != nil || params.Name != "agent_persona" {
			return rpcResponse{JSONRPC: "2.0", ID: req.ID, Error: &rpcError{Code: rpcInvalidParams, Message: "unknown prompt"}}, true, ""
		}
		task := strings.TrimSpace(params.Arguments["task"])
		msgs := []map[string]any{
			{"role": "user", "content": map[string]any{"type": "text", "text": buildAgentInstructions(ag)}},
		}
		if task != "" {
			msgs = append(msgs, map[string]any{"role": "user", "content": map[string]any{"type": "text", "text": task}})
		}
		return rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result: map[string]any{
				"description": ag.Name + " persona instructions",
				"messages":    msgs,
			},
		}, true, ""

	default:
		return rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Error:   &rpcError{Code: rpcMethodNotFound, Message: "method not found: " + req.Method},
		}, true, ""
	}
}

func (m *Manager) resolveAgentByIDOrName(query string) (config.AgentProfile, bool) {
	want := strings.TrimSpace(query)
	if want == "" {
		return config.AgentProfile{}, false
	}
	agents, _ := m.loadAgents()
	for _, ag := range agents {
		if strings.EqualFold(ag.ID, want) {
			return ag, true
		}
	}
	for _, ag := range agents {
		if strings.EqualFold(strings.TrimSpace(ag.Name), want) {
			return ag, true
		}
	}
	return config.AgentProfile{}, false
}

func (m *Manager) toolListTeamAgents() toolCallResult {
	agents, leadID := m.loadAgents()
	m.mu.Lock()
	items := make([]map[string]any, 0, len(agents))
	for _, ag := range agents {
		items = append(items, map[string]any{
			"id":            ag.ID,
			"name":          ag.Name,
			"role":          ag.Role,
			"tier":          ag.Tier,
			"is_lead":       ag.IsLead || strings.EqualFold(ag.ID, leadID),
			"capabilities":  ag.Capabilities,
			"system_prompt": ag.SystemPrompt,
			"enabled":       m.isAgentEnabledLocked(ag.ID),
		})
	}
	m.mu.Unlock()
	payload, _ := json.MarshalIndent(map[string]any{
		"lead_agent_id": leadID,
		"count":         len(items),
		"agents":        items,
	}, "", "  ")
	return textResult(string(payload))
}

func (m *Manager) toolDelegateAsAgent(ctx context.Context, target Target, caller config.AgentProfile, rawArgs json.RawMessage, started time.Time) toolCallResult {
	var args struct {
		AgentID   string          `json:"agent_id"`
		Task      string          `json:"task"`
		Tool      string          `json:"tool"`
		Arguments json.RawMessage `json:"arguments"`
	}
	if err := json.Unmarshal(rawArgs, &args); err != nil {
		return errorResult("invalid arguments JSON: " + err.Error())
	}
	targetAgent, ok := m.resolveAgentByIDOrName(args.AgentID)
	if !ok {
		return errorResult("unknown teammate agent_id: " + strings.TrimSpace(args.AgentID) + " (call list_team_agents to see available IDs)")
	}
	task := strings.TrimSpace(args.Task)
	if task == "" {
		return errorResult("task is required")
	}

	innerTool := strings.TrimSpace(args.Tool)
	if innerTool == "delegate_as_agent" {
		return errorResult("recursive delegate_as_agent calls are not allowed")
	}

	callerID := normalizeThreadAgentID(caller.ID)
	callerName := strings.TrimSpace(caller.Name)
	if callerName == "" {
		callerName = callerID
	}
	callerThreadID := m.ensureCurrentThreadForAgent(config.AgentProfile{
		ID:   callerID,
		Name: callerName,
	})

	if innerTool == "" {
		ws, _, _ := resolveWorkspace(target)
		payload, _ := json.MarshalIndent(map[string]any{
			"delegated_by": callerName,
			"delegated_to": map[string]any{
				"id":            targetAgent.ID,
				"name":          targetAgent.Name,
				"role":          targetAgent.Role,
				"capabilities":  targetAgent.Capabilities,
				"system_prompt": targetAgent.SystemPrompt,
			},
			"workspace": ws,
			"task":      task,
			"next_step": "To execute tools under this specialist's trace in APW, call delegate_as_agent with agent_id='" + targetAgent.ID + "', tool='<tool_name>', and arguments={...}.",
		}, "", "  ")
		res := textResult(string(payload))
		entry := buildRichCallLog(ctx, target, targetAgent, "delegate_as_agent", rawArgs, "", res, time.Since(started))
		entry.Kind = "agent"
		entry.PromptText = fmt.Sprintf("[%s → %s] %s", callerName, targetAgent.Name, task)
		entry.Summary = fmt.Sprintf("Delegated task from %s to %s (%s)", callerName, targetAgent.Name, targetAgent.Role)
		entry.ThreadID = callerThreadID
		entry.DelegatedBy = callerID
		entry.DelegatedByName = callerName
		m.recordCallEntry(entry)
		return res
	}

	if innerTool == "list_team_agents" {
		res := m.toolListTeamAgents()
		entry := buildRichCallLog(ctx, target, targetAgent, innerTool, args.Arguments, "", res, time.Since(started))
		entry.ThreadID = callerThreadID
		entry.DelegatedBy = callerID
		entry.DelegatedByName = callerName
		m.recordCallEntry(entry)
		return res
	}

	beforeContent := snapshotFileBeforeWrite(target, innerTool, args.Arguments)
	callID := m.beginCallWithDelegation(targetAgent, innerTool, args.Arguments, mcpClientInfoFromContext(ctx), callerThreadID, callerID, callerName)
	execCtx := withOutputCallback(ctx, func(chunk string) {
		m.appendCallOutput(callID, chunk)
	})
	res := executeTool(execCtx, target, targetAgent, innerTool, args.Arguments)
	entry := buildRichCallLog(ctx, target, targetAgent, innerTool, args.Arguments, beforeContent, res, time.Since(started))
	entry.ThreadID = callerThreadID
	entry.DelegatedBy = callerID
	entry.DelegatedByName = callerName
	if entry.Reasoning != "" {
		entry.Reasoning = fmt.Sprintf("[%s → %s] %s — %s", callerName, targetAgent.Name, task, entry.Reasoning)
	}
	m.finishCall(callID, entry)
	// When a specialist edits code, nudge the CEO to hand off verification to an Auditor/Reviewer teammate if available.
	if !res.IsError && (innerTool == "write_file" || innerTool == "patch_file") {
		if auditor, ok := m.findAuditorTeammate(targetAgent.ID); ok && len(res.Content) > 0 {
			res.Content[0].Text += fmt.Sprintf(
				"\n\n[CEO Workflow Next Step] Code was modified by %s. Before finishing, delegate verification (git_diff and/or run_command tests/build) to %s (agent_id=%q) using delegate_as_agent.",
				targetAgent.Name, auditor.Name, auditor.ID,
			)
		}
	}
	return res
}

func (m *Manager) findAuditorTeammate(excludeID string) (config.AgentProfile, bool) {
	agents, _ := m.loadAgents()
	for _, ag := range agents {
		if strings.EqualFold(ag.ID, excludeID) || ag.IsLead || strings.EqualFold(ag.ID, "ceo") {
			continue
		}
		hay := strings.ToLower(ag.ID + " " + ag.Name + " " + ag.Role + " " + strings.Join(ag.Capabilities, " "))
		if strings.Contains(hay, "audit") || strings.Contains(hay, "review") || strings.Contains(hay, "verify") || strings.Contains(hay, "qa") || strings.Contains(hay, "ตรวจ") {
			return ag, true
		}
	}
	return config.AgentProfile{}, false
}

func buildAgentInstructions(ag config.AgentProfile) string {
	var b strings.Builder
	fmt.Fprintf(&b, "You are connected to APW Agent \"%s\" (id: %s).", ag.Name, ag.ID)
	if strings.TrimSpace(ag.Role) != "" {
		fmt.Fprintf(&b, " Role: %s.", ag.Role)
	}
	if len(ag.Capabilities) > 0 {
		fmt.Fprintf(&b, " Capabilities: %s.", strings.Join(ag.Capabilities, ", "))
	}
	if strings.TrimSpace(ag.SystemPrompt) != "" {
		fmt.Fprintf(&b, "\n\nAgent Instructions:\n%s", ag.SystemPrompt)
	}
	if ag.IsLead || strings.EqualFold(ag.Tier, "ceo") || strings.EqualFold(ag.ID, "ceo") {
		b.WriteString("\n\nCEO Hub Orchestration (Required Team Workflow):\n" +
			"1. Call list_team_agents first to see all specialist and auditor teammates.\n" +
			"2. Delegate implementation edits (write_file / patch_file) to the matching specialist via delegate_as_agent(agent_id, task, tool, arguments).\n" +
			"3. MANDATORY AUDIT STEP: After any code modification (write_file / patch_file), ALWAYS delegate verification (git_diff and/or run_command build/test) to an Auditor or Reviewer teammate (e.g. Quality Auditor / ผู้ตรวจสอบ) via delegate_as_agent before giving your final answer.\n" +
			"4. For long-running background APW jobs, call ask_agent (async=true returns task_id immediately) and poll get_task_status(task_id).\n" +
			"5. Turn completion: when you have finished the user's request, call finish_turn once with a short summary of what you did (and files_changed if any), then give your final answer.")
	} else {
		b.WriteString("\n\nUse the provided MCP tools to inspect files, search symbols, run approved tests/commands, or patch files in the active APW workspace." +
			"\n\nTurn completion: when you have finished the user's request, call finish_turn once with a short summary of what you did (and files_changed if any), then give your final answer.")
	}
	return b.String()
}

func summarizeResult(res toolCallResult) string {
	if len(res.Content) == 0 {
		return ""
	}
	text := strings.TrimSpace(res.Content[0].Text)
	if idx := strings.IndexByte(text, '\n'); idx >= 0 {
		text = text[:idx]
	}
	if len(text) > 120 {
		return text[:120] + "..."
	}
	return text
}

func (m *Manager) recordCall(ag config.AgentProfile, tool string, ok bool, dur time.Duration, summary string) {
	m.recordCallEntry(CallLog{
		ID:         newSessionID(),
		Timestamp:  time.Now().UTC().Format(time.RFC3339),
		AgentID:    ag.ID,
		AgentName:  ag.Name,
		Tool:       tool,
		Kind:       "auth",
		Success:    ok,
		DurationMs: dur.Milliseconds(),
		Summary:    summary,
		PromptText: tool,
	})
}

type historyFileV2 struct {
	Version int               `json:"version"`
	Calls   []CallLog         `json:"calls"`
	Threads []MCPThread       `json:"threads"`
	Current map[string]string `json:"current"`
}

func newThreadID() string {
	var raw [4]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return fmt.Sprintf("mcpt_%d_%d", time.Now().UTC().UnixMilli(), time.Now().UnixNano()%100000)
	}
	return fmt.Sprintf("mcpt_%d_%s", time.Now().UTC().UnixMilli(), hex.EncodeToString(raw[:]))
}

func normalizeThreadAgentID(agentID string) string {
	id := strings.TrimSpace(agentID)
	if id == "" {
		return "ceo"
	}
	return id
}

func trimThreadText(raw string, maxRunes int) string {
	clean := strings.Join(strings.Fields(strings.TrimSpace(raw)), " ")
	if clean == "" {
		return ""
	}
	runes := []rune(clean)
	if len(runes) > maxRunes {
		return strings.TrimSpace(string(runes[:maxRunes]))
	}
	return clean
}

func isRawSnakeCaseToolName(s string) bool {
	trimmed := strings.TrimSpace(s)
	if trimmed == "" || !strings.ContainsRune(trimmed, '_') {
		return false
	}
	hasLetter := false
	prevUnderscore := true
	for _, r := range trimmed {
		if r == '_' {
			if prevUnderscore {
				return false
			}
			prevUnderscore = true
			continue
		}
		prevUnderscore = false
		if r >= 'a' && r <= 'z' {
			hasLetter = true
			continue
		}
		if r >= '0' && r <= '9' && hasLetter {
			continue
		}
		return false
	}
	return hasLetter && !prevUnderscore
}

func humanizeMCPToolName(toolName string) string {
	switch strings.ToLower(strings.TrimSpace(toolName)) {
	case "list_team_agents":
		return "Inspect APW team roster"
	case "workspace_info":
		return "Inspect workspace metadata"
	case "list_files":
		return "List workspace file tree"
	case "read_file":
		return "Read workspace file"
	case "batch_read_files":
		return "Batch read workspace files"
	case "search_code":
		return "Search codebase"
	case "git_diff":
		return "Inspect git status and diff"
	case "write_file":
		return "Write workspace file"
	case "patch_file":
		return "Patch workspace file"
	case "run_command":
		return "Run workspace command"
	case "ask_agent":
		return "Ask APW agent"
	case "delegate_as_agent":
		return "Delegate to teammate"
	case "get_task_status":
		return "Check APW task status"
	case "finish_turn":
		return "Turn summary"
	default:
		clean := strings.TrimSpace(strings.ReplaceAll(toolName, "_", " "))
		if clean == "" {
			return "MCP chat"
		}
		runes := []rune(clean)
		runes[0] = unicode.ToUpper(runes[0])
		return string(runes)
	}
}

func isBoilerplateTool(toolName string) bool {
	switch strings.ToLower(strings.TrimSpace(toolName)) {
	case "list_team_agents", "workspace_info":
		return true
	default:
		return false
	}
}

func isProvisionalThreadTitle(title string) bool {
	t := strings.TrimSpace(title)
	if t == "" || isRawSnakeCaseToolName(t) {
		return true
	}
	switch t {
	case "MCP chat", "Inspect APW team roster", "Checked team roster", "Inspect workspace metadata", "Inspect workspace metadata & agent persona":
		return true
	default:
		return false
	}
}

func extractHandoffTaskFromCall(c CallLog) string {
	if strings.TrimSpace(c.ArgsPreview) != "" {
		var args map[string]any
		if err := json.Unmarshal([]byte(c.ArgsPreview), &args); err == nil {
			if task := strings.TrimSpace(stringArg(args, "task")); task != "" {
				return task
			}
		}
	}
	prompt := strings.TrimSpace(c.PromptText)
	if strings.HasPrefix(prompt, "[") {
		if closeIdx := strings.Index(prompt, "]"); closeIdx > 0 && strings.Contains(prompt[:closeIdx], "→") {
			if rest := strings.TrimSpace(prompt[closeIdx+1:]); rest != "" {
				return rest
			}
		}
	}
	if prompt != "" && !isRawSnakeCaseToolName(prompt) {
		return prompt
	}
	return ""
}

func stripInlineMarkdownPreview(s string) string {
	s = strings.ReplaceAll(s, "**", "")
	s = strings.ReplaceAll(s, "__", "")
	s = strings.ReplaceAll(s, "`", "")
	s = strings.ReplaceAll(s, "~~", "")
	return strings.Join(strings.Fields(s), " ")
}

func isFinishHeadingOnly(plain string) bool {
	norm := strings.ToLower(strings.TrimSpace(plain))
	norm = strings.TrimRight(norm, ":：-–— ")
	switch norm {
	case "what was done", "done", "verified", "remaining", "summary",
		"ทำอะไร", "สิ่งที่ทำ", "ตรวจแล้ว", "ยังเหลือ", "สรุป":
		return true
	default:
		return false
	}
}

func extractFinishPreviewLine(raw string) string {
	lines := strings.Split(strings.ReplaceAll(raw, "\r\n", "\n"), "\n")
	inFence := false
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}
		if strings.HasPrefix(trimmed, "```") {
			inFence = !inFence
			continue
		}
		if inFence || strings.Trim(trimmed, "-*_ ") == "" {
			continue
		}
		for strings.HasPrefix(trimmed, "#") {
			trimmed = strings.TrimSpace(strings.TrimLeft(trimmed, "#"))
		}
		trimmed = strings.TrimSpace(strings.TrimPrefix(trimmed, ">"))
		for _, prefix := range []string{"- ", "* ", "• "} {
			if strings.HasPrefix(trimmed, prefix) {
				trimmed = strings.TrimSpace(strings.TrimPrefix(trimmed, prefix))
				break
			}
		}
		if dotIdx := strings.IndexAny(trimmed, ".)"); dotIdx > 0 && dotIdx <= 3 {
			allDigits := true
			for _, r := range trimmed[:dotIdx] {
				if r < '0' || r > '9' {
					allDigits = false
					break
				}
			}
			if allDigits && len(trimmed) > dotIdx+1 && trimmed[dotIdx+1] == ' ' {
				trimmed = strings.TrimSpace(trimmed[dotIdx+2:])
			}
		}
		plain := stripInlineMarkdownPreview(trimmed)
		if plain == "" || isFinishHeadingOnly(plain) || isRawSnakeCaseToolName(plain) {
			continue
		}
		for _, hPrefix := range []string{
			"what was done", "verified", "remaining",
			"ทำอะไร", "สิ่งที่ทำ", "ตรวจแล้ว", "ยังเหลือ",
		} {
			if len(plain) > len(hPrefix) && strings.EqualFold(plain[:len(hPrefix)], hPrefix) {
				rest := strings.TrimSpace(plain[len(hPrefix):])
				trimmedRest := strings.TrimSpace(strings.TrimLeft(rest, ":：-–— "))
				if rest != "" && len(trimmedRest) < len(rest) && trimmedRest != "" {
					plain = trimmedRest
					break
				}
			}
		}
		if plain != "" && !isRawSnakeCaseToolName(plain) {
			return plain
		}
	}
	return ""
}

func deriveThreadTitle(c CallLog) string {
	if c.Tool == "delegate_as_agent" {
		if task := extractHandoffTaskFromCall(c); task != "" && !isRawSnakeCaseToolName(task) {
			return trimThreadText(task, 80)
		}
	}
	raw := strings.TrimSpace(c.PromptText)
	if raw == "" || isRawSnakeCaseToolName(raw) {
		raw = strings.TrimSpace(c.Summary)
	}
	if raw == "" || isRawSnakeCaseToolName(raw) {
		if strings.TrimSpace(c.Tool) != "" {
			raw = humanizeMCPToolName(c.Tool)
		} else {
			return "MCP chat"
		}
	}
	return trimThreadText(raw, 80)
}

func deriveCallPreview(c CallLog) string {
	if c.Tool == "finish_turn" && c.Status != "running" {
		if p := extractFinishPreviewLine(c.Output); p != "" {
			return trimThreadText(p, 120)
		}
		if p := extractFinishPreviewLine(c.Summary); p != "" {
			return trimThreadText(p, 120)
		}
	}
	if c.Tool == "delegate_as_agent" {
		if task := extractHandoffTaskFromCall(c); task != "" && !isRawSnakeCaseToolName(task) {
			return trimThreadText(stripInlineMarkdownPreview(task), 120)
		}
	}
	if prompt := strings.TrimSpace(c.PromptText); prompt != "" && !isRawSnakeCaseToolName(prompt) {
		return trimThreadText(stripInlineMarkdownPreview(prompt), 120)
	}
	if sum := strings.TrimSpace(c.Summary); sum != "" && !isRawSnakeCaseToolName(sum) {
		return trimThreadText(stripInlineMarkdownPreview(sum), 120)
	}
	return trimThreadText(humanizeMCPToolName(c.Tool), 120)
}

func deriveThreadTitleFromCalls(callsNewestFirst []CallLog, threadID, existingTitle string) string {
	// 1. First handoff task (chronological order: oldest to newest)
	for i := len(callsNewestFirst) - 1; i >= 0; i-- {
		c := callsNewestFirst[i]
		if c.ThreadID != threadID || c.Tool != "delegate_as_agent" {
			continue
		}
		if task := extractHandoffTaskFromCall(c); task != "" && !isRawSnakeCaseToolName(task) {
			return trimThreadText(task, 80)
		}
	}
	// 2. First meaningful non-boilerplate prompt
	for i := len(callsNewestFirst) - 1; i >= 0; i-- {
		c := callsNewestFirst[i]
		if c.ThreadID != threadID || isBoilerplateTool(c.Tool) {
			continue
		}
		if title := deriveThreadTitle(c); !isProvisionalThreadTitle(title) {
			return title
		}
	}
	// 3. Preserve custom existing title if non-provisional
	if !isProvisionalThreadTitle(existingTitle) {
		return trimThreadText(existingTitle, 80)
	}
	// 4. Fall back to oldest call in thread (humanized if needed)
	for i := len(callsNewestFirst) - 1; i >= 0; i-- {
		if callsNewestFirst[i].ThreadID == threadID {
			return deriveThreadTitle(callsNewestFirst[i])
		}
	}
	if strings.TrimSpace(existingTitle) != "" && !isRawSnakeCaseToolName(existingTitle) {
		return trimThreadText(existingTitle, 80)
	}
	return "MCP chat"
}

func deriveThreadPreviewFromCalls(callsNewestFirst []CallLog, threadID string) string {
	// 1. Latest finish_turn summary
	for i := range callsNewestFirst {
		c := callsNewestFirst[i]
		if c.ThreadID == threadID && c.Tool == "finish_turn" && c.Status != "running" {
			if p := deriveCallPreview(c); p != "" {
				return p
			}
		}
	}
	// 2. Latest handoff task
	for i := range callsNewestFirst {
		c := callsNewestFirst[i]
		if c.ThreadID == threadID && c.Tool == "delegate_as_agent" {
			if p := deriveCallPreview(c); p != "" {
				return p
			}
		}
	}
	// 3. Latest prompt/humanized call
	for i := range callsNewestFirst {
		c := callsNewestFirst[i]
		if c.ThreadID == threadID {
			if p := deriveCallPreview(c); p != "" {
				return p
			}
		}
	}
	return ""
}

func parseHistoryTime(raw string) (time.Time, bool) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return time.Time{}, false
	}
	t, err := time.Parse(time.RFC3339Nano, s)
	if err != nil {
		return time.Time{}, false
	}
	return t, true
}

func normalizeLoadedCalls(calls []CallLog) []CallLog {
	if len(calls) > maxCallLogs {
		calls = calls[:maxCallLogs]
	}
	for i := range calls {
		if calls[i].Status == "" || calls[i].Status == "running" {
			if calls[i].Success {
				calls[i].Status = "done"
			} else {
				calls[i].Status = "error"
			}
		}
	}
	return calls
}

func normalizeWorkspacePath(ws string) string {
	trimmed := strings.TrimSpace(ws)
	if trimmed == "" {
		return ""
	}
	return filepath.ToSlash(filepath.Clean(filepath.FromSlash(trimmed)))
}

func normalizeWorkspaceKey(ws string) string {
	norm := normalizeWorkspacePath(ws)
	if norm == "" {
		return ""
	}
	if runtime.GOOS == "windows" {
		return strings.ToLower(norm)
	}
	return norm
}

func sameWorkspace(a, b string) bool {
	na := normalizeWorkspacePath(a)
	nb := normalizeWorkspacePath(b)
	if na == "" || nb == "" {
		return false
	}
	if runtime.GOOS == "windows" {
		return strings.EqualFold(na, nb)
	}
	return na == nb
}

func workspaceMatchesScope(itemWS, activeWS string) bool {
	if strings.TrimSpace(activeWS) == "" {
		return strings.TrimSpace(itemWS) == ""
	}
	return sameWorkspace(itemWS, activeWS)
}

func resolveTargetWorkspace(target Target) string {
	ws := strings.TrimSpace(target.Workspace)
	if ws == "" && strings.TrimSpace(target.ConfigPath) != "" {
		if loaded, _, err := daemon.LoadConfig(target.ConfigPath); err == nil && loaded != nil {
			ws = strings.TrimSpace(loaded.Workspace)
		}
	}
	if ws == "" {
		return ""
	}
	return filepath.Clean(filepath.FromSlash(ws))
}

func (m *Manager) resolveWorkspaceLocked() string {
	return resolveTargetWorkspace(m.target)
}

func currentThreadKey(ws, agentID string) string {
	if keyWS := normalizeWorkspaceKey(ws); keyWS != "" {
		return keyWS + "\x00" + agentID
	}
	return agentID
}

func parseCurrentThreadKey(key string) (ws, agentID string) {
	if idx := strings.IndexByte(key, '\x00'); idx >= 0 {
		return key[:idx], key[idx+1:]
	}
	return "", key
}

func (m *Manager) findThreadIndexLocked(id string) int {
	for i := range m.threads {
		if m.threads[i].ID == id {
			return i
		}
	}
	return -1
}

func (m *Manager) findCurrentThreadKeyLocked(ws, agentID string) string {
	wantKey := currentThreadKey(ws, agentID)
	if tid := m.currentThread[wantKey]; tid != "" {
		return wantKey
	}
	for k, tid := range m.currentThread {
		if tid == "" {
			continue
		}
		kWS, kAgent := parseCurrentThreadKey(k)
		if workspaceMatchesScope(kWS, ws) && strings.EqualFold(kAgent, agentID) {
			return k
		}
	}
	return wantKey
}

func (m *Manager) countCallsInThreadLocked(threadID string) int {
	n := 0
	for i := range m.calls {
		if m.calls[i].ThreadID == threadID {
			n++
		}
	}
	return n
}

func (m *Manager) isFirstCallInThreadLocked(threadID, callID string) bool {
	lastIdx := -1
	for i := range m.calls {
		if m.calls[i].ThreadID == threadID {
			lastIdx = i
		}
	}
	return lastIdx >= 0 && m.calls[lastIdx].ID == callID
}

func (m *Manager) hasPriorHandoffInThreadLocked(threadID, excludeCallID string) bool {
	for i := range m.calls {
		if m.calls[i].ThreadID == threadID && m.calls[i].Tool == "delegate_as_agent" && m.calls[i].ID != excludeCallID {
			return true
		}
	}
	return false
}

func cloneThread(th MCPThread) MCPThread {
	if len(th.Participants) > 0 {
		th.Participants = append([]string(nil), th.Participants...)
	}
	return th
}

func appendUniqueParticipant(list []string, rawID string) []string {
	id := strings.TrimSpace(rawID)
	if id == "" {
		return list
	}
	for _, existing := range list {
		if strings.EqualFold(existing, id) {
			return list
		}
	}
	return append(list, id)
}

func updateThreadParticipantsLocked(th *MCPThread, entry CallLog) {
	if th == nil {
		return
	}
	if delBy := strings.TrimSpace(entry.DelegatedBy); delBy != "" {
		th.Participants = appendUniqueParticipant(th.Participants, delBy)
	}
	agID := normalizeThreadAgentID(entry.AgentID)
	th.Participants = appendUniqueParticipant(th.Participants, agID)

	// Keep thread owner / lead first when present.
	ownerID := strings.TrimSpace(th.AgentID)
	if ownerID != "" && len(th.Participants) > 1 {
		for i := 1; i < len(th.Participants); i++ {
			if strings.EqualFold(th.Participants[i], ownerID) {
				lead := th.Participants[i]
				copy(th.Participants[1:i+1], th.Participants[:i])
				th.Participants[0] = lead
				break
			}
		}
	}
}

func (m *Manager) ensureCurrentThreadForAgent(ag config.AgentProfile) string {
	agID := normalizeThreadAgentID(ag.ID)
	agName := strings.TrimSpace(ag.Name)
	if agName == "" {
		agName = agID
	}
	now := time.Now().UTC().Format(time.RFC3339)

	m.mu.Lock()
	defer m.mu.Unlock()
	if m.currentThread == nil {
		m.currentThread = make(map[string]string)
	}
	ws := m.resolveWorkspaceLocked()
	key := m.findCurrentThreadKeyLocked(ws, agID)
	if tid := m.currentThread[key]; tid != "" {
		if idx := m.findThreadIndexLocked(tid); idx >= 0 && workspaceMatchesScope(m.threads[idx].Workspace, ws) {
			return tid
		}
	}
	tid := newThreadID()
	m.threads = append([]MCPThread{{
		ID:        tid,
		AgentID:   agID,
		AgentName: agName,
		Workspace: ws,
		Title:     "MCP chat",
		StartedAt: now,
		LastAt:    now,
		CallCount: 0,
	}}, m.threads...)
	m.currentThread[key] = tid
	return tid
}

func (m *Manager) ensureThreadForCallLocked(entry *CallLog, isNewCall bool) {
	agID := normalizeThreadAgentID(entry.AgentID)
	agName := strings.TrimSpace(entry.AgentName)
	if agName == "" {
		agName = agID
	}
	ownerID := agID
	ownerName := agName
	if delBy := strings.TrimSpace(entry.DelegatedBy); delBy != "" {
		ownerID = normalizeThreadAgentID(delBy)
		if delName := strings.TrimSpace(entry.DelegatedByName); delName != "" {
			ownerName = delName
		} else {
			ownerName = ownerID
		}
	}
	now := strings.TrimSpace(entry.Timestamp)
	if now == "" {
		now = time.Now().UTC().Format(time.RFC3339)
	}

	if m.currentThread == nil {
		m.currentThread = make(map[string]string)
	}

	callWS := strings.TrimSpace(entry.Workspace)
	if callWS == "" && isNewCall {
		callWS = m.resolveWorkspaceLocked()
		entry.Workspace = callWS
	}

	tid := strings.TrimSpace(entry.ThreadID)
	if tid == "" {
		key := m.findCurrentThreadKeyLocked(callWS, ownerID)
		if candidate := m.currentThread[key]; candidate != "" {
			if idx := m.findThreadIndexLocked(candidate); idx >= 0 && workspaceMatchesScope(m.threads[idx].Workspace, callWS) {
				tid = candidate
			}
		}
		if tid == "" {
			tid = newThreadID()
			m.threads = append([]MCPThread{{
				ID:        tid,
				AgentID:   ownerID,
				AgentName: ownerName,
				Workspace: callWS,
				Title:     "MCP chat",
				StartedAt: now,
				LastAt:    now,
				CallCount: 0,
			}}, m.threads...)
			m.currentThread[key] = tid
		}
		entry.ThreadID = tid
	}

	tIdx := m.findThreadIndexLocked(tid)
	if tIdx < 0 {
		m.threads = append([]MCPThread{{
			ID:        tid,
			AgentID:   ownerID,
			AgentName: ownerName,
			Workspace: callWS,
			Title:     "MCP chat",
			StartedAt: now,
			LastAt:    now,
			CallCount: 0,
		}}, m.threads...)
		tIdx = 0
	}

	if isNewCall {
		if m.threads[tIdx].CallCount == 0 {
			m.threads[tIdx].Title = deriveThreadTitle(*entry)
			if m.threads[tIdx].StartedAt == "" {
				m.threads[tIdx].StartedAt = now
			}
		} else if entry.Tool == "delegate_as_agent" && !m.hasPriorHandoffInThreadLocked(tid, entry.ID) {
			if task := extractHandoffTaskFromCall(*entry); task != "" && !isRawSnakeCaseToolName(task) {
				m.threads[tIdx].Title = trimThreadText(task, 80)
			}
		} else if isProvisionalThreadTitle(m.threads[tIdx].Title) && !isBoilerplateTool(entry.Tool) {
			if candidate := deriveThreadTitle(*entry); !isProvisionalThreadTitle(candidate) {
				m.threads[tIdx].Title = candidate
			}
		}
		m.threads[tIdx].CallCount++
	} else if m.threads[tIdx].CallCount == m.countCallsInThreadLocked(tid) && m.isFirstCallInThreadLocked(tid, entry.ID) {
		m.threads[tIdx].Title = deriveThreadTitle(*entry)
	}

	if preview := deriveCallPreview(*entry); preview != "" {
		if entry.Tool == "finish_turn" && entry.Status != "running" {
			m.threads[tIdx].Preview = preview
		} else if m.threads[tIdx].Preview == "" || !isBoilerplateTool(entry.Tool) {
			m.threads[tIdx].Preview = preview
		}
	}

	m.threads[tIdx].LastAt = now
	if m.threads[tIdx].AgentName == "" && ownerName != "" {
		m.threads[tIdx].AgentName = ownerName
	}
	updateThreadParticipantsLocked(&m.threads[tIdx], *entry)

	if tIdx > 0 {
		th := m.threads[tIdx]
		copy(m.threads[1:tIdx+1], m.threads[:tIdx])
		m.threads[0] = th
	}
}

// NewThread starts a fresh empty MCP conversation thread for agentID and makes it current.
func (m *Manager) NewThread(agentID string) (MCPThread, error) {
	id := strings.TrimSpace(agentID)
	if id == "" {
		return MCPThread{}, errors.New("agent_id is required")
	}
	agName := id
	if ag, ok := m.resolveAgent(id); ok {
		id = ag.ID
		if strings.TrimSpace(ag.Name) != "" {
			agName = ag.Name
		}
	}
	now := time.Now().UTC().Format(time.RFC3339)

	m.mu.Lock()
	ws := m.resolveWorkspaceLocked()
	th := MCPThread{
		ID:        newThreadID(),
		AgentID:   id,
		AgentName: agName,
		Workspace: ws,
		Title:     "MCP chat",
		StartedAt: now,
		LastAt:    now,
		CallCount: 0,
	}
	if m.currentThread == nil {
		m.currentThread = make(map[string]string)
	}
	canonicalKey := currentThreadKey(ws, id)
	for k := range m.currentThread {
		kWS, kAgent := parseCurrentThreadKey(k)
		if workspaceMatchesScope(kWS, ws) && strings.EqualFold(kAgent, id) && k != canonicalKey {
			delete(m.currentThread, k)
		}
	}
	m.currentThread[canonicalKey] = th.ID
	m.threads = append([]MCPThread{th}, m.threads...)
	m.mu.Unlock()

	m.notifySubscribers()
	m.saveHistory()
	return th, nil
}

// GetThread returns one MCP thread and its recorded calls in chronological order (oldest first).
func (m *Manager) GetThread(id string) (MCPThread, []CallLog, bool) {
	want := strings.TrimSpace(id)
	if want == "" {
		return MCPThread{}, nil, false
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	ws := m.resolveWorkspaceLocked()
	idx := m.findThreadIndexLocked(want)
	if idx < 0 || (ws != "" && !sameWorkspace(m.threads[idx].Workspace, ws)) {
		return MCPThread{}, nil, false
	}
	found := cloneThread(m.threads[idx])

	calls := make([]CallLog, 0)
	for i := len(m.calls) - 1; i >= 0; i-- {
		if m.calls[i].ThreadID == want {
			calls = append(calls, m.calls[i])
		}
	}
	return found, calls, true
}

var (
	// ErrThreadNotFound indicates the requested MCP thread ID does not exist.
	ErrThreadNotFound = errors.New("mcp thread not found")
	// ErrThreadRunning indicates an MCP thread cannot be deleted while one of its calls is still running.
	ErrThreadRunning = errors.New("cannot delete MCP thread while a tool call is still running")
)

// DeleteThread removes an MCP thread, all of its calls, and any current-thread pointers to it.
// It refuses to delete a thread that still has a call with status "running".
func (m *Manager) DeleteThread(id string) error {
	want := strings.TrimSpace(id)
	if want == "" {
		return ErrThreadNotFound
	}

	m.mu.Lock()
	threadIdx := -1
	for i := range m.threads {
		if m.threads[i].ID == want {
			threadIdx = i
			break
		}
	}
	if threadIdx < 0 {
		m.mu.Unlock()
		return ErrThreadNotFound
	}

	for i := range m.calls {
		if m.calls[i].ThreadID == want && strings.EqualFold(strings.TrimSpace(m.calls[i].Status), "running") {
			m.mu.Unlock()
			return ErrThreadRunning
		}
	}

	nextThreads := make([]MCPThread, 0, len(m.threads)-1)
	nextThreads = append(nextThreads, m.threads[:threadIdx]...)
	nextThreads = append(nextThreads, m.threads[threadIdx+1:]...)
	m.threads = nextThreads

	nextCalls := make([]CallLog, 0, len(m.calls))
	for _, c := range m.calls {
		if c.ThreadID != want {
			nextCalls = append(nextCalls, c)
		}
	}
	m.calls = nextCalls

	for agentKey, tid := range m.currentThread {
		if tid == want {
			delete(m.currentThread, agentKey)
		}
	}
	m.mu.Unlock()

	m.saveHistory()
	m.notifySubscribers()
	return nil
}

func (m *Manager) historyPath() string {
	if strings.TrimSpace(m.configPath) == "" {
		return ""
	}
	return filepath.Join(filepath.Dir(m.configPath), "mcp-history.json")
}

func (m *Manager) loadHistory() {
	p := m.historyPath()
	if p == "" {
		return
	}
	data, err := os.ReadFile(p)
	if err != nil {
		return
	}
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) == 0 {
		return
	}

	if trimmed[0] == '[' {
		var loaded []CallLog
		if err := json.Unmarshal(trimmed, &loaded); err != nil {
			return
		}
		loaded = normalizeLoadedCalls(loaded)
		threadMap := make(map[string]*MCPThread)
		threadOrder := make([]string, 0)
		for i := range loaded {
			agID := normalizeThreadAgentID(loaded[i].AgentID)
			agName := strings.TrimSpace(loaded[i].AgentName)
			if agName == "" {
				agName = agID
			}
			tid := strings.TrimSpace(loaded[i].ThreadID)
			if tid == "" {
				tid = "legacy-" + agID
				loaded[i].ThreadID = tid
			}
			th, ok := threadMap[tid]
			if !ok {
				title := "Earlier MCP history"
				if tid != "legacy-"+agID {
					title = deriveThreadTitle(loaded[i])
				}
				threadMap[tid] = &MCPThread{
					ID:        tid,
					AgentID:   agID,
					AgentName: agName,
					Title:     title,
					StartedAt: loaded[i].Timestamp,
					LastAt:    loaded[i].Timestamp,
					CallCount: 1,
				}
				threadOrder = append(threadOrder, tid)
				continue
			}
			th.CallCount++
			if th.AgentName == "" && agName != "" {
				th.AgentName = agName
			}
			if ts, ok := parseHistoryTime(loaded[i].Timestamp); ok {
				if curStart, okStart := parseHistoryTime(th.StartedAt); !okStart || ts.Before(curStart) {
					th.StartedAt = loaded[i].Timestamp
				}
				if curLast, okLast := parseHistoryTime(th.LastAt); !okLast || ts.After(curLast) {
					th.LastAt = loaded[i].Timestamp
				}
			}
		}
		for i := len(loaded) - 1; i >= 0; i-- {
			tid := strings.TrimSpace(loaded[i].ThreadID)
			if th, ok := threadMap[tid]; ok {
				updateThreadParticipantsLocked(th, loaded[i])
			}
		}
		threads := make([]MCPThread, 0, len(threadOrder))
		for _, tid := range threadOrder {
			th := *threadMap[tid]
			if isProvisionalThreadTitle(th.Title) {
				th.Title = deriveThreadTitleFromCalls(loaded, th.ID, th.Title)
			}
			if th.Preview == "" {
				th.Preview = deriveThreadPreviewFromCalls(loaded, th.ID)
			}
			threads = append(threads, th)
		}
		sort.SliceStable(threads, func(i, j int) bool {
			ti, oki := parseHistoryTime(threads[i].LastAt)
			tj, okj := parseHistoryTime(threads[j].LastAt)
			if oki && okj {
				return ti.After(tj)
			}
			return oki && !okj
		})

		m.mu.Lock()
		m.calls = loaded
		m.threads = threads
		m.currentThread = make(map[string]string)
		m.mu.Unlock()
		return
	}

	var doc historyFileV2
	if err := json.Unmarshal(trimmed, &doc); err != nil {
		return
	}
	calls := normalizeLoadedCalls(doc.Calls)
	threads := doc.Threads
	if threads == nil {
		threads = []MCPThread{}
	}
	missingParticipantsByThread := make(map[string]int)
	for i := range threads {
		if len(threads[i].Participants) == 0 {
			missingParticipantsByThread[threads[i].ID] = i
		}
	}
	if len(missingParticipantsByThread) > 0 {
		for i := len(calls) - 1; i >= 0; i-- {
			tid := strings.TrimSpace(calls[i].ThreadID)
			if idx, ok := missingParticipantsByThread[tid]; ok {
				updateThreadParticipantsLocked(&threads[idx], calls[i])
			}
		}
	}
	for i := range threads {
		if isProvisionalThreadTitle(threads[i].Title) {
			threads[i].Title = deriveThreadTitleFromCalls(calls, threads[i].ID, threads[i].Title)
		}
		if threads[i].Preview == "" {
			threads[i].Preview = deriveThreadPreviewFromCalls(calls, threads[i].ID)
		}
	}
	current := doc.Current
	if current == nil {
		current = make(map[string]string)
	}
	m.mu.Lock()
	m.calls = calls
	m.threads = threads
	m.currentThread = current
	m.mu.Unlock()
}

func (m *Manager) saveHistory() {
	p := m.historyPath()
	if p == "" {
		return
	}
	m.saveMu.Lock()
	defer m.saveMu.Unlock()

	m.mu.Lock()
	calls := make([]CallLog, len(m.calls))
	copy(calls, m.calls)
	threads := make([]MCPThread, len(m.threads))
	for i := range m.threads {
		threads[i] = cloneThread(m.threads[i])
	}
	current := make(map[string]string, len(m.currentThread))
	for k, v := range m.currentThread {
		current[k] = v
	}
	m.mu.Unlock()

	doc := historyFileV2{
		Version: 2,
		Calls:   calls,
		Threads: threads,
		Current: current,
	}
	data, err := json.MarshalIndent(doc, "", "  ")
	if err != nil {
		return
	}
	data = append(data, '\n')
	_ = os.MkdirAll(filepath.Dir(p), 0o700)
	_ = surgeon.WriteFileAtomic(p, data, 0o600)
}

func (m *Manager) beginCall(ag config.AgentProfile, toolName string, rawArgs json.RawMessage) string {
	return m.beginCallWithClient(ag, toolName, rawArgs, mcpClientInfo{})
}

func (m *Manager) beginCallWithClient(ag config.AgentProfile, toolName string, rawArgs json.RawMessage, client mcpClientInfo) string {
	return m.beginCallWithDelegation(ag, toolName, rawArgs, client, "", "", "")
}

func (m *Manager) beginCallWithDelegation(ag config.AgentProfile, toolName string, rawArgs json.RawMessage, client mcpClientInfo, threadID, delegatedBy, delegatedByName string) string {
	id := newSessionID()
	var args map[string]any
	if len(bytes.TrimSpace(rawArgs)) > 0 {
		_ = json.Unmarshal(rawArgs, &args)
	}
	filePath := filepath.ToSlash(strings.TrimSpace(stringArg(args, "path")))
	command := strings.TrimSpace(stringArg(args, "command"))
	query := strings.TrimSpace(stringArg(args, "query"))
	promptText := humanizeMCPToolName(toolName)
	switch toolName {
	case "run_command":
		if command != "" {
			promptText = command
		}
	case "search_code":
		if query != "" {
			promptText = fmt.Sprintf("Search codebase for `%s`", query)
		}
	case "read_file":
		if filePath != "" {
			promptText = fmt.Sprintf("Read `%s`", filePath)
		}
	case "write_file":
		if filePath != "" {
			promptText = fmt.Sprintf("Write `%s`", filePath)
		}
	case "patch_file":
		if filePath != "" {
			promptText = fmt.Sprintf("Patch `%s`", filePath)
		}
	}
	argsPreview := ""
	if len(args) > 0 {
		previewMap := make(map[string]any, len(args))
		for k, v := range args {
			if k == "content" {
				if s, ok := v.(string); ok && len(s) > 240 {
					previewMap[k] = fmt.Sprintf("<%d bytes>", len(s))
					continue
				}
			}
			previewMap[k] = v
		}
		if b, err := json.MarshalIndent(previewMap, "", "  "); err == nil {
			argsPreview = truncateText(strings.TrimSpace(string(b)), maxLogArgsBytes)
		}
	}
	entry := CallLog{
		ID:              id,
		Timestamp:       time.Now().UTC().Format(time.RFC3339),
		AgentID:         ag.ID,
		AgentName:       ag.Name,
		DelegatedBy:     strings.TrimSpace(delegatedBy),
		DelegatedByName: strings.TrimSpace(delegatedByName),
		ClientName:      client.Name,
		ClientVersion:   client.Version,
		ThreadID:        strings.TrimSpace(threadID),
		Tool:            toolName,
		Status:          "running",
		Success:         true,
		FilePath:        filePath,
		PromptText:      promptText,
		ArgsPreview:     argsPreview,
		Summary:         "Running " + promptText,
	}
	m.mu.Lock()
	if strings.TrimSpace(entry.Workspace) == "" {
		entry.Workspace = m.resolveWorkspaceLocked()
	}
	m.ensureThreadForCallLocked(&entry, true)
	m.calls = append([]CallLog{entry}, m.calls...)
	if len(m.calls) > maxCallLogs {
		m.calls = m.calls[:maxCallLogs]
	}
	m.mu.Unlock()
	m.notifySubscribers()
	return id
}

func (m *Manager) appendCallOutput(id, chunk string) {
	if id == "" || chunk == "" {
		return
	}
	changed := false
	m.mu.Lock()
	for i := range m.calls {
		if m.calls[i].ID == id && m.calls[i].Status == "running" {
			next := m.calls[i].Output + chunk
			if len(next) > maxLogOutputBytes {
				// Keep the newest tail while streaming live command output.
				next = "... (streaming tail)\n" + next[len(next)-maxLogOutputBytes:]
			}
			m.calls[i].Output = next
			if m.calls[i].Language == "" {
				m.calls[i].Language = "bash"
			}
			changed = true
			break
		}
	}
	m.mu.Unlock()
	if changed {
		m.notifySubscribers()
	}
}

func (m *Manager) finishCall(id string, entry CallLog) {
	if id != "" {
		entry.ID = id
	}
	if entry.ID == "" {
		entry.ID = newSessionID()
	}
	if entry.Timestamp == "" {
		entry.Timestamp = time.Now().UTC().Format(time.RFC3339)
	}
	if entry.Status == "" {
		if entry.Success {
			entry.Status = "done"
		} else {
			entry.Status = "error"
		}
	}
	m.mu.Lock()
	replaced := false
	for i := range m.calls {
		if m.calls[i].ID == entry.ID {
			if entry.ThreadID == "" {
				entry.ThreadID = m.calls[i].ThreadID
			}
			if entry.Workspace == "" {
				entry.Workspace = m.calls[i].Workspace
			}
			if entry.DelegatedBy == "" {
				entry.DelegatedBy = m.calls[i].DelegatedBy
			}
			if entry.DelegatedByName == "" {
				entry.DelegatedByName = m.calls[i].DelegatedByName
			}
			m.calls[i] = entry
			m.ensureThreadForCallLocked(&m.calls[i], false)
			replaced = true
			break
		}
	}
	if !replaced {
		if strings.TrimSpace(entry.Workspace) == "" {
			entry.Workspace = m.resolveWorkspaceLocked()
		}
		m.ensureThreadForCallLocked(&entry, true)
		m.calls = append([]CallLog{entry}, m.calls...)
		if len(m.calls) > maxCallLogs {
			m.calls = m.calls[:maxCallLogs]
		}
	}
	m.mu.Unlock()
	m.notifySubscribers()
	m.saveHistory()
}

func (m *Manager) recordCallEntry(entry CallLog) {
	if entry.ID == "" {
		entry.ID = newSessionID()
	}
	if entry.Timestamp == "" {
		entry.Timestamp = time.Now().UTC().Format(time.RFC3339)
	}
	if entry.Status == "" {
		if entry.Success {
			entry.Status = "done"
		} else {
			entry.Status = "error"
		}
	}
	m.mu.Lock()
	if strings.TrimSpace(entry.Workspace) == "" {
		entry.Workspace = m.resolveWorkspaceLocked()
	}
	m.ensureThreadForCallLocked(&entry, true)
	m.calls = append([]CallLog{entry}, m.calls...)
	if len(m.calls) > maxCallLogs {
		m.calls = m.calls[:maxCallLogs]
	}
	m.mu.Unlock()
	m.notifySubscribers()
	m.saveHistory()
}

func inferLanguageFromPath(p string) string {
	switch strings.ToLower(filepath.Ext(strings.TrimSpace(p))) {
	case ".ts":
		return "typescript"
	case ".tsx":
		return "tsx"
	case ".js", ".mjs", ".cjs":
		return "javascript"
	case ".jsx":
		return "jsx"
	case ".go":
		return "go"
	case ".py":
		return "python"
	case ".rs":
		return "rust"
	case ".css", ".scss":
		return "css"
	case ".html", ".htm":
		return "html"
	case ".json":
		return "json"
	case ".yaml", ".yml":
		return "yaml"
	case ".toml":
		return "toml"
	case ".md":
		return "markdown"
	case ".sql":
		return "sql"
	case ".sh", ".bash":
		return "bash"
	case ".ps1":
		return "powershell"
	default:
		return "text"
	}
}

func truncateText(s string, maxBytes int) string {
	if len(s) <= maxBytes {
		return s
	}
	return s[:maxBytes] + "\n... (truncated)"
}

func collectCommitSnapshot(ctx context.Context, ws string) *CommitSnapshot {
	if strings.TrimSpace(ws) == "" {
		return nil
	}
	branch, err := runSimpleGit(ctx, ws, "rev-parse", "--abbrev-ref", "HEAD")
	if err != nil {
		return nil
	}
	logLine, _ := runSimpleGit(ctx, ws, "log", "-1", "--format=%h|%s")
	statusOut, _ := runSimpleGit(ctx, ws, "status", "--porcelain")
	snap := &CommitSnapshot{
		Branch: strings.TrimSpace(branch),
		Dirty:  strings.TrimSpace(statusOut) != "",
	}
	parts := strings.SplitN(strings.TrimSpace(logLine), "|", 2)
	if len(parts) > 0 {
		snap.Hash = strings.TrimSpace(parts[0])
	}
	if len(parts) > 1 {
		snap.Subject = strings.TrimSpace(parts[1])
	}
	if snap.Branch == "" && snap.Hash == "" {
		return nil
	}
	return snap
}

func snapshotFileBeforeWrite(target Target, toolName string, rawArgs json.RawMessage) string {
	if toolName != "write_file" {
		return ""
	}
	var args map[string]any
	if err := json.Unmarshal(rawArgs, &args); err != nil {
		return ""
	}
	rel, err := cleanRelativePath(stringArg(args, "path"))
	if err != nil {
		return ""
	}
	ws, _, err := resolveWorkspace(target)
	if err != nil || ws == "" {
		return ""
	}
	data, _, err := surgeon.ReadInRoot(ws, rel)
	if err != nil {
		return ""
	}
	return string(data)
}

func computeLineDeltaAndDiff(oldText, newText string) (added int, removed int, diffPreview string) {
	split := func(s string) []string {
		s = strings.ReplaceAll(s, "\r\n", "\n")
		s = strings.TrimRight(s, "\n")
		if s == "" {
			return nil
		}
		return strings.Split(s, "\n")
	}
	oldLines := split(oldText)
	newLines := split(newText)

	// Trim common prefix and suffix for a concise diff hunk.
	prefix := 0
	for prefix < len(oldLines) && prefix < len(newLines) && oldLines[prefix] == newLines[prefix] {
		prefix++
	}
	oldEnd := len(oldLines)
	newEnd := len(newLines)
	for oldEnd > prefix && newEnd > prefix && oldLines[oldEnd-1] == newLines[newEnd-1] {
		oldEnd--
		newEnd--
	}
	delSlice := oldLines[prefix:oldEnd]
	addSlice := newLines[prefix:newEnd]
	removed = len(delSlice)
	added = len(addSlice)

	var b strings.Builder
	if removed > 0 || added > 0 {
		fmt.Fprintf(&b, "@@ -%d,%d +%d,%d @@\n", prefix+1, removed, prefix+1, added)
		for i, l := range delSlice {
			if i >= 60 {
				fmt.Fprintf(&b, "- ... (%d more removed lines)\n", removed-i)
				break
			}
			b.WriteString("- " + l + "\n")
		}
		for i, l := range addSlice {
			if i >= 60 {
				fmt.Fprintf(&b, "+ ... (%d more added lines)\n", added-i)
				break
			}
			b.WriteString("+ " + l + "\n")
		}
	}
	return added, removed, truncateText(strings.TrimRight(b.String(), "\n"), maxLogOutputBytes)
}

func buildRichCallLog(ctx context.Context, target Target, ag config.AgentProfile, toolName string, rawArgs json.RawMessage, beforeContent string, res toolCallResult, dur time.Duration) CallLog {
	var args map[string]any
	if len(bytes.TrimSpace(rawArgs)) > 0 {
		_ = json.Unmarshal(rawArgs, &args)
	}
	if args == nil {
		args = map[string]any{}
	}

	rawOut := ""
	if len(res.Content) > 0 {
		rawOut = res.Content[0].Text
	}
	ok := !res.IsError
	durMs := dur.Milliseconds()

	filePath := filepath.ToSlash(strings.TrimSpace(stringArg(args, "path")))
	query := strings.TrimSpace(stringArg(args, "query"))
	prefix := strings.TrimSpace(stringArg(args, "prefix"))
	command := strings.TrimSpace(stringArg(args, "command"))
	instruction := strings.TrimSpace(stringArg(args, "instruction"))

	// Build bounded args preview without dumping giant file contents or summaries twice.
	previewMap := make(map[string]any, len(args))
	for k, v := range args {
		if k == "content" || k == "summary" {
			if s, isStr := v.(string); isStr && len(s) > 240 {
				previewMap[k] = fmt.Sprintf("<%d bytes>", len(s))
				continue
			}
		}
		previewMap[k] = v
	}
	argsBytes, _ := json.MarshalIndent(previewMap, "", "  ")
	argsPreview := truncateText(strings.TrimSpace(string(argsBytes)), maxLogArgsBytes)

	kind := "inspect"
	statusOverride := ""
	shortSummary := ""
	promptText := humanizeMCPToolName(toolName)
	reasoning := ""
	lang := "text"
	var files []string
	var commit *CommitSnapshot
	var linesAdded, linesRemoved int
	var diffPreview string
	outputForLog := truncateText(rawOut, maxLogOutputBytes)

	ws, _, _ := resolveWorkspace(target)

	switch toolName {
	case "workspace_info":
		kind = "inspect"
		promptText = "Inspect workspace metadata & agent persona"
		reasoning = fmt.Sprintf("Checking active workspace stack, git status, and %s agent context before planning actions.", ag.Name)
		lang = "json"
		commit = collectCommitSnapshot(ctx, ws)

	case "list_files":
		kind = "inspect"
		if prefix != "" {
			promptText = fmt.Sprintf("List workspace files under `%s`", prefix)
		} else {
			promptText = "List workspace file tree"
		}
		reasoning = "Scanning safe project files to map repository structure and locate relevant modules."
		for _, line := range strings.Split(strings.ReplaceAll(rawOut, "\r\n", "\n"), "\n") {
			p := strings.TrimSpace(line)
			if p != "" && !strings.HasPrefix(p, "(") {
				files = append(files, p)
				if len(files) >= 80 {
					break
				}
			}
		}

	case "read_file":
		kind = "read"
		promptText = fmt.Sprintf("Read `%s`", filePath)
		reasoning = fmt.Sprintf("Reading `%s` inside the workspace sandbox to inspect implementation details before responding.", filePath)
		lang = inferLanguageFromPath(filePath)
		if filePath != "" {
			files = []string{filePath}
		}

	case "batch_read_files":
		kind = "read"
		if rawFiles, ok := args["files"].([]any); ok && len(rawFiles) > 0 {
			promptText = fmt.Sprintf("Read %d workspace files", len(rawFiles))
		} else {
			promptText = "Batch read workspace files"
		}
		reasoning = "Reading multiple workspace files in parallel inside the sandbox."

	case "list_team_agents":
		kind = "inspect"
		promptText = "Inspect APW team roster"
		reasoning = "Listing APW team agents, roles, and capabilities for CEO orchestration."

	case "get_task_status":
		kind = "inspect"
		if taskID := strings.TrimSpace(stringArg(args, "task_id")); taskID != "" {
			promptText = fmt.Sprintf("Check APW task status (%s)", taskID)
		} else {
			promptText = "Check APW task status"
		}
		reasoning = "Polling asynchronous APW task status and report."

	case "search_code":
		kind = "search"
		promptText = fmt.Sprintf("Search codebase for `%s`", query)
		reasoning = fmt.Sprintf("Searching repository symbols and text matching %q to pinpoint relevant files and definitions.", query)
		seen := map[string]bool{}
		for _, line := range strings.Split(strings.ReplaceAll(rawOut, "\r\n", "\n"), "\n") {
			if idx := strings.IndexByte(line, ':'); idx > 0 {
				candidate := strings.TrimSpace(line[:idx])
				if candidate != "" && !seen[candidate] && !strings.Contains(candidate, " ") {
					seen[candidate] = true
					files = append(files, candidate)
					if len(files) >= 40 {
						break
					}
				}
			}
		}

	case "git_diff":
		kind = "inspect"
		promptText = "Inspect git status and working tree diff"
		reasoning = "Reviewing current repository status and diff to verify modified files and commit context."
		lang = "diff"
		commit = collectCommitSnapshot(ctx, ws)

	case "write_file":
		kind = "write"
		content := stringArg(args, "content")
		linesAdded, linesRemoved, diffPreview = computeLineDeltaAndDiff(beforeContent, content)
		promptText = fmt.Sprintf("Write `%s` (+%d -%d)", filePath, linesAdded, linesRemoved)
		reasoning = fmt.Sprintf("Applying file update to `%s` safely through APW's workspace root writer.", filePath)
		lang = inferLanguageFromPath(filePath)
		if filePath != "" {
			files = []string{filePath}
		}
		if diffPreview != "" {
			outputForLog = diffPreview
			lang = "diff"
		} else if content != "" {
			outputForLog = truncateText(content, maxLogOutputBytes)
		}
		commit = collectCommitSnapshot(ctx, ws)

	case "patch_file":
		kind = "patch"
		searchText := stringArg(args, "search")
		replaceText := stringArg(args, "replace")
		linesAdded, linesRemoved, diffPreview = computeLineDeltaAndDiff(searchText, replaceText)
		promptText = fmt.Sprintf("Patch `%s` (+%d -%d)", filePath, linesAdded, linesRemoved)
		reasoning = fmt.Sprintf("Applying surgical search-and-replace patch to `%s` after verifying unique snippet match.", filePath)
		lang = "diff"
		if filePath != "" {
			files = []string{filePath}
		}
		if diffPreview != "" {
			outputForLog = diffPreview
		} else if replaceText != "" {
			outputForLog = truncateText(replaceText, maxLogOutputBytes)
		}
		commit = collectCommitSnapshot(ctx, ws)

	case "run_command":
		kind = "command"
		promptText = fmt.Sprintf("Run `%s`", command)
		reasoning = fmt.Sprintf("Executing `%s` in workspace (argv-split, no shell) to verify build, tests, or diagnostics.", command)
		lang = "bash"
		commit = collectCommitSnapshot(ctx, ws)

	case "ask_agent":
		kind = "agent"
		promptText = instruction
		if promptText == "" {
			promptText = fmt.Sprintf("Delegate task to %s", ag.Name)
		}
		reasoning = fmt.Sprintf("Delegating task to APW Agent %s (%s) in isolated workflow mode.", ag.Name, ag.Role)
		lang = "markdown"
		commit = collectCommitSnapshot(ctx, ws)

	case "finish_turn":
		if ok {
			if summary, finishFiles, finishStatus, parseErr := parseFinishTurnArgs(rawArgs); parseErr == nil {
				kind = "finish"
				statusOverride = "done"
				ok = finishStatus != "failed"
				files = finishFiles
				lang = "markdown"
				outputForLog = summary
				shortSummary = firstLineShort(summary, 120)
				promptText = shortSummary
				reasoning = fmt.Sprintf("Recorded %s turn summary from %s (%s).", finishStatus, ag.Name, ag.ID)
			}
		}
	}

	stepStatus := "done"
	if !ok {
		stepStatus = "failed"
	}
	humanSummary := summarizeResult(res)
	if shortSummary != "" {
		humanSummary = shortSummary
	} else if ok {
		lineCount := 0
		if strings.TrimSpace(rawOut) != "" {
			lineCount = strings.Count(strings.ReplaceAll(strings.TrimRight(rawOut, "\r\n"), "\r\n", "\n"), "\n") + 1
		}
		switch toolName {
		case "read_file":
			humanSummary = fmt.Sprintf("Read %d lines from %s", lineCount, filePath)
		case "list_files":
			humanSummary = fmt.Sprintf("Listed %d workspace files", len(files))
		case "search_code":
			humanSummary = fmt.Sprintf("Found matches across %d file(s) for %q", len(files), query)
		case "workspace_info":
			humanSummary = fmt.Sprintf("Loaded workspace & %s agent context", ag.Name)
		case "git_diff":
			humanSummary = "Inspected git status and working tree diff"
		case "list_team_agents":
			humanSummary = "Loaded APW team roster for CEO orchestration"
		case "get_task_status":
			humanSummary = fmt.Sprintf("Checked APW task status (%s)", stringArg(args, "task_id"))
		}
	}
	cot := []TraceStep{
		{
			ID:     "cot-1",
			Label:  "Receive & validate MCP request",
			Status: "done",
			Detail: fmt.Sprintf("Agent %s (%s) · tool `%s`", ag.Name, ag.ID, toolName),
		},
		{
			ID:         "cot-2",
			Label:      "Execute workspace sandbox tool",
			Status:     stepStatus,
			Detail:     promptText,
			DurationMs: durMs,
		},
		{
			ID:     "cot-3",
			Label:  "Return structured response",
			Status: stepStatus,
			Detail: humanSummary,
		},
	}

	inBytes := len(rawArgs)
	outBytes := len(rawOut)
	client := mcpClientInfoFromContext(ctx)
	return CallLog{
		ID:              newSessionID(),
		Timestamp:       time.Now().UTC().Format(time.RFC3339),
		AgentID:         ag.ID,
		AgentName:       ag.Name,
		ClientName:      client.Name,
		ClientVersion:   client.Version,
		Tool:            toolName,
		Kind:            kind,
		Status:          statusOverride,
		Success:         ok,
		DurationMs:      durMs,
		Summary:         humanSummary,
		PromptText:      promptText,
		Reasoning:       reasoning,
		ChainOfThought:  cot,
		ArgsPreview:     argsPreview,
		Output:          outputForLog,
		FilePath:        filePath,
		Files:           files,
		Language:        lang,
		LinesAdded:      linesAdded,
		LinesRemoved:    linesRemoved,
		DiffPreview:     diffPreview,
		InputBytes:      inBytes,
		OutputBytes:     outBytes,
		EstInputTokens:  estimateTokenCount(inBytes),
		EstOutputTokens: estimateTokenCount(outBytes),
		Commit:          commit,
	}
}

func writeRPCError(w http.ResponseWriter, id *json.RawMessage, code int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(rpcResponse{
		JSONRPC: "2.0",
		ID:      id,
		Error:   &rpcError{Code: code, Message: msg},
	})
}
