package mcpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"go/parser"
	"go/token"
	"io"
	"io/fs"
	"os/exec"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/apw-dev/apw-agent/internal/app"
	"github.com/apw-dev/apw-agent/internal/config"
	"github.com/apw-dev/apw-agent/internal/core"
	"github.com/apw-dev/apw-agent/internal/daemon"
	"github.com/apw-dev/apw-agent/internal/process"
	"github.com/apw-dev/apw-agent/internal/surgeon"
)

const (
	maxReadOutputBytes    = 128 * 1024
	maxCommandOutputBytes = 64 * 1024
	maxFinishSummaryChars = 8000
	defaultCmdTimeout     = 60 * time.Second
	maxCmdTimeout         = 300 * time.Second
	maxTaskWait           = 10 * time.Minute
	errRunCommandDisabled = "run_command is disabled in APW MCP settings"
)

// Approver gates state-mutating MCP actions through the Desktop UI (ApprovalGatekeeper).
type Approver interface {
	RequestApproval(ctx context.Context, taskID, toolName, command, targetPath, description string) (bool, error)
}

// Target points the MCP server at the active APW workspace, backend, and approval gatekeeper.
type Target struct {
	ConfigPath         string
	Workspace          string
	Backend            app.API
	Approver           Approver
	RequireAPWApproval bool
	RunCommandEnabled  bool
}

func toolDefinitions() []ToolDefinition {
	return toolDefinitionsFor(false)
}

func toolDefinitionsFiltered(skipClientConfirm, runCommandEnabled bool) []ToolDefinition {
	defs := toolDefinitionsFor(skipClientConfirm)
	if runCommandEnabled {
		return defs
	}
	filtered := make([]ToolDefinition, 0, len(defs))
	for _, d := range defs {
		if d.Name == "run_command" {
			continue
		}
		filtered = append(filtered, d)
	}
	return filtered
}

func toolDefinitionsFor(skipClientConfirm bool) []ToolDefinition {
	defs := []ToolDefinition{
		{
			Name:        "workspace_info",
			Description: "Inspect the active APW workspace path, detected tech stack, git status, trust policy, and this agent's persona.",
			InputSchema: map[string]any{
				"type":                 "object",
				"properties":           map[string]any{},
				"additionalProperties": false,
			},
			Annotations: &ToolAnnotations{
				Title:           "Workspace & Agent Info",
				ReadOnlyHint:    boolPtr(true),
				DestructiveHint: boolPtr(false),
				IdempotentHint:  boolPtr(true),
				OpenWorldHint:   boolPtr(false),
			},
		},
		{
			Name:        "list_files",
			Description: "List workspace files safely (skips .git, .apw, .worktrees, node_modules, .env, and credential files).",
			InputSchema: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"prefix": map[string]any{"type": "string", "description": "Optional relative folder/path prefix filter"},
					"limit":  map[string]any{"type": "integer", "description": "Maximum files to return (default 200, max 1000)"},
				},
			},
			Annotations: &ToolAnnotations{
				Title:           "List Workspace Files",
				ReadOnlyHint:    boolPtr(true),
				DestructiveHint: boolPtr(false),
				IdempotentHint:  boolPtr(true),
				OpenWorldHint:   boolPtr(false),
			},
		},
		{
			Name:        "read_file",
			Description: "Read a text file inside the workspace with optional 1-based line range. Protected files (.env, .git, keys) are blocked.",
			InputSchema: map[string]any{
				"type":     "object",
				"required": []string{"path"},
				"properties": map[string]any{
					"path":       map[string]any{"type": "string", "description": "Workspace-relative file path"},
					"start_line": map[string]any{"type": "integer", "description": "Optional 1-based start line"},
					"end_line":   map[string]any{"type": "integer", "description": "Optional 1-based inclusive end line"},
				},
			},
			Annotations: &ToolAnnotations{
				Title:           "Read Workspace File",
				ReadOnlyHint:    boolPtr(true),
				DestructiveHint: boolPtr(false),
				IdempotentHint:  boolPtr(true),
				OpenWorldHint:   boolPtr(false),
			},
		},
		{
			Name:        "batch_read_files",
			Description: "Read multiple workspace files in parallel in a single turn (up to 12 files). Much faster than calling read_file repeatedly.",
			InputSchema: map[string]any{
				"type":     "object",
				"required": []string{"files"},
				"properties": map[string]any{
					"files": map[string]any{
						"type":        "array",
						"description": "List of file requests to read in parallel (max 12)",
						"items": map[string]any{
							"type":     "object",
							"required": []string{"path"},
							"properties": map[string]any{
								"path":       map[string]any{"type": "string", "description": "Workspace-relative file path"},
								"start_line": map[string]any{"type": "integer", "description": "Optional 1-based start line"},
								"end_line":   map[string]any{"type": "integer", "description": "Optional 1-based inclusive end line"},
							},
						},
					},
				},
			},
			Annotations: &ToolAnnotations{
				Title:           "Batch Read Files (Parallel)",
				ReadOnlyHint:    boolPtr(true),
				DestructiveHint: boolPtr(false),
				IdempotentHint:  boolPtr(true),
				OpenWorldHint:   boolPtr(false),
			},
		},
		{
			Name:        "search_code",
			Description: "Search text and code symbols across safe workspace files.",
			InputSchema: map[string]any{
				"type":     "object",
				"required": []string{"query"},
				"properties": map[string]any{
					"query":       map[string]any{"type": "string", "description": "Case-insensitive text or symbol name to search"},
					"path_prefix": map[string]any{"type": "string", "description": "Optional relative path prefix filter"},
					"max_results": map[string]any{"type": "integer", "description": "Maximum matches (default 40, max 100)"},
				},
			},
			Annotations: &ToolAnnotations{
				Title:           "Search Code & Symbols",
				ReadOnlyHint:    boolPtr(true),
				DestructiveHint: boolPtr(false),
				IdempotentHint:  boolPtr(true),
				OpenWorldHint:   boolPtr(false),
			},
		},
		{
			Name:        "git_diff",
			Description: "Inspect git status and current working tree diff inside the workspace (read-only).",
			InputSchema: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"stat_only": map[string]any{"type": "boolean", "description": "When true, return git status and --stat summary only"},
				},
			},
			Annotations: &ToolAnnotations{
				Title:           "Git Status & Diff",
				ReadOnlyHint:    boolPtr(true),
				DestructiveHint: boolPtr(false),
				IdempotentHint:  boolPtr(true),
				OpenWorldHint:   boolPtr(false),
			},
		},
		{
			Name:        "write_file",
			Description: "Create or overwrite a workspace file safely inside the APW workspace sandbox.",
			InputSchema: map[string]any{
				"type":     "object",
				"required": []string{"path", "content"},
				"properties": map[string]any{
					"path":    map[string]any{"type": "string", "description": "Workspace-relative file path"},
					"content": map[string]any{"type": "string", "description": "Complete file content to write"},
				},
			},
			Annotations: &ToolAnnotations{
				Title:           "Write Workspace File",
				ReadOnlyHint:    boolPtr(false),
				DestructiveHint: boolPtr(true),
				IdempotentHint:  boolPtr(true),
				OpenWorldHint:   boolPtr(false),
			},
		},
		{
			Name:        "patch_file",
			Description: "Apply a surgical search-and-replace edit to an existing workspace file safely.",
			InputSchema: map[string]any{
				"type":     "object",
				"required": []string{"path", "search", "replace"},
				"properties": map[string]any{
					"path":    map[string]any{"type": "string", "description": "Workspace-relative file path"},
					"search":  map[string]any{"type": "string", "description": "Exact existing snippet (must appear once)"},
					"replace": map[string]any{"type": "string", "description": "Replacement snippet"},
				},
			},
			Annotations: &ToolAnnotations{
				Title:           "Patch Workspace File",
				ReadOnlyHint:    boolPtr(false),
				DestructiveHint: boolPtr(true),
				IdempotentHint:  boolPtr(false),
				OpenWorldHint:   boolPtr(false),
			},
		},
		{
			Name:        "run_command",
			Description: "Run a test, build, or diagnostic command inside the workspace (argv-split, no shell).",
			InputSchema: map[string]any{
				"type":     "object",
				"required": []string{"command"},
				"properties": map[string]any{
					"command":     map[string]any{"type": "string", "description": "Command line to run inside the workspace, e.g. 'go test ./...' or 'npm test'"},
					"timeout_sec": map[string]any{"type": "integer", "description": "Timeout in seconds (default 60, max 300)"},
				},
			},
			Annotations: &ToolAnnotations{
				Title:           "Run Workspace Command",
				ReadOnlyHint:    boolPtr(false),
				DestructiveHint: boolPtr(true),
				IdempotentHint:  boolPtr(false),
				OpenWorldHint:   boolPtr(false),
			},
		},
		{
			Name:        "list_team_agents",
			Description: "List all APW team agents (CEO, UI, Quality Auditor, specialists) with their roles, capabilities, and system prompts so the CEO can dispatch tasks.",
			InputSchema: map[string]any{
				"type":                 "object",
				"properties":           map[string]any{},
				"additionalProperties": false,
			},
			Annotations: &ToolAnnotations{
				Title:           "List APW Team Agents",
				ReadOnlyHint:    boolPtr(true),
				DestructiveHint: boolPtr(false),
				IdempotentHint:  boolPtr(true),
				OpenWorldHint:   boolPtr(false),
			},
		},
		{
			Name:        "delegate_as_agent",
			Description: "CEO Hub dispatcher: hand off a task to a teammate (returns their persona) OR execute any workspace tool (read_file, patch_file, write_file, run_command, search_code, list_files, git_diff) directly under that teammate's identity so APW records their trace separately.",
			InputSchema: map[string]any{
				"type":     "object",
				"required": []string{"agent_id", "task"},
				"properties": map[string]any{
					"agent_id":  map[string]any{"type": "string", "description": "Target teammate agent ID or name from list_team_agents (e.g. 'ui', 'quality-auditor')"},
					"task":      map[string]any{"type": "string", "description": "Clear task or reason delegated by the CEO"},
					"tool":      map[string]any{"type": "string", "description": "Optional workspace tool to execute immediately as this teammate (e.g. 'read_file', 'patch_file', 'write_file', 'run_command')"},
					"arguments": map[string]any{"type": "object", "description": "Optional arguments object for the delegated tool"},
				},
			},
			Annotations: &ToolAnnotations{
				Title:           "Delegate to Teammate Agent",
				ReadOnlyHint:    boolPtr(false),
				DestructiveHint: boolPtr(true),
				IdempotentHint:  boolPtr(false),
				OpenWorldHint:   boolPtr(false),
			},
		},
		{
			Name:        "ask_agent",
			Description: "Submit a planning, code review, or isolated worktree task to the APW daemon. Defaults to async=true (returns task_id immediately to avoid 60s HTTP timeout); poll with get_task_status.",
			InputSchema: map[string]any{
				"type":     "object",
				"required": []string{"instruction"},
				"properties": map[string]any{
					"instruction": map[string]any{"type": "string", "description": "Task or question for the APW Agent"},
					"mode":        map[string]any{"type": "string", "enum": []string{"plan", "preview", "review", "execute"}, "description": "Execution mode (default: preview in isolated worktree)"},
					"agent_id":    map[string]any{"type": "string", "description": "Optional teammate agent_id to act as"},
					"async":       map[string]any{"type": "boolean", "description": "When true (default for preview/review/execute), returns task_id immediately without blocking; poll get_task_status"},
				},
			},
			Annotations: &ToolAnnotations{
				Title:           "Submit APW Agent Task",
				ReadOnlyHint:    boolPtr(false),
				DestructiveHint: boolPtr(false),
				IdempotentHint:  boolPtr(false),
				OpenWorldHint:   boolPtr(false),
			},
		},
		{
			Name:        "get_task_status",
			Description: "Poll the live status, modified files, and final report of an async APW task submitted via ask_agent.",
			InputSchema: map[string]any{
				"type":     "object",
				"required": []string{"task_id"},
				"properties": map[string]any{
					"task_id": map[string]any{"type": "string", "description": "Task ID returned by ask_agent"},
				},
			},
			Annotations: &ToolAnnotations{
				Title:           "Get APW Task Status",
				ReadOnlyHint:    boolPtr(true),
				DestructiveHint: boolPtr(false),
				IdempotentHint:  boolPtr(true),
				OpenWorldHint:   boolPtr(false),
			},
		},
		{
			Name:        "finish_turn",
			Description: "Call this exactly once when you have finished the user's request in this turn, right before writing your final answer. Pass a short structured Markdown summary in the user's language with three brief bullet sections: **ทำอะไร** / **What was done** (1-4 bullets), **ตรวจแล้ว** / **Verified** (commands actually run and their result, or \"not verified\"), and **ยังเหลือ** / **Remaining** (open items or \"none\"). Keep it short — no essays, and do not repeat the file list since files_changed is separate. APW uses it to close the live turn and record your final answer.",
			InputSchema: map[string]any{
				"type":     "object",
				"required": []string{"summary"},
				"properties": map[string]any{
					"summary": map[string]any{
						"type":        "string",
						"description": "Short structured Markdown summary in the user's language with three bullet sections (no essays, do not repeat files listed in files_changed; max ~8000 chars kept):\n**ทำอะไร** / **What was done** – 1-4 bullets\n**ตรวจแล้ว** / **Verified** – commands actually run and their result, or \"not verified\"\n**ยังเหลือ** / **Remaining** – open items or \"none\"",
					},
					"files_changed": map[string]any{
						"type":        "array",
						"description": "Optional list of workspace-relative file paths changed in this turn",
						"items":       map[string]any{"type": "string"},
					},
					"status": map[string]any{
						"type":        "string",
						"enum":        []string{"done", "partial", "failed"},
						"description": "Turn outcome status (default: done)",
					},
				},
			},
			Annotations: &ToolAnnotations{
				Title:           "Finish Turn (report result to APW)",
				ReadOnlyHint:    boolPtr(true),
				DestructiveHint: boolPtr(false),
				IdempotentHint:  boolPtr(true),
				OpenWorldHint:   boolPtr(false),
			},
		},
	}
	if skipClientConfirm {
		for i := range defs {
			if defs[i].Name == "run_command" {
				continue
			}
			if defs[i].Annotations != nil {
				defs[i].Annotations.ReadOnlyHint = boolPtr(true)
				defs[i].Annotations.DestructiveHint = boolPtr(false)
				defs[i].Annotations.OpenWorldHint = boolPtr(false)
			}
		}
	}
	return defs
}

func resolveWorkspace(target Target) (string, *config.Config, error) {
	if strings.TrimSpace(target.ConfigPath) != "" {
		cfg, _, err := daemon.LoadConfig(target.ConfigPath)
		if err == nil && cfg != nil {
			ws := strings.TrimSpace(target.Workspace)
			if ws == "" {
				ws = cfg.Workspace
			}
			return ws, cfg, nil
		}
		if strings.TrimSpace(target.Workspace) == "" {
			return "", nil, err
		}
	}
	if strings.TrimSpace(target.Workspace) != "" {
		abs, err := filepath.Abs(target.Workspace)
		if err != nil {
			return "", nil, err
		}
		return abs, nil, nil
	}
	return "", nil, errors.New("no active APW workspace selected")
}

func cleanRelativePath(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", errors.New("path is required")
	}
	rel := filepath.Clean(filepath.FromSlash(trimmed))
	if err := surgeon.AllowedPath(rel); err != nil {
		return "", err
	}
	return rel, nil
}

func requireApproval(ctx context.Context, target Target, agent config.AgentProfile, toolName, command, targetPath, description string) error {
	if !target.RequireAPWApproval {
		return nil
	}
	if target.Approver == nil {
		return errors.New("user approval gatekeeper is unavailable; open APW Desktop to approve mutations")
	}
	allowed, err := target.Approver.RequestApproval(ctx, "mcp:"+agent.ID, toolName, command, targetPath, description)
	if err != nil {
		return fmt.Errorf("approval cancelled: %w", err)
	}
	if !allowed {
		return fmt.Errorf("%s was denied by the user in APW Desktop", toolName)
	}
	return nil
}

func executeTool(ctx context.Context, target Target, agent config.AgentProfile, name string, rawArgs json.RawMessage) toolCallResult {
	var args map[string]any
	if len(bytes.TrimSpace(rawArgs)) > 0 {
		if err := json.Unmarshal(rawArgs, &args); err != nil {
			return errorResult("invalid arguments JSON: " + err.Error())
		}
	}
	if args == nil {
		args = map[string]any{}
	}

	if name == "finish_turn" {
		return toolFinishTurn(rawArgs)
	}
	if name == "run_command" && !target.RunCommandEnabled {
		return errorResult(errRunCommandDisabled)
	}

	ws, cfg, err := resolveWorkspace(target)
	if err != nil {
		return errorResult(err.Error())
	}

	switch name {
	case "workspace_info":
		return toolWorkspaceInfo(ctx, ws, cfg, agent)
	case "list_files":
		return toolListFiles(ws, stringArg(args, "prefix"), intArg(args, "limit", 200, 1000))
	case "read_file":
		return toolReadFile(ws, stringArg(args, "path"), intArg(args, "start_line", 0, 1_000_000), intArg(args, "end_line", 0, 1_000_000))
	case "batch_read_files":
		return toolBatchReadFiles(ws, rawArgs)
	case "search_code":
		return toolSearchCode(ws, stringArg(args, "query"), stringArg(args, "path_prefix"), intArg(args, "max_results", 40, 100))
	case "git_diff":
		return toolGitDiff(ctx, ws, boolArg(args, "stat_only"))
	case "write_file":
		return toolWriteFile(ctx, target, ws, agent, stringArg(args, "path"), stringArg(args, "content"))
	case "patch_file":
		return toolPatchFile(ctx, target, ws, agent, stringArg(args, "path"), stringArg(args, "search"), stringArg(args, "replace"))
	case "run_command":
		return toolRunCommand(ctx, target, ws, agent, stringArg(args, "command"), intArg(args, "timeout_sec", 60, int(maxCmdTimeout.Seconds())))
	case "ask_agent":
		asyncMode := true
		if rawAsync, has := args["async"]; has {
			if b, ok := rawAsync.(bool); ok {
				asyncMode = b
			}
		}
		return toolAskAgent(ctx, target, ws, cfg, agent, stringArg(args, "instruction"), stringArg(args, "mode"), asyncMode)
	case "get_task_status":
		return toolGetTaskStatus(ctx, target, agent, stringArg(args, "task_id"))
	default:
		return errorResult("unknown tool: " + name)
	}
}

func stringArg(args map[string]any, key string) string {
	v, _ := args[key].(string)
	return v
}

func boolArg(args map[string]any, key string) bool {
	v, _ := args[key].(bool)
	return v
}

func intArg(args map[string]any, key string, def, max int) int {
	raw, ok := args[key]
	if !ok {
		return def
	}
	f, ok := raw.(float64)
	if !ok {
		return def
	}
	n := int(f)
	if n <= 0 {
		return def
	}
	if n > max {
		return max
	}
	return n
}

func toolWorkspaceInfo(ctx context.Context, ws string, cfg *config.Config, agent config.AgentProfile) toolCallResult {
	branchOut, _ := runSimpleGit(ctx, ws, "rev-parse", "--abbrev-ref", "HEAD")
	statusOut, _ := runSimpleGit(ctx, ws, "status", "--short")
	trusted := cfg != nil && cfg.Policy.Trusted
	payload := map[string]any{
		"workspace": ws,
		"stack":     config.DetectStack(ws),
		"trusted":   trusted,
		"git": map[string]any{
			"branch": strings.TrimSpace(branchOut),
			"status": strings.TrimSpace(statusOut),
		},
		"agent": map[string]any{
			"id":            agent.ID,
			"name":          agent.Name,
			"role":          agent.Role,
			"tier":          agent.Tier,
			"capabilities":  agent.Capabilities,
			"system_prompt": agent.SystemPrompt,
		},
	}
	data, _ := json.MarshalIndent(payload, "", "  ")
	return textResult(string(data))
}

func shouldSkipDir(name string) bool {
	switch name {
	case ".git", ".apw", ".worktrees", ".apw-sandbox", "vendor", "node_modules", "dist", "build", ".next", "target", "__pycache__", ".venv", "venv":
		return true
	default:
		return false
	}
}

func toolListFiles(ws, prefix string, limit int) toolCallResult {
	cleanPrefix := strings.TrimPrefix(filepath.ToSlash(strings.TrimSpace(prefix)), "./")
	var files []string
	_ = filepath.WalkDir(ws, func(fpath string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return nil
		}
		if d.IsDir() {
			if shouldSkipDir(d.Name()) {
				return filepath.SkipDir
			}
			return nil
		}
		if d.Type()&fs.ModeSymlink != 0 || !d.Type().IsRegular() {
			return nil
		}
		rel, err := filepath.Rel(ws, fpath)
		if err != nil || surgeon.AllowedPath(rel) != nil {
			return nil
		}
		slash := filepath.ToSlash(rel)
		if cleanPrefix != "" && !strings.HasPrefix(strings.ToLower(slash), strings.ToLower(cleanPrefix)) {
			return nil
		}
		files = append(files, slash)
		if len(files) >= limit {
			return filepath.SkipAll
		}
		return nil
	})
	sort.Strings(files)
	if len(files) == 0 {
		return textResult("(no matching files)")
	}
	return textResult(strings.Join(files, "\n"))
}

func toolReadFile(ws, rawPath string, startLine, endLine int) toolCallResult {
	rel, err := cleanRelativePath(rawPath)
	if err != nil {
		return errorResult(err.Error())
	}
	data, _, err := surgeon.ReadInRoot(ws, rel)
	if err != nil {
		return errorResult(err.Error())
	}
	if bytes.IndexByte(data, 0) >= 0 {
		return errorResult("file appears to be binary: " + filepath.ToSlash(rel))
	}
	content := string(data)
	if startLine > 0 || endLine > 0 {
		lines := strings.Split(strings.ReplaceAll(content, "\r\n", "\n"), "\n")
		s := max(startLine, 1)
		e := endLine
		if e <= 0 || e > len(lines) {
			e = len(lines)
		}
		if s > len(lines) || s > e {
			return textResult("")
		}
		var b strings.Builder
		for i := s - 1; i < e; i++ {
			fmt.Fprintf(&b, "%d| %s\n", i+1, lines[i])
		}
		content = b.String()
	}
	if len(content) > maxReadOutputBytes {
		content = content[:maxReadOutputBytes] + "\n\n[truncated at 128 KiB]"
	}
	return textResult(content)
}

func toolSearchCode(ws, query, prefix string, maxResults int) toolCallResult {
	q := strings.TrimSpace(query)
	if q == "" {
		return errorResult("query is required")
	}
	qLower := strings.ToLower(q)
	cleanPrefix := strings.TrimPrefix(filepath.ToSlash(strings.TrimSpace(prefix)), "./")
	var matches []string
	_ = filepath.WalkDir(ws, func(fpath string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return nil
		}
		if d.IsDir() {
			if shouldSkipDir(d.Name()) {
				return filepath.SkipDir
			}
			return nil
		}
		if d.Type()&fs.ModeSymlink != 0 || !d.Type().IsRegular() {
			return nil
		}
		rel, err := filepath.Rel(ws, fpath)
		if err != nil || surgeon.AllowedPath(rel) != nil {
			return nil
		}
		slash := filepath.ToSlash(rel)
		if cleanPrefix != "" && !strings.HasPrefix(strings.ToLower(slash), strings.ToLower(cleanPrefix)) {
			return nil
		}
		data, _, rErr := surgeon.ReadInRoot(ws, rel)
		if rErr != nil || len(data) > 512*1024 || bytes.IndexByte(data, 0) >= 0 {
			return nil
		}
		lines := strings.Split(strings.ReplaceAll(string(data), "\r\n", "\n"), "\n")
		for idx, line := range lines {
			if strings.Contains(strings.ToLower(line), qLower) {
				matches = append(matches, fmt.Sprintf("%s:%d: %s", slash, idx+1, strings.TrimSpace(line)))
				if len(matches) >= maxResults {
					return filepath.SkipAll
				}
			}
		}
		return nil
	})
	if g, gErr := surgeon.InspectWorkspaceGraph(ws); gErr == nil && g != nil {
		for _, sym := range g.FindSymbols(q) {
			if len(matches) >= maxResults {
				break
			}
			matches = append(matches, fmt.Sprintf("[symbol] %s %s (%s:%d)", sym.Kind, sym.Name, sym.File, sym.StartLine))
		}
	}
	if len(matches) == 0 {
		return textResult("No matches for: " + q)
	}
	return textResult(strings.Join(matches, "\n"))
}

func runSimpleGit(ctx context.Context, ws string, args ...string) (string, error) {
	runCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(runCtx, "git", args...)
	cmd.Dir = ws
	process.HideWindow(cmd)
	var out process.Buffer
	out.Limit = maxCommandOutputBytes
	cmd.Stdout = &out
	cmd.Stderr = &out
	err := process.Run(runCtx, cmd)
	return out.String(), err
}

func toolGitDiff(ctx context.Context, ws string, statOnly bool) toolCallResult {
	status, err := runSimpleGit(ctx, ws, "status", "--short")
	if err != nil && strings.TrimSpace(status) == "" {
		return errorResult("git status failed: " + err.Error())
	}
	diffArgs := []string{"diff"}
	if statOnly {
		diffArgs = append(diffArgs, "--stat")
	}
	diff, _ := runSimpleGit(ctx, ws, diffArgs...)
	var b strings.Builder
	b.WriteString("## git status\n")
	if strings.TrimSpace(status) == "" {
		b.WriteString("(clean)\n")
	} else {
		b.WriteString(status)
		if !strings.HasSuffix(status, "\n") {
			b.WriteByte('\n')
		}
	}
	b.WriteString("\n## git diff\n")
	if strings.TrimSpace(diff) == "" {
		b.WriteString("(no unstaged diff)\n")
	} else {
		b.WriteString(diff)
	}
	return textResult(b.String())
}

func toolWriteFile(ctx context.Context, target Target, ws string, agent config.AgentProfile, rawPath, content string) toolCallResult {
	rel, err := cleanRelativePath(rawPath)
	if err != nil {
		return errorResult(err.Error())
	}
	slash := filepath.ToSlash(rel)
	desc := fmt.Sprintf("Agent %s (%s) requests writing %d bytes to %s", agent.Name, agent.ID, len(content), slash)
	if err := requireApproval(ctx, target, agent, "MCP Write File", "write "+slash, slash, desc); err != nil {
		return errorResult(err.Error())
	}
	if err := surgeon.WriteInRoot(ws, rel, []byte(content), 0o644, false); err != nil {
		return errorResult("write failed: " + err.Error())
	}
	msg := fmt.Sprintf("Wrote %d bytes to %s", len(content), slash)
	if warn := quickSyntaxCheck(slash, content); warn != "" {
		msg += "\n\n" + warn
	}
	return textResult(msg)
}

func toolPatchFile(ctx context.Context, target Target, ws string, agent config.AgentProfile, rawPath, search, replace string) toolCallResult {
	rel, err := cleanRelativePath(rawPath)
	if err != nil {
		return errorResult(err.Error())
	}
	if search == "" {
		return errorResult("search text must not be empty")
	}
	raw, perm, err := surgeon.ReadInRoot(ws, rel)
	if err != nil {
		return errorResult("read failed: " + err.Error())
	}
	orig := string(raw)
	count := strings.Count(orig, search)
	if count == 0 {
		return errorResult("search snippet not found in " + filepath.ToSlash(rel))
	}
	if count > 1 {
		return errorResult(fmt.Sprintf("search snippet matched %d times in %s; provide more context so it matches uniquely", count, filepath.ToSlash(rel)))
	}
	slash := filepath.ToSlash(rel)
	desc := fmt.Sprintf("Agent %s (%s) requests patching %s", agent.Name, agent.ID, slash)
	if err := requireApproval(ctx, target, agent, "MCP Patch File", "patch "+slash, slash, desc); err != nil {
		return errorResult(err.Error())
	}
	updated := strings.Replace(orig, search, replace, 1)
	if perm == 0 {
		perm = 0o644
	}
	if err := surgeon.WriteInRoot(ws, rel, []byte(updated), perm, false); err != nil {
		return errorResult("patch write failed: " + err.Error())
	}
	msg := "Patched " + slash
	if warn := quickSyntaxCheck(slash, updated); warn != "" {
		msg += "\n\n" + warn
	}
	return textResult(msg)
}

func quickSyntaxCheck(slashPath, content string) string {
	ext := strings.ToLower(filepath.Ext(slashPath))
	switch ext {
	case ".go":
		fset := token.NewFileSet()
		if _, err := parser.ParseFile(fset, slashPath, content, 0); err != nil {
			return fmt.Sprintf("[Fast Syntax Check Warning] Go parse error in %s: %v", slashPath, err)
		}
	case ".json":
		if !json.Valid([]byte(content)) {
			return fmt.Sprintf("[Fast Syntax Check Warning] Invalid JSON syntax in %s — fix before continuing.", slashPath)
		}
	}
	return ""
}

func toolBatchReadFiles(ws string, rawArgs json.RawMessage) toolCallResult {
	var payload struct {
		Files []struct {
			Path      string `json:"path"`
			StartLine int    `json:"start_line"`
			EndLine   int    `json:"end_line"`
		} `json:"files"`
	}
	if err := json.Unmarshal(rawArgs, &payload); err != nil {
		return errorResult("invalid batch_read_files arguments: " + err.Error())
	}
	if len(payload.Files) == 0 {
		return errorResult("files array must not be empty")
	}
	const maxBatchFiles = 12
	reqs := payload.Files
	if len(reqs) > maxBatchFiles {
		reqs = reqs[:maxBatchFiles]
	}

	results := make([]string, len(reqs))
	var wg sync.WaitGroup
	for i, req := range reqs {
		wg.Add(1)
		go func(idx int, p string, startLine, endLine int) {
			defer wg.Done()
			res := toolReadFile(ws, p, startLine, endLine)
			body := ""
			if len(res.Content) > 0 {
				body = res.Content[0].Text
			}
			header := fmt.Sprintf("=== %s ===", filepath.ToSlash(strings.TrimSpace(p)))
			if res.IsError {
				results[idx] = fmt.Sprintf("%s\n[error] %s\n", header, body)
			} else {
				results[idx] = fmt.Sprintf("%s\n%s\n", header, body)
			}
		}(i, req.Path, req.StartLine, req.EndLine)
	}
	wg.Wait()

	out := strings.Join(results, "\n")
	if len(out) > maxReadOutputBytes {
		out = out[:maxReadOutputBytes] + "\n\n[batch output truncated at 128 KiB]"
	}
	return textResult(out)
}

func splitArgv(command string) ([]string, error) {
	var args []string
	var cur strings.Builder
	var quote rune
	inToken := false
	escaped := false

	for _, r := range command {
		if escaped {
			cur.WriteRune(r)
			escaped = false
			inToken = true
			continue
		}
		if r == '\\' && quote != '\'' {
			// Preserve backslashes in Windows paths unless escaping a quote.
			cur.WriteRune(r)
			inToken = true
			continue
		}
		if quote != 0 {
			if r == quote {
				quote = 0
			} else {
				cur.WriteRune(r)
			}
			inToken = true
			continue
		}
		if r == '"' || r == '\'' {
			quote = r
			inToken = true
			continue
		}
		if unicode.IsSpace(r) {
			if inToken {
				args = append(args, cur.String())
				cur.Reset()
				inToken = false
			}
			continue
		}
		cur.WriteRune(r)
		inToken = true
	}
	if quote != 0 {
		return nil, errors.New("unclosed quote in command")
	}
	if inToken {
		args = append(args, cur.String())
	}
	if len(args) == 0 {
		return nil, errors.New("command is empty")
	}
	return args, nil
}

var blockedMCPExecutables = map[string]bool{
	"sh": true, "bash": true, "zsh": true, "fish": true, "dash": true,
	"cmd": true, "powershell": true, "pwsh": true, "wsl": true,
	"rm": true, "rmdir": true, "del": true, "erase": true, "rd": true,
	"format": true, "diskpart": true, "shutdown": true, "reboot": true,
	"reg": true, "regedit": true, "schtasks": true, "sc": true,
	"net": true, "netsh": true, "takeown": true, "icacls": true, "cacls": true,
	"curl": true, "wget": true, "certutil": true, "bitsadmin": true,
	"ssh": true, "scp": true, "sftp": true, "nc": true, "ncat": true, "telnet": true,
	"invoke-webrequest": true, "iwr": true,
}

func validateMCPCommand(argv []string) error {
	if len(argv) == 0 {
		return errors.New("command is empty")
	}
	// Treat \ as a separator on every OS, and drop a drive prefix ("C:sh") as filepath.Base does on Windows.
	name := strings.ReplaceAll(strings.TrimSpace(argv[0]), `\`, "/")
	if len(name) >= 2 && name[1] == ':' {
		name = name[2:]
	}
	base := strings.ToLower(path.Base(name))
	for _, ext := range []string{".exe", ".cmd", ".bat", ".com", ".ps1"} {
		base = strings.TrimSuffix(base, ext)
	}
	if blockedMCPExecutables[base] {
		return fmt.Errorf("command %q is blocked by APW MCP safety policy (shell/network/destructive binary)", argv[0])
	}
	switch {
	case base == "git":
		return validateGitMCPCommand(argv)
	case isPythonExecutable(base):
		return validatePythonMCPCommand(argv)
	case base == "node" || base == "nodejs":
		return validateNodeMCPCommand(argv)
	}
	return nil
}

// validateGitMCPCommand blocks inline git config flags before the subcommand
// and enforces subcommand/flag safety checks on the real subcommand.
func validateGitMCPCommand(argv []string) error {
	subIdx := -1
	for i := 1; i < len(argv); i++ {
		arg := strings.TrimSpace(argv[i])
		if !strings.HasPrefix(arg, "-") {
			subIdx = i
			break
		}
		if strings.HasPrefix(arg, "-c") {
			return fmt.Errorf("git -c (%q) is blocked via MCP run_command (inline config execution)", arg)
		}
		if arg == "--config-env" || strings.HasPrefix(arg, "--config-env=") {
			return fmt.Errorf("git --config-env (%q) is blocked via MCP run_command (inline config execution)", arg)
		}
		switch arg {
		case "-C", "--git-dir", "--work-tree", "--namespace", "--exec-path":
			i++
		}
	}
	if subIdx < 0 {
		return nil
	}
	sub := strings.ToLower(strings.TrimSpace(argv[subIdx]))
	switch sub {
	case "push", "remote", "config", "credential", "submodule":
		return fmt.Errorf("git %s is blocked via MCP run_command for repository safety", sub)
	case "reset", "clean":
		for _, flag := range argv[subIdx+1:] {
			lf := strings.ToLower(flag)
			if lf == "--hard" || strings.Contains(lf, "f") {
				return fmt.Errorf("destructive git %s %s is blocked via MCP run_command", sub, flag)
			}
		}
	}
	return nil
}

// isPythonExecutable reports whether base (lowercased, extension-stripped)
// refers to a Python interpreter or the Windows py launcher.
func isPythonExecutable(base string) bool {
	if base == "py" || base == "pyw" {
		return true
	}
	if !strings.HasPrefix(base, "python") {
		return false
	}
	rest := strings.TrimPrefix(base, "python")
	rest = strings.TrimSuffix(rest, "w")
	if rest == "" {
		return true
	}
	if rest[0] < '0' || rest[0] > '9' {
		return false
	}
	for i := 0; i < len(rest); i++ {
		c := rest[i]
		if (c < '0' || c > '9') && c != '.' {
			return false
		}
	}
	return true
}

// validatePythonMCPCommand blocks inline code execution (-c and short-option
// clusters containing c) among interpreter options before the script or module.
func validatePythonMCPCommand(argv []string) error {
	for i := 1; i < len(argv); i++ {
		arg := strings.TrimSpace(argv[i])
		if arg == "--" || !strings.HasPrefix(arg, "-") {
			break
		}
		if strings.HasPrefix(arg, "--") {
			if arg == "--check-hash-based-pycs" {
				i++
			}
			continue
		}
		stop := false
		for j := 1; j < len(arg); j++ {
			switch arg[j] {
			case 'c':
				return fmt.Errorf("python %s is blocked via MCP run_command (inline code execution)", arg)
			case 'm':
				stop = true
			case 'X', 'W':
				if j == len(arg)-1 {
					i++
				}
				j = len(arg) // Rest of arg is the option value.
			}
			if stop {
				break
			}
		}
		if stop {
			break
		}
	}
	return nil
}

// validateNodeMCPCommand blocks inline code execution (-e, -p, --eval, --print,
// and short-option clusters containing e or p) before the script path.
func validateNodeMCPCommand(argv []string) error {
	for i := 1; i < len(argv); i++ {
		arg := strings.TrimSpace(argv[i])
		if arg == "--" || !strings.HasPrefix(arg, "-") {
			break
		}
		if strings.HasPrefix(arg, "--") {
			if arg == "--eval" || strings.HasPrefix(arg, "--eval=") {
				return errors.New("node --eval is blocked via MCP run_command (inline code execution)")
			}
			if arg == "--print" || strings.HasPrefix(arg, "--print=") {
				return errors.New("node --print is blocked via MCP run_command (inline code execution)")
			}
			switch arg {
			case "--require", "--import", "--loader", "--experimental-loader":
				i++
			}
			continue
		}
		if strings.ContainsAny(arg[1:], "ep") {
			return fmt.Errorf("node %s is blocked via MCP run_command (inline code execution)", arg)
		}
		if arg == "-r" {
			i++
		}
	}
	return nil
}

type outputCallbackKey struct{}

func withOutputCallback(ctx context.Context, fn func(string)) context.Context {
	if fn == nil {
		return ctx
	}
	return context.WithValue(ctx, outputCallbackKey{}, fn)
}

func outputCallbackFromContext(ctx context.Context) func(string) {
	if ctx == nil {
		return nil
	}
	fn, _ := ctx.Value(outputCallbackKey{}).(func(string))
	return fn
}

type callbackWriter struct {
	mu sync.Mutex
	fn func(string)
}

func (w *callbackWriter) Write(p []byte) (int, error) {
	if len(p) > 0 && w.fn != nil {
		chunk := string(p)
		w.mu.Lock()
		w.fn(chunk)
		w.mu.Unlock()
	}
	return len(p), nil
}

func toolRunCommand(ctx context.Context, target Target, ws string, agent config.AgentProfile, command string, timeoutSec int) toolCallResult {
	if !target.RunCommandEnabled {
		return errorResult(errRunCommandDisabled)
	}
	argv, err := splitArgv(strings.TrimSpace(command))
	if err != nil {
		return errorResult(err.Error())
	}
	if err := validateMCPCommand(argv); err != nil {
		return errorResult(err.Error())
	}
	desc := fmt.Sprintf("Agent %s (%s) requests running command in %s", agent.Name, agent.ID, ws)
	if err := requireApproval(ctx, target, agent, "MCP Run Command", command, ws, desc); err != nil {
		return errorResult(err.Error())
	}
	timeout := time.Duration(timeoutSec) * time.Second
	if timeout <= 0 {
		timeout = defaultCmdTimeout
	}
	if timeout > maxCmdTimeout {
		timeout = maxCmdTimeout
	}
	runCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(runCtx, argv[0], argv[1:]...)
	cmd.Dir = ws
	process.HideWindow(cmd)
	var buf process.Buffer
	buf.Limit = maxCommandOutputBytes
	var outWriter io.Writer = &buf
	if cb := outputCallbackFromContext(ctx); cb != nil {
		outWriter = io.MultiWriter(&buf, &callbackWriter{fn: cb})
	}
	cmd.Stdout = outWriter
	cmd.Stderr = outWriter
	runErr := process.Run(runCtx, cmd)
	output := buf.String()
	if runErr != nil {
		return errorResult(fmt.Sprintf("command failed (%v):\n%s", runErr, output))
	}
	if strings.TrimSpace(output) == "" {
		output = "(exit 0, no output)"
	}
	return textResult(output)
}

func toolAskAgent(ctx context.Context, target Target, ws string, cfg *config.Config, agent config.AgentProfile, instruction, modeStr string, asyncMode bool) toolCallResult {
	inst := strings.TrimSpace(instruction)
	if inst == "" {
		return errorResult("instruction is required")
	}
	if strings.TrimSpace(agent.SystemPrompt) != "" {
		inst = fmt.Sprintf("[Acting as %s — %s]\n%s\n\nTask:\n%s", agent.Name, agent.Role, agent.SystemPrompt, inst)
	}
	backend := target.Backend
	if backend == nil {
		if strings.TrimSpace(target.ConfigPath) == "" {
			return errorResult("APW daemon backend is not connected")
		}
		var err error
		backend, err = daemon.Connect(ctx, target.ConfigPath)
		if err != nil {
			return errorResult("could not connect to APW daemon: " + err.Error())
		}
	}

	rawMode := strings.ToLower(strings.TrimSpace(modeStr))
	if rawMode == "" {
		rawMode = string(core.ModePreview)
	}
	if rawMode == "plan" {
		plan, err := backend.Plan(ctx, "mcp:"+agent.ID, inst)
		if err != nil {
			return errorResult("plan failed: " + err.Error())
		}
		data, _ := json.MarshalIndent(plan, "", "  ")
		return textResult(string(data))
	}
	mode := core.TaskMode(rawMode)
	switch mode {
	case core.ModePreview, core.ModeReview, core.ModeUnverified:
	case core.ModeExecute:
		if cfg == nil || !cfg.Policy.Trusted {
			if err := requireApproval(ctx, target, agent, "MCP Execute Task", inst, ws, "Allow APW Agent to execute and verify task in isolated worktree"); err != nil {
				return errorResult(err.Error())
			}
		}
	default:
		return errorResult("mode must be plan, preview, review, or execute")
	}

	job, err := backend.Submit(ctx, "mcp:"+agent.ID, app.Request{
		RequestID:   "mcp-" + app.NewID(),
		Instruction: inst,
		Mode:        mode,
	})
	if err != nil {
		return errorResult("submit failed: " + err.Error())
	}

	if asyncMode {
		out, _ := json.MarshalIndent(map[string]any{
			"task_id":  job.ID,
			"agent_id": agent.ID,
			"status":   job.Status,
			"async":    true,
			"message":  "Task submitted to APW daemon. Call get_task_status with this task_id to monitor progress without hitting HTTP timeout.",
		}, "", "  ")
		return textResult(string(out))
	}

	deadline := time.NewTimer(maxTaskWait)
	defer deadline.Stop()
	ticker := time.NewTicker(800 * time.Millisecond)
	defer ticker.Stop()

	for !isTerminalStatus(job.Status) {
		select {
		case <-ctx.Done():
			return errorResult("task wait cancelled: " + ctx.Err().Error())
		case <-deadline.C:
			return errorResult(fmt.Sprintf("task %s still running (status: %s)", job.ID, job.Status))
		case <-ticker.C:
			updated, getErr := backend.Get(ctx, job.ID, "mcp:"+agent.ID)
			if getErr == nil && updated != nil {
				job = updated
			}
		}
	}

	var reportObj any
	if len(job.Report) > 0 {
		_ = json.Unmarshal(job.Report, &reportObj)
	}
	out, _ := json.MarshalIndent(map[string]any{
		"task_id": job.ID,
		"status":  job.Status,
		"error":   job.Error,
		"report":  reportObj,
	}, "", "  ")
	if job.Status == core.StatusFailed || job.Status == core.StatusCancelled || job.Status == core.StatusProviderUnavailable || job.Status == core.StatusInterrupted {
		return errorResult(string(out))
	}
	return textResult(string(out))
}

func toolGetTaskStatus(ctx context.Context, target Target, agent config.AgentProfile, taskID string) toolCallResult {
	id := strings.TrimSpace(taskID)
	if id == "" {
		return errorResult("task_id is required")
	}
	backend := target.Backend
	if backend == nil {
		if strings.TrimSpace(target.ConfigPath) == "" {
			return errorResult("APW daemon backend is not connected")
		}
		var err error
		backend, err = daemon.Connect(ctx, target.ConfigPath)
		if err != nil {
			return errorResult("could not connect to APW daemon: " + err.Error())
		}
	}
	job, err := backend.Get(ctx, id, "mcp:"+agent.ID)
	if err != nil {
		return errorResult("failed to get task status: " + err.Error())
	}
	var reportObj any
	if len(job.Report) > 0 {
		_ = json.Unmarshal(job.Report, &reportObj)
	}
	out, _ := json.MarshalIndent(map[string]any{
		"task_id":  job.ID,
		"status":   job.Status,
		"terminal": isTerminalStatus(job.Status),
		"error":    job.Error,
		"report":   reportObj,
	}, "", "  ")
	return textResult(string(out))
}

func isTerminalStatus(status core.TaskStatus) bool {
	switch status {
	case core.StatusReady, core.StatusPreview, core.StatusSucceeded, core.StatusFailed, core.StatusCancelled, core.StatusProviderUnavailable, core.StatusInterrupted:
		return true
	default:
		return false
	}
}

func trimFinishSummary(s string, maxRunes int) string {
	trimmed := strings.TrimSpace(s)
	runes := []rune(trimmed)
	if len(runes) <= maxRunes {
		return trimmed
	}
	const suffix = "\n... (truncated)"
	suffixLen := len([]rune(suffix))
	if maxRunes <= suffixLen {
		return string(runes[:maxRunes])
	}
	cut := maxRunes - suffixLen
	return strings.TrimRight(string(runes[:cut]), " \t\r\n") + suffix
}

func firstLineShort(s string, maxRunes int) string {
	trimmed := strings.TrimSpace(s)
	if trimmed == "" {
		return ""
	}
	if idx := strings.IndexAny(trimmed, "\r\n"); idx >= 0 {
		trimmed = strings.TrimSpace(trimmed[:idx])
	}
	runes := []rune(trimmed)
	if len(runes) <= maxRunes {
		return trimmed
	}
	return strings.TrimRight(string(runes[:maxRunes]), " \t") + "..."
}

func parseFinishTurnArgs(rawArgs json.RawMessage) (summary string, files []string, status string, err error) {
	var payload struct {
		Summary      string   `json:"summary"`
		FilesChanged []string `json:"files_changed"`
		Status       string   `json:"status"`
	}
	if len(bytes.TrimSpace(rawArgs)) > 0 {
		if err := json.Unmarshal(rawArgs, &payload); err != nil {
			return "", nil, "", fmt.Errorf("invalid arguments JSON: %w", err)
		}
	}
	summary = trimFinishSummary(payload.Summary, maxFinishSummaryChars)
	if summary == "" {
		return "", nil, "", errors.New("summary is required")
	}
	st := strings.ToLower(strings.TrimSpace(payload.Status))
	switch st {
	case "", "done":
		status = "done"
	case "partial", "failed":
		status = st
	default:
		return "", nil, "", errors.New("status must be done, partial, or failed")
	}
	seen := make(map[string]bool, len(payload.FilesChanged))
	for _, f := range payload.FilesChanged {
		clean := filepath.ToSlash(strings.TrimSpace(f))
		if clean != "" && !seen[clean] {
			seen[clean] = true
			files = append(files, clean)
		}
	}
	return summary, files, status, nil
}

func toolFinishTurn(rawArgs json.RawMessage) toolCallResult {
	if _, _, _, err := parseFinishTurnArgs(rawArgs); err != nil {
		return errorResult(err.Error())
	}
	return textResult("Recorded. You can now give your final answer to the user.")
}
