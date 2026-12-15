package main

import (
	"strings"
	"testing"

	"github.com/apw-dev/apw-agent/internal/desktop"
)

func TestApprovalNotifier_FiresOnceWhenUnfocusedAndRespectsFocus(t *testing.T) {
	focused := false
	var sent []struct {
		title string
		body  string
	}
	notifier := &approvalNotifier{
		seen:      make(map[string]struct{}),
		isFocused: func() bool { return focused },
		dispatch: func(title, body string) bool {
			sent = append(sent, struct {
				title string
				body  string
			}{title: title, body: body})
			return true
		},
		agentName: func(id string) string {
			if id == "coder" {
				return "Coder Agent"
			}
			return ""
		},
	}

	req1 := desktop.ToolApprovalRequest{
		ID:          "appr-1",
		TaskID:      "mcp:coder",
		ToolName:    "MCP Write File",
		Command:     "write src/secret.ts",
		TargetPath:  "src/secret.ts",
		Description: "Write token=sk-supersecret https://private.example.com",
		Status:      "pending",
	}

	// Window unfocused -> fires once and redacts sensitive fields.
	if !notifier.HandlePending(req1) {
		t.Fatal("expected first unfocused pending request to fire notification")
	}
	if len(sent) != 1 {
		t.Fatalf("sent count = %d, want 1", len(sent))
	}
	if !strings.Contains(sent[0].body, "Coder Agent") || !strings.Contains(sent[0].body, "Write file") {
		t.Fatalf("unexpected notification body: %q", sent[0].body)
	}
	for _, forbidden := range []string{"sk-supersecret", "private.example.com", "https://", "src/secret.ts", "token="} {
		if strings.Contains(sent[0].title+sent[0].body, forbidden) {
			t.Fatalf("notification leaked %q in %+v", forbidden, sent[0])
		}
	}

	// Duplicate delivery for the same request ID does not fire again.
	if notifier.HandlePending(req1) {
		t.Fatal("expected duplicate request ID not to fire twice")
	}
	if len(sent) != 1 {
		t.Fatalf("sent count after dup = %d, want 1", len(sent))
	}

	// Window focused -> suppresses notification for a new request ID.
	focused = true
	req2 := desktop.ToolApprovalRequest{
		ID:       "appr-2",
		TaskID:   "mcp:coder",
		ToolName: "MCP Run Command",
		Command:  "npm test",
		Status:   "pending",
	}
	if notifier.HandlePending(req2) {
		t.Fatal("expected focused window to suppress notification")
	}
	if len(sent) != 1 {
		t.Fatalf("sent count while focused = %d, want 1", len(sent))
	}

	// A new unfocused request fires again.
	focused = false
	req3 := desktop.ToolApprovalRequest{
		ID:       "appr-3",
		TaskID:   "mcp:coder",
		ToolName: "MCP Run Command",
		Command:  "npm test",
		Status:   "pending",
	}
	if !notifier.HandlePending(req3) {
		t.Fatal("expected unfocused new request to fire notification")
	}
	if len(sent) != 2 || !strings.Contains(sent[1].body, "Run command") {
		t.Fatalf("unexpected notifications: %+v", sent)
	}
}

func TestApprovalNotifier_SanitizesURLsInAgentName(t *testing.T) {
	title, body := formatApprovalNotification(desktop.ToolApprovalRequest{
		ID:       "appr-url",
		TaskID:   "mcp:agent1",
		ToolName: "MCP Patch File",
		Status:   "pending",
	}, func(string) string { return "https://evil.example/token=abc" })

	if strings.Contains(title+body, "http") || strings.Contains(title+body, "token=") {
		t.Fatalf("expected URL agent name to be sanitized out, got title=%q body=%q", title, body)
	}
	if !strings.Contains(body, "Patch file") {
		t.Fatalf("expected safe action label in body, got %q", body)
	}
}
