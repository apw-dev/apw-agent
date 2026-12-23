package app

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/apw-dev/apw-agent/internal/architect"
	"github.com/apw-dev/apw-agent/internal/config"
	"github.com/apw-dev/apw-agent/internal/core"
	"github.com/apw-dev/apw-agent/internal/executor"
	"github.com/apw-dev/apw-agent/internal/provider/mock"
	"github.com/apw-dev/apw-agent/internal/session"
	"github.com/apw-dev/apw-agent/internal/store"
)

type testProvider struct {
	ask func(context.Context, core.ModelRequest) (*core.ModelResponse, error)
}

func (p *testProvider) Name() string { return "test" }
func (p *testProvider) Close() error { return nil }
func (p *testProvider) Ask(ctx context.Context, r core.ModelRequest) (*core.ModelResponse, error) {
	return p.ask(ctx, r)
}
func appConfig(t *testing.T) *config.Config {
	t.Helper()
	cfg := &config.Config{Workspace: t.TempDir()}
	cfg.Budget.TaskTimeoutSec = 120
	cfg.Budget.MaxRepairs = 1
	// These tests script every model response; model auditors would consume them.
	cfg.Planning.Audit = executor.AuditStatic
	cfg.Planning.Route = executor.RouteOff
	if err := os.WriteFile(filepath.Join(cfg.Workspace, "main.go"), []byte("package main\n\nfunc Greet() string {\n\treturn \"hi\"\n}\n\nfunc main() {}\n"), 0644); err != nil {
		t.Fatal(err)
	}
	return cfg
}
func awaitStatus(t *testing.T, s *Service, id, owner string, want ...core.TaskStatus) *store.Job {
	t.Helper()
	deadline := time.Now().Add(90 * time.Second)
	for time.Now().Before(deadline) {
		j, err := s.Get(context.Background(), id, owner)
		if err != nil {
			t.Fatal(err)
		}
		for _, status := range want {
			if j.Status == status {
				return j
			}
		}
		if j.Status == core.StatusFailed {
			t.Fatalf("task failed: %s", j.Error)
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("timed out waiting for task status")
	return nil
}
func reviewFactory(provider *testProvider) Factory {
	return func(cfg *config.Config) (*executor.Executor, func(), error) {
		return executor.New(cfg.Workspace, provider, provider, "test", "test", 1), func() {}, nil
	}
}

func TestDurableTasksDeduplicateAndEnforceOwner(t *testing.T) {
	cfg := appConfig(t)
	var mu sync.Mutex
	calls := 0
	p := &testProvider{ask: func(ctx context.Context, r core.ModelRequest) (*core.ModelResponse, error) {
		mu.Lock()
		calls++
		mu.Unlock()
		if !strings.Contains(r.Prompt, "return \"hi\"") {
			t.Error("review lost source content")
		}
		return &core.ModelResponse{Completed: true, Content: "source reviewed"}, nil
	}}
	s, err := Open(context.Background(), cfg, reviewFactory(p))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	r := Request{RequestID: "same-event", Instruction: "review only", Mode: core.ModeReview}
	one, err := s.Submit(context.Background(), "telegram:111", r)
	if err != nil {
		t.Fatal(err)
	}
	two, err := s.Submit(context.Background(), "telegram:111", r)
	if err != nil || one.ID != two.ID {
		t.Fatalf("duplicate created another task: %+v %v", two, err)
	}
	awaitStatus(t, s, one.ID, "telegram:111", core.StatusSucceeded)
	if _, err := s.Apply(context.Background(), one.ID, "telegram:111"); err == nil {
		t.Fatal("source review was accepted as an applyable patch")
	}
	mu.Lock()
	count := calls
	mu.Unlock()
	if count != 1 {
		t.Fatalf("request was executed %d times", count)
	}
	if _, err = s.Get(context.Background(), one.ID, "telegram:222"); err == nil {
		t.Fatal("another owner read the task")
	}
	if err = s.Cancel(context.Background(), one.ID, "telegram:222"); err == nil {
		t.Fatal("another owner cancelled the task")
	}
	if events, err := s.Events(context.Background(), one.ID, "telegram:111", 0); err != nil || len(events) == 0 {
		t.Fatalf("events not persisted: %v", err)
	}
	r.Instruction = "different"
	if _, err = s.Submit(context.Background(), "telegram:111", r); err == nil {
		t.Fatal("reused idempotency key changed an existing task")
	}
}

func TestCancellationAndRestartDoNotAutomaticallyReplayProvider(t *testing.T) {
	for _, cancelByOwner := range []bool{true, false} {
		cfg := appConfig(t)
		started := make(chan struct{})
		var once sync.Once
		p := &testProvider{ask: func(ctx context.Context, _ core.ModelRequest) (*core.ModelResponse, error) {
			once.Do(func() { close(started) })
			<-ctx.Done()
			return nil, ctx.Err()
		}}
		s, err := Open(context.Background(), cfg, reviewFactory(p))
		if err != nil {
			t.Fatal(err)
		}
		initialService := s
		t.Cleanup(func() { _ = initialService.Close() })
		job, err := s.Submit(context.Background(), "local", Request{RequestID: "blocked", Instruction: "review", Mode: core.ModeReview})
		if err != nil {
			t.Fatal(err)
		}
		select {
		case <-started:
		case <-time.After(5 * time.Second):
			t.Fatal("provider did not start")
		}
		if cancelByOwner {
			if err = s.Cancel(context.Background(), job.ID, "local"); err != nil {
				t.Fatal(err)
			}
			awaitStatus(t, s, job.ID, "local", core.StatusCancelled)
		}
		if err = s.Close(); err != nil {
			t.Fatal(err)
		}
		calls := 0
		fresh := &testProvider{ask: func(context.Context, core.ModelRequest) (*core.ModelResponse, error) {
			calls++
			return &core.ModelResponse{Completed: true, Content: "unexpected replay"}, nil
		}}
		s, err = Open(context.Background(), cfg, reviewFactory(fresh))
		if err != nil {
			t.Fatal(err)
		}
		want := core.StatusInterrupted
		if cancelByOwner {
			want = core.StatusCancelled
		}
		j, err := s.Get(context.Background(), job.ID, "local")
		if err != nil || j.Status != want {
			t.Fatalf("restart state: %+v %v", j, err)
		}
		if calls != 0 {
			t.Fatal("restart replayed an uncertain provider request")
		}
		s.Close()
	}
}

func TestExecuteRequiresExplicitApplyAndProtectsConcurrentEdits(t *testing.T) {
	for _, conflict := range []bool{false, true} {
		cfg := appConfig(t)
		cfg.Policy.Trusted = true
		cfg.Orchestrator.Mode = executor.OrchestratorTriad
		if err := os.WriteFile(filepath.Join(cfg.Workspace, "go.mod"), []byte("module example.com/app\n\ngo 1.24\n"), 0644); err != nil {
			t.Fatal(err)
		}
		for _, args := range [][]string{{"init"}, {"config", "user.name", "Test"}, {"config", "user.email", "test@example.com"}, {"config", "commit.gpgsign", "false"}, {"config", "core.autocrlf", "false"}, {"add", "."}, {"commit", "-m", "fixture"}} {
			cmd := exec.Command("git", args...)
			cmd.Dir = cfg.Workspace
			if out, err := cmd.CombinedOutput(); err != nil {
				t.Fatalf("git: %s %v", out, err)
			}
		}
		factory := func(cfg *config.Config) (*executor.Executor, func(), error) {
			plan := architect.ExecutionPlan{Objective: "Greet returns hello", AcceptanceCriteria: []string{"Greet returns hello"}, Checks: []architect.AcceptanceCheck{{Criterion: "Greet returns hello", Kind: "contains", File: "main.go", Value: `return "hello"`}}, Subtasks: []architect.Subtask{{ID: "patch", Action: architect.ActionPatch, TargetFile: "main.go", Instruction: "return hello"}}}
			data, _ := json.Marshal(plan)
			p := mock.New(string(data), `{"old_content":"return \"hi\"","new_content":"return \"hello\""}`)
			return executor.New(cfg.Workspace, p, p, "test", "test", 1), func() {}, nil
		}
		s, err := Open(context.Background(), cfg, factory)
		if err != nil {
			t.Fatal(err)
		}
		initialService := s
		t.Cleanup(func() { _ = initialService.Close() })
		job, err := s.Submit(context.Background(), "local", Request{RequestID: "execute", Instruction: "return hello", Mode: core.ModeExecute})
		if err != nil {
			t.Fatal(err)
		}
		job = awaitStatus(t, s, job.ID, "local", core.StatusReady)
		original, _ := os.ReadFile(filepath.Join(cfg.Workspace, "main.go"))
		if strings.Contains(string(original), "hello") {
			t.Fatal("execute automatically applied changes")
		}
		if conflict {
			if err = os.WriteFile(filepath.Join(cfg.Workspace, "main.go"), []byte("user edit"), 0644); err != nil {
				t.Fatal(err)
			}
		}
		if _, err = s.Apply(context.Background(), job.ID, "local"); err != nil {
			t.Fatal(err)
		}
		want := core.StatusSucceeded
		if conflict {
			want = core.StatusFailed
		}
		job = awaitStatus(t, s, job.ID, "local", want)
		actual, _ := os.ReadFile(filepath.Join(cfg.Workspace, "main.go"))
		if conflict {
			if string(actual) != "user edit" || !strings.Contains(job.Error, "workspace changed") {
				t.Fatalf("conflict overwrote user: %s %s", actual, job.Error)
			}
		} else if !strings.Contains(string(actual), "hello") {
			t.Fatal("explicit apply did not write verified change")
		}
		if err = s.Close(); err != nil {
			t.Fatal(err)
		}
	}
}

func TestPersistenceFailureStopsService(t *testing.T) {
	cfg := appConfig(t)
	s, err := Open(context.Background(), cfg, reviewFactory(&testProvider{}))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.Store.Close(); err != nil {
		t.Fatal(err)
	}
	s.signal()
	select {
	case <-s.Done():
		if s.Err() == nil {
			t.Fatal("service hid the persistence failure")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("service remained healthy after its store failed")
	}
}

func TestConversationsKeepContextWithinOwnerAndSession(t *testing.T) {
	cfg := appConfig(t)
	provider := &testProvider{ask: func(ctx context.Context, r core.ModelRequest) (*core.ModelResponse, error) {
		if strings.Contains(r.Prompt, "Instruction: follow-up") && !strings.Contains(r.Prompt, "private-conversation-sentinel") {
			t.Error("same session lost working context")
		}
		if strings.Contains(r.Prompt, "Instruction: fresh") && strings.Contains(r.Prompt, "private-conversation-sentinel") {
			t.Error("new session inherited another conversation")
		}
		return &core.ModelResponse{Completed: true, Content: "private-conversation-sentinel"}, nil
	}}
	s, err := Open(context.Background(), cfg, reviewFactory(provider))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for _, request := range []struct{ owner, session, instruction string }{{"local", "one", "remember"}, {"local", "one", "follow-up"}, {"local", "two", "fresh"}, {"telegram:111", "one", "fresh"}} {
		job, err := s.Submit(context.Background(), request.owner, Request{RequestID: NewID(), SessionID: request.session, Instruction: request.instruction, Mode: core.ModeReview})
		if err != nil {
			t.Fatal(err)
		}
		awaitStatus(t, s, job.ID, request.owner, core.StatusSucceeded)
		stored, err := s.Get(context.Background(), job.ID, request.owner)
		if err != nil || stored.SessionID != request.session {
			t.Fatal("conversation identity was not persisted")
		}
	}
	for _, want := range []struct{ owner, conversation string }{{"local", "one"}, {"local", "two"}, {"telegram:111", "one"}} {
		sess, err := session.Load(cfg.Workspace, SessionFileID(want.owner, want.conversation))
		if err != nil {
			t.Fatalf("session file for %v is not at SessionFileID: %v", want, err)
		}
		if sess.Owner != want.owner || sess.Conversation != want.conversation {
			t.Errorf("session identity = %q/%q, want %q/%q", sess.Owner, sess.Conversation, want.owner, want.conversation)
		}
	}
	if SessionFileID("local", "one") == SessionFileID("local", "two") || SessionFileID("local", "one") == SessionFileID("telegram:111", "one") {
		t.Error("session file ids collide across owners or conversations")
	}
	r := Request{RequestID: "dedupe", SessionID: "one", Instruction: "same", Mode: core.ModeReview}
	if _, err := s.Submit(context.Background(), "local", r); err != nil {
		t.Fatal(err)
	}
	r.SessionID = "two"
	if _, err := s.Submit(context.Background(), "local", r); err == nil {
		t.Fatal("same request ID was accepted for another conversation")
	}
}

func TestReadOnlyTasksDoNotRequireUnusedRepairCredentials(t *testing.T) {
	cfg := appConfig(t)
	t.Setenv("APW_UNUSED_REFLEX_KEY", "")
	cfg.Providers = map[string]config.ProviderConfig{
		"architect": {Type: config.ProviderMock, Model: "offline"},
		"repair":    {Type: config.ProviderAPI, Model: "unused", APIKeyEnv: "APW_UNUSED_REFLEX_KEY"},
	}
	cfg.Roles.Architect = "architect"
	cfg.Roles.Reflex = "repair"
	cfg.Failover.Architect = []string{"repair"}
	s, err := Open(context.Background(), cfg, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	job, err := s.Submit(context.Background(), "local", Request{RequestID: "review", Instruction: "inspect", Mode: core.ModeReview})
	if err != nil {
		t.Fatal(err)
	}
	awaitStatus(t, s, job.ID, "local", core.StatusSucceeded)
	if _, err := s.Plan(context.Background(), "local", "inspect"); err != nil {
		t.Fatal(err)
	}
}

func TestCorruptConversationIsPreservedInsteadOfReset(t *testing.T) {
	cfg := appConfig(t)
	provider := &testProvider{ask: func(context.Context, core.ModelRequest) (*core.ModelResponse, error) {
		return &core.ModelResponse{Completed: true, Content: "reviewed"}, nil
	}}
	s, err := Open(context.Background(), cfg, reviewFactory(provider))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	first, err := s.Submit(context.Background(), "local", Request{RequestID: "first", Instruction: "inspect", Mode: core.ModeReview})
	if err != nil {
		t.Fatal(err)
	}
	awaitStatus(t, s, first.ID, "local", core.StatusSucceeded)
	files, err := filepath.Glob(filepath.Join(cfg.Workspace, ".apw", "sessions", "*.json"))
	if err != nil || len(files) != 1 {
		t.Fatal("expected one saved conversation")
	}
	broken := []byte("broken conversation")
	if err := os.WriteFile(files[0], broken, 0600); err != nil {
		t.Fatal(err)
	}
	second, err := s.Submit(context.Background(), "local", Request{RequestID: "second", Instruction: "inspect", Mode: core.ModeReview})
	if err != nil {
		t.Fatal(err)
	}
	job := awaitStatus(t, s, second.ID, "local", core.StatusFailed)
	if !strings.Contains(job.Error, "saved file preserved") {
		t.Fatal("conversation error was hidden")
	}
	data, _ := os.ReadFile(files[0])
	if string(data) != string(broken) {
		t.Fatal("corrupt conversation was overwritten by a fresh one")
	}
}

func TestTaskConfigCacheInvalidatesAndReturnsCopies(t *testing.T) {
	cfg := appConfig(t)
	cfg.Providers = map[string]config.ProviderConfig{"m": {Type: config.ProviderMock, Model: "offline"}}
	cfg.Roles.Architect = "m"
	cfg.Roles.Reflex = "m"
	path := filepath.Join(t.TempDir(), "apw.json")
	if err := cfg.Save(path); err != nil {
		t.Fatal(err)
	}
	s, err := Open(context.Background(), cfg, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	s.ConfigPath = path
	a, err := s.taskConfig()
	if err != nil {
		t.Fatal(err)
	}
	b, err := s.taskConfig()
	if err != nil {
		t.Fatal(err)
	}
	if a == b {
		t.Fatal("cache must return distinct copies")
	}
	a.Budget.MaxRepairs = 99
	c, _ := s.taskConfig()
	if c.Budget.MaxRepairs == 99 {
		t.Fatal("mutating a returned config leaked into the cache")
	}
	cfg.Budget.MaxRepairs = 7
	if err := cfg.Save(path); err != nil {
		t.Fatal(err)
	}
	future := time.Now().Add(2 * time.Second)
	_ = os.Chtimes(path, future, future)
	d, err := s.taskConfig()
	if err != nil || d.Budget.MaxRepairs != 7 {
		t.Fatalf("cache not invalidated after file change: %+v %v", d, err)
	}
}

func TestConfigurePlanningDefaultsToModelAuditors(t *testing.T) {
	for raw, want := range map[string]string{"": executor.AuditModel, "static": executor.AuditStatic, "off": executor.AuditOff} {
		e := executor.New(t.TempDir(), nil, nil, "", "", 1)
		cfg := &config.Config{}
		cfg.Planning.Audit = raw
		configurePlanning(e, cfg)
		if e.Audit != want {
			t.Fatalf("planning.audit %q -> %q, want %q", raw, e.Audit, want)
		}
	}
}

func TestPlaceholderModelIsRefusedWithGuidance(t *testing.T) {
	cfg := appConfig(t)
	cfg.Providers = map[string]config.ProviderConfig{config.BuiltinProvider: {Type: config.ProviderMock, Model: "APW Engine"}}
	cfg.Roles.Architect, cfg.Roles.Reflex = config.BuiltinProvider, config.BuiltinProvider
	s, err := Open(context.Background(), cfg, reviewFactory(&testProvider{ask: func(context.Context, core.ModelRequest) (*core.ModelResponse, error) {
		t.Error("placeholder role reached a model")
		return nil, errors.New("unreachable")
	}}))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	_, err = s.Submit(context.Background(), "local", Request{RequestID: "r1", Instruction: "x", Mode: core.ModeReview})
	if !errors.Is(err, ErrNoModelConnected) || !strings.Contains(err.Error(), "architect and reflex roles use") || !strings.Contains(err.Error(), "agy") {
		t.Fatalf("submit err = %v", err)
	}
	if _, err := s.Plan(context.Background(), "local", "x"); !errors.Is(err, ErrNoModelConnected) {
		t.Fatalf("plan err = %v", err)
	}
	// Discovered models are listed so the user can pick one.
	cfg.Providers["agy:gemini-3.8-flash-high"] = config.ProviderConfig{Type: config.ProviderAGY, Model: "gemini-3.8-flash-high"}
	if err := noModelError(cfg); err == nil || !strings.Contains(err.Error(), "Connected models found: agy:gemini-3.8-flash-high") {
		t.Fatalf("guidance = %v", err)
	}
	cfg.Roles.Architect, cfg.Roles.Reflex = "agy:gemini-3.8-flash-high", "agy:gemini-3.8-flash-high"
	if err := noModelError(cfg); err != nil {
		t.Fatalf("connected roles refused: %v", err)
	}
}

func TestOrchestratorAgenticEndToEnd(t *testing.T) {
	cfg := appConfig(t)
	cfg.Policy.Trusted = true
	if err := os.WriteFile(filepath.Join(cfg.Workspace, "go.mod"), []byte("module example.com/orch\n\ngo 1.24\n"), 0644); err != nil {
		t.Fatal(err)
	}
	for _, args := range [][]string{{"init"}, {"config", "user.name", "Test"}, {"config", "user.email", "test@example.com"}, {"config", "commit.gpgsign", "false"}, {"config", "core.autocrlf", "false"}, {"add", "."}, {"commit", "-m", "fixture"}} {
		cmd := exec.Command("git", args...)
		cmd.Dir = cfg.Workspace
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git: %s %v", out, err)
		}
	}
	factory := func(cfg *config.Config) (*executor.Executor, func(), error) {
		p := mock.New(
			`{"thought":"Inspect main.go first","focus":"Inspecting Greet implementation","checklist":[{"id":"c1","title":"Inspect main.go","status":"in_progress"},{"id":"c2","title":"Update Greet return value","status":"pending"},{"id":"c3","title":"Verify and review","status":"pending"}],"action":"lookup","lookup":{"read":[{"file":"main.go","start":1,"end":20}]}}`,
			`{"thought":"Spawn coder worker to update main.go","focus":"Updating Greet return value","checklist":[{"id":"c1","title":"Inspect main.go","status":"done"},{"id":"c2","title":"Update Greet return value","status":"in_progress"},{"id":"c3","title":"Verify and review","status":"pending"}],"action":"spawn_workers","workers":[{"role":"coder","name":"Go Coder","goal":"Change Greet to return hello","target_files":["main.go"]}]}`,
			`{"old_content":"return \"hi\"","new_content":"return \"hello\""}`,
			`{"thought":"Verify build","focus":"Running verification pipeline","checklist":[{"id":"c1","title":"Inspect main.go","status":"done"},{"id":"c2","title":"Update Greet return value","status":"done"},{"id":"c3","title":"Verify and review","status":"in_progress"}],"action":"verify"}`,
			`{"thought":"Review diff","focus":"Reviewing changes","action":"review"}`,
			`LGTM: Greet returns "hello" cleanly without issues.`,
			`{"thought":"All checks passed","focus":"Completed","checklist":[{"id":"c1","title":"Inspect main.go","status":"done"},{"id":"c2","title":"Update Greet return value","status":"done"},{"id":"c3","title":"Verify and review","status":"done"}],"action":"finish","objective":"Update Greet to return hello","acceptance_criteria":["Greet returns hello"],"checks":[{"criterion":"Greet returns hello","kind":"contains","file":"main.go","value":"return \"hello\""}],"summary":"Updated Greet() to return hello."}`,
		)
		return executor.New(cfg.Workspace, p, p, "test", "test", 1), func() {}, nil
	}
	s, err := Open(context.Background(), cfg, factory)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	job, err := s.Submit(context.Background(), "local", Request{RequestID: "orch-e2e", Instruction: "Change Greet to return hello", Mode: core.ModeExecute})
	if err != nil {
		t.Fatal(err)
	}
	job = awaitStatus(t, s, job.ID, "local", core.StatusReady)
	var report executor.ExecutionReport
	if err := json.Unmarshal(job.Report, &report); err != nil {
		t.Fatal(err)
	}
	if report.OrchestratorMode != executor.OrchestratorAgentic {
		t.Fatalf("OrchestratorMode = %q, want %q", report.OrchestratorMode, executor.OrchestratorAgentic)
	}
	if len(report.Checklist) != 3 || report.Checklist[2].Status != "done" {
		t.Fatalf("unexpected checklist: %+v", report.Checklist)
	}
	if len(report.OrchestratorTurns) != 5 {
		t.Fatalf("OrchestratorTurns = %d, want 5", len(report.OrchestratorTurns))
	}
	if _, err := s.Apply(context.Background(), job.ID, "local"); err != nil {
		t.Fatal(err)
	}
	awaitStatus(t, s, job.ID, "local", core.StatusSucceeded)
	actual, _ := os.ReadFile(filepath.Join(cfg.Workspace, "main.go"))
	if !strings.Contains(string(actual), `return "hello"`) {
		t.Fatalf("expected main.go to contain hello, got:\n%s", actual)
	}
}

func TestCancelReadyTaskCleansUpWorktree(t *testing.T) {
	cfg := appConfig(t)
	cfg.Policy.Trusted = true
	cfg.WorktreeRoot = t.TempDir()
	cfg.Orchestrator.Mode = executor.OrchestratorTriad
	if err := os.WriteFile(filepath.Join(cfg.Workspace, "go.mod"), []byte("module example.com/app\n\ngo 1.24\n"), 0644); err != nil {
		t.Fatal(err)
	}
	for _, args := range [][]string{{"init"}, {"config", "user.name", "Test"}, {"config", "user.email", "test@example.com"}, {"config", "commit.gpgsign", "false"}, {"config", "core.autocrlf", "false"}, {"add", "."}, {"commit", "-m", "fixture"}} {
		cmd := exec.Command("git", args...)
		cmd.Dir = cfg.Workspace
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git: %s %v", out, err)
		}
	}
	factory := func(cfg *config.Config) (*executor.Executor, func(), error) {
		plan := architect.ExecutionPlan{Objective: "Greet returns hello", AcceptanceCriteria: []string{"Greet returns hello"}, Checks: []architect.AcceptanceCheck{{Criterion: "Greet returns hello", Kind: "contains", File: "main.go", Value: `return "hello"`}}, Subtasks: []architect.Subtask{{ID: "patch", Action: architect.ActionPatch, TargetFile: "main.go", Instruction: "return hello"}}}
		data, _ := json.Marshal(plan)
		p := mock.New(string(data), `{"old_content":"return \"hi\"","new_content":"return \"hello\""}`)
		return executor.New(cfg.Workspace, p, p, "test", "test", 1), func() {}, nil
	}
	s, err := Open(context.Background(), cfg, factory)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })

	job, err := s.Submit(context.Background(), "local", Request{RequestID: "cancel-cleanup", Instruction: "return hello", Mode: core.ModeExecute})
	if err != nil {
		t.Fatal(err)
	}
	job = awaitStatus(t, s, job.ID, "local", core.StatusReady)
	cp, err := executor.CheckpointForTask(cfg.Workspace, job.ID)
	if err != nil {
		t.Fatalf("expected checkpoint before cancel: %v", err)
	}
	if cp.WorktreePath == "" {
		t.Fatal("expected non-empty worktree path")
	}
	if _, err := os.Stat(cp.WorktreePath); err != nil {
		t.Fatalf("expected worktree directory on disk before cancel: %v", err)
	}

	if err := s.Cancel(context.Background(), job.ID, "local"); err != nil {
		t.Fatalf("Cancel failed: %v", err)
	}
	got, err := s.Get(context.Background(), job.ID, "local")
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != core.StatusCancelled {
		t.Fatalf("Status = %q, want %q", got.Status, core.StatusCancelled)
	}
	if _, err := os.Stat(cp.WorktreePath); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected worktree directory to be removed after cancel, got err=%v", err)
	}
	branchesOut, err := exec.Command("git", "-C", cfg.Workspace, "branch", "--list", "apw/*").CombinedOutput()
	if err != nil {
		t.Fatalf("git branch --list failed: %s %v", branchesOut, err)
	}
	if strings.TrimSpace(string(branchesOut)) != "" {
		t.Fatalf("expected apw branch to be deleted, got: %s", branchesOut)
	}
	listOut, err := exec.Command("git", "-C", cfg.Workspace, "worktree", "list", "--porcelain").CombinedOutput()
	if err != nil {
		t.Fatalf("git worktree list failed: %s %v", listOut, err)
	}
	if strings.Contains(string(listOut), filepath.Base(cp.WorktreePath)) {
		t.Fatalf("expected worktree to be unregistered, got:\n%s", listOut)
	}
}

func TestCancelWorktreeCleanupBestEffort(t *testing.T) {
	for _, st := range []core.TaskStatus{core.StatusReady, core.StatusPreview, core.StatusFailed, core.StatusInterrupted} {
		t.Run(string(st), func(t *testing.T) {
			cfg := appConfig(t)
			if err := os.MkdirAll(filepath.Join(cfg.Workspace, ".apw"), 0755); err != nil {
				t.Fatal(err)
			}
			db, err := store.Open(filepath.Join(cfg.Workspace, ".apw", "tasks.db"))
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = db.Close() })

			var cleaned []string
			s := &Service{
				Config: cfg,
				Store:  db,
				cleanupWorktreeFn: func(_ context.Context, id string) error {
					cleaned = append(cleaned, id)
					return errors.New("simulated git failure")
				},
			}

			taskID := "task-" + string(st)
			if _, _, err := db.CreateJob(context.Background(), store.Job{
				Task: core.Task{
					ID:          taskID,
					Workspace:   cfg.Workspace,
					Instruction: "test discard cleanup",
					Mode:        string(core.ModeExecute),
				},
				Owner:     "local",
				RequestID: "req-" + string(st),
			}); err != nil {
				t.Fatal(err)
			}
			if err := db.SetJob(context.Background(), taskID, st, nil, ""); err != nil {
				t.Fatal(err)
			}
			if err := s.Cancel(context.Background(), taskID, "local"); err != nil {
				t.Fatalf("Cancel should not fail when cleanup fails: %v", err)
			}
			got, err := s.Get(context.Background(), taskID, "local")
			if err != nil {
				t.Fatal(err)
			}
			if got.Status != core.StatusCancelled {
				t.Fatalf("Status = %q, want %q", got.Status, core.StatusCancelled)
			}
			if len(cleaned) != 1 || cleaned[0] != taskID {
				t.Fatalf("cleaned = %v, want [%s]", cleaned, taskID)
			}
		})
	}
}

func TestSubmitAndRunWithAgentID(t *testing.T) {
	t.Run("routes_agent_provider_first_with_persona_and_failover", func(t *testing.T) {
		cfg := appConfig(t)
		cfg.Policy.Trusted = true
		cfg.Planning.Route = executor.RouteAuto
		cfg.Providers = map[string]config.ProviderConfig{
			"ws-arch":    {Type: config.ProviderMock, Model: "workspace-arch-model"},
			"ws-reflex":  {Type: config.ProviderMock, Model: "workspace-reflex-model"},
			"nvidia-api": {Type: config.ProviderMock, Model: "meta/llama-3.3-70b"},
		}
		cfg.Roles.Architect = "ws-arch"
		cfg.Roles.Reflex = "ws-reflex"
		cfg.Agents = []config.AgentProfile{
			{
				ID:           "nvidia-tester",
				Name:         "ทดสอบ Nvidia",
				Role:         "QA Specialist",
				Tier:         "specialist",
				Provider:     "nvidia-api",
				SystemPrompt: "Respond warmly as NVIDIA QA assistant.",
			},
		}

		var observedArchRole string
		var observedFailovers []string
		var nvidiaReqs []core.ModelRequest
		var wsReqs []core.ModelRequest
		nvidiaProv := &testProvider{ask: func(_ context.Context, r core.ModelRequest) (*core.ModelResponse, error) {
			nvidiaReqs = append(nvidiaReqs, r)
			return &core.ModelResponse{Completed: true, Content: "สวัสดีครับ พร้อมช่วยทดสอบแล้ว"}, nil
		}}
		wsProv := &testProvider{ask: func(_ context.Context, r core.ModelRequest) (*core.ModelResponse, error) {
			wsReqs = append(wsReqs, r)
			return &core.ModelResponse{Completed: true, Content: "fallback"}, nil
		}}

		customFactory := func(c *config.Config) (*executor.Executor, func(), error) {
			observedArchRole = c.Roles.Architect
			observedFailovers = append([]string(nil), c.Failover.Architect...)
			arch := nvidiaProv
			archModel := c.Providers[c.Roles.Architect].Model
			if c.Roles.Architect != "nvidia-api" {
				arch = wsProv
			}
			e := executor.New(c.Workspace, arch, wsProv, archModel, "workspace-reflex-model", c.Budget.MaxRepairs)
			e.Trusted = c.Policy.Trusted
			e.AgentPools = map[string]executor.FailoverCandidate{
				"nvidia-api": {Provider: nvidiaProv, Model: "meta/llama-3.3-70b", ProviderKey: "nvidia-api"},
				"ws-arch":    {Provider: wsProv, Model: "workspace-arch-model", ProviderKey: "ws-arch"},
			}
			return e, func() {}, nil
		}

		s, err := Open(context.Background(), cfg, customFactory)
		if err != nil {
			t.Fatal(err)
		}
		defer s.Close()

		job, err := s.Submit(context.Background(), "local", Request{
			RequestID:   "agent-ping-1",
			SessionID:   "conv-nvidia-1",
			AgentID:     "nvidia-tester",
			Instruction: "ทดสอบ",
			Mode:        core.ModeExecute,
		})
		if err != nil {
			t.Fatal(err)
		}
		if job.AgentID != "nvidia-tester" {
			t.Fatalf("submitted job.AgentID = %q, want nvidia-tester", job.AgentID)
		}

		done := awaitStatus(t, s, job.ID, "local", core.StatusSucceeded)
		if done.AgentID != "nvidia-tester" {
			t.Fatalf("persisted job.AgentID = %q, want nvidia-tester", done.AgentID)
		}
		if observedArchRole != "nvidia-api" {
			t.Fatalf("observed Roles.Architect = %q, want nvidia-api", observedArchRole)
		}
		if len(observedFailovers) == 0 || observedFailovers[0] != "ws-arch" {
			t.Fatalf("expected workspace architect failover preserved, got %v", observedFailovers)
		}
		if len(nvidiaReqs) != 1 || len(wsReqs) != 0 {
			t.Fatalf("expected 1 nvidia call and 0 workspace calls, got nvidia=%d ws=%d", len(nvidiaReqs), len(wsReqs))
		}
		if !strings.Contains(nvidiaReqs[0].Prompt, "QA Specialist") || !strings.Contains(nvidiaReqs[0].Prompt, "Respond warmly as NVIDIA QA assistant.") {
			t.Fatalf("persona missing from prompt:\n%s", nvidiaReqs[0].Prompt)
		}

		var rep executor.ExecutionReport
		if err := json.Unmarshal(done.Report, &rep); err != nil {
			t.Fatal(err)
		}
		if rep.AgentID != "nvidia-tester" || rep.AgentName != "ทดสอบ Nvidia" || !rep.Answered || rep.WorktreePath != "" {
			t.Fatalf("unexpected report: %+v", rep)
		}

		events, err := s.Events(context.Background(), job.ID, "local", 0)
		if err != nil {
			t.Fatal(err)
		}
		var sawAgentEvent bool
		for _, ev := range events {
			var payload executor.ProgressEvent
			if json.Unmarshal(ev.Data, &payload) == nil && payload.AgentID == "nvidia-tester" {
				sawAgentEvent = true
				break
			}
		}
		if !sawAgentEvent {
			t.Fatalf("expected stored events to carry agent_id nvidia-tester, got %+v", events)
		}

		// Verify Requeue (used by Resume/Apply) preserves AgentID in SQLite task_context.
		requeued, err := s.Store.Requeue(context.Background(), job.ID, "local", "resume", core.StatusSucceeded)
		if err != nil {
			t.Fatal(err)
		}
		if requeued.AgentID != "nvidia-tester" {
			t.Fatalf("requeued AgentID = %q, want nvidia-tester", requeued.AgentID)
		}
	})

	t.Run("unknown_agent_id_emits_error_event_and_fails", func(t *testing.T) {
		cfg := appConfig(t)
		cfg.Providers = map[string]config.ProviderConfig{
			"ws": {Type: config.ProviderMock, Model: "APW Engine"},
		}
		cfg.Roles.Architect = "ws"
		cfg.Roles.Reflex = "ws"

		called := false
		prov := &testProvider{ask: func(_ context.Context, _ core.ModelRequest) (*core.ModelResponse, error) {
			called = true
			return &core.ModelResponse{Completed: true, Content: "should not run"}, nil
		}}

		s, err := Open(context.Background(), cfg, reviewFactory(prov))
		if err != nil {
			t.Fatal(err)
		}
		defer s.Close()

		job, err := s.Submit(context.Background(), "local", Request{
			RequestID:   "unknown-agent-req",
			SessionID:   "conv-unknown",
			AgentID:     "does-not-exist-999",
			Instruction: "ทดสอบ",
			Mode:        core.ModePreview,
		})
		if err != nil {
			t.Fatal(err)
		}

		deadline := time.Now().Add(15 * time.Second)
		var latest *store.Job
		for time.Now().Before(deadline) {
			latest, err = s.Get(context.Background(), job.ID, "local")
			if err != nil {
				t.Fatal(err)
			}
			if latest.Status == core.StatusFailed {
				break
			}
			time.Sleep(10 * time.Millisecond)
		}
		if latest == nil || latest.Status != core.StatusFailed || !strings.Contains(latest.Error, "unknown agent id") {
			t.Fatalf("expected StatusFailed with unknown agent id error, got %+v", latest)
		}
		if called {
			t.Fatal("model provider must not be invoked when agent_id is unknown")
		}
		events, err := s.Events(context.Background(), job.ID, "local", 0)
		if err != nil {
			t.Fatal(err)
		}
		var sawErrorEvent bool
		for _, ev := range events {
			if ev.Stage == "error" && strings.Contains(ev.Message, "unknown agent id") {
				sawErrorEvent = true
				break
			}
		}
		if !sawErrorEvent {
			t.Fatalf("expected error event for unknown agent_id, got %+v", events)
		}
	})
}

// A job must become failed only together with its error. Count the writes of
// tasks.status='failed' with a trigger: more than one means a reader could see
// the failed status in an earlier transaction, before the error was stored.
func TestEarlyFailurePersistsStatusAndErrorTogether(t *testing.T) {
	cases := []struct {
		name         string
		agentID      string
		agents       []config.AgentProfile
		sessProvider string
		wantError    string
	}{
		{name: "unknown agent id", agentID: "does-not-exist-999", wantError: "unknown agent id"},
		{name: "conversation provider removed", sessProvider: "gone", wantError: "conversation provider is no longer configured"},
		{name: "agent provider not configured", agentID: "orphan-test-agent", agents: []config.AgentProfile{{ID: "orphan-test-agent", Name: "Orphan", Provider: "gone"}}, wantError: "is not configured"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			cfg := appConfig(t)
			cfg.Providers = map[string]config.ProviderConfig{"ws": {Type: config.ProviderMock, Model: "APW Engine"}}
			cfg.Roles.Architect = "ws"
			cfg.Roles.Reflex = "ws"
			cfg.Agents = tc.agents
			if tc.sessProvider != "" {
				sess := session.New(cfg.Workspace)
				sess.ID = SessionFileID("local", "conv")
				sess.Kind = "direct"
				sess.Provider = tc.sessProvider
				if err := sess.Save(); err != nil {
					t.Fatal(err)
				}
			}
			s, err := Open(context.Background(), cfg, reviewFactory(&testProvider{}))
			if err != nil {
				t.Fatal(err)
			}
			defer s.Close()

			db, err := sql.Open("sqlite", "file:"+filepath.Join(cfg.Workspace, ".apw", "tasks.db")+"?_pragma=busy_timeout(5000)")
			if err != nil {
				t.Fatal(err)
			}
			defer db.Close()
			if _, err := db.Exec(`CREATE TABLE failed_writes (task_id TEXT NOT NULL);
CREATE TRIGGER record_failed_write AFTER UPDATE OF status ON tasks WHEN NEW.status='failed'
BEGIN INSERT INTO failed_writes VALUES (NEW.id); END;`); err != nil {
				t.Fatal(err)
			}

			job, err := s.Submit(context.Background(), "local", Request{RequestID: "early-failure", SessionID: "conv", AgentID: tc.agentID, Instruction: "test", Mode: core.ModePreview})
			if err != nil {
				t.Fatal(err)
			}

			// The task_status event is committed by SetJob, so seeing it means
			// every status write of this run has already happened.
			deadline := time.Now().Add(15 * time.Second)
			for done := false; !done; {
				events, err := s.Events(context.Background(), job.ID, "local", 0)
				if err != nil {
					t.Fatal(err)
				}
				for _, ev := range events {
					done = done || (ev.Stage == "task_status" && ev.Message == string(core.StatusFailed))
				}
				if !done {
					if time.Now().After(deadline) {
						t.Fatalf("timed out waiting for the failed status event, got %+v", events)
					}
					time.Sleep(10 * time.Millisecond)
				}
			}

			var writes int
			if err := db.QueryRow(`SELECT COUNT(*) FROM failed_writes WHERE task_id=?`, job.ID).Scan(&writes); err != nil {
				t.Fatal(err)
			}
			if writes != 1 {
				t.Errorf("status was set to failed %d times, want 1 (together with the error)", writes)
			}
			got, err := s.Get(context.Background(), job.ID, "local")
			if err != nil {
				t.Fatal(err)
			}
			if got.Status != core.StatusFailed || !strings.Contains(got.Error, tc.wantError) {
				t.Errorf("got status %q error %q, want failed with %q", got.Status, got.Error, tc.wantError)
			}
			events, err := s.Events(context.Background(), job.ID, "local", 0)
			if err != nil {
				t.Fatal(err)
			}
			// The error event must already exist when the job turns failed.
			errorAt, statusAt := -1, -1
			for i, ev := range events {
				if ev.Stage == "error" && strings.Contains(ev.Message, tc.wantError) {
					errorAt = i
				}
				if ev.Stage == "task_status" && ev.Message == string(core.StatusFailed) {
					statusAt = i
				}
			}
			if errorAt < 0 || errorAt > statusAt {
				t.Errorf("want error event before failed status, got %+v", events)
			}
		})
	}
}
