package executor

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/apw-dev/apw-agent/internal/architect"
	"github.com/apw-dev/apw-agent/internal/core"
	"github.com/apw-dev/apw-agent/internal/reflex"
	"github.com/apw-dev/apw-agent/internal/research"
	"github.com/apw-dev/apw-agent/internal/surgeon"
)

const (
	orchestratorDefaultMaxTurns   = 12
	orchestratorDefaultMaxWorkers = 4
	orchestratorTranscriptLimit   = 64 * 1024
)

type orchestratorLookup struct {
	Grep   []grepQuery `json:"grep,omitempty"`
	Glob   []string    `json:"glob,omitempty"`
	Symbol []string    `json:"symbol,omitempty"`
	Read   []readRange `json:"read,omitempty"`
	Fetch  []string    `json:"fetch,omitempty"`
	Search []string    `json:"search,omitempty"`
}

type orchestratorEdit struct {
	TargetFile  string      `json:"target_file"`
	Instruction string      `json:"instruction,omitempty"`
	OldContent  string      `json:"old_content,omitempty"`
	NewContent  string      `json:"new_content,omitempty"`
	Edits       []patchEdit `json:"edits,omitempty"`
}

type orchestratorCreate struct {
	TargetFile  string `json:"target_file"`
	FileContent string `json:"file_content,omitempty"`
	Instruction string `json:"instruction,omitempty"`
}

type orchestratorDelete struct {
	TargetFile string `json:"target_file"`
}

type orchestratorHireSpec struct {
	ID           string `json:"id,omitempty"`
	Name         string `json:"name"`
	Role         string `json:"role,omitempty"`
	Specialty    string `json:"specialty,omitempty"` // "coder" | "research" | "reviewer"
	Provider     string `json:"provider,omitempty"`
	SystemPrompt string `json:"system_prompt,omitempty"`
	Avatar       string `json:"avatar,omitempty"`
	Expression   string `json:"expression,omitempty"`
	Color        string `json:"color,omitempty"`
	Reason       string `json:"reason,omitempty"`
}

type orchestratorConsultSpec struct {
	AgentID     string   `json:"agent_id"`
	Topic       string   `json:"topic,omitempty"`
	Question    string   `json:"question"`
	Files       []string `json:"files,omitempty"`
	IncludeDiff bool     `json:"include_diff,omitempty"`
}

type orchestratorStartApp struct {
	Command string `json:"command"`
	Purpose string `json:"purpose,omitempty"`
	Dir     string `json:"dir,omitempty"`
	Port    int    `json:"port,omitempty"`
}

type orchestratorDecision struct {
	Thought            string                      `json:"thought,omitempty"`
	Focus              string                      `json:"focus,omitempty"`
	Checklist          []OrchestratorStep          `json:"checklist,omitempty"`
	Action             string                      `json:"action"`
	Lookup             *orchestratorLookup         `json:"lookup,omitempty"`
	Hire               *orchestratorHireSpec       `json:"hire,omitempty"`
	Consult            *orchestratorConsultSpec    `json:"consult,omitempty"`
	Workers            []workerSpec                `json:"workers,omitempty"`
	Edit               *orchestratorEdit           `json:"edit,omitempty"`
	Create             *orchestratorCreate         `json:"create,omitempty"`
	Delete             *orchestratorDelete         `json:"delete,omitempty"`
	StartApp           *orchestratorStartApp       `json:"start_app,omitempty"`
	Objective          string                      `json:"objective,omitempty"`
	AcceptanceCriteria []string                    `json:"acceptance_criteria,omitempty"`
	Checks             []architect.AcceptanceCheck `json:"checks,omitempty"`
	RunCommands        []architect.RunCommand      `json:"run_commands,omitempty"`
	Summary            string                      `json:"summary,omitempty"`
}

var validOrchestratorActions = map[string]bool{
	"lookup":        true,
	"hire_agent":    true,
	"consult_agent": true,
	"spawn_workers": true,
	"edit":          true,
	"create":        true,
	"delete":        true,
	"verify":        true,
	"start_app":     true,
	"review":        true,
	"finish":        true,
}

func normalizeChecklist(steps []OrchestratorStep) []OrchestratorStep {
	if len(steps) == 0 {
		return nil
	}
	out := make([]OrchestratorStep, 0, len(steps))
	for i, s := range steps {
		title := strings.TrimSpace(s.Title)
		if title == "" {
			continue
		}
		id := strings.TrimSpace(s.ID)
		if id == "" {
			id = fmt.Sprintf("step-%d", i+1)
		}
		status := strings.ToLower(strings.TrimSpace(s.Status))
		switch status {
		case "pending", "in_progress", "done", "failed", "skipped":
		default:
			status = "pending"
		}
		out = append(out, OrchestratorStep{
			ID:     id,
			Title:  clip(title, 120),
			Status: status,
			Detail: clip(strings.TrimSpace(s.Detail), 200),
		})
		if len(out) >= 12 {
			break
		}
	}
	return out
}

func cloneChecklist(steps []OrchestratorStep) []OrchestratorStep {
	if len(steps) == 0 {
		return nil
	}
	cp := make([]OrchestratorStep, len(steps))
	copy(cp, steps)
	return cp
}

func parseOrchestratorDecision(raw string) (*orchestratorDecision, error) {
	var candidates []string
	add := func(c string) {
		c = strings.TrimSpace(c)
		if c == "" {
			return
		}
		for _, seen := range candidates {
			if seen == c {
				return
			}
		}
		candidates = append(candidates, c)
	}

	if t := strings.TrimSpace(raw); strings.HasPrefix(t, "{") {
		add(t)
	}
	if idx := strings.Index(raw, "```"); idx != -1 {
		rest := raw[idx+3:]
		if nl := strings.IndexByte(rest, '\n'); nl != -1 && !strings.ContainsAny(strings.TrimSpace(rest[:nl]), "{}\" ") {
			rest = rest[nl+1:]
		}
		if last := strings.LastIndex(rest, "```"); last != -1 {
			add(rest[:last])
		}
		if first := strings.Index(rest, "```"); first != -1 {
			add(rest[:first])
		}
	}
	if start := strings.Index(raw, "{"); start != -1 {
		if end := strings.LastIndex(raw, "}"); end > start {
			add(raw[start : end+1])
		}
	}

	var firstErr error
	for _, cand := range candidates {
		for _, attempt := range []string{cand, sanitizeJSONEscapes(cand)} {
			var dec orchestratorDecision
			if err := json.Unmarshal([]byte(attempt), &dec); err != nil {
				if firstErr == nil {
					firstErr = err
				}
				continue
			}
			dec.Action = strings.ToLower(strings.TrimSpace(dec.Action))
			if !validOrchestratorActions[dec.Action] {
				if firstErr == nil {
					firstErr = fmt.Errorf("unknown or missing action %q (must be lookup, hire_agent, consult_agent, spawn_workers, edit, create, delete, verify, start_app, review, or finish)", dec.Action)
				}
				continue
			}
			dec.Focus = clip(strings.TrimSpace(dec.Focus), 120)
			dec.Thought = strings.TrimSpace(dec.Thought)
			dec.Checklist = normalizeChecklist(dec.Checklist)
			return &dec, nil
		}
	}
	if firstErr == nil {
		firstErr = errors.New("empty or non-JSON orchestrator response")
	}
	return nil, fmt.Errorf("parse orchestrator decision: %w (raw: %q)", firstErr, clip(strings.TrimSpace(raw), 200))
}

func (e *Executor) orchestratorCachePrefix(instruction, overview string) string {
	researchRule := ""
	if e.Research != nil {
		researchRule = "\n  Also available in lookup: " + e.Research.PromptRules()
	}
	leadName := e.leadActorName()
	teamSection := e.formatTeamRosterForPrompt()
	modeNote := "You are running in EXECUTE mode: verify changes with the project pipeline and repair until green before finishing."
	if e.Mode == core.ModePreview {
		modeNote = "You are running in PREVIEW mode: prepare edits in the isolated worktree without running verification commands."
	} else if e.Mode == core.ModeUnverified {
		modeNote = "You are running in UNVERIFIED mode: prepare edits and acceptance checks without running build/test commands."
	}
	policyNote := "Policy Status: UNTRUSTED (repository commands and dev servers cannot run until the user clicks Trust Repo)."
	if e.Trusted {
		policyNote = "Policy Status: TRUSTED (repository commands, verification pipeline, and launching managed dev/app servers via \"start_app\" are AUTHORIZED — NEVER claim the workspace is read-only when running in execute mode)."
	}
	return fmt.Sprintf(`APW_ORCHESTRATOR — You are %s, the Lead / CEO Coordinator in the Antigravity-style Multi-Agent Orchestrator.
CRITICAL: Do NOT attempt to invoke external shell tools or IDE tools directly. Act as the stateful JSON coordinator: choose ONE action per turn from the schema below, converse with or hire specialist agents as needed, observe results on the next turn, adapt your checklist, verify & auto-repair until everything passes, and finish only when ready.
LANGUAGE POLICY: Keep JSON keys, actions, file paths, and code symbols in English. Write human-facing fields ("focus", checklist "title", "objective", and final "summary") in the language of the User Task.
%s
%s%s%s

Available actions (set "action" to one of):
- "lookup": Read-only code & doc search inside the worktree. Populate "lookup": {"grep":[{"pattern":"...","glob":"optional","context":2,"mode":"content|files_with_matches|count"}],"glob":["..."],"symbol":["..."],"read":[{"file":"relative/path","start":1,"end":120}]%s}.%s
- "hire_agent": Dynamically create & hire a temporary specialist agent tailored to the current task (`+"`agent create auto`"+`). Populate "hire": {"name":"...","role":"...","specialty":"coder|research|reviewer","provider":"optional","system_prompt":"...","avatar":"dolphin|cube|diamond|blob|cone|cloud","color":"#hex","reason":"why needed"}.
- "consult_agent": Ask or collaborate directly with an existing or newly hired team agent (using their persona & model). Populate "consult": {"agent_id":"...","topic":"...","question":"...","files":["optional/relative/path"],"include_diff":true}.
- "spawn_workers": Dispatch parallel specialist workers. Populate "workers": [{"agent_id":"optional-team-agent-id","role":"research|coder|reviewer","name":"short role","goal":"specific objective","target_files":["relative/path"]}].
  * "research" workers investigate questions in their own context and return cited file:line findings.
  * "coder" workers edit their target_files (disjoint files run in parallel; overlapping files run sequentially).
  * "reviewer" workers review diffs and target files for bugs or missing edge cases.
- "edit": Surgical patch to one file. Populate "edit": {"target_file":"...","old_content":"...","new_content":"..."} or {"target_file":"...","edits":[{"old_content":"...","new_content":"..."}]} or {"target_file":"...","instruction":"..."}.
- "create": Create or replace one file. Populate "create": {"target_file":"...","file_content":"..."} or {"target_file":"...","instruction":"..."}.
- "delete": Delete one file. Populate "delete": {"target_file":"..."}.
- "verify": Run the project's build/lint/test verification pipeline (execute mode only).
- "start_app": Start/launch an application or dev server (e.g. "npm run dev") in APW's managed Desktop Terminal Runner (trusted + execute mode only). Populate "start_app": {"command":"npm run dev","dir":"","port":5173,"purpose":"Start dev server"}.
- "review": Run a diff & regression review before finishing.
- "finish": Complete the task when verified and ready. Include "summary", and optionally "objective", "acceptance_criteria", "checks", and "run_commands".

Safety & Quality Rules:
1. Never target protected paths (.git, .apw, .env, *.pem, *.key); use .env.example for templates.
2. Keep "focus" concise (3-8 words, present participle) and keep "checklist" (3-8 steps, statuses: pending|in_progress|done|failed|skipped) accurate every turn.
3. Prefer reading/inspecting unfamiliar code via "lookup" or consulting/spawning specialists before editing. When consulting a teammate about existing code or UI, inspect key files with "lookup" first or list target paths in "consult.files" so teammates receive full file evidence. When a task requires specialized domain expertise not covered cleanly by current teammates, use "hire_agent" to bring on an ephemeral specialist.
4. Keep edits minimal and surgical; run "verify" and "review" after edits, and keep iterating if verification fails until tests pass cleanly before "finish". When the user explicitly asks to start/run a dev server or app in a trusted execute workspace, use "start_app" with a real command from the repo instead of claiming the workspace is read-only.
5. Respond ONLY with a single valid JSON object matching:
{"thought":"brief reasoning","focus":"current focus","checklist":[{"id":"step-1","title":"...","status":"pending|in_progress|done|failed|skipped"}],"action":"..."}

User Task:
%s

Initial Workspace Context:
%s`, leadName, modeNote, policyNote, InstructionsBlock(e.Workspace), teamSection, func() string {
		if e.Research != nil {
			return `,"fetch":[],"search":[]`
		}
		return ""
	}(), researchRule, instruction, overview)
}

func orchestratorTailPrompt(
	turn, maxTurns int,
	checklist []OrchestratorStep,
	modified []string,
	verifiedSinceLastEdit, lastVerifyPassed, reviewedSinceLastEdit bool,
	transcript string,
	extraFeedback string,
) string {
	var sb strings.Builder
	fmt.Fprintf(&sb, "Turn %d of %d.\n", turn, maxTurns)
	if len(checklist) > 0 {
		if data, err := json.Marshal(checklist); err == nil {
			fmt.Fprintf(&sb, "Current Checklist: %s\n", string(data))
		}
	}
	if len(modified) > 0 {
		fmt.Fprintf(&sb, "Modified Files: %s\n", strings.Join(modified, ", "))
	} else {
		sb.WriteString("Modified Files: (none yet)\n")
	}
	fmt.Fprintf(&sb, "State: verified_since_last_edit=%v, last_verify_passed=%v, reviewed_since_last_edit=%v\n",
		verifiedSinceLastEdit, lastVerifyPassed, reviewedSinceLastEdit)
	if transcript != "" {
		sb.WriteString("\nObservations from previous turns:\n")
		sb.WriteString(compactTranscript(transcript, orchestratorTranscriptLimit))
		sb.WriteString("\n")
	}
	if extraFeedback != "" {
		sb.WriteString("\n")
		sb.WriteString(extraFeedback)
		sb.WriteString("\n")
	}
	sb.WriteString("Respond ONLY with the next JSON decision object.")
	return sb.String()
}

func compactTranscript(s string, maxBytes int) string {
	if len(s) <= maxBytes {
		return s
	}
	const marker = "\n... [earlier orchestrator turns compacted] ...\n"
	keepTail := maxBytes - len(marker)
	if keepTail <= 0 {
		return tailUTF8(s, maxBytes)
	}
	return marker + tailUTF8(s, keepTail)
}

func (e *Executor) askOrchestratorDecision(ctx context.Context, turn int, cachePrefix, tailPrompt string) (*orchestratorDecision, error) {
	feedback := ""
	for attempt := 1; attempt <= 2; attempt++ {
		prompt := cachePrefix + "\n\n" + tailPrompt
		if feedback != "" {
			prompt += "\n\n" + feedback
		}
		var parsed *orchestratorDecision
		var parseErr error
		err := e.withArchitectFailover(ctx, "orchestrator", func(ctx context.Context, c FailoverCandidate) error {
			reqID := fmt.Sprintf("%s-orch-t%d-a%d-%d", e.TaskID, turn, attempt, time.Now().UnixNano())
			started := time.Now()
			e.emit(ProgressEvent{
				Stage:   "orchestrator_attempt",
				Message: fmt.Sprintf("[Turn %d] Orchestrator reasoning with %s (%s)...", turn, c.Model, c.Provider.Name()),
				Trace: &core.PromptTrace{
					RequestID:   reqID,
					Stage:       "orchestrator",
					Provider:    c.Provider.Name(),
					Model:       c.Model,
					Prompt:      prompt,
					PromptBytes: len(prompt),
					Timestamp:   started,
					Status:      "running",
				},
			})
			var streamBuf strings.Builder
			lastStreamEmit := time.Time{}
			resp, askErr := c.Provider.Ask(ctx, core.ModelRequest{
				RequestID:   reqID,
				Model:       c.Model,
				CachePrefix: cachePrefix,
				Prompt:      prompt,
				Options:     map[string]string{"cache_ttl": "1h"},
				OnToken: func(delta string) {
					streamBuf.WriteString(delta)
					if time.Since(lastStreamEmit) >= 350*time.Millisecond {
						lastStreamEmit = time.Now()
						e.emit(ProgressEvent{
							Stage:   "token_stream",
							Actor:   e.leadActorName(),
							AgentID: e.LeadAgentID,
							Message: clip(streamBuf.String(), 600),
						})
					}
				},
			})
			if askErr != nil {
				e.emit(ProgressEvent{
					Stage:   "orchestrator_failed",
					Message: fmt.Sprintf("[Turn %d] Orchestrator failed on %s: %v", turn, c.Model, askErr),
					Trace: &core.PromptTrace{
						RequestID:   reqID,
						Stage:       "orchestrator",
						Provider:    c.Provider.Name(),
						Model:       c.Model,
						Prompt:      prompt,
						PromptBytes: len(prompt),
						DurationMs:  time.Since(started).Milliseconds(),
						Timestamp:   started,
						Status:      "failed",
						Error:       askErr.Error(),
					},
				})
				return askErr
			}
			if ctx.Err() != nil {
				return ctx.Err()
			}
			if resp == nil || !resp.Completed || strings.TrimSpace(resp.Content) == "" {
				return errReviewIncomplete
			}
			e.emit(ProgressEvent{
				Stage:   "orchestrator_done",
				Message: fmt.Sprintf("[Turn %d] Orchestrator decision received from %s (%d bytes)", turn, c.Model, len(resp.Content)),
				Trace: &core.PromptTrace{
					RequestID:     reqID,
					Stage:         "orchestrator",
					Provider:      c.Provider.Name(),
					Model:         c.Model,
					Prompt:        prompt,
					PromptBytes:   len(prompt),
					Response:      resp.Content,
					ResponseBytes: len(resp.Content),
					DurationMs:    time.Since(started).Milliseconds(),
					Timestamp:     started,
					Status:        "completed",
				},
			})
			dec, pErr := parseOrchestratorDecision(resp.Content)
			if pErr != nil {
				parseErr = pErr
				return nil // handled by outer retry loop instead of cooling down the model
			}
			parsed = dec
			parseErr = nil
			return nil
		})
		if err != nil {
			return nil, err
		}
		if parsed != nil {
			return parsed, nil
		}
		if attempt == 2 {
			return nil, parseErr
		}
		feedback = fmt.Sprintf("PREVIOUS RESPONSE WAS INVALID JSON (%v). Respond ONLY with a valid JSON object matching the schema.", parseErr)
	}
	return nil, errors.New("orchestrator failed to produce a decision")
}

func isOrchestratedCheckpoint(e *Executor, cp *PlanCheckpoint, plan *architect.ExecutionPlan) bool {
	if cp != nil {
		if cp.Report != nil && cp.Report.OrchestratorMode == OrchestratorAgentic {
			return true
		}
		if cp.Report != nil && len(cp.Report.OrchestratorTurns) > 0 {
			return true
		}
	}
	if plan != nil && len(plan.Subtasks) == 0 {
		return true
	}
	if e != nil && e.OrchestratorMode == OrchestratorAgentic {
		if plan == nil || len(plan.Subtasks) == 0 {
			return true
		}
	}
	return false
}

func (e *Executor) executeOrchestrated(ctx context.Context, instruction, overview string) (*ExecutionReport, error) {
	start := time.Now()
	e.emit(ProgressEvent{Stage: "analyzing", Message: "Scanning workspace structure and building AST context..."})
	e.emit(ProgressEvent{Stage: "orchestrator_start", Message: "Starting Agentic Orchestrator..."})
	e.emitInitialRouteStack()

	if pinned := expandPromptMentions(e.Workspace, instruction, nil); pinned != "" && !strings.Contains(e.ReadContext, pinned) {
		e.ReadContext += pinned
	}
	contextText := strings.TrimSpace(overview + "\n" + ProjectOverviewForTask(e.Workspace, instruction, e.Profile(e.Workspace)))
	if e.EpisodicContext != "" {
		contextText = e.EpisodicContext + "\n" + contextText
	}
	if e.AgentPrompt != "" {
		contextText = "[Agent Persona]\n" + e.AgentPrompt + "\n\n" + contextText
	}
	if e.Session != nil {
		contextText = e.Session.BuildContextSummary() + "\n" + contextText
	}
	if hookCtx, hookErr := e.runLifecycleHooks(ctx, HookPrePlan, "", string(e.Mode)); hookErr != nil {
		return nil, hookErr
	} else if hookCtx != "" {
		contextText = hookCtx + "\n" + contextText
	}

	e.emit(ProgressEvent{Stage: "worktree_start", Message: "Snapshotting workspace"})
	wt, err := surgeon.CreateWorktree(ctx, e.Workspace, surgeon.WorktreeOptions{
		TaskID:         e.TaskID,
		SyncDirtyFiles: true,
		Root:           e.WorktreeRoot,
	})
	if err != nil {
		return nil, err
	}
	e.emit(ProgressEvent{Stage: "worktree_ready", Message: wt.Path})

	plan := &architect.ExecutionPlan{
		PlanID:    "plan-" + e.TaskID,
		TaskID:    e.TaskID,
		Objective: instruction,
		CreatedAt: time.Now(),
	}

	report := &ExecutionReport{
		TaskID:           e.TaskID,
		AgentID:          e.AgentID,
		AgentName:        e.AgentName,
		Plan:             plan,
		Mode:             e.Mode,
		WorktreePath:     wt.Path,
		OrchestratorMode: OrchestratorAgentic,
		Subagents:        e.snapshotSubagents(),
	}

	if e.Mode == core.ModeExecute {
		e.emit(ProgressEvent{Stage: "baseline", Message: "Checking baseline before editing"})
		baseline := reflex.NewVerifierForProfile(wt.Path, e.Profile(wt.Path))
		baseline.Sandbox = e.Sandbox
		e.VerificationBaseline = baseline.Verify(ctx)
		report.Baseline = e.VerificationBaseline
	}

	return e.runOrchestratorLoop(ctx, wt, plan, report, instruction, contextText, nil, nil, nil, nil, start)
}

func (e *Executor) resumeOrchestrated(ctx context.Context, plan *architect.ExecutionPlan, wt *surgeon.Worktree, cp *PlanCheckpoint) (*ExecutionReport, error) {
	start := time.Now()
	e.emit(ProgressEvent{Stage: "orchestrator_start", Message: "Resuming Agentic Orchestrator from checkpoint..."})
	e.emitInitialRouteStack()

	instruction := plan.Objective
	if instruction == "" && cp.Report != nil && cp.Report.Plan != nil {
		instruction = cp.Report.Plan.Objective
		plan.Objective = instruction
	}
	if instruction == "" {
		instruction = "Resume task " + cp.TaskID
	}

	if pinned := expandPromptMentions(e.Workspace, instruction, nil); pinned != "" && !strings.Contains(e.ReadContext, pinned) {
		e.ReadContext += pinned
	}
	contextText := strings.TrimSpace(ProjectOverviewForTask(e.Workspace, instruction, e.Profile(e.Workspace)))
	if e.EpisodicContext != "" {
		contextText = e.EpisodicContext + "\n" + contextText
	}
	if e.AgentPrompt != "" {
		contextText = "[Agent Persona]\n" + e.AgentPrompt + "\n\n" + contextText
	}
	if e.Session != nil {
		contextText = e.Session.BuildContextSummary() + "\n" + contextText
	}

	report := cp.Report
	if report == nil {
		report = &ExecutionReport{
			TaskID:           e.TaskID,
			Plan:             plan,
			Mode:             e.Mode,
			WorktreePath:     wt.Path,
			OrchestratorMode: OrchestratorAgentic,
			Subagents:        e.snapshotSubagents(),
			Baseline:         e.VerificationBaseline,
		}
	} else {
		report.Plan = plan
		report.Mode = e.Mode
		report.WorktreePath = wt.Path
		report.OrchestratorMode = OrchestratorAgentic
		if report.Baseline == nil {
			report.Baseline = e.VerificationBaseline
		}
	}

	var initialChecklist []OrchestratorStep
	var initialTurns []OrchestratorTurnRecord
	var initialAttempts []reflex.Attempt
	if cp.Report != nil {
		initialChecklist = cp.Report.Checklist
		initialTurns = cp.Report.OrchestratorTurns
		initialAttempts = cp.Report.ReflexAttempts
	}

	return e.runOrchestratorLoop(ctx, wt, plan, report, instruction, contextText, cp.ModifiedFiles, initialChecklist, initialTurns, initialAttempts, start)
}

func (e *Executor) runOrchestratorLoop(
	ctx context.Context,
	wt *surgeon.Worktree,
	plan *architect.ExecutionPlan,
	report *ExecutionReport,
	instruction, contextText string,
	initialModified []string,
	initialChecklist []OrchestratorStep,
	initialTurns []OrchestratorTurnRecord,
	initialAttempts []reflex.Attempt,
	start time.Time,
) (*ExecutionReport, error) {
	e.workRoot = wt.Path
	defer func() { e.workRoot = "" }()

	e.CurrentPlan = plan
	e.Phase = "working"
	e.Pending = nil
	e.RecoveredSteps = nil

	modified := append([]string{}, initialModified...)
	checklist := cloneChecklist(initialChecklist)
	turns := append([]OrchestratorTurnRecord{}, initialTurns...)
	attempts := append([]reflex.Attempt{}, initialAttempts...)

	save := func() error {
		syncSubtasksFromReport(plan, report.Steps)
		plan.AffectedFiles = append([]string{}, modified...)
		report.ModifiedFiles = append([]string{}, modified...)
		report.Subagents = e.snapshotSubagents()
		report.HiredAgents = e.snapshotHiredAgents()
		report.Checklist = cloneChecklist(checklist)
		report.OrchestratorTurns = append([]OrchestratorTurnRecord{}, turns...)
		report.ReflexAttempts = append([]reflex.Attempt{}, attempts...)
		report.Research = append([]research.Source{}, e.ResearchSources...)
		report.Duration = time.Since(start)
		e.CurrentReport = report
		return e.saveExecutionCheckpoint(plan, wt, len(report.Steps), modified)
	}
	e.mutation = func(path string, before, after surgeon.FileState) error {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		e.Pending = &MutationIntent{Step: len(report.Steps), Path: path, Before: before, After: after}
		return save()
	}
	defer func() { e.mutation = nil }()

	if err := save(); err != nil {
		return report, err
	}

	turnBudget := e.OrchestratorMaxTurns
	if turnBudget <= 0 {
		turnBudget = orchestratorDefaultMaxTurns
	}
	maxWorkers := e.OrchestratorMaxWorkers
	if maxWorkers <= 0 {
		maxWorkers = orchestratorDefaultMaxWorkers
	}

	startTurn := len(turns) + 1
	endTurn := startTurn + turnBudget - 1
	steerExtensions := 0

	cachePrefix := e.orchestratorCachePrefix(instruction, contextText)
	surg := surgeon.NewSurgeon()

	var transcript strings.Builder
	for _, tr := range turns {
		transcript.WriteString(fmt.Sprintf("\n[Turn %d · %s]\nThought: %s\nOutcome: %s\n", tr.Turn, strings.Join(tr.Actions, ", "), tr.Thought, tr.Outcome))
	}
	if len(attempts) > 0 && attempts[len(attempts)-1].Result != nil && !attempts[len(attempts)-1].Result.Passed {
		lastRes := attempts[len(attempts)-1].Result
		transcript.WriteString(fmt.Sprintf("\n[Previous verification failed at stage %q]:\n%s\n",
			lastRes.FailedStage, headUTF8(reflex.FormatDiagnostics(lastRes), 4096)))
	}

	verifiedSinceLastEdit := len(modified) == 0
	lastVerifyPassed := len(attempts) > 0 && attempts[len(attempts)-1].Result != nil && attempts[len(attempts)-1].Result.Passed
	reviewedSinceLastEdit := false
	coordinatorSummary := ""
	currentFocus := ""
	if len(turns) > 0 {
		currentFocus = turns[len(turns)-1].Focus
	}
	doneLoop := false

	for turn := startTurn; turn <= endTurn; turn++ {
		if err := ctx.Err(); err != nil {
			return report, errors.Join(err, save())
		}
		incomingSteers := e.drainSteers()
		for _, message := range incomingSteers {
			transcript.WriteString("\n[Human direction for the group]\n" + message + "\n")
			e.emit(ProgressEvent{Stage: "human_steer", Message: message})
		}
		tailPrompt := orchestratorTailPrompt(
			turn, endTurn, checklist, modified,
			verifiedSinceLastEdit, lastVerifyPassed, reviewedSinceLastEdit,
			transcript.String(), "",
		)
		dec, err := e.askOrchestratorDecision(ctx, turn, cachePrefix, tailPrompt)
		if err != nil {
			return report, errors.Join(err, save())
		}

		if dec.Focus != "" {
			currentFocus = dec.Focus
		}
		if len(dec.Checklist) > 0 {
			checklist = dec.Checklist
		}
		if dec.Focus != "" || len(dec.Checklist) > 0 {
			msg := currentFocus
			if msg == "" {
				msg = fmt.Sprintf("Turn %d: %s", turn, dec.Action)
			}
			e.emit(ProgressEvent{
				Stage:     "orchestrator_focus",
				Message:   msg,
				Focus:     currentFocus,
				Checklist: cloneChecklist(checklist),
			})
		}

		updatePlanFromDecision(plan, dec)

		turnRec := OrchestratorTurnRecord{
			Turn:    turn,
			Focus:   currentFocus,
			Thought: clip(dec.Thought, 400),
			Actions: []string{dec.Action},
		}

		e.emit(ProgressEvent{
			Stage:     "orchestrator_action",
			StepIndex: turn,
			Message:   fmt.Sprintf("[Turn %d/%d] %s", turn, endTurn, dec.Action),
			Focus:     currentFocus,
			Checklist: cloneChecklist(checklist),
		})

		doneLoop = false
		switch dec.Action {
		case "lookup":
			obs := e.runOrchestratorLookup(ctx, wt.Path, dec.Lookup)
			transcript.WriteString(fmt.Sprintf("\n[Turn %d · lookup]%s", turn, obs))
			turnRec.Outcome = "lookup completed"

		case "hire_agent":
			hired, obs := e.runOrchestratorHire(dec.Hire)
			transcript.WriteString(fmt.Sprintf("\n[Turn %d · hire_agent]\n%s\n", turn, obs))
			if hired != nil {
				turnRec.Outcome = fmt.Sprintf("hired @%s (%s)", hired.ID, hired.Name)
			} else {
				turnRec.Outcome = firstLine(obs)
			}

		case "consult_agent":
			obs, cErr := e.runOrchestratorConsult(ctx, wt, dec.Consult, modified)
			if cErr != nil {
				transcript.WriteString(fmt.Sprintf("\n[Turn %d · consult_agent failed]\n%v\n", turn, cErr))
				turnRec.Outcome = "consult failed: " + firstLine(cErr.Error())
			} else {
				transcript.WriteString(fmt.Sprintf("\n[Turn %d · consult_agent]\n%s\n", turn, obs))
				turnRec.Outcome = firstLine(obs)
			}

		case "spawn_workers":
			obs, wErr := e.runOrchestratorWorkers(ctx, wt.Path, wt, surg, dec.Workers, &modified, &report.Steps, maxWorkers)
			if wErr != nil {
				return report, errors.Join(wErr, save())
			}
			if hasCoderWorker(dec.Workers) {
				verifiedSinceLastEdit = false
				lastVerifyPassed = false
				reviewedSinceLastEdit = false
			}
			transcript.WriteString(fmt.Sprintf("\n[Turn %d · spawn_workers]%s", turn, obs))
			turnRec.Outcome = fmt.Sprintf("dispatched %d worker(s)", len(dec.Workers))

		case "edit":
			obs, stepErr := e.runOrchestratorEdit(ctx, wt.Path, surg, turn, dec.Edit, &modified, &report.Steps)
			if stepErr != nil {
				return report, errors.Join(stepErr, save())
			}
			verifiedSinceLastEdit = false
			lastVerifyPassed = false
			reviewedSinceLastEdit = false
			transcript.WriteString(fmt.Sprintf("\n[Turn %d · edit]\n%s\n", turn, obs))
			turnRec.Outcome = obs

		case "create":
			obs, stepErr := e.runOrchestratorCreate(ctx, wt.Path, surg, turn, dec.Create, &modified, &report.Steps)
			if stepErr != nil {
				return report, errors.Join(stepErr, save())
			}
			verifiedSinceLastEdit = false
			lastVerifyPassed = false
			reviewedSinceLastEdit = false
			transcript.WriteString(fmt.Sprintf("\n[Turn %d · create]\n%s\n", turn, obs))
			turnRec.Outcome = obs

		case "delete":
			obs, stepErr := e.runOrchestratorDelete(ctx, wt.Path, turn, dec.Delete, &modified, &report.Steps)
			if stepErr != nil {
				return report, errors.Join(stepErr, save())
			}
			verifiedSinceLastEdit = false
			lastVerifyPassed = false
			reviewedSinceLastEdit = false
			transcript.WriteString(fmt.Sprintf("\n[Turn %d · delete]\n%s\n", turn, obs))
			turnRec.Outcome = obs

		case "verify":
			if e.Mode != core.ModeExecute {
				msg := fmt.Sprintf("Verification skipped: %s mode does not execute repository commands.", e.Mode)
				transcript.WriteString(fmt.Sprintf("\n[Turn %d · verify]\n%s\n", turn, msg))
				turnRec.Outcome = msg
			} else {
				res, noPipeline := e.runOrchestratorVerifyOnce(ctx, wt.Path, modified, &attempts, report)
				verifiedSinceLastEdit = true
				lastVerifyPassed = !noPipeline && res != nil && res.Passed
				diagMsg := formatOrchestratorVerifyObservation(wt.Path, surg, res, noPipeline, modified)
				report.Steps = append(report.Steps, StepReport{
					SubtaskID: fmt.Sprintf("turn-%d-verify", turn),
					Action:    architect.ActionVerify,
					Success:   lastVerifyPassed,
					Message:   firstLine(diagMsg),
				})
				transcript.WriteString(fmt.Sprintf("\n[Turn %d · verify]\n%s\n", turn, diagMsg))
				turnRec.Outcome = firstLine(diagMsg)
			}

		case "start_app":
			obs := e.runOrchestratorStartApp(ctx, wt.Path, plan, dec.StartApp)
			transcript.WriteString(fmt.Sprintf("\n[Turn %d · start_app]\n%s\n", turn, obs))
			turnRec.Outcome = firstLine(obs)

		case "review":
			reviewMsg, blocker, revErr := e.runOrchestratorReview(ctx, wt, instruction, modified)
			reviewedSinceLastEdit = true
			if revErr != nil {
				reviewMsg = "Review skipped/unavailable: " + revErr.Error()
			} else if blocker != "" {
				reviewMsg = "Review found blockers:\n" + blocker + "\n" + reviewMsg
			}
			transcript.WriteString(fmt.Sprintf("\n[Turn %d · review]\n%s\n", turn, reviewMsg))
			turnRec.Outcome = firstLine(reviewMsg)
			if strings.TrimSpace(reviewMsg) != "" {
				e.emit(ProgressEvent{Stage: "agent_message", Actor: "Quality Reviewer", Message: clip(strings.TrimSpace(reviewMsg), 1400)})
			}

		case "finish":
			coordinatorSummary = strings.TrimSpace(dec.Summary)
			if e.Mode != core.ModeExecute {
				turnRec.Outcome = "finished (" + string(e.Mode) + ")"
				doneLoop = true
				break
			}

			prof := e.Profile(wt.Path)
			noPipeline := len(prof.Stages) == 0
			if noPipeline {
				_, _ = e.runOrchestratorVerifyOnce(ctx, wt.Path, modified, &attempts, report)
				verifiedSinceLastEdit = true
				lastVerifyPassed = false
				turnRec.Outcome = "no verification pipeline detected"
				doneLoop = true
				break
			}

			if !verifiedSinceLastEdit || !lastVerifyPassed {
				e.emit(ProgressEvent{Stage: "verifying", Message: "Verifying isolated changes"})
				engine := reflex.NewReflexEngineForProfile(wt.Path, e.Reflex.MaxRetries, prof)
				engine.Verifier.Sandbox = e.Sandbox
				engine.Verifier.OnlyFiles = modified
				moreAttempts, verifyErr := engine.Run(ctx, func(ctx context.Context, diagnostics string) error {
					rErr := e.repairWithReflex(ctx, wt.Path, surg, diagnostics, &modified)
					engine.Verifier.OnlyFiles = modified
					if rErr == nil {
						e.Pending = nil
					}
					return errors.Join(rErr, save())
				})
				attempts = append(attempts, moreAttempts...)
				report.ReflexAttempts = attempts
				if len(attempts) > 0 && attempts[len(attempts)-1].Result != nil {
					report.Diagnostics = compareDiagnostics(report.Baseline, attempts[len(attempts)-1].Result)
				}
				verifiedSinceLastEdit = true
				lastVerifyPassed = verifyErr == nil && len(moreAttempts) > 0 && moreAttempts[len(moreAttempts)-1].Result.Passed
				if !lastVerifyPassed {
					var lastRes *reflex.VerificationResult
					if len(attempts) > 0 {
						lastRes = attempts[len(attempts)-1].Result
					}
					diagMsg := formatOrchestratorVerifyObservation(wt.Path, surg, lastRes, false, modified)
					if verifyErr != nil && !strings.Contains(diagMsg, verifyErr.Error()) {
						diagMsg += "\nRepair error: " + verifyErr.Error()
					}
					if turn < endTurn {
						transcript.WriteString(fmt.Sprintf("\n[Turn %d · finish rejected: verification failed]\n%s\nFix the failures before finishing.\n", turn, diagMsg))
						turnRec.Outcome = "finish rejected: verification failed"
						break
					}
					turnRec.Outcome = "verification failed at max turns"
					doneLoop = true
					break
				}
			}

			checks, accepted := acceptanceSnapshot(wt.Path, plan, lastVerifyPassed, wt, e.pageVisitor(ctx, wt.Path), false)
			report.Acceptance = checks
			if !accepted && turn < endTurn {
				transcript.WriteString(fmt.Sprintf("\n[Turn %d · finish rejected: acceptance criteria unmet]\n%s\n", turn, formatUnmetAcceptance(checks)))
				turnRec.Outcome = "finish rejected: acceptance unmet"
				break
			}

			if e.OrchestratorReviewGate && len(modified) > 0 && !reviewedSinceLastEdit && turn < endTurn {
				reviewMsg, blocker, revErr := e.runOrchestratorReview(ctx, wt, instruction, modified)
				reviewedSinceLastEdit = true
				if revErr == nil && blocker != "" {
					transcript.WriteString(fmt.Sprintf("\n[Turn %d · finish rejected by review gate]\n%s\n%s\n", turn, blocker, reviewMsg))
					turnRec.Outcome = "finish rejected by review gate"
					break
				}
			}

			turnRec.Outcome = "finished"
			doneLoop = true
		}

		lateSteers := e.drainSteers()
		for _, message := range lateSteers {
			transcript.WriteString("\n[Human direction for the group]\n" + message + "\n")
			e.emit(ProgressEvent{Stage: "human_steer", Message: message})
		}
		if len(lateSteers) > 0 {
			turnRec.Actions = append(turnRec.Actions, "human_steer")
			if doneLoop {
				doneLoop = false
				coordinatorSummary = ""
			}
			if turn == endTurn && steerExtensions < 3 {
				endTurn++
				steerExtensions++
			}
		}
		if len(incomingSteers) > 0 && len(lateSteers) == 0 {
			turnRec.Actions = append(turnRec.Actions, "human_steer")
		}
		if doneLoop && coordinatorSummary != "" {
			e.emit(ProgressEvent{Stage: "agent_message", Actor: e.leadActorName(), AgentID: e.LeadAgentID, Message: clip(coordinatorSummary, 1800)})
		}
		turns = append(turns, turnRec)
		if saveErr := save(); saveErr != nil {
			return report, saveErr
		}
		if doneLoop {
			break
		}
	}

	syncSubtasksFromReport(plan, report.Steps)

	if !doneLoop {
		report.Passed = false
		e.Phase = "failed"
		report.Summary = fmt.Sprintf("Task stopped before completion: reached maximum turns (%d).", endTurn)
		if coordinatorSummary != "" {
			report.Summary = coordinatorSummary + "\n\n" + report.Summary
		}
		if err := e.finalizeReportChanges(ctx, wt, plan, instruction, modified, report, save); err != nil {
			return report, err
		}
		return report, nil
	}

	switch e.Mode {
	case core.ModePreview:
		e.Phase = "preview"
		report.Summary = "Preview prepared in isolated worktree. No repository commands were executed; verification and apply are still required."
		if coordinatorSummary != "" {
			report.Summary = coordinatorSummary + "\n\n" + report.Summary
		}
	case core.ModeUnverified:
		var accepted bool
		report.Unverified = true
		report.Acceptance, accepted = acceptanceSnapshot(wt.Path, plan, false, wt, nil, true)
		report.Passed = accepted
		e.Phase = "failed"
		if accepted {
			e.Phase = "ready"
		}
		report.Summary = e.formatOrchestratorSummary(instruction, coordinatorSummary, plan, report.Steps, checklist, false, time.Since(start))
		report.Summary += "\nUNVERIFIED: no install, build, test or browser check was run. Review the diff before applying."
		for _, check := range report.Acceptance {
			label := "PASS"
			if !check.Passed {
				label = "FAIL"
			}
			report.Summary += "\nAcceptance " + label + ": " + check.Criterion + " — " + check.Evidence
		}
		if report.Passed {
			report.Summary += "\nChanges are retained in the worktree. Explicit apply is required."
		}
	default:
		prof := e.Profile(wt.Path)
		noPipeline := len(prof.Stages) == 0
		if !verifiedSinceLastEdit {
			if noPipeline {
				_, _ = e.runOrchestratorVerifyOnce(ctx, wt.Path, modified, &attempts, report)
				lastVerifyPassed = false
			} else {
				e.emit(ProgressEvent{Stage: "verifying", Message: "Verifying isolated changes"})
				engine := reflex.NewReflexEngineForProfile(wt.Path, e.Reflex.MaxRetries, prof)
				engine.Verifier.Sandbox = e.Sandbox
				engine.Verifier.OnlyFiles = modified
				moreAttempts, verifyErr := engine.Run(ctx, func(ctx context.Context, diagnostics string) error {
					rErr := e.repairWithReflex(ctx, wt.Path, surg, diagnostics, &modified)
					engine.Verifier.OnlyFiles = modified
					if rErr == nil {
						e.Pending = nil
					}
					return errors.Join(rErr, save())
				})
				attempts = append(attempts, moreAttempts...)
				report.ReflexAttempts = attempts
				lastVerifyPassed = verifyErr == nil && len(moreAttempts) > 0 && moreAttempts[len(moreAttempts)-1].Result.Passed
			}
		}
		if len(attempts) > 0 && attempts[len(attempts)-1].Result != nil {
			report.Diagnostics = compareDiagnostics(report.Baseline, attempts[len(attempts)-1].Result)
		}
		verified := !noPipeline && lastVerifyPassed && len(attempts) > 0 && attempts[len(attempts)-1].Result != nil && attempts[len(attempts)-1].Result.Passed
		var accepted bool
		report.Acceptance, accepted = acceptanceSnapshot(wt.Path, plan, verified, wt, e.pageVisitor(ctx, wt.Path), false)
		if !accepted && verified {
			e.repairUnmetAcceptance(ctx, wt.Path, surg, plan, wt, &modified, &report.Steps, save)
			report.Acceptance, accepted = acceptanceSnapshot(wt.Path, plan, verified, wt, e.pageVisitor(ctx, wt.Path), false)
		}
		report.Passed = verified && accepted

		hookMsg := ""
		if hookCtx, hookErr := e.runLifecycleHooks(ctx, HookPostVerify, "", instruction); hookErr != nil {
			report.Passed = false
			hookMsg = "\nPostVerify Hook Denied: " + hookErr.Error()
		} else if hookCtx != "" {
			hookMsg = "\nPostVerify Hook: " + hookCtx
		}
		if report.Passed {
			e.Phase = "ready"
			for idx := range checklist {
				if checklist[idx].Status == "in_progress" {
					checklist[idx].Status = "done"
				}
			}
			report.Checklist = cloneChecklist(checklist)
		} else {
			e.Phase = "failed"
		}
		e.emit(ProgressEvent{Stage: "verified", Passed: report.Passed, Checklist: cloneChecklist(checklist), Message: "Verification and acceptance checks complete", Duration: time.Since(start)})
		report.Summary = e.formatOrchestratorSummary(instruction, coordinatorSummary, plan, report.Steps, checklist, verified, time.Since(start)) + hookMsg
		for _, check := range report.Acceptance {
			label := "PASS"
			if !check.Passed {
				label = "FAIL"
			}
			report.Summary += "\nAcceptance " + label + ": " + check.Criterion + " — " + check.Evidence
		}
		if len(attempts) > 0 {
			if last := attempts[len(attempts)-1].Result; last != nil && last.Sandbox != "" {
				report.Summary += "\nSandbox: " + last.Sandbox
			}
		}
		if report.Diagnostics != nil {
			d := report.Diagnostics
			report.Summary += fmt.Sprintf("\nDiagnostics: %d observed before, %d not observed before, %d no longer observed. Baseline stopped at: %s.\n", len(d.ObservedBefore), len(d.NotObservedBefore), len(d.NoLongerObserved), d.BaselineFailedStage)
		}
		if report.Passed {
			report.Summary += "\nChanges are retained in the worktree. Explicit apply is required."
		}
	}

	if err := e.finalizeReportChanges(ctx, wt, plan, instruction, modified, report, save); err != nil {
		return report, err
	}
	return report, nil
}

func (e *Executor) drainSteers() []string {
	if e.OnSteer == nil {
		return nil
	}
	return e.OnSteer()
}

func hasCoderWorker(specs []workerSpec) bool {
	for _, s := range specs {
		if normalizeWorkerRole(s.Role) == workerRoleCoder {
			return true
		}
	}
	return false
}

func updatePlanFromDecision(plan *architect.ExecutionPlan, dec *orchestratorDecision) {
	if plan == nil || dec == nil {
		return
	}
	if obj := strings.TrimSpace(dec.Objective); obj != "" {
		plan.Objective = obj
	}
	if len(dec.AcceptanceCriteria) > 0 {
		var criteria []string
		for _, c := range dec.AcceptanceCriteria {
			if t := strings.TrimSpace(c); t != "" {
				criteria = append(criteria, t)
			}
		}
		if len(criteria) > 0 {
			plan.AcceptanceCriteria = criteria
		}
	}
	if len(dec.Checks) > 0 {
		var valid []architect.AcceptanceCheck
		criteriaSet := make(map[string]bool)
		for _, c := range plan.AcceptanceCriteria {
			criteriaSet[c] = true
		}
		for _, chk := range dec.Checks {
			if strings.TrimSpace(chk.Criterion) == "" {
				continue
			}
			switch chk.Kind {
			case "file_exists", "file_absent", "unchanged", "contains", "not_contains", "go_symbol":
				if !filepath.IsLocal(chk.File) || filepath.Clean(chk.File) == "." || surgeon.AllowedPath(chk.File) != nil {
					continue
				}
				if (chk.Kind == "contains" || chk.Kind == "not_contains" || chk.Kind == "go_symbol") && chk.Value == "" {
					continue
				}
			case "only_changes":
				if len(chk.Files) == 0 {
					continue
				}
				bad := false
				for _, f := range chk.Files {
					if !filepath.IsLocal(f) || filepath.Clean(f) == "." || surgeon.AllowedPath(f) != nil {
						bad = true
						break
					}
				}
				if bad {
					continue
				}
			case "verification":
				if strings.TrimSpace(chk.Value) == "" {
					chk.Value = "all"
				}
			case "browser":
				if strings.TrimSpace(chk.Value) == "" {
					continue
				}
			default:
				continue
			}
			if !criteriaSet[chk.Criterion] {
				plan.AcceptanceCriteria = append(plan.AcceptanceCriteria, chk.Criterion)
				criteriaSet[chk.Criterion] = true
			}
			valid = append(valid, chk)
		}
		if len(valid) > 0 {
			plan.Checks = valid
		}
	}
	if len(dec.RunCommands) > 0 {
		var cmds []architect.RunCommand
		for _, rc := range dec.RunCommands {
			cmd := strings.TrimSpace(rc.Command)
			if cmd == "" {
				continue
			}
			kind := strings.ToLower(strings.TrimSpace(rc.Kind))
			switch kind {
			case "app", "dev", "preview", "build", "test":
			default:
				kind = "dev"
			}
			port := rc.Port
			if port < 1 || port > 65535 {
				port = 0
			}
			cmds = append(cmds, architect.RunCommand{
				Command:   cmd,
				Purpose:   strings.TrimSpace(rc.Purpose),
				Kind:      kind,
				Port:      port,
				Dir:       strings.TrimSpace(rc.Dir),
				AutoStart: rc.AutoStart,
			})
			if len(cmds) == 4 {
				break
			}
		}
		if len(cmds) > 0 {
			plan.RunCommands = cmds
		}
	}
}

func syncSubtasksFromReport(plan *architect.ExecutionPlan, steps []StepReport) {
	if plan == nil {
		return
	}
	if len(steps) == 0 {
		plan.Subtasks = []architect.Subtask{{
			ID:          "orchestrator-complete",
			Action:      architect.ActionVerify,
			Description: plan.Objective,
		}}
		return
	}
	subtasks := make([]architect.Subtask, 0, len(steps))
	for _, s := range steps {
		subtasks = append(subtasks, architect.Subtask{
			ID:          s.SubtaskID,
			Action:      s.Action,
			TargetFile:  s.TargetFile,
			Description: s.Message,
		})
	}
	plan.Subtasks = subtasks
}

func (e *Executor) runOrchestratorLookup(ctx context.Context, root string, req *orchestratorLookup) string {
	if req == nil {
		return "\n(no lookup fields supplied)\n"
	}
	var out strings.Builder
	if len(req.Grep)+len(req.Glob)+len(req.Read)+len(req.Symbol) > 0 {
		text, labels := e.codeLookupIn(ctx, root, req.Grep, req.Glob, req.Read, req.Symbol...)
		for _, label := range labels {
			e.ResearchSources = append(e.ResearchSources, research.Source{Query: "code " + label})
			e.emit(ProgressEvent{Stage: "research_source", Message: "code " + label})
		}
		if strings.TrimSpace(text) != "" {
			e.appendReadContext(text)
		}
		out.WriteString(text)
	}
	if e.Research != nil && len(req.Fetch)+len(req.Search) > 0 {
		sources := e.Research.Run(ctx, research.Request{Fetch: req.Fetch, Search: req.Search})
		for _, s := range sources {
			label := s.URL
			if s.Query != "" {
				label = "search: " + s.Query
			}
			if s.Error != "" {
				e.emit(ProgressEvent{Stage: "research_source", Message: label + " — " + s.Error})
			} else {
				e.emit(ProgressEvent{Stage: "research_source", Message: fmt.Sprintf("%s — %d bytes", label, s.Bytes)})
			}
		}
		e.ResearchSources = append(e.ResearchSources, sources...)
		out.WriteString(research.Context(sources))
	}
	if out.Len() == 0 {
		return "\n(no lookup matches or sources found)\n"
	}
	return out.String()
}

func (e *Executor) runOrchestratorEdit(
	ctx context.Context,
	base string,
	surg *surgeon.Surgeon,
	turn int,
	edit *orchestratorEdit,
	modified *[]string,
	steps *[]StepReport,
) (string, error) {
	if edit == nil || strings.TrimSpace(edit.TargetFile) == "" {
		return "edit skipped: target_file is required", nil
	}
	target := filepath.ToSlash(strings.TrimSpace(edit.TargetFile))
	if err := surgeon.AllowedPath(target); err != nil {
		return "", err
	}
	if hookCtx, hookErr := e.runLifecycleHooks(ctx, HookPrePatch, target, "patch"); hookErr != nil {
		return "", hookErr
	} else if hookCtx != "" && edit.Instruction != "" {
		edit.Instruction += "\n" + hookCtx
	}

	stepID := fmt.Sprintf("turn-%d-edit", turn)
	e.emit(ProgressEvent{Stage: "step_start", StepIndex: len(*steps) + 1, Message: fmt.Sprintf("[patch] %s — %s", stepID, target)})

	content, hash, err := surg.ReadWorkspaceFile(base, target)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return fmt.Sprintf("edit failed: %s does not exist (use action \"create\" instead)", target), nil
		}
		return "", err
	}
	e.rememberRead(target, content)

	var applyErr error
	if len(edit.Edits) > 0 {
		combined, _, edErr := applyEdits(content, edit.Edits)
		applyErr = edErr
		if applyErr == nil {
			_, applyErr = surg.PatchWorkspaceFile(base, target, surgeon.PatchOperation{
				BaseHash:   hash,
				OldContent: content,
				NewContent: combined,
			}, func(before, after surgeon.FileState) error {
				if e.mutation != nil {
					return e.mutation(target, before, after)
				}
				return nil
			})
		}
	} else if edit.OldContent != "" {
		_, applyErr = surg.PatchWorkspaceFile(base, target, surgeon.PatchOperation{
			BaseHash:   hash,
			OldContent: edit.OldContent,
			NewContent: edit.NewContent,
		}, func(before, after surgeon.FileState) error {
			if e.mutation != nil {
				return e.mutation(target, before, after)
			}
			return nil
		})
	} else {
		applyErr = surgeon.ErrEmptyTarget
	}

	if applyErr != nil && (retryablePatch(applyErr) || edit.Instruction != "") && (edit.Instruction != "" || len(e.directiveCandidates()) > 0) {
		instr := edit.Instruction
		if instr == "" {
			instr = "Apply the intended surgical edit cleanly."
		}
		prompt := fmt.Sprintf("Provide surgical patch for %s.\nInstruction: %s%s\nCurrent File Content:\n[source]\n%s\n[/source]\n%s",
			target, instr, acceptanceHintsForFile(e.CurrentPlan, target), promptSourceSnippet(target, content), patchFormat)
		_, applyErr = e.patchWithRetry(ctx, base, surg, target, hash, false, prompt)
	}

	sr := StepReport{SubtaskID: stepID, Action: architect.ActionPatch, TargetFile: target}
	if applyErr != nil {
		sr.Message = applyErr.Error()
		*steps = append(*steps, sr)
		e.emit(ProgressEvent{Stage: "step_done", StepIndex: len(*steps), Step: &sr, Message: sr.Message})
		if errors.Is(applyErr, context.Canceled) || errors.Is(applyErr, context.DeadlineExceeded) {
			return "", applyErr
		}
		return fmt.Sprintf("edit failed on %s: %v", target, applyErr), nil
	}

	if updated, _, readErr := surg.ReadWorkspaceFile(base, target); readErr == nil {
		e.rememberRead(target, updated)
	}
	e.Pending = nil
	appendModifiedFile(modified, target)
	sr.Success = true
	sr.Message = fmt.Sprintf("patch %s", target)
	*steps = append(*steps, sr)
	e.emit(ProgressEvent{Stage: "step_done", StepIndex: len(*steps), Step: &sr, Message: sr.Message})
	return sr.Message, nil
}

func (e *Executor) runOrchestratorCreate(
	ctx context.Context,
	base string,
	surg *surgeon.Surgeon,
	turn int,
	cr *orchestratorCreate,
	modified *[]string,
	steps *[]StepReport,
) (string, error) {
	if cr == nil || strings.TrimSpace(cr.TargetFile) == "" {
		return "create skipped: target_file is required", nil
	}
	target := filepath.ToSlash(strings.TrimSpace(cr.TargetFile))
	if err := surgeon.AllowedPath(target); err != nil {
		return "", err
	}
	if _, hookErr := e.runLifecycleHooks(ctx, HookPrePatch, target, "create"); hookErr != nil {
		return "", hookErr
	}

	stepID := fmt.Sprintf("turn-%d-create", turn)
	e.emit(ProgressEvent{Stage: "step_start", StepIndex: len(*steps) + 1, Message: fmt.Sprintf("[create] %s — %s", stepID, target)})

	existing, shownHash, exists, err := readCreateTarget(surg, base, target)
	if err != nil {
		return "", err
	}
	if exists {
		e.rememberRead(target, existing)
	}

	fileContent := cr.FileContent
	if fileContent == "" {
		instr := cr.Instruction
		if instr == "" {
			instr = "Create file " + target
		}
		dir, askErr := e.askDirective(ctx, createPrompt(target, instr, acceptanceHintsForFile(e.CurrentPlan, target), existing, exists))
		if askErr != nil {
			sr := StepReport{SubtaskID: stepID, Action: architect.ActionCreate, TargetFile: target, Message: askErr.Error()}
			*steps = append(*steps, sr)
			e.emit(ProgressEvent{Stage: "step_done", StepIndex: len(*steps), Step: &sr, Message: sr.Message})
			return "", askErr
		}
		fileContent = dir.FileContent
		if fileContent == "" {
			fileContent = dir.NewContent
		}
	}
	fileContent = sanitizeCodexPatchContent(target, fileContent)
	fileContent = surgeon.FormatGoIfValid(target, fileContent)
	if err := e.writeCreated(base, target, fileContent, shownHash); err != nil {
		return "", err
	}
	e.rememberRead(target, fileContent)
	e.Pending = nil
	appendModifiedFile(modified, target)

	sr := StepReport{SubtaskID: stepID, Action: architect.ActionCreate, TargetFile: target, Success: true, Message: "create " + target}
	*steps = append(*steps, sr)
	e.emit(ProgressEvent{Stage: "step_done", StepIndex: len(*steps), Step: &sr, Message: sr.Message})
	return sr.Message, nil
}

func (e *Executor) runOrchestratorDelete(
	ctx context.Context,
	base string,
	turn int,
	del *orchestratorDelete,
	modified *[]string,
	steps *[]StepReport,
) (string, error) {
	if del == nil || strings.TrimSpace(del.TargetFile) == "" {
		return "delete skipped: target_file is required", nil
	}
	target := filepath.ToSlash(strings.TrimSpace(del.TargetFile))
	if err := surgeon.AllowedPath(target); err != nil {
		return "", err
	}
	if _, hookErr := e.runLifecycleHooks(ctx, HookPrePatch, target, "delete"); hookErr != nil {
		return "", hookErr
	}

	stepID := fmt.Sprintf("turn-%d-delete", turn)
	e.emit(ProgressEvent{Stage: "step_start", StepIndex: len(*steps) + 1, Message: fmt.Sprintf("[delete] %s — %s", stepID, target)})

	before, err := surgeon.StateInRoot(base, target)
	if err != nil {
		return "", err
	}
	if e.mutation != nil {
		if err := e.mutation(target, before, surgeon.FileState{}); err != nil {
			return "", err
		}
	}
	if err := surgeon.RemoveInRoot(base, target); err != nil {
		return "", err
	}
	e.Pending = nil
	appendModifiedFile(modified, target)

	sr := StepReport{SubtaskID: stepID, Action: architect.ActionDelete, TargetFile: target, Success: true, Message: "delete " + target}
	*steps = append(*steps, sr)
	e.emit(ProgressEvent{Stage: "step_done", StepIndex: len(*steps), Step: &sr, Message: sr.Message})
	return sr.Message, nil
}

func (e *Executor) runOrchestratorStartApp(ctx context.Context, root string, plan *architect.ExecutionPlan, spec *orchestratorStartApp) string {
	if spec == nil || strings.TrimSpace(spec.Command) == "" {
		return "start_app failed: command is required"
	}
	if !e.Trusted {
		return "start_app rejected: workspace is not trusted yet (ask user to click Trust Repo)"
	}
	if e.Mode != core.ModeExecute {
		return fmt.Sprintf("start_app skipped: %s mode does not launch processes", e.Mode)
	}
	candidate := architect.RunCommand{
		Command:   strings.TrimSpace(spec.Command),
		Purpose:   strings.TrimSpace(spec.Purpose),
		Kind:      "dev",
		Port:      spec.Port,
		Dir:       strings.TrimSpace(spec.Dir),
		AutoStart: true,
	}
	if candidate.Purpose == "" {
		candidate.Purpose = "Start dev server"
	}
	validated := ValidateRunCommands(root, []architect.RunCommand{candidate})
	if len(validated) == 0 {
		return fmt.Sprintf("start_app rejected: command %q is not an allowed or valid workspace script in %q", candidate.Command, root)
	}
	chosen := validated[0]
	chosen.AutoStart = true
	if plan != nil {
		replaced := false
		for i := range plan.RunCommands {
			if plan.RunCommands[i].Command == chosen.Command && plan.RunCommands[i].Dir == chosen.Dir {
				plan.RunCommands[i] = chosen
				replaced = true
				break
			}
		}
		if !replaced {
			plan.RunCommands = append(plan.RunCommands, chosen)
		}
	}
	portNote := ""
	if chosen.Port > 0 {
		portNote = fmt.Sprintf(" (port %d)", chosen.Port)
	}
	e.emit(ProgressEvent{
		Stage:   "agent_message",
		Actor:   e.leadActorName(),
		AgentID: e.LeadAgentID,
		Message: fmt.Sprintf("Authorized on trusted workspace: queued `%s`%s for APW Desktop Terminal Runner.", chosen.Command, portNote),
	})
	return fmt.Sprintf("Dev command %q%s validated on trusted workspace and scheduled for automatic start in APW Desktop Terminal Runner. You can now call \"finish\" and share the URL/command with the user.", chosen.Command, portNote)
}

func (e *Executor) runOrchestratorVerifyOnce(
	ctx context.Context,
	root string,
	modified []string,
	attempts *[]reflex.Attempt,
	report *ExecutionReport,
) (*reflex.VerificationResult, bool) {
	e.emit(ProgressEvent{Stage: "verifying", Message: "Running verification pipeline"})
	prof := e.Profile(root)
	noPipeline := len(prof.Stages) == 0
	verifier := reflex.NewVerifierForProfile(root, prof)
	verifier.Sandbox = e.Sandbox
	verifier.OnlyFiles = modified
	res := verifier.Verify(ctx)
	*attempts = append(*attempts, reflex.Attempt{Number: len(*attempts) + 1, Result: res})
	report.ReflexAttempts = *attempts
	report.Diagnostics = compareDiagnostics(report.Baseline, res)
	return res, noPipeline
}

func formatOrchestratorVerifyObservation(root string, surg *surgeon.Surgeon, res *reflex.VerificationResult, noPipeline bool, modified []string) string {
	if noPipeline {
		return "No verification pipeline was detected for this project."
	}
	if res == nil {
		return "Verification produced no result."
	}
	if res.Passed {
		return fmt.Sprintf("Verification PASSED in %v.", res.Duration.Round(time.Millisecond))
	}
	diag := reflex.FormatDiagnostics(res)
	diagFiles := extractDiagnosticFiles(root, diag)
	extra := buildDiagnosticContext(root, surg, "", diagFiles, modified)
	return fmt.Sprintf("Verification FAILED at stage %q:\n%s%s", res.FailedStage, headUTF8(diag, 12*1024), headUTF8(extra, 12*1024))
}

func formatUnmetAcceptance(checks []CheckResult) string {
	var sb strings.Builder
	for _, c := range checks {
		if !c.Passed {
			fmt.Fprintf(&sb, "- FAIL %q: %s\n", c.Criterion, c.Evidence)
		}
	}
	return sb.String()
}

func (e *Executor) runOrchestratorReview(ctx context.Context, wt *surgeon.Worktree, instruction string, modified []string) (string, string, error) {
	e.emit(ProgressEvent{Stage: "orchestrator_review", Message: "Running orchestrator review gate..."})
	var notes []string
	if w := mirrorWarnings(instruction, wt.Path, modified); len(w) > 0 {
		notes = append(notes, "Mirror test warnings: "+strings.Join(w, "; "))
	}
	if len(modified) == 0 {
		notes = append(notes, "No files modified yet.")
		return strings.Join(notes, "\n"), "", nil
	}
	diff, err := wt.DiffFiles(ctx, modified)
	if err != nil {
		return "", "", err
	}
	spec := workerSpec{
		Role:        workerRoleReviewer,
		Name:        "Review Gate",
		Goal:        "Check whether the diff satisfies the user instruction cleanly without regressions or missing edge cases: " + clip(instruction, 400),
		TargetFiles: modified,
	}
	findings, err := e.runReviewerWorker(ctx, wt.Path, spec, diff)
	if err != nil {
		return strings.Join(notes, "\n"), "", err
	}
	var blocker string
	for _, line := range strings.Split(findings, "\n") {
		if strings.HasPrefix(strings.ToUpper(strings.TrimSpace(line)), "BLOCKER:") {
			blocker += line + "\n"
		}
	}
	if len(notes) > 0 {
		findings = strings.Join(notes, "\n") + "\n" + findings
	}
	return findings, strings.TrimSpace(blocker), nil
}

func (e *Executor) formatOrchestratorSummary(
	instruction, coordinatorSummary string,
	plan *architect.ExecutionPlan,
	steps []StepReport,
	checklist []OrchestratorStep,
	passed bool,
	duration time.Duration,
) string {
	var sb strings.Builder
	if coordinatorSummary != "" {
		sb.WriteString(coordinatorSummary)
		sb.WriteString("\n\n")
	}
	sb.WriteString(e.formatReportSummary(instruction, plan, steps, passed, duration))
	if len(checklist) > 0 {
		sb.WriteString("\n#### ✅ Orchestrator Checklist:\n")
		for _, item := range checklist {
			icon := "○"
			switch item.Status {
			case "done":
				icon = "✅"
			case "in_progress":
				icon = "🔄"
			case "failed":
				icon = "❌"
			case "skipped":
				icon = "⏭️"
			}
			sb.WriteString(fmt.Sprintf("- %s %s (`%s`)\n", icon, item.Title, item.Status))
		}
	}
	return sb.String()
}
