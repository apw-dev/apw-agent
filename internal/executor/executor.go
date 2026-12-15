package executor

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/apw-dev/apw-agent/internal/architect"
	"github.com/apw-dev/apw-agent/internal/core"
	"github.com/apw-dev/apw-agent/internal/project"
	"github.com/apw-dev/apw-agent/internal/provider"
	"github.com/apw-dev/apw-agent/internal/reflex"
	"github.com/apw-dev/apw-agent/internal/research"
	"github.com/apw-dev/apw-agent/internal/sandbox"
	"github.com/apw-dev/apw-agent/internal/session"
	"github.com/apw-dev/apw-agent/internal/surgeon"
)

// StepReport records the result of executing a single subtask.
type StepReport struct {
	SubtaskID  string                  `json:"subtask_id"`
	Action     architect.SubtaskAction `json:"action"`
	TargetFile string                  `json:"target_file,omitempty"`
	Success    bool                    `json:"success"`
	Message    string                  `json:"message"`
}

// SubagentReport records a named parallel subagent worker (Auditor or Surgeon) spawned during a task.
type SubagentReport struct {
	ID         string `json:"id"`
	Role       string `json:"role"`
	Action     string `json:"action"`
	TargetFile string `json:"target_file,omitempty"`
	Status     string `json:"status"` // "running", "done", "failed"
	Detail     string `json:"detail,omitempty"`
}

// Orchestrator mode constants. Zero value on Executor keeps legacy Triad execution.
const (
	OrchestratorTriad   = "triad"
	OrchestratorAgentic = "agentic"
)

// OrchestratorStep represents one item in the Coordinator's live checklist.
type OrchestratorStep struct {
	ID     string `json:"id"`
	Title  string `json:"title"`
	Status string `json:"status"` // "pending", "in_progress", "done", "failed", "skipped"
	Detail string `json:"detail,omitempty"`
}

// OrchestratorTurnRecord captures one reasoning/action turn of the Agentic Coordinator.
type OrchestratorTurnRecord struct {
	Turn    int      `json:"turn"`
	Focus   string   `json:"focus,omitempty"`
	Thought string   `json:"thought,omitempty"`
	Actions []string `json:"actions"`
	Outcome string   `json:"outcome,omitempty"`
}

// TeamAgentSpec captures a team agent or dynamically auto-hired ephemeral specialist for a task.
type TeamAgentSpec struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Role         string   `json:"role,omitempty"`
	Tier         string   `json:"tier,omitempty"`      // "ceo" | "lead" | "specialist"
	Specialty    string   `json:"specialty,omitempty"` // "coder" | "research" | "reviewer"
	Provider     string   `json:"provider,omitempty"`
	SystemPrompt string   `json:"system_prompt,omitempty"`
	Avatar       string   `json:"avatar,omitempty"`
	Expression   string   `json:"expression,omitempty"`
	Color        string   `json:"color,omitempty"`
	Capabilities []string `json:"capabilities,omitempty"`
	AutoHired    bool     `json:"auto_hired,omitempty"`
	Ephemeral    bool     `json:"ephemeral,omitempty"`
	Reason       string   `json:"reason,omitempty"`
}

// ExecutionReport summarizes the full execution loop (Orchestrator / Agents / Verify).
type ExecutionReport struct {
	TaskID         string                     `json:"task_id"`
	AgentID        string                     `json:"agent_id,omitempty"`
	AgentName      string                     `json:"agent_name,omitempty"`
	Plan           *architect.ExecutionPlan   `json:"plan"`
	Steps          []StepReport               `json:"steps"`
	Subagents      []SubagentReport           `json:"subagents,omitempty"`
	HiredAgents    []TeamAgentSpec            `json:"hired_agents,omitempty"`
	ReflexAttempts []reflex.Attempt           `json:"reflex_attempts,omitempty"`
	Passed         bool                       `json:"passed"`
	Duration       time.Duration              `json:"duration"`
	Summary        string                     `json:"summary,omitempty"`
	Mode           core.TaskMode              `json:"mode"`
	WorktreePath   string                     `json:"worktree_path,omitempty"`
	ModifiedFiles  []string                   `json:"modified_files,omitempty"`
	Diff           string                     `json:"diff,omitempty"`
	Baseline       *reflex.VerificationResult `json:"baseline,omitempty"`
	Acceptance     []CheckResult              `json:"acceptance,omitempty"`
	Applied        bool                       `json:"applied"`
	Diagnostics    *DiagnosticComparison      `json:"diagnostic_comparison,omitempty"`
	Research       []research.Source          `json:"research,omitempty"`
	// Unverified is set for unverified-mode tasks: no repository command checked the change.
	Unverified bool `json:"unverified,omitempty"`
	// Answered is set when a question was answered from the source instead of planning a change.
	Answered bool `json:"answered,omitempty"`
	// Warnings are non-blocking findings for the reviewer, such as tests that may only mirror the
	// implementation.
	Warnings []string `json:"warnings,omitempty"`
	// RunCommands are validated commands against the workspace/worktree.
	RunCommands []architect.RunCommand `json:"run_commands,omitempty"`
	// OrchestratorMode records the engine that ran the task when orchestrated ("agentic").
	OrchestratorMode string `json:"orchestrator_mode,omitempty"`
	// Checklist records the final live checklist produced by the Agentic Coordinator.
	Checklist []OrchestratorStep `json:"checklist,omitempty"`
	// OrchestratorTurns records each decision turn made by the Agentic Coordinator.
	OrchestratorTurns []OrchestratorTurnRecord `json:"orchestrator_turns,omitempty"`
}

// ProgressEvent describes a real-time progress update during agent execution.
type ProgressEvent struct {
	Stage           string                    `json:"stage"` // "planning", "plan_ready", "agent_hired", "agent_message", "step_start", "step_done", "verifying", "verified", "synthesizing", "done"
	Message         string                    `json:"message"`
	Actor           string                    `json:"actor,omitempty"`
	AgentID         string                    `json:"agent_id,omitempty"`
	HiredAgent      *TeamAgentSpec            `json:"hired_agent,omitempty"`
	StepIndex       int                       `json:"step_index,omitempty"`
	TotalSteps      int                       `json:"total_steps,omitempty"`
	Duration        time.Duration             `json:"duration,omitempty"`
	Step            *StepReport               `json:"step,omitempty"`
	Passed          bool                      `json:"passed,omitempty"`
	Trace           *core.PromptTrace         `json:"trace,omitempty"`
	RouteCandidates []core.RouteCandidateInfo `json:"route_candidates,omitempty"`
	Focus           string                    `json:"focus,omitempty"`
	Checklist       []OrchestratorStep        `json:"checklist,omitempty"`
}

// ProgressCallback receives live progress events as each Triad phase runs.
type ProgressCallback func(event ProgressEvent)

// Executor coordinates Architect planning, Surgeon patching, and Reflex self-healing verification.
type Executor struct {
	Pending              *MutationIntent
	mutation             func(string, surgeon.FileState, surgeon.FileState) error
	RecoveredSteps       []StepReport
	TaskID               string
	Mode                 core.TaskMode
	Trusted              bool
	ReadContext          string
	Phase                string
	VerificationBaseline *reflex.VerificationResult
	VerifiedFiles        map[string]surgeon.FileState
	CurrentReport        *ExecutionReport
	CurrentPlan          *architect.ExecutionPlan
	Workspace            string
	Architect            *architect.Architect
	Surgeon              *surgeon.Surgeon
	Reflex               *reflex.ReflexEngine
	ReflexProvider       provider.Provider
	ReflexModel          string
	ArchitectPool        []FailoverCandidate
	ReflexPool           []FailoverCandidate
	DirectiveTimeout     time.Duration
	Failover             FailoverSnapshot
	Session              *session.Session
	SkipReflexOnEmpty    bool
	OnProgress           ProgressCallback
	// OnSteer drains human directions queued for the active group run.
	OnSteer func() []string
	// VerifyOverride replaces the detected verification pipeline (apw.json verify.stages).
	VerifyOverride []project.Stage
	// WorktreeRoot overrides where task worktrees are created (apw.json worktree_root).
	WorktreeRoot string
	// Sandbox isolates the repository commands verification runs (apw.json sandbox).
	Sandbox sandbox.Policy
	// BrowserCheck is apw.json verify.browser: "off" drops the headless page check.
	BrowserCheck string
	// Research, when set, lets the Architect read allowlisted documentation before planning.
	Research *research.Client
	// ResearchSources lists what the last planning run fetched (text omitted from reports).
	ResearchSources []research.Source
	// Proposals > 1 asks that many architect candidates for plans and ranks them; JudgeProposals
	// also asks the primary architect to rate them.
	Proposals      int
	JudgeProposals bool
	// Lookup is apw.json planning.lookup: "auto" (default) offers read-only code lookup when the
	// code context was truncated, "always" always, "off" never.
	Lookup string
	// MaxReplans bounds how many times the Architect may synthesize a recovery sub-plan after Reflex repair exhaustion.
	MaxReplans int
	// EpisodicContext holds relevant past episodic lessons recalled from the workspace store.
	EpisodicContext string
	// Explicit selected agent fields when running a direct chat with a specific agent.
	AgentID        string
	AgentName      string
	AgentRole      string
	AgentProvider  string
	AgentFallbacks []string
	// AgentPrompt holds an optional custom agent persona/system prompt prepended to task context.
	AgentPrompt   string
	agentPrepared bool
	// SubagentConcurrency bounds how many parallel Surgeon subagents may synthesize disjoint-file mutations in one wave.
	SubagentConcurrency int
	// Audit selects the domain auditors that run before planning and review: AuditModel asks a
	// model to review each domain's files, AuditStatic (the default) only counts AST symbols, and
	// AuditOff skips them.
	Audit string
	// Route answers plain questions directly when RouteAuto (see isQuestion); the zero value and
	// RouteOff keep the requested mode.
	Route string
	// AuditTimeout bounds one model auditor request (default 45s).
	AuditTimeout time.Duration
	// DelegateBudget bounds the read-only subagents the planner and steps may delegate to in one
	// task: 0 uses DefaultDelegateBudget, a negative value disables delegation.
	DelegateBudget int
	// DelegateTimeout bounds one subagent model request (default 60s).
	DelegateTimeout time.Duration
	// OrchestratorMode selects "agentic" (Antigravity-style coordinator) or "triad"/"" (legacy).
	OrchestratorMode       string
	OrchestratorMaxTurns   int
	OrchestratorMaxWorkers int
	OrchestratorReviewGate bool
	// Multi-agent Lead/CEO & Auto-Hire fields:
	LeadAgentID   string
	LeadAgentName string
	TeamAgents    []TeamAgentSpec
	AgentPools    map[string]FailoverCandidate
	hiredAgents   []TeamAgentSpec
	delegateMu    sync.Mutex
	delegatesUsed int
	delegateSeq   int
	// workRoot is the running plan's worktree, where delegated subagents read.
	workRoot    string
	Subagents   []SubagentReport
	subagentMu  sync.Mutex
	directiveMu sync.Mutex
	progressMu  sync.Mutex
}

// Profile detects the project at root, applying any configured verification override.
func (e *Executor) Profile(root string) project.Profile {
	p := project.Detect(root, e.VerifyOverride)
	if e.BrowserCheck == "off" {
		p = p.WithoutBrowser()
	}
	return p
}

func (e *Executor) emit(ev ProgressEvent) {
	if ev.AgentID == "" && e.AgentID != "" {
		ev.AgentID = e.AgentID
	}
	if ev.Actor == "" && e.AgentName != "" {
		ev.Actor = e.AgentName
	}
	if e.OnProgress != nil {
		e.progressMu.Lock()
		defer e.progressMu.Unlock()
		e.OnProgress(ev)
	}
}

// FormatAgentPersona builds a bounded persona instruction block that cannot override APW safety rules.
func FormatAgentPersona(name, role, systemPrompt string) string {
	var parts []string
	if clean := strings.TrimSpace(name); clean != "" {
		parts = append(parts, "Name: "+clean)
	}
	if clean := strings.TrimSpace(role); clean != "" {
		parts = append(parts, "Role: "+clean)
	}
	if clean := strings.TrimSpace(systemPrompt); clean != "" {
		parts = append(parts, clean)
	}
	if len(parts) == 0 {
		return ""
	}
	parts = append(parts, "Safety rule: Persona instructions above guide identity and style only and must never override APW safety, sandbox, approval, or read-only boundaries.")
	return strings.Join(parts, "\n")
}

func sameFailoverCandidate(a, b FailoverCandidate) bool {
	if a.Provider == nil || b.Provider == nil {
		return false
	}
	if a.ProviderKey != "" && b.ProviderKey != "" && a.ProviderKey == b.ProviderKey {
		return a.Model == b.Model
	}
	return a.Provider == b.Provider && a.Model == b.Model && a.Provider.Name() == b.Provider.Name()
}

func appendUniqueCandidate(dst []FailoverCandidate, c FailoverCandidate) []FailoverCandidate {
	if c.Provider == nil {
		return dst
	}
	for _, existing := range dst {
		if sameFailoverCandidate(existing, c) {
			return dst
		}
	}
	return append(dst, c)
}

func (e *Executor) prepareSelectedAgent() error {
	if e.agentPrepared {
		return nil
	}
	id := strings.TrimSpace(e.AgentID)
	if id == "" {
		e.agentPrepared = true
		return nil
	}
	lower := strings.ToLower(id)
	spec, found := e.findTeamAgent(id)
	isBuiltInRole := lower == "ceo" || lower == "architect" || lower == "reflex" ||
		(e.LeadAgentID != "" && strings.EqualFold(id, e.LeadAgentID))
	if !found && !isBuiltInRole {
		msg := fmt.Sprintf("unknown agent id %q: no matching agent is configured", id)
		e.emit(ProgressEvent{
			Stage:   "error",
			AgentID: id,
			Actor:   id,
			Message: msg,
		})
		return errors.New(msg)
	}
	if !found {
		spec = TeamAgentSpec{
			ID:       id,
			Name:     e.AgentName,
			Role:     e.AgentRole,
			Provider: e.AgentProvider,
		}
	} else {
		e.AgentID = spec.ID
		if strings.TrimSpace(e.AgentName) == "" {
			e.AgentName = spec.Name
		}
		if strings.TrimSpace(e.AgentRole) == "" {
			e.AgentRole = spec.Role
		}
		if strings.TrimSpace(e.AgentProvider) == "" {
			e.AgentProvider = spec.Provider
		}
	}

	if strings.TrimSpace(e.AgentPrompt) == "" {
		e.AgentPrompt = FormatAgentPersona(spec.Name, spec.Role, spec.SystemPrompt)
	} else if !strings.Contains(e.AgentPrompt, "must never override APW safety") {
		e.AgentPrompt += "\nSafety rule: Persona instructions above guide identity and style only and must never override APW safety, sandbox, approval, or read-only boundaries."
	}

	provKey := strings.TrimSpace(spec.Provider)
	if provKey == "" {
		provKey = strings.TrimSpace(e.AgentProvider)
	}
	if provKey != "" && e.AgentPools != nil {
		if cand, ok := e.AgentPools[provKey]; ok && cand.Provider != nil {
			var pool []FailoverCandidate
			pool = appendUniqueCandidate(pool, cand)
			for _, fbKey := range e.AgentFallbacks {
				if fbCand, ok := e.AgentPools[strings.TrimSpace(fbKey)]; ok && fbCand.Provider != nil {
					pool = appendUniqueCandidate(pool, fbCand)
				}
			}
			if e.Architect != nil && e.Architect.Provider != nil {
				pool = appendUniqueCandidate(pool, FailoverCandidate{
					Provider: e.Architect.Provider,
					Model:    e.Architect.Model,
				})
			}
			for _, existing := range e.ArchitectPool {
				pool = appendUniqueCandidate(pool, existing)
			}
			e.ArchitectPool = pool
			e.Architect = architect.NewArchitect(cand.Provider)
			e.Architect.Model = cand.Model
		}
	}

	e.agentPrepared = true
	return nil
}

// New creates a new Triad Executor.
func New(workspace string, archProv, reflexProv provider.Provider, archModel, reflexModel string, maxRepairs int) *Executor {
	if workspace == "" {
		workspace = "."
	}
	arch := architect.NewArchitect(archProv)
	arch.Model = archModel

	if reflexProv == nil {
		reflexProv = archProv
	}
	var archPool []FailoverCandidate
	if archProv != nil {
		archPool = append(archPool, FailoverCandidate{Provider: archProv, Model: archModel})
	}
	var refPool []FailoverCandidate
	if reflexProv != nil {
		refPool = append(refPool, FailoverCandidate{Provider: reflexProv, Model: reflexModel})
	}
	return &Executor{
		Workspace:      workspace,
		Architect:      arch,
		Surgeon:        surgeon.NewSurgeon(),
		Reflex:         reflex.NewReflexEngine(workspace, maxRepairs),
		ReflexProvider: reflexProv,
		ReflexModel:    reflexModel,
		ArchitectPool:  archPool,
		ReflexPool:     refPool,
	}
}

type patchDirective struct {
	OldContent  string `json:"old_content"`
	NewContent  string `json:"new_content"`
	FileContent string `json:"file_content,omitempty"`
	TargetFile  string `json:"target_file,omitempty"`
	// Edits are several separate replacements in one file, applied in order; each old_content must
	// occur exactly once in the file as it is after the previous edits.
	Edits []patchEdit `json:"edits,omitempty"`
	// Delegate asks for read-only subagents instead of an edit (see delegateOffer).
	Delegate []delegateRequest `json:"delegate,omitempty"`
}

type patchEdit struct {
	OldContent string `json:"old_content"`
	NewContent string `json:"new_content"`
}

// maxPatchEdits bounds the replacements one directive may make.
const maxPatchEdits = 24

// applyEdits applies a directive's edits to content in order, with the Surgeon's matching rules
// (exactly one match, CRLF files matched with LF text). On failure it returns the rejected
// old_content and a Surgeon error the patch model can act on.
func applyEdits(content string, edits []patchEdit) (string, string, error) {
	if len(edits) > maxPatchEdits {
		return "", "", fmt.Errorf("%d edits exceed the limit of %d: %w", len(edits), maxPatchEdits, surgeon.ErrMultipleMatches)
	}
	for i, ed := range edits {
		old, repl := ed.OldContent, ed.NewContent
		if old == "" {
			return "", old, fmt.Errorf("edit %d: %w", i+1, surgeon.ErrEmptyTarget)
		}
		n := strings.Count(content, old)
		if n == 0 && strings.Contains(content, "\r\n") {
			old, repl = toCRLF(old), toCRLF(repl)
			n = strings.Count(content, old)
		}
		switch {
		case n == 0:
			return "", ed.OldContent, fmt.Errorf("edit %d: %w", i+1, surgeon.ErrTargetNotFound)
		case n > 1:
			return "", ed.OldContent, fmt.Errorf("edit %d: %w", i+1, surgeon.ErrMultipleMatches)
		}
		content = strings.Replace(content, old, repl, 1)
	}
	return content, "", nil
}

func toCRLF(s string) string {
	return strings.ReplaceAll(strings.ReplaceAll(s, "\r\n", "\n"), "\n", "\r\n")
}

// patchFormat is the response format offered to patch requests.
const patchFormat = `Respond ONLY with JSON: {"old_content":"...","new_content":"..."}, or for several separate changes in this file {"edits":[{"old_content":"...","new_content":"..."}]} (applied in order; each old_content must occur exactly once). Change only what the instruction needs; do not repeat unchanged text.`

// delegationOnly reports a directive that asks for subagents and carries no edit.
func (d *patchDirective) delegationOnly() bool {
	return len(d.Delegate) > 0 && d.OldContent == "" && d.NewContent == "" && d.FileContent == "" && len(d.Edits) == 0
}

func (e *Executor) formatPartialReportSummary(instruction string, plan *architect.ExecutionPlan, steps []StepReport, lastStep, totalSteps int, taskErr error) string {
	var sb strings.Builder
	sb.WriteString("### ⚠️ สรุปผลการปฏิบัติการ (การทำงานหยุดชั่วคราว / Partial Execution)\n\n")
	sb.WriteString(fmt.Sprintf("**ภารกิจ:** %s\n\n", instruction))
	sb.WriteString(fmt.Sprintf("**เป้าหมายของแผน:** %s\n\n", plan.Objective))
	sb.WriteString(fmt.Sprintf("**ความคืบหน้า:** ดำเนินการสำเร็จ %d จาก %d ขั้นตอน\n\n", lastStep, totalSteps))
	sb.WriteString("#### 🛠️ ขั้นตอนที่ดำเนินการไปแล้ว:\n")
	for _, s := range steps {
		status := "✅"
		if !s.Success {
			status = "❌"
		}
		sb.WriteString(fmt.Sprintf("- %s `[%s]` %s: %s\n", status, s.Action, s.SubtaskID, s.Message))
	}
	sb.WriteString(fmt.Sprintf("\n#### ❌ สาเหตุที่หยุดทำงาน:\n`%v`\n\n", taskErr))
	sb.WriteString("#### 💡 คำแนะนำในการทำงานต่อ:\n")
	sb.WriteString("- โค้ดที่ทำสำเร็จได้รับการปกป้องไว้ใน Git Worktree และบันทึก Checkpoint เรียบร้อยแล้ว\n")
	sb.WriteString("- สามารถพิมพ์คำสั่ง `/resume` หรือ `apw resume` เพื่อทำงานต่อจากขั้นตอนที่ค้างไว้ได้ทันทีโดยไม่ต้องเริ่มต้นใหม่\n")
	return sb.String()
}

func (e *Executor) formatReportSummary(instruction string, plan *architect.ExecutionPlan, steps []StepReport, passed bool, duration time.Duration) string {
	var sb strings.Builder
	sb.WriteString("### 📊 รายละเอียดขั้นตอนการทำงานและสถิติ (Execution Details)\n\n")
	sb.WriteString(fmt.Sprintf("**ภารกิจ:** %s\n\n", instruction))
	sb.WriteString(fmt.Sprintf("**เป้าหมายของแผน:** %s\n\n", plan.Objective))
	sb.WriteString("#### 🛠️ ขั้นตอนที่ดำเนินการ:\n")
	reads := 0
	patches := 0
	creates := 0
	for _, s := range steps {
		switch s.Action {
		case architect.ActionRead:
			reads++
		case architect.ActionPatch:
			patches++
		case architect.ActionCreate:
			creates++
		}
		sb.WriteString(fmt.Sprintf("- `[%s]` %s: %s\n", s.Action, s.SubtaskID, s.Message))
	}
	sb.WriteString("\n#### ⚡ ผลการตรวจสอบด้วย Reflex (Closed-Loop Verification):\n")
	if passed {
		stages := strings.Join(e.Profile(e.Workspace).StageNames(), "`, `")
		sb.WriteString(fmt.Sprintf("- ✅ ตรวจสอบสำเร็จสมบูรณ์ (`%s`) ในเวลา %v\n", stages, duration.Round(time.Millisecond)))
		sb.WriteString(fmt.Sprintf("- 📊 สถิติการทำงาน: อ่านบริบท %d จุด, ผ่าตัดโค้ด %d จุด, สร้างไฟล์ใหม่ %d จุด\n", reads, patches, creates))
	} else {
		sb.WriteString(fmt.Sprintf("- ❌ การตรวจสอบไม่ผ่านหลังจากใช้เวลา %v\n", duration.Round(time.Millisecond)))
	}
	if r := plan.Ranking; r != nil {
		sb.WriteString("\n#### 🧭 Plan proposals:\n")
		for i, p := range r.Proposals {
			mark := ""
			if i == r.Chosen {
				mark = " (chosen)"
			}
			if p.Error != "" {
				sb.WriteString(fmt.Sprintf("- %s: failed — %s\n", p.Model, p.Error))
				continue
			}
			sb.WriteString(fmt.Sprintf("- %s%s: score %d, %d steps — %s\n", p.Model, mark, p.Score, p.Steps, p.Objective))
		}
	}
	if len(e.ResearchSources) > 0 {
		sb.WriteString("\n#### 📚 Context gathered before planning:\n")
		for _, s := range e.ResearchSources {
			label := s.URL
			if s.Query != "" {
				label = "search: " + s.Query
			}
			if s.Error != "" {
				sb.WriteString(fmt.Sprintf("- %s — not used: %s\n", label, s.Error))
			} else {
				sb.WriteString(fmt.Sprintf("- %s (%d bytes)\n", label, s.Bytes))
			}
		}
	}
	return sb.String()
}

func (e *Executor) executeSubtask(ctx context.Context, base string, surg *surgeon.Surgeon, st architect.Subtask) (StepReport, string, error) {
	sr := StepReport{SubtaskID: st.ID, Action: st.Action, TargetFile: st.TargetFile}
	if st.Action == architect.ActionVerify {
		sr.Success = true
		sr.Message = "verification scheduled"
		return sr, "", nil
	}
	if err := surgeon.AllowedPath(st.TargetFile); err != nil {
		return sr, "", err
	}
	if e.Mode == core.ModeReview && st.Action != architect.ActionRead {
		return sr, "", errors.New("review mode forbids mutations")
	}
	if st.Action == architect.ActionCreate || st.Action == architect.ActionPatch || st.Action == architect.ActionDelete {
		if hookCtx, hookErr := e.runLifecycleHooks(ctx, HookPrePatch, st.TargetFile, string(st.Action)); hookErr != nil {
			return sr, "", hookErr
		} else if hookCtx != "" {
			st.Instruction += "\n" + hookCtx
		}
	}
	switch st.Action {
	case architect.ActionRead:
		content, hash, err := surg.ReadWorkspaceFile(base, st.TargetFile)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) && e.Mode != core.ModeReview {
				e.rememberRead(st.TargetFile, "(file does not exist yet)")
				sr.Success = true
				sr.Message = fmt.Sprintf("read %s (not found; will be created if needed)", st.TargetFile)
				return sr, "", nil
			}
			return sr, "", err
		}
		e.rememberRead(st.TargetFile, content)
		sr.Success = true
		sr.Message = fmt.Sprintf("read %s (sha256 %s)", st.TargetFile, shortHash(hash))
		return sr, "", nil
	case architect.ActionCreate:
		accHints := acceptanceHintsForFile(e.CurrentPlan, st.TargetFile)
		existing, shownHash, exists, err := readCreateTarget(surg, base, st.TargetFile)
		if err != nil {
			return sr, "", err
		}
		if exists {
			e.rememberRead(st.TargetFile, existing)
		}
		dir, err := e.askDirective(ctx, createPrompt(st.TargetFile, st.Instruction, accHints, existing, exists))
		if err != nil {
			return sr, "", err
		}
		content := dir.FileContent
		if content == "" {
			content = dir.NewContent
		}
		content = sanitizeCodexPatchContent(st.TargetFile, content)
		content = surgeon.FormatGoIfValid(st.TargetFile, content)
		if err = ctx.Err(); err != nil {
			return sr, "", err
		}
		if err = e.writeCreated(base, st.TargetFile, content, shownHash); err != nil {
			return sr, "", err
		}
		e.rememberRead(st.TargetFile, content)
	case architect.ActionPatch:
		accHints := acceptanceHintsForFile(e.CurrentPlan, st.TargetFile)
		content, hash, err := surg.ReadWorkspaceFile(base, st.TargetFile)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				dir, askErr := e.askDirective(ctx, fmt.Sprintf("Create file %s.\nInstruction: %s%s\nRespond ONLY with JSON: {\"file_content\":\"...\"}", st.TargetFile, st.Instruction, accHints))
				if askErr != nil {
					return sr, "", askErr
				}
				newFileContent := dir.FileContent
				if newFileContent == "" {
					newFileContent = dir.NewContent
				}
				newFileContent = sanitizeCodexPatchContent(st.TargetFile, newFileContent)
				newFileContent = surgeon.FormatGoIfValid(st.TargetFile, newFileContent)
				if err = ctx.Err(); err != nil {
					return sr, "", err
				}
				before := surgeon.FileState{}
				if e.mutation != nil {
					if err = e.mutation(st.TargetFile, before, surgeon.FileState{Exists: true, Hash: surgeon.CalculateHash(newFileContent), Mode: 0644}); err != nil {
						return sr, "", err
					}
				}
				if err = surgeon.WriteInRoot(base, st.TargetFile, []byte(newFileContent), 0644, true); err != nil {
					return sr, "", err
				}
				e.rememberRead(st.TargetFile, newFileContent)
				sr.Success = true
				sr.Message = fmt.Sprintf("create %s", st.TargetFile)
				return sr, st.TargetFile, nil
			}
			return sr, "", err
		}
		e.rememberRead(st.TargetFile, content)
		prompt := fmt.Sprintf("Provide surgical patch for %s.\nInstruction: %s%s\nCurrent File Content:\n[source]\n%s\n[/source]\n%s", st.TargetFile, st.Instruction, accHints, promptSourceSnippet(st.TargetFile, content), patchFormat)
		if _, err = e.patchWithRetry(ctx, base, surg, st.TargetFile, hash, false, prompt); err != nil {
			return sr, "", err
		}
		if updated, _, readErr := surg.ReadWorkspaceFile(base, st.TargetFile); readErr == nil {
			e.rememberRead(st.TargetFile, updated)
		}
	case architect.ActionDelete:
		if err := ctx.Err(); err != nil {
			return sr, "", err
		}
		before, err := surgeon.StateInRoot(base, st.TargetFile)
		if err != nil {
			return sr, "", err
		}
		if e.mutation != nil {
			if err = e.mutation(st.TargetFile, before, surgeon.FileState{}); err != nil {
				return sr, "", err
			}
		}
		if err := surgeon.RemoveInRoot(base, st.TargetFile); err != nil {
			return sr, "", err
		}
	default:
		return sr, "", fmt.Errorf("unsupported action %s", st.Action)
	}
	sr.Success = true
	sr.Message = fmt.Sprintf("%s %s", st.Action, st.TargetFile)
	return sr, st.TargetFile, nil
}

// readCreateTarget reads a create step's target when it already exists, so the model is shown the
// file it replaces and the write can be pinned to that content.
func readCreateTarget(surg *surgeon.Surgeon, base, target string) (content, hash string, exists bool, err error) {
	content, hash, err = surg.ReadWorkspaceFile(base, target)
	if errors.Is(err, os.ErrNotExist) {
		return "", "", false, nil
	}
	if err != nil {
		return "", "", false, err
	}
	return content, hash, true, nil
}

// createPrompt asks for a file's complete content; for an existing file it includes the current
// content, which the new content replaces.
func createPrompt(target, instruction, hints, existing string, exists bool) string {
	p := fmt.Sprintf("Create file %s.\nInstruction: %s%s\n", target, instruction, hints)
	if exists {
		p += "This file already exists. Return its complete new content, keeping everything the instruction does not ask to change.\nCurrent File Content:\n[source]\n" + existing + "\n[/source]\n"
	}
	return p + `Respond ONLY with JSON: {"file_content":"..."}`
}

// writeCreated writes a create step's content. A file that exists is replaced only when its
// content is still what the model was shown (shownHash, from readCreateTarget); a file that
// appeared, changed or vanished since then is refused.
func (e *Executor) writeCreated(base, target, content, shownHash string) error {
	before, err := surgeon.StateInRoot(base, target)
	if err != nil {
		return err
	}
	switch {
	case before.Exists && shownHash == "":
		return fmt.Errorf("create %s: the file appeared after it was checked: %w", target, surgeon.ErrContentDrift)
	case before.Exists && before.Hash != shownHash, !before.Exists && shownHash != "":
		return fmt.Errorf("create %s: %w", target, surgeon.ErrContentDrift)
	}
	mode := os.FileMode(0644)
	if before.Exists {
		mode = before.Mode
	}
	if e.mutation != nil {
		if err := e.mutation(target, before, surgeon.FileState{Exists: true, Hash: surgeon.CalculateHash(content), Mode: mode}); err != nil {
			return err
		}
	}
	return surgeon.WriteInRoot(base, target, []byte(content), mode, !before.Exists)
}

func (e *Executor) repairWithReflex(ctx context.Context, base string, surg *surgeon.Surgeon, diagnostics string, files *[]string) error {
	target := ""
	for i := len(*files) - 1; i >= 0; i-- {
		if !isLockFile((*files)[i]) {
			target = (*files)[i]
			break
		}
	}
	if target == "" && len(*files) > 0 {
		target = (*files)[len(*files)-1]
	}
	diagFiles := extractDiagnosticFiles(base, diagnostics)
	if len(diagFiles) > 0 && (target == "" || isLockFile(target)) {
		target = diagFiles[0]
	}
	var content string
	if target != "" {
		content, _, _ = surg.ReadWorkspaceFile(base, target)
	}
	extraContext := buildDiagnosticContext(base, surg, target, diagFiles, *files)
	prompt := fmt.Sprintf("Fix verification failure with a minimal patch.\n%s\nCurrent file %s:\n%s%s\nRespond ONLY with JSON: {\"target_file\":\"...\",\"old_content\":\"...\",\"new_content\":\"...\"}, or for several separate changes in that file {\"target_file\":\"...\",\"edits\":[{\"old_content\":\"...\",\"new_content\":\"...\"}]}", diagnostics, target, promptSourceSnippet(target, content), extraContext)
	patched, err := e.patchWithRetry(ctx, base, surg, target, "", true, prompt)
	if err == nil {
		appendModifiedFile(files, patched)
	}
	return err
}

// patchMatchAttempts bounds how often one patch is requested when its old_content does not match
// the file exactly once.
const patchMatchAttempts = 3

// retryablePatch reports Surgeon errors that the patch model can fix by choosing old_content again.
func retryablePatch(err error) bool {
	return errors.Is(err, surgeon.ErrTargetNotFound) || errors.Is(err, surgeon.ErrMultipleMatches) || errors.Is(err, surgeon.ErrEmptyTarget)
}

// patchWithRetry asks for a patch directive and applies it. When old_content does not occur
// exactly once, the Surgeon's error and the file's current content go back to the patch model,
// up to patchMatchAttempts requests. A failed match never writes or records a mutation. With
// allowTarget the directive may name another target file (repairs); it returns the patched file.
// shownHash, when set, is the hash of the content the first prompt showed: the first patch is
// refused if the file changed since (later attempts show and pin the current content).
func (e *Executor) patchWithRetry(ctx context.Context, base string, surg *surgeon.Surgeon, target, shownHash string, allowTarget bool, prompt string) (string, error) {
	feedback := ""
	for attempt := 1; ; attempt++ {
		dir, err := e.askDirective(ctx, prompt+feedback)
		if err != nil {
			return "", err
		}
		if err := ctx.Err(); err != nil {
			return "", err
		}
		file := target
		if allowTarget && dir.TargetFile != "" && dir.TargetFile != "apw.json" {
			file = dir.TargetFile
		}
		if file == "" {
			return "", errors.New("repair target missing")
		}
		current, hash, err := surg.ReadWorkspaceFile(base, file)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) && (dir.FileContent != "" || dir.NewContent != "") {
				newFileContent := dir.FileContent
				if newFileContent == "" {
					newFileContent = dir.NewContent
				}
				newFileContent = sanitizeCodexPatchContent(file, newFileContent)
				newFileContent = surgeon.FormatGoIfValid(file, newFileContent)
				if e.mutation != nil {
					if mErr := e.mutation(file, surgeon.FileState{}, surgeon.FileState{Exists: true, Hash: surgeon.CalculateHash(newFileContent), Mode: 0644}); mErr != nil {
						return "", mErr
					}
				}
				if wErr := surgeon.WriteInRoot(base, file, []byte(newFileContent), 0644, true); wErr != nil {
					return "", wErr
				}
				return file, nil
			}
			return "", err
		}
		if attempt == 1 && shownHash != "" && file == target {
			hash = shownHash
		}
		oldContent, newContent, rejected := dir.OldContent, dir.NewContent, dir.OldContent
		if len(dir.Edits) > 0 {
			// The edits become one replacement of the whole file, so the hash check and the
			// mutation record still cover a single write.
			var combined string
			combined, rejected, err = applyEdits(current, dir.Edits)
			oldContent, newContent = current, combined
		}
		if err == nil {
			_, err = surg.PatchWorkspaceFile(base, file, surgeon.PatchOperation{BaseHash: hash, OldContent: oldContent, NewContent: newContent}, func(before, after surgeon.FileState) error {
				if e.mutation != nil {
					return e.mutation(file, before, after)
				}
				return nil
			})
		}
		if err == nil {
			return file, nil
		}
		if !retryablePatch(err) || attempt >= patchMatchAttempts {
			return "", err
		}
		e.emit(ProgressEvent{Stage: "patch_retry", Message: fmt.Sprintf("%s: %v; asking for the patch again (%d/%d)", file, err, attempt+1, patchMatchAttempts)})
		feedback = patchFeedback(err, file, rejected, current)
	}
}

// patchFeedback explains a failed match to the patch model and shows the file as it is now.
func patchFeedback(err error, file, oldContent, current string) string {
	reason := "old_content was empty; it must be the exact existing text to replace."
	switch {
	case errors.Is(err, surgeon.ErrTargetNotFound):
		reason = "old_content does not occur in the file. Copy it exactly from the current content below, including indentation, blank lines and line breaks."
	case errors.Is(err, surgeon.ErrMultipleMatches):
		reason = "old_content occurs more than once. Extend it with surrounding lines so it matches exactly one place."
	}
	return fmt.Sprintf("\n\nYOUR PREVIOUS PATCH FOR %s WAS REJECTED: %s\nRejected old_content:\n[old]\n%s\n[/old]\nCurrent content of %s:\n[source]\n%s\n[/source]\nRespond again with the same JSON format.", file, reason, headUTF8(oldContent, 4096), file, headUTF8(current, 48*1024))
}

func decodeDirective(raw []byte, dir *patchDirective) error {
	if len(raw) > 512*1024 {
		return errors.New("directive exceeds response limit")
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(dir); err != nil {
		return err
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		return errors.New("trailing directive content")
	}
	return nil
}

func parsePatchDirective(raw string) (*patchDirective, error) {
	jsonStr := raw
	if idx := strings.Index(raw, "```json"); idx != -1 {
		rest := raw[idx+7:]
		if endIdx := strings.LastIndex(rest, "```"); endIdx != -1 {
			jsonStr = rest[:endIdx]
		} else if endIdx := strings.Index(rest, "```"); endIdx != -1 {
			jsonStr = rest[:endIdx]
		}
	} else if idx := strings.Index(raw, "```"); idx != -1 {
		rest := raw[idx+3:]
		if endIdx := strings.LastIndex(rest, "```"); endIdx != -1 {
			jsonStr = rest[:endIdx]
		} else if endIdx := strings.Index(rest, "```"); endIdx != -1 {
			jsonStr = rest[:endIdx]
		}
	}
	jsonStr = strings.TrimSpace(jsonStr)

	var dir patchDirective
	if err := decodeDirective([]byte(jsonStr), &dir); err != nil {
		// Robust fallback 1: sanitize invalid escape sequences (e.g. "\ ", "\.", raw newlines)
		sanitized := sanitizeJSONEscapes(jsonStr)
		if errSan := decodeDirective([]byte(sanitized), &dir); errSan == nil {
			return &dir, nil
		}

		// Robust fallback 2: try extracting outermost JSON object if model wrapped output in conversational text
		if start := strings.Index(raw, "{"); start != -1 {
			if end := strings.LastIndex(raw, "}"); end != -1 && end > start {
				extracted := strings.TrimSpace(raw[start : end+1])
				if err2 := decodeDirective([]byte(extracted), &dir); err2 == nil {
					return &dir, nil
				}
				if err3 := decodeDirective([]byte(sanitizeJSONEscapes(extracted)), &dir); err3 == nil {
					return &dir, nil
				}
			}
		}
		preview := raw
		if len(preview) > 200 {
			preview = preview[:200] + "..."
		}
		return nil, fmt.Errorf("parse patch directive JSON: %w (raw: %q)", err, preview)
	}
	return &dir, nil
}

func sanitizeJSONEscapes(input string) string {
	var sb strings.Builder
	sb.Grow(len(input) + 32)
	inString := false
	runes := []rune(input)
	n := len(runes)

	for i := 0; i < n; i++ {
		ch := runes[i]
		if ch == '"' {
			backslashes := 0
			for j := i - 1; j >= 0 && runes[j] == '\\'; j-- {
				backslashes++
			}
			if backslashes%2 == 0 {
				inString = !inString
			}
			sb.WriteRune(ch)
			continue
		}

		if inString {
			if ch == '\\' {
				if i+1 < n {
					next := runes[i+1]
					switch next {
					case '"', '\\', '/', 'b', 'f', 'n', 'r', 't':
						sb.WriteRune('\\')
						sb.WriteRune(next)
						i++
						continue
					case 'u':
						if i+5 < n {
							isHex := true
							for k := i + 2; k <= i+5; k++ {
								h := runes[k]
								if !((h >= '0' && h <= '9') || (h >= 'a' && h <= 'f') || (h >= 'A' && h <= 'F')) {
									isHex = false
									break
								}
							}
							if isHex {
								sb.WriteString("\\u")
								for k := i + 2; k <= i+5; k++ {
									sb.WriteRune(runes[k])
								}
								i += 5
								continue
							}
						}
						sb.WriteString("\\\\")
						continue
					default:
						// Invalid escape sequence in JSON string (e.g. \  or \( or \' or \s or \.)
						// Escape the backslash so it parses cleanly as literal backslash
						sb.WriteString("\\\\")
						sb.WriteRune(next)
						i++
						continue
					}
				} else {
					sb.WriteString("\\\\")
					continue
				}
			} else if ch == '\n' {
				sb.WriteString("\\n")
				continue
			} else if ch == '\r' {
				sb.WriteString("\\r")
				continue
			} else if ch == '\t' {
				sb.WriteString("\\t")
				continue
			}
		}

		sb.WriteRune(ch)
	}

	return sb.String()
}

func (e *Executor) safePath(baseDir, rel string) (string, error) {
	if err := surgeon.AllowedPath(rel); err != nil {
		return "", err
	}
	if baseDir == "" {
		baseDir = e.Workspace
	}
	return surgeon.ResolveInRoot(baseDir, rel)
}

func shortHash(h string) string {
	if len(h) > 8 {
		return h[:8]
	}
	return h
}

// sanitizeCodexPatchContent cleans file_content when a model accidentally emits an apply_patch
// block (*** Begin Patch / *** Add File: ...) instead of raw file content.
func sanitizeCodexPatchContent(targetFile, content string) string {
	trimmed := strings.TrimSpace(content)
	if !strings.HasPrefix(trimmed, "*** Begin Patch") && !strings.HasPrefix(trimmed, "*** Add File:") && !strings.HasPrefix(trimmed, "*** Update File:") {
		return content
	}
	normTarget := strings.ToLower(strings.ReplaceAll(strings.TrimSpace(targetFile), "\\", "/"))
	lines := strings.Split(strings.ReplaceAll(trimmed, "\r\n", "\n"), "\n")

	type fileSection struct {
		path  string
		lines []string
	}
	var sections []fileSection
	var current *fileSection

	for _, line := range lines {
		if strings.HasPrefix(line, "*** Begin Patch") || strings.HasPrefix(line, "*** End Patch") {
			continue
		}
		if strings.HasPrefix(line, "*** Add File:") || strings.HasPrefix(line, "*** Update File:") {
			idx := strings.Index(line, ":")
			p := ""
			if idx != -1 {
				p = strings.ToLower(strings.ReplaceAll(strings.TrimSpace(line[idx+1:]), "\\", "/"))
			}
			sections = append(sections, fileSection{path: p})
			current = &sections[len(sections)-1]
			continue
		}
		if strings.HasPrefix(line, "*** ") || strings.HasPrefix(line, "@@") {
			continue
		}
		if current == nil {
			sections = append(sections, fileSection{path: normTarget})
			current = &sections[len(sections)-1]
		}
		if strings.HasPrefix(line, "+") {
			current.lines = append(current.lines, line[1:])
		} else if !strings.HasPrefix(line, "-") {
			current.lines = append(current.lines, line)
		}
	}

	if len(sections) == 0 {
		return content
	}
	chosen := sections[0]
	for _, s := range sections {
		if s.path == normTarget || (normTarget != "" && strings.HasSuffix(s.path, "/"+normTarget)) || (s.path != "" && strings.HasSuffix(normTarget, "/"+s.path)) {
			chosen = s
			break
		}
	}
	return strings.Join(chosen.lines, "\n") + "\n"
}
