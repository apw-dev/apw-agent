package main

import (
	"fmt"
	"strings"
	"sync"
	"unicode"

	"github.com/apw-dev/apw-agent/internal/desktop"
)

const maxSeenApprovalNotifications = 512

var (
	isAppFocusedFn          = isAppWindowFocused
	showApprovalNotifyFn    = showApprovalBalloon
	cleanupApprovalNotifyFn = cleanupApprovalBalloon
)

// approvalNotifier dispatches at most one OS notification per new pending approval request
// while the desktop window is unfocused, keeping notification text free of secrets or file data.
type approvalNotifier struct {
	mu        sync.Mutex
	seen      map[string]struct{}
	order     []string
	isFocused func() bool
	dispatch  func(title, body string) bool
	agentName func(agentID string) string
}

func newApprovalNotifier(agentName func(agentID string) string) *approvalNotifier {
	return &approvalNotifier{
		seen:      make(map[string]struct{}),
		isFocused: func() bool { return isAppFocusedFn() },
		dispatch:  func(title, body string) bool { return showApprovalNotifyFn(title, body) },
		agentName: agentName,
	}
}

// HandlePending evaluates a newly created approval request and fires at most one notification
// if the request is still pending and the app window is not currently focused.
func (n *approvalNotifier) HandlePending(req desktop.ToolApprovalRequest) bool {
	if n == nil || req.ID == "" || req.Status != "pending" {
		return false
	}

	n.mu.Lock()
	if n.seen == nil {
		n.seen = make(map[string]struct{})
	}
	if _, exists := n.seen[req.ID]; exists {
		n.mu.Unlock()
		return false
	}
	n.seen[req.ID] = struct{}{}
	n.order = append(n.order, req.ID)
	if len(n.order) > maxSeenApprovalNotifications {
		evict := n.order[0]
		n.order = n.order[1:]
		delete(n.seen, evict)
	}
	n.mu.Unlock()

	if n.isFocused != nil && n.isFocused() {
		return false
	}

	title, body := formatApprovalNotification(req, n.agentName)
	if n.dispatch == nil {
		return false
	}
	return n.dispatch(title, body)
}

func formatApprovalNotification(req desktop.ToolApprovalRequest, lookupAgent func(string) string) (string, string) {
	title := "APW Desktop · Approval needed"
	action := safeApprovalActionLabel(req.ToolName)

	taskID := strings.TrimSpace(req.TaskID)
	if strings.HasPrefix(taskID, "mcp:") {
		rawID := strings.TrimSpace(strings.TrimPrefix(taskID, "mcp:"))
		name := ""
		if lookupAgent != nil && rawID != "" {
			name = lookupAgent(rawID)
		}
		if name == "" {
			name = rawID
		}
		name = sanitizeNotificationSegment(name, 48)
		if name != "" {
			return title, fmt.Sprintf("%s: %s — open APW to review", name, action)
		}
	}
	return title, fmt.Sprintf("%s — open APW to review", action)
}

func safeApprovalActionLabel(toolName string) string {
	switch strings.ToLower(strings.TrimSpace(toolName)) {
	case "mcp write file":
		return "Write file"
	case "mcp patch file":
		return "Patch file"
	case "mcp run command":
		return "Run command"
	case "mcp execute task":
		return "Execute task"
	case "apply":
		return "Apply workspace changes"
	default:
		clean := sanitizeNotificationSegment(toolName, 40)
		if clean == "" {
			return "Action approval"
		}
		return clean
	}
}

// sanitizeNotificationSegment strips control characters, URLs, and excess length so no sensitive
// URLs, tokens, paths, or file contents can appear in an OS toast notification.
func sanitizeNotificationSegment(s string, maxRunes int) string {
	trimmed := strings.TrimSpace(s)
	if trimmed == "" {
		return ""
	}
	lower := strings.ToLower(trimmed)
	if strings.Contains(lower, "http://") || strings.Contains(lower, "https://") || strings.Contains(lower, "://") {
		return ""
	}
	var b strings.Builder
	count := 0
	lastSpace := false
	for _, r := range trimmed {
		if unicode.IsControl(r) {
			r = ' '
		}
		if unicode.IsSpace(r) {
			if lastSpace || count == 0 {
				continue
			}
			lastSpace = true
			b.WriteRune(' ')
			count++
		} else {
			lastSpace = false
			b.WriteRune(r)
			count++
		}
		if maxRunes > 0 && count >= maxRunes {
			break
		}
	}
	return strings.TrimSpace(b.String())
}
