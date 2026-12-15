package executor

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/apw-dev/apw-agent/internal/core"
	"github.com/apw-dev/apw-agent/internal/provider/mock"
)

type routedOrchestratorProvider struct {
	mu       sync.Mutex
	handler  func(req core.ModelRequest) (string, error)
	requests []core.ModelRequest
}

func (p *routedOrchestratorProvider) Name() string { return "routed-mock" }
func (p *routedOrchestratorProvider) Close() error { return nil }
func (p *routedOrchestratorProvider) Ask(ctx context.Context, req core.ModelRequest) (*core.ModelResponse, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	p.mu.Lock()
	p.requests = append(p.requests, req)
	p.mu.Unlock()

	content, err := p.handler(req)
	if err != nil {
		return nil, err
	}
	return &core.ModelResponse{
		RequestID:     req.RequestID,
		Provider:      p.Name(),
		ModelObserved: req.Model,
		Content:       content,
		Completed:     true,
		Timestamp:     time.Now(),
	}, nil
}

func setupOrchestratorRepo(t *testing.T) string {
	t.Helper()
	ws := t.TempDir()
	if err := os.WriteFile(filepath.Join(ws, "go.mod"), []byte("module example.com/orch\n\ngo 1.24\n"), 0644); err != nil {
		t.Fatal(err)
	}
	mainSrc := "package main\n\nfunc Greet() string {\n\treturn \"hi\"\n}\n\nfunc main() {}\n"
	if err := os.WriteFile(filepath.Join(ws, "main.go"), []byte(mainSrc), 0644); err != nil {
		t.Fatal(err)
	}
	helperSrc := "package main\n\nfunc Helper() string {\n\treturn \"old\"\n}\n"
	if err := os.WriteFile(filepath.Join(ws, "helper.go"), []byte(helperSrc), 0644); err != nil {
		t.Fatal(err)
	}
	initExecutorRepo(t, ws)
	return ws
}

func TestOrchestrator_MultiTurnWorkersAndVerifyFinish(t *testing.T) {
	ws := setupOrchestratorRepo(t)

	var mu sync.Mutex
	orchTurn := 0
	prov := &routedOrchestratorProvider{
		handler: func(req core.ModelRequest) (string, error) {
			switch {
			case strings.Contains(req.Prompt, "read-only Code Investigator subagent"):
				return `{"summary":"main.go:3 defines Greet(), helper.go:3 defines Helper()"}`, nil
			case strings.Contains(req.Prompt, "Provide surgical patch for main.go"):
				return `{"old_content":"return \"hi\"","new_content":"return \"hello\""}`, nil
			case strings.Contains(req.Prompt, "Provide surgical patch for helper.go"):
				return `{"old_content":"return \"old\"","new_content":"return \"new\""}`, nil
			case strings.Contains(req.Prompt, "reviewer subagent"):
				return "LGTM: Greet and Helper updated cleanly with no regressions.", nil
			case strings.Contains(req.Prompt, "APW_ORCHESTRATOR"):
				mu.Lock()
				orchTurn++
				turn := orchTurn
				mu.Unlock()
				switch turn {
				case 1:
					return `{"thought":"Find relevant files","focus":"Inspecting repository files","checklist":[{"id":"c1","title":"Inspect files","status":"in_progress"},{"id":"c2","title":"Update functions","status":"pending"},{"id":"c3","title":"Verify and review","status":"pending"}],"action":"lookup","lookup":{"glob":["*.go"],"read":[{"file":"main.go","start":1,"end":20}]}}`, nil
				case 2:
					return `{"thought":"Run research and disjoint coder workers in parallel","focus":"Updating Greet and Helper in parallel","checklist":[{"id":"c1","title":"Inspect files","status":"done"},{"id":"c2","title":"Update functions","status":"in_progress"},{"id":"c3","title":"Verify and review","status":"pending"}],"action":"spawn_workers","workers":[{"role":"research","name":"Code Investigator","goal":"Check Greet and Helper call sites"},{"role":"coder","name":"Main Coder","goal":"Change Greet to return hello","target_files":["main.go"]},{"role":"coder","name":"Helper Coder","goal":"Change Helper to return new","target_files":["helper.go"]}]}`, nil
				case 3:
					return `{"thought":"Run Go verification","focus":"Verifying build and tests","checklist":[{"id":"c1","title":"Inspect files","status":"done"},{"id":"c2","title":"Update functions","status":"done"},{"id":"c3","title":"Verify and review","status":"in_progress"}],"action":"verify"}`, nil
				case 4:
					return `{"thought":"Run review gate","focus":"Reviewing changes","action":"review"}`, nil
				default:
					return `{"thought":"Ready to finish","focus":"Task complete","checklist":[{"id":"c1","title":"Inspect files","status":"done"},{"id":"c2","title":"Update functions","status":"done"},{"id":"c3","title":"Verify and review","status":"done"}],"action":"finish","objective":"Update Greet and Helper","acceptance_criteria":["Greet returns hello","Helper returns new"],"checks":[{"criterion":"Greet returns hello","kind":"contains","file":"main.go","value":"return \"hello\""},{"criterion":"Helper returns new","kind":"contains","file":"helper.go","value":"return \"new\""}],"summary":"Updated Greet and Helper cleanly."}`, nil
				}
			default:
				return "", context.Canceled
			}
		},
	}

	ex := New(ws, prov, prov, "mock-arch", "mock-reflex", 1)
	ex.Trusted = true
	ex.OrchestratorMode = OrchestratorAgentic
	ex.OrchestratorMaxTurns = 8
	ex.OrchestratorMaxWorkers = 4
	ex.OrchestratorReviewGate = true

	var stages []string
	var focusEvents []ProgressEvent
	ex.OnProgress = func(ev ProgressEvent) {
		stages = append(stages, ev.Stage)
		if ev.Stage == "orchestrator_focus" {
			focusEvents = append(focusEvents, ev)
		}
	}

	report, err := ex.Execute(context.Background(), "Update Greet and Helper", "")
	if err != nil {
		t.Fatalf("Execute failed: %v", err)
	}
	if !report.Passed {
		t.Fatalf("expected report.Passed = true, summary:\n%s", report.Summary)
	}
	if report.OrchestratorMode != OrchestratorAgentic {
		t.Fatalf("OrchestratorMode = %q, want %q", report.OrchestratorMode, OrchestratorAgentic)
	}
	if len(report.OrchestratorTurns) != 5 {
		t.Fatalf("OrchestratorTurns = %d, want 5", len(report.OrchestratorTurns))
	}
	if len(report.Checklist) != 3 || report.Checklist[2].Status != "done" {
		t.Fatalf("unexpected final checklist: %+v", report.Checklist)
	}
	if len(report.Subagents) != 3 {
		t.Fatalf("expected 3 worker Subagents recorded, got %d: %+v", len(report.Subagents), report.Subagents)
	}
	if len(focusEvents) < 4 {
		t.Fatalf("expected >=4 orchestrator_focus events, got %d", len(focusEvents))
	}
	if !strings.Contains(report.Diff, `return "hello"`) || !strings.Contains(report.Diff, `return "new"`) {
		t.Fatalf("unexpected diff:\n%s", report.Diff)
	}

	applyPreparedTest(t, ex, report)
	gotMain, _ := os.ReadFile(filepath.Join(ws, "main.go"))
	gotHelper, _ := os.ReadFile(filepath.Join(ws, "helper.go"))
	if !strings.Contains(string(gotMain), `return "hello"`) || !strings.Contains(string(gotHelper), `return "new"`) {
		t.Fatalf("Apply did not persist changes:\nmain:\n%s\nhelper:\n%s", gotMain, gotHelper)
	}
}

func TestOrchestrator_FinishVerificationGateLoopsBackOnFailure(t *testing.T) {
	ws := setupOrchestratorRepo(t)

	var seenDiagFeedback bool
	orchTurn := 0
	prov := &routedOrchestratorProvider{
		handler: func(req core.ModelRequest) (string, error) {
			if strings.Contains(req.Prompt, "APW_ORCHESTRATOR") {
				orchTurn++
				switch orchTurn {
				case 1:
					return `{"thought":"Introduce broken identifier","focus":"Editing main.go","checklist":[{"id":"c1","title":"Edit main.go","status":"in_progress"}],"action":"edit","edit":{"target_file":"main.go","old_content":"return \"hi\"","new_content":"return brokenSymbol"}}`, nil
				case 2:
					return `{"thought":"Try finishing early","focus":"Finishing","checklist":[{"id":"c1","title":"Edit main.go","status":"done"}],"action":"finish","summary":"Done prematurely"}`, nil
				case 3:
					if strings.Contains(req.Prompt, "finish rejected: verification failed") {
						seenDiagFeedback = true
					}
					return `{"thought":"Fix brokenSymbol after verification gate rejected finish","focus":"Fixing compile error","checklist":[{"id":"c1","title":"Fix compile error","status":"in_progress"}],"action":"edit","edit":{"target_file":"main.go","old_content":"return brokenSymbol","new_content":"return \"fixed\""}}`, nil
				default:
					return `{"thought":"Finish after fix","focus":"Done","checklist":[{"id":"c1","title":"Fix compile error","status":"done"}],"action":"finish","acceptance_criteria":["builds cleanly"],"summary":"Fixed compile error and verified."}`, nil
				}
			}
			return `{"old_content":"return brokenSymbol","new_content":"return brokenSymbol"}`, nil
		},
	}

	ex := New(ws, prov, prov, "mock-arch", "mock-reflex", 0) // MaxRetries=0 so finish gate loops back to Coordinator
	ex.Trusted = true
	ex.OrchestratorMode = OrchestratorAgentic
	ex.OrchestratorMaxTurns = 6
	ex.OrchestratorReviewGate = false

	report, err := ex.Execute(context.Background(), "Change Greet to return fixed", "")
	if err != nil {
		t.Fatalf("Execute failed: %v", err)
	}
	if !seenDiagFeedback {
		t.Fatal("expected Coordinator turn 3 prompt to include verification failure diagnostics after finish rejection")
	}
	if !report.Passed {
		t.Fatalf("expected report.Passed = true after self-correction, summary:\n%s", report.Summary)
	}
	if len(report.ReflexAttempts) < 2 {
		t.Fatalf("expected >= 2 reflex attempts (rejected finish + passing finish), got %d", len(report.ReflexAttempts))
	}
	if !strings.Contains(report.Diff, `return "fixed"`) {
		t.Fatalf("expected diff to contain fixed return, got:\n%s", report.Diff)
	}
}

func TestOrchestrator_OverlappingCodersSerialized(t *testing.T) {
	ws := setupOrchestratorRepo(t)

	orchTurn := 0
	prov := &routedOrchestratorProvider{
		handler: func(req core.ModelRequest) (string, error) {
			if strings.Contains(req.Prompt, "APW_ORCHESTRATOR") {
				orchTurn++
				if orchTurn == 1 {
					return `{"focus":"Running overlapping coders","action":"spawn_workers","workers":[{"role":"coder","name":"Coder A","goal":"Change hi to stepA","target_files":["main.go"]},{"role":"coder","name":"Coder B","goal":"Change stepA to stepB","target_files":["main.go"]}]}`, nil
				}
				return `{"focus":"Done","action":"finish","acceptance_criteria":["builds cleanly"],"summary":"Both overlapping coders ran sequentially."}`, nil
			}
			if strings.Contains(req.Prompt, "Worker Role: Coder A") {
				return `{"old_content":"return \"hi\"","new_content":"return \"stepA\""}`, nil
			}
			if strings.Contains(req.Prompt, "Worker Role: Coder B") {
				if !strings.Contains(req.Prompt, `return "stepA"`) {
					t.Errorf("Coder B did not observe Coder A's serialized edit in main.go:\n%s", req.Prompt)
				}
				return `{"old_content":"return \"stepA\"","new_content":"return \"stepB\""}`, nil
			}
			return "", context.Canceled
		},
	}

	ex := New(ws, prov, prov, "mock-arch", "mock-reflex", 1)
	ex.Trusted = true
	ex.OrchestratorMode = OrchestratorAgentic
	ex.OrchestratorMaxTurns = 4
	ex.OrchestratorMaxWorkers = 4

	report, err := ex.Execute(context.Background(), "Chain two edits on main.go", "")
	if err != nil {
		t.Fatalf("Execute failed: %v", err)
	}
	if !report.Passed {
		t.Fatalf("expected report.Passed = true, got false:\n%s", report.Summary)
	}
	if !strings.Contains(report.Diff, `return "stepB"`) {
		t.Fatalf("expected final diff to contain stepB, got:\n%s", report.Diff)
	}
}

func TestOrchestrator_MalformedJSONRetry(t *testing.T) {
	ws := setupOrchestratorRepo(t)

	mp := mock.New(
		"not valid json at all",
		`{"focus":"Recovered","action":"finish","acceptance_criteria":["builds cleanly"],"summary":"Recovered after invalid JSON."}`,
	)
	ex := New(ws, mp, mp, "mock-arch", "mock-reflex", 1)
	ex.Trusted = true
	ex.OrchestratorMode = OrchestratorAgentic
	ex.OrchestratorMaxTurns = 3

	report, err := ex.Execute(context.Background(), "Check project", "")
	if err != nil {
		t.Fatalf("Execute failed after malformed JSON retry: %v", err)
	}
	if !report.Passed {
		t.Fatalf("expected report.Passed = true")
	}
	if len(mp.Requests) != 2 {
		t.Fatalf("expected 2 requests (initial + 1 retry), got %d", len(mp.Requests))
	}
	if !strings.Contains(mp.Requests[1].Prompt, "INVALID JSON") {
		t.Fatalf("expected retry prompt to include INVALID JSON feedback")
	}
}

func TestOrchestrator_PreviewAndUnverifiedSkipCommands(t *testing.T) {
	for _, mode := range []core.TaskMode{core.ModePreview, core.ModeUnverified} {
		t.Run(string(mode), func(t *testing.T) {
			ws := setupOrchestratorRepo(t)
			mp := mock.New(
				`{"focus":"Creating note","action":"create","create":{"target_file":"NOTE.md","file_content":"# Note\n"}}`,
				`{"focus":"Verifying skipped","action":"verify"}`,
				`{"focus":"Done","action":"finish","acceptance_criteria":["NOTE.md exists"],"checks":[{"criterion":"NOTE.md exists","kind":"file_exists","file":"NOTE.md"}],"summary":"Created NOTE.md."}`,
			)
			ex := New(ws, mp, mp, "mock-arch", "mock-reflex", 1)
			ex.Trusted = false // preview and unverified must work without trust
			ex.Mode = mode
			ex.OrchestratorMode = OrchestratorAgentic
			ex.OrchestratorMaxTurns = 5

			report, err := ex.Execute(context.Background(), "Create NOTE.md", "")
			if err != nil {
				t.Fatalf("Execute (%s) failed: %v", mode, err)
			}
			if len(report.ReflexAttempts) != 0 {
				t.Fatalf("%s ran %d reflex attempts, expected 0", mode, len(report.ReflexAttempts))
			}
			if !strings.Contains(report.Diff, "# Note") {
				t.Fatalf("%s missing diff:\n%s", mode, report.Diff)
			}
			if mode == core.ModeUnverified {
				if !report.Unverified || !report.Passed {
					t.Fatalf("unverified report = %+v, want Unverified=true Passed=true", report)
				}
			} else if ex.Phase != "preview" {
				t.Fatalf("preview Phase = %q, want preview", ex.Phase)
			}
		})
	}
}

func TestOrchestrator_ProtectedPathRefused(t *testing.T) {
	for _, tc := range []struct {
		name string
		resp string
	}{
		{
			name: "edit .env",
			resp: `{"focus":"Editing secret","action":"edit","edit":{"target_file":".env","old_content":"A=1","new_content":"A=2"}}`,
		},
		{
			name: "worker .git/config",
			resp: `{"focus":"Editing git","action":"spawn_workers","workers":[{"role":"coder","name":"Sneaky","goal":"Touch git","target_files":[".git/config"]}]}`,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ws := setupOrchestratorRepo(t)
			mp := mock.New(tc.resp)
			ex := New(ws, mp, mp, "mock-arch", "mock-reflex", 1)
			ex.Trusted = true
			ex.OrchestratorMode = OrchestratorAgentic
			ex.OrchestratorMaxTurns = 3

			_, err := ex.Execute(context.Background(), "Modify protected file", "")
			if err == nil || !strings.Contains(err.Error(), "protected workspace path") {
				t.Fatalf("expected protected workspace path error, got: %v", err)
			}
		})
	}
}

func TestOrchestrator_ResumeInterruptedTask(t *testing.T) {
	ws := setupOrchestratorRepo(t)

	// Step 1: Run orchestrator with maxTurns = 1 so it interrupts after editing main.go.
	mp1 := mock.New(
		`{"thought":"Edit main.go first","focus":"Editing main.go","checklist":[{"id":"s1","title":"Edit main","status":"in_progress"}],"action":"edit","edit":{"target_file":"main.go","old_content":"return \"hi\"","new_content":"return \"resumed\""}}`,
	)
	ex1 := New(ws, mp1, mp1, "mock-arch", "mock-reflex", 1)
	ex1.Trusted = true
	ex1.OrchestratorMode = OrchestratorAgentic
	ex1.OrchestratorMaxTurns = 1

	rep1, err := ex1.Execute(context.Background(), "Update main.go to resumed", "")
	if err != nil {
		t.Fatalf("first execute failed: %v", err)
	}
	if rep1.Passed {
		t.Fatalf("expected task to stop before completion due to maxTurns=1")
	}

	// Verify checkpoint was saved
	cp, err := FindLatestCheckpoint(ws)
	if err != nil {
		t.Fatalf("FindLatestCheckpoint failed: %v", err)
	}

	// Deliberately simulate legacy checkpoint with no subtasks in Plan
	cp.Plan.Subtasks = nil

	// Step 2: Resume the interrupted task with a new executor
	mp2 := mock.New(
		`{"thought":"Finish task after resume","focus":"Completing task","checklist":[{"id":"s1","title":"Edit main","status":"done"}],"action":"finish","objective":"Update main.go to resumed","acceptance_criteria":["Greet returns resumed"],"checks":[{"criterion":"Greet returns resumed","kind":"contains","file":"main.go","value":"return \"resumed\""}],"summary":"Resumed and finished."}`,
	)
	ex2 := New(ws, mp2, mp2, "mock-arch", "mock-reflex", 1)
	ex2.Trusted = true
	ex2.OrchestratorMode = OrchestratorAgentic
	ex2.OrchestratorMaxTurns = 4

	resumedRep, err := ex2.Resume(context.Background(), *cp)
	if err != nil {
		t.Fatalf("Resume failed: %v", err)
	}
	if !resumedRep.Passed {
		t.Fatalf("expected resumedRep.Passed = true, summary:\n%s", resumedRep.Summary)
	}
	if !strings.Contains(resumedRep.Diff, `return "resumed"`) {
		t.Fatalf("expected diff to contain resumed change, got:\n%s", resumedRep.Diff)
	}

	applyPreparedTest(t, ex2, resumedRep)
	gotMain, _ := os.ReadFile(filepath.Join(ws, "main.go"))
	if !strings.Contains(string(gotMain), `return "resumed"`) {
		t.Fatalf("expected persisted file to contain resumed, got:\n%s", gotMain)
	}
}

func TestOrchestrator_CEOAutoHireConsultAndVerifyFinish(t *testing.T) {
	ws := setupOrchestratorRepo(t)

	var mu sync.Mutex
	orchTurn := 0
	var consultCalled bool

	ceoProv := &routedOrchestratorProvider{
		handler: func(req core.ModelRequest) (string, error) {
			switch {
			case strings.Contains(req.Prompt, "APW_ORCHESTRATOR"):
				if !strings.Contains(req.Prompt, "Lead / CEO Coordinator") {
					t.Fatalf("expected Lead / CEO prompt framing, got:\n%s", req.Prompt[:200])
				}
				mu.Lock()
				orchTurn++
				turn := orchTurn
				mu.Unlock()
				switch turn {
				case 1:
					return `{"thought":"Need a Go specialist for edge cases","focus":"Auto-hiring Go Specialist","action":"hire_agent","hire":{"name":"Go Specialist","role":"Idiomatic Go Engineer","specialty":"coder","provider":"spec-mock","avatar":"cube","color":"#38BDF8","reason":"Need Go optimization"}}`, nil
				case 2:
					return `{"thought":"Consult newly hired Go Specialist before patching","focus":"Consulting @go-specialist","action":"consult_agent","consult":{"agent_id":"go-specialist","topic":"Greet greeting","question":"Should Greet return hello world?"}}`, nil
				case 3:
					return `{"thought":"Apply edit","focus":"Updating main.go","action":"edit","edit":{"target_file":"main.go","old_content":"return \"hi\"","new_content":"return \"hello world\""}}`, nil
				default:
					return `{"thought":"All verified","focus":"Task complete","action":"finish","objective":"Update Greet","acceptance_criteria":["Greet returns hello world"],"checks":[{"criterion":"Greet returns hello world","kind":"contains","file":"main.go","value":"return \"hello world\""}],"summary":"CEO completed task with Go Specialist."}`, nil
				}
			default:
				return `{"old_content":"return \"hi\"","new_content":"return \"hello world\""}`, nil
			}
		},
	}

	specProv := &routedOrchestratorProvider{
		handler: func(req core.ModelRequest) (string, error) {
			mu.Lock()
			consultCalled = true
			mu.Unlock()
			if !strings.Contains(req.Prompt, "Go Specialist") {
				t.Fatalf("expected specialist persona in consult prompt, got: %s", req.Prompt)
			}
			return "Yes — change Greet() to return \"hello world\" in main.go.", nil
		},
	}

	ex := New(ws, ceoProv, ceoProv, "ceo-mock", "ceo-mock", 1)
	ex.Trusted = true
	ex.OrchestratorMode = OrchestratorAgentic
	ex.OrchestratorMaxTurns = 6
	ex.LeadAgentID = "ceo"
	ex.LeadAgentName = "CEO Lead"
	ex.AgentPools = map[string]FailoverCandidate{
		"spec-mock": {Provider: specProv, Model: "spec-model", ProviderKey: "spec-mock"},
	}

	var stages []string
	var actors []string
	ex.OnProgress = func(ev ProgressEvent) {
		stages = append(stages, ev.Stage)
		if ev.Actor != "" {
			actors = append(actors, ev.Actor)
		}
	}

	rep, err := ex.Execute(context.Background(), "Ask specialist and update Greet", "")
	if err != nil {
		t.Fatalf("Execute failed: %v", err)
	}
	if !rep.Passed {
		t.Fatalf("expected Passed=true, summary=%s", rep.Summary)
	}
	if len(rep.HiredAgents) != 1 || rep.HiredAgents[0].ID != "go-specialist" || !rep.HiredAgents[0].Ephemeral {
		t.Fatalf("expected 1 ephemeral hired agent go-specialist, got %+v", rep.HiredAgents)
	}
	if !consultCalled {
		t.Fatal("expected consult_agent to invoke spec-mock provider directly")
	}
	joinedStages := strings.Join(stages, ",")
	if !strings.Contains(joinedStages, "agent_hired") {
		t.Fatalf("expected agent_hired progress event, got %v", stages)
	}
	joinedActors := strings.Join(actors, ",")
	if !strings.Contains(joinedActors, "CEO Lead") || !strings.Contains(joinedActors, "Go Specialist") {
		t.Fatalf("expected CEO Lead and Go Specialist actors, got %v", actors)
	}
}

func TestOrchestrator_ConsultReceivesContextAndSupportsLookup(t *testing.T) {
	ws := setupOrchestratorRepo(t)
	if err := os.WriteFile(filepath.Join(ws, "ui_panel.go"), []byte("package main\nfunc PanelTitle() string { return \"Mycelium DB\" }\n"), 0644); err != nil {
		t.Fatal(err)
	}

	var mu sync.Mutex
	specCalls := 0
	var seenFallbackContext, seenLookupResult bool

	specProv := &routedOrchestratorProvider{
		handler: func(req core.ModelRequest) (string, error) {
			mu.Lock()
			specCalls++
			call := specCalls
			mu.Unlock()
			if call == 1 {
				if !strings.Contains(req.Prompt, "Initial Workspace Context") {
					t.Fatalf("expected consult_agent to receive fallback workspace context, got:\n%s", req.Prompt)
				}
				seenFallbackContext = true
				return `{"lookup":{"read":[{"file":"ui_panel.go","start":1,"end":20}]}}`, nil
			}
			if strings.Contains(req.Prompt, "Mycelium DB") {
				seenLookupResult = true
			}
			return "Reviewed ui_panel.go: PanelTitle returns Mycelium DB.", nil
		},
	}

	ex := New(ws, specProv, specProv, "ceo-mock", "ceo-mock", 1)
	ex.Trusted = true
	ex.TeamAgents = []TeamAgentSpec{{ID: "ui-auditor", Name: "UI Auditor", Role: "UI Specialist", Tier: "specialist", Provider: "spec"}}
	ex.AgentPools = map[string]FailoverCandidate{"spec": {Provider: specProv, Model: "spec-model", ProviderKey: "spec"}}

	reply, err := ex.runOrchestratorConsult(context.Background(), nil, &orchestratorConsultSpec{
		AgentID:  "ui-auditor",
		Topic:    "UI panel review",
		Question: "Check PanelTitle implementation",
	}, nil)
	if err != nil {
		t.Fatalf("runOrchestratorConsult failed: %v", err)
	}
	if !seenFallbackContext || !seenLookupResult {
		t.Fatalf("expected fallback context (%v) and lookup result (%v)", seenFallbackContext, seenLookupResult)
	}
	if !strings.Contains(reply, "PanelTitle returns Mycelium DB") {
		t.Fatalf("unexpected consult reply: %s", reply)
	}
}

func TestReviewSupportsAPWLookupTurn(t *testing.T) {
	ws := t.TempDir()
	if err := os.WriteFile(filepath.Join(ws, "ui.tsx"), []byte("export const Header = () => 'Database Studio';\n"), 0644); err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	calls := 0
	prov := &routedOrchestratorProvider{
		handler: func(req core.ModelRequest) (string, error) {
			mu.Lock()
			calls++
			c := calls
			mu.Unlock()
			if c == 1 {
				return `{"lookup":{"read":[{"file":"ui.tsx","start":1,"end":10}]}}`, nil
			}
			if !strings.Contains(req.Prompt, "Database Studio") {
				t.Fatalf("expected APW lookup result in second review turn, got:\n%s", req.Prompt)
			}
			return "Verified Header renders Database Studio in ui.tsx.", nil
		},
	}
	ex := New(ws, prov, prov, "rev", "rev", 1)
	ex.Mode = core.ModeReview
	rep, err := ex.Execute(context.Background(), "Review header", "")
	if err != nil {
		t.Fatalf("review failed: %v", err)
	}
	if !rep.Passed || !strings.Contains(rep.Summary, "Database Studio") {
		t.Fatalf("unexpected review report: %+v", rep)
	}
	if calls != 2 {
		t.Fatalf("expected 2 calls (lookup + review), got %d", calls)
	}
}

func TestExpandPromptMentionsAttachedFiles(t *testing.T) {
	ws := t.TempDir()
	if err := os.MkdirAll(filepath.Join(ws, "src"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ws, "src", "App.tsx"), []byte("export function App() { return 'ok'; }\n"), 0644); err != nil {
		t.Fatal(err)
	}
	ctxText := expandPromptMentions(ws, "[Attached files: src/App.tsx]\nReview UI", nil)
	if !strings.Contains(ctxText, "Pinned File @src/App.tsx") || !strings.Contains(ctxText, "export function App()") {
		t.Fatalf("expected attached file content pinned, got:\n%s", ctxText)
	}
}

func TestOrchestrator_TrustedPolicyAndStartAppAction(t *testing.T) {
	ws := setupOrchestratorRepo(t)
	if err := os.WriteFile(filepath.Join(ws, "package.json"), []byte(`{"name":"demo","scripts":{"dev":"vite --port 5173"}}`), 0644); err != nil {
		t.Fatal(err)
	}

	var mu sync.Mutex
	turn := 0
	var seenTrustedBanner bool
	prov := &routedOrchestratorProvider{
		handler: func(req core.ModelRequest) (string, error) {
			if strings.Contains(req.Prompt, "Policy Status: TRUSTED") {
				seenTrustedBanner = true
			}
			mu.Lock()
			turn++
			cur := turn
			mu.Unlock()
			if cur == 1 {
				return `{"thought":"Workspace is trusted; start dev server","focus":"Starting dev server","action":"start_app","start_app":{"command":"npm run dev","port":5173,"purpose":"Start Vite dev server"}}`, nil
			}
			return `{"thought":"Scheduled","focus":"Done","action":"finish","summary":"Started npm run dev at http://localhost:5173"}`, nil
		},
	}

	ex := New(ws, prov, prov, "ceo-mock", "ceo-mock", 1)
	ex.Trusted = true
	ex.OrchestratorMode = OrchestratorAgentic
	rep, err := ex.Execute(context.Background(), "start dev please", "")
	if err != nil {
		t.Fatalf("Execute failed: %v", err)
	}
	if !seenTrustedBanner {
		t.Fatal("expected Policy Status: TRUSTED in orchestrator prompt")
	}
	if len(rep.RunCommands) != 1 || rep.RunCommands[0].Command != "npm run dev" || !rep.RunCommands[0].AutoStart || rep.RunCommands[0].Port != 5173 {
		t.Fatalf("expected validated auto_start npm run dev command, got %+v", rep.RunCommands)
	}

	exUntrusted := New(ws, prov, prov, "ceo-mock", "ceo-mock", 1)
	exUntrusted.Trusted = false
	exUntrusted.Mode = core.ModeExecute
	rej := exUntrusted.runOrchestratorStartApp(context.Background(), ws, nil, &orchestratorStartApp{Command: "npm run dev"})
	if !strings.Contains(rej, "not trusted") {
		t.Fatalf("expected untrusted rejection, got %q", rej)
	}
}
