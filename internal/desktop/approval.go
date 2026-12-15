package desktop

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/apw-dev/apw-agent/internal/app"
)

// ApprovalDecisionType represents the user's choice on a human-in-the-loop tool prompt.
type ApprovalDecisionType string

const (
	DecisionOnce       ApprovalDecisionType = "once"        // อนุญาตครั้งเดียว
	DecisionAlways     ApprovalDecisionType = "always"      // อนุญาตเสมอสำหรับคำสั่งนี้
	DecisionAgentEdits ApprovalDecisionType = "agent_edits" // อนุญาตการแก้ไขไฟล์ของเอเจนต์นี้ในเซสชันนี้
	DecisionDeny       ApprovalDecisionType = "deny"        // ปฏิเสธ
)

const (
	mcpWriteFileTool = "MCP Write File"
	mcpPatchFileTool = "MCP Patch File"
	mcpTaskIDPrefix  = "mcp:"
)

// ErrInvalidApprovalDecision reports an unknown or out-of-scope approval decision (for example,
// applying "agent_edits" to a shell command, task execution, or workspace apply request).
var ErrInvalidApprovalDecision = errors.New("invalid approval decision")

// maxApprovalHistory bounds how many past requests the gatekeeper remembers.
const maxApprovalHistory = 100

// applyTool is the tool name of "apply task changes to the workspace" approvals. An "always"
// decision for it covers every later apply, whatever the task.
const applyTool = "Apply"

// ToolApprovalRequest describes a pending tool or system command awaiting user confirmation.
type ToolApprovalRequest struct {
	ID          string    `json:"id"`
	TaskID      string    `json:"task_id,omitempty"`
	ToolName    string    `json:"tool_name"`
	Command     string    `json:"command"`
	TargetPath  string    `json:"target_path,omitempty"`
	Description string    `json:"description"`
	Status      string    `json:"status"` // "pending", "approved_once", "approved_always", "approved_agent_edits", "denied"
	CreatedAt   time.Time `json:"created_at"`

	// seq breaks CreatedAt ties so ListPending returns requests deterministically oldest-first.
	seq uint64
	// replyCh unblocks the waiting caller with true (approved) or false (denied).
	replyCh  chan bool
	decision ApprovalDecisionType
}

// ApprovalGatekeeper coordinates human-in-the-loop approvals: callers wait for the user's decision
// and in-memory allowlists remember exact "always allow" commands and per-agent file-edit scopes.
type ApprovalGatekeeper struct {
	mu             sync.Mutex
	pending        map[string]*ToolApprovalRequest
	history        []*ToolApprovalRequest
	alwaysAllow    map[string]bool
	agentEditAllow map[string]bool
	nextSeq        uint64
	nextListenerID uint64
	listeners      map[uint64]func(ToolApprovalRequest)
}

func NewApprovalGatekeeper() *ApprovalGatekeeper {
	return &ApprovalGatekeeper{
		pending:        make(map[string]*ToolApprovalRequest),
		alwaysAllow:    make(map[string]bool),
		agentEditAllow: make(map[string]bool),
		listeners:      make(map[uint64]func(ToolApprovalRequest)),
	}
}

func normalizeCommandKey(toolName, command string) string {
	if strings.EqualFold(strings.TrimSpace(toolName), applyTool) {
		return strings.ToLower(applyTool)
	}
	return strings.ToLower(strings.TrimSpace(toolName)) + "::" + strings.TrimSpace(command)
}

func isAgentEditTool(toolName string) bool {
	t := strings.TrimSpace(toolName)
	return strings.EqualFold(t, mcpWriteFileTool) || strings.EqualFold(t, mcpPatchFileTool)
}

func normalizeMCPTaskKey(taskID string) (string, bool) {
	trimmed := strings.TrimSpace(taskID)
	if !strings.HasPrefix(trimmed, mcpTaskIDPrefix) || len(trimmed) <= len(mcpTaskIDPrefix) {
		return "", false
	}
	return trimmed, true
}

func (g *ApprovalGatekeeper) preapprovedLocked(taskID, toolName, command string) (bool, string, ApprovalDecisionType) {
	if g.alwaysAllow[normalizeCommandKey(toolName, command)] {
		return true, "approved_always", DecisionAlways
	}
	if isAgentEditTool(toolName) {
		if taskKey, ok := normalizeMCPTaskKey(taskID); ok && g.agentEditAllow[taskKey] {
			return true, "approved_agent_edits", DecisionAgentEdits
		}
	}
	return false, "", ""
}

// OnPending registers a callback invoked outside the gatekeeper lock whenever a new pending
// approval request is created. Calling the returned function unregisters the listener.
func (g *ApprovalGatekeeper) OnPending(fn func(ToolApprovalRequest)) func() {
	if fn == nil {
		return func() {}
	}
	g.mu.Lock()
	if g.listeners == nil {
		g.listeners = make(map[uint64]func(ToolApprovalRequest))
	}
	g.nextListenerID++
	id := g.nextListenerID
	g.listeners[id] = fn
	g.mu.Unlock()
	return func() {
		g.mu.Lock()
		delete(g.listeners, id)
		g.mu.Unlock()
	}
}

func (g *ApprovalGatekeeper) copyListenersLocked() []func(ToolApprovalRequest) {
	if len(g.listeners) == 0 {
		return nil
	}
	out := make([]func(ToolApprovalRequest), 0, len(g.listeners))
	for _, fn := range g.listeners {
		out = append(out, fn)
	}
	return out
}

// IsAlwaysAllowed reports whether the user previously selected "อนุญาตเสมอสำหรับคำสั่งนี้" for this tool+command.
func (g *ApprovalGatekeeper) IsAlwaysAllowed(toolName, command string) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.alwaysAllow[normalizeCommandKey(toolName, command)]
}

// RequestApproval creates a pending approval request and blocks until the user responds in the
// Desktop UI (allow once, allow always, allow agent edits, or deny) or ctx is cancelled.
func (g *ApprovalGatekeeper) RequestApproval(ctx context.Context, taskID, toolName, command, targetPath, description string) (bool, error) {
	g.mu.Lock()
	if allowed, _, _ := g.preapprovedLocked(taskID, toolName, command); allowed {
		g.mu.Unlock()
		return true, nil
	}

	g.nextSeq++
	req := &ToolApprovalRequest{
		ID:          "appr-" + app.NewID(),
		TaskID:      taskID,
		ToolName:    toolName,
		Command:     command,
		TargetPath:  targetPath,
		Description: description,
		Status:      "pending",
		CreatedAt:   time.Now(),
		seq:         g.nextSeq,
		replyCh:     make(chan bool, 1),
	}
	g.pending[req.ID] = req
	g.remember(req)
	snapshot := *req
	listeners := g.copyListenersLocked()
	g.mu.Unlock()

	for _, fn := range listeners {
		fn(snapshot)
	}

	select {
	case allowed := <-req.replyCh:
		return allowed, nil
	case <-ctx.Done():
		g.mu.Lock()
		if cur, ok := g.pending[req.ID]; ok {
			cur.Status = "cancelled"
			delete(g.pending, req.ID)
		}
		g.mu.Unlock()
		return false, ctx.Err()
	}
}

// EnqueueApproval creates a non-blocking pending approval request and returns both the request
// metadata and a channel that receives the decision, for callers that want to wait asynchronously.
func (g *ApprovalGatekeeper) EnqueueApproval(taskID, toolName, command, targetPath, description string) (*ToolApprovalRequest, <-chan bool) {
	replyCh := make(chan bool, 1)

	g.mu.Lock()
	if allowed, status, decision := g.preapprovedLocked(taskID, toolName, command); allowed {
		g.mu.Unlock()
		replyCh <- true
		req := &ToolApprovalRequest{
			ID:          "appr-" + app.NewID(),
			TaskID:      taskID,
			ToolName:    toolName,
			Command:     command,
			TargetPath:  targetPath,
			Description: description,
			Status:      status,
			CreatedAt:   time.Now(),
			replyCh:     replyCh,
			decision:    decision,
		}
		return req, replyCh
	}

	g.nextSeq++
	req := &ToolApprovalRequest{
		ID:          "appr-" + app.NewID(),
		TaskID:      taskID,
		ToolName:    toolName,
		Command:     command,
		TargetPath:  targetPath,
		Description: description,
		Status:      "pending",
		CreatedAt:   time.Now(),
		seq:         g.nextSeq,
		replyCh:     replyCh,
	}
	g.pending[req.ID] = req
	g.remember(req)
	snapshot := *req
	listeners := g.copyListenersLocked()
	g.mu.Unlock()

	for _, fn := range listeners {
		fn(snapshot)
	}
	return req, replyCh
}

// Resolve submits the user's decision ("once", "always", "agent_edits", or "deny") and releases
// the waiting caller (plus any queued MCP file-edit requests for the same agent on "agent_edits").
func (g *ApprovalGatekeeper) Resolve(id string, decision ApprovalDecisionType) (*ToolApprovalRequest, error) {
	g.mu.Lock()
	defer g.mu.Unlock()

	req, ok := g.pending[id]
	if !ok {
		return nil, fmt.Errorf("approval request %q not found or already resolved", id)
	}
	// Validate before removing the request: an invalid or out-of-scope decision must leave it
	// pending so the waiting caller is still released by a later valid decision.
	switch decision {
	case DecisionOnce, DecisionAlways, DecisionDeny:
	case DecisionAgentEdits:
		if !isAgentEditTool(req.ToolName) {
			return nil, fmt.Errorf("%w: agent_edits only covers %q and %q, not %q", ErrInvalidApprovalDecision, mcpWriteFileTool, mcpPatchFileTool, req.ToolName)
		}
		if _, ok := normalizeMCPTaskKey(req.TaskID); !ok {
			return nil, fmt.Errorf("%w: agent_edits requires an MCP agent task_id, got %q", ErrInvalidApprovalDecision, req.TaskID)
		}
	default:
		return nil, fmt.Errorf("%w: %q (expected once, always, agent_edits, or deny)", ErrInvalidApprovalDecision, decision)
	}
	delete(g.pending, id)
	req.decision = decision

	var allowed bool
	switch decision {
	case DecisionOnce:
		req.Status = "approved_once"
		allowed = true
	case DecisionAlways:
		req.Status = "approved_always"
		g.alwaysAllow[normalizeCommandKey(req.ToolName, req.Command)] = true
		allowed = true
	case DecisionAgentEdits:
		req.Status = "approved_agent_edits"
		taskKey, _ := normalizeMCPTaskKey(req.TaskID)
		if g.agentEditAllow == nil {
			g.agentEditAllow = make(map[string]bool)
		}
		g.agentEditAllow[taskKey] = true
		allowed = true
		for otherID, otherReq := range g.pending {
			otherKey, ok := normalizeMCPTaskKey(otherReq.TaskID)
			if !ok || otherKey != taskKey || !isAgentEditTool(otherReq.ToolName) {
				continue
			}
			delete(g.pending, otherID)
			otherReq.decision = DecisionAgentEdits
			otherReq.Status = "approved_agent_edits"
			select {
			case otherReq.replyCh <- true:
			default:
			}
		}
	case DecisionDeny:
		req.Status = "denied"
	}

	select {
	case req.replyCh <- allowed:
	default:
	}

	snapshot := *req
	return &snapshot, nil
}

// remember appends req to the bounded history, dropping the oldest entries. Caller holds g.mu.
func (g *ApprovalGatekeeper) remember(req *ToolApprovalRequest) {
	g.history = append(g.history, req)
	if n := len(g.history); n > maxApprovalHistory {
		g.history = append([]*ToolApprovalRequest(nil), g.history[n-maxApprovalHistory:]...)
	}
}

// ListPending returns all unanswered approval requests ordered oldest-first.
func (g *ApprovalGatekeeper) ListPending() []ToolApprovalRequest {
	g.mu.Lock()
	defer g.mu.Unlock()
	out := make([]ToolApprovalRequest, 0, len(g.pending))
	for _, r := range g.pending {
		out = append(out, *r)
	}
	slices.SortFunc(out, func(a, b ToolApprovalRequest) int {
		if c := a.CreatedAt.Compare(b.CreatedAt); c != 0 {
			return c
		}
		return cmp.Compare(a.seq, b.seq)
	})
	return out
}

// AlwaysAllowedCommands returns the keys of the commands the user approved with "always allow".
func (g *ApprovalGatekeeper) AlwaysAllowedCommands() []string {
	g.mu.Lock()
	defer g.mu.Unlock()
	out := make([]string, 0, len(g.alwaysAllow))
	for k, v := range g.alwaysAllow {
		if v {
			out = append(out, k)
		}
	}
	return out
}
