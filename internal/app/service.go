package app

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/apw-dev/apw-agent/internal/architect"
	"github.com/apw-dev/apw-agent/internal/config"
	"github.com/apw-dev/apw-agent/internal/core"
	"github.com/apw-dev/apw-agent/internal/executor"
	"github.com/apw-dev/apw-agent/internal/project"
	"github.com/apw-dev/apw-agent/internal/provider/factory"
	"github.com/apw-dev/apw-agent/internal/research"
	"github.com/apw-dev/apw-agent/internal/sandbox"
	"github.com/apw-dev/apw-agent/internal/session"
	"github.com/apw-dev/apw-agent/internal/store"
	"github.com/apw-dev/apw-agent/internal/surgeon"
	"github.com/apw-dev/apw-agent/internal/workspace"
)

type Request struct {
	SessionID   string        `json:"session_id,omitempty"`
	AgentID     string        `json:"agent_id,omitempty"`
	RequestID   string        `json:"request_id"`
	Instruction string        `json:"instruction"`
	Mode        core.TaskMode `json:"mode"`
}
type API interface {
	Plan(context.Context, string, string) (*architect.ExecutionPlan, error)
	Submit(context.Context, string, Request) (*store.Job, error)
	Get(context.Context, string, string) (*store.Job, error)
	List(context.Context, string) ([]store.Job, error)
	Events(context.Context, string, string, int64) ([]store.Event, error)
	Cancel(context.Context, string, string) error
	Resume(context.Context, string, string) (*store.Job, error)
	Apply(context.Context, string, string) (*store.Job, error)
}
type Factory func(*config.Config) (*executor.Executor, func(), error)

const defaultMaxParallelTasks = 3

type Service struct {
	Config            *config.Config
	ConfigPath        string
	Store             *store.Store
	MaxParallelTasks  int
	ctx               context.Context
	cancel            context.CancelFunc
	lease             *workspace.Lock
	factory           Factory
	wake              chan struct{}
	wg                sync.WaitGroup
	mu                sync.Mutex
	activeCancels     map[string]context.CancelFunc
	steers            map[string][]string
	applyMu           sync.Mutex
	sessionMu         sync.Mutex
	failure           error
	cfgMu             sync.Mutex
	cfgCache          *config.Config
	cfgMod            time.Time
	cfgSize           int64
	cleanupWorktreeFn func(context.Context, string) error
}

// configurePlanning applies apw.json research and planning settings to an executor.
func configurePlanning(e *executor.Executor, cfg *config.Config) {
	e.Research = research.New(cfg.Research)
	e.Proposals = cfg.Planning.Proposals
	e.JudgeProposals = cfg.Planning.Judge
	e.Lookup = cfg.Planning.Lookup
	e.DelegateBudget = cfg.Planning.Delegates
	e.Route = cfg.Planning.Route
	if e.Route == "" {
		e.Route = executor.RouteAuto
	}
	e.Audit = cfg.Planning.Audit
	if e.Audit == "" {
		e.Audit = executor.AuditModel
	}
	if e.SubagentConcurrency == 0 {
		e.SubagentConcurrency = executor.DefaultSubagentConcurrency
	}
	e.OrchestratorMode = cfg.Orchestrator.Mode
	if e.OrchestratorMode == "" {
		e.OrchestratorMode = executor.OrchestratorAgentic
	}
	e.OrchestratorMaxTurns = cfg.Orchestrator.MaxTurns
	e.OrchestratorMaxWorkers = cfg.Orchestrator.MaxWorkers
	e.OrchestratorReviewGate = cfg.Orchestrator.EffectiveReviewGate()
}

// SessionFileID maps a job owner and conversation id to the id of the session file that holds
// the conversation (.apw/sessions/<id>.json).
func SessionFileID(owner, conversation string) string {
	key := owner
	if conversation != "" {
		key += string(rune(0)) + conversation
	}
	sum := sha256.Sum256([]byte(key))
	return "owner-" + hex.EncodeToString(sum[:16])
}

func NewID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	return "task-" + hex.EncodeToString(b[:])
}

func Open(ctx context.Context, cfg *config.Config, makeExecutor Factory) (*Service, error) {
	copyCfg := *cfg
	root, err := filepath.Abs(cfg.Workspace)
	if err != nil {
		return nil, err
	}
	copyCfg.Workspace = root
	lease, err := workspace.Acquire(root, "service")
	if err != nil {
		return nil, err
	}
	if err = surgeon.RecoverTransactions(root); err != nil {
		lease.Close()
		return nil, err
	}
	db, err := store.Open(filepath.Join(root, ".apw", "tasks.db"))
	if err != nil {
		lease.Close()
		return nil, err
	}
	if err = db.RecoverJobs(ctx, func(id string) bool { return surgeon.Applied(root, id) }); err != nil {
		db.Close()
		lease.Close()
		return nil, err
	}
	if makeExecutor == nil {
		makeExecutor = DefaultFactory
	}
	runCtx, cancel := context.WithCancel(ctx)
	s := &Service{
		Config:           &copyCfg,
		Store:            db,
		MaxParallelTasks: defaultMaxParallelTasks,
		ctx:              runCtx,
		cancel:           cancel,
		lease:            lease,
		factory:          makeExecutor,
		wake:             make(chan struct{}, 1),
		activeCancels:    make(map[string]context.CancelFunc),
	}
	s.wg.Add(2)
	go s.worker()
	go s.autonomyLoop()
	return s, nil
}
func DefaultFactory(cfg *config.Config) (*executor.Executor, func(), error) {
	copyCfg := *cfg
	copyCfg.Providers = map[string]config.ProviderConfig{}
	for key, value := range cfg.Providers {
		value.Workspace = cfg.Workspace
		copyCfg.Providers[key] = value
	}
	cfg = &copyCfg
	a := cfg.Providers[cfg.Roles.Architect]
	r := cfg.Providers[cfg.Roles.Reflex]
	arch, err := factory.New(a)
	if err != nil {
		return nil, nil, err
	}
	ref, err := factory.New(r)
	if err != nil {
		arch.Close()
		return nil, nil, err
	}
	e := executor.New(cfg.Workspace, arch, ref, a.Model, r.Model, cfg.Budget.MaxRepairs)
	e.Trusted = cfg.Policy.Trusted
	closeExtras, err := e.ConfigureFailover(cfg)
	if err != nil {
		arch.Close()
		ref.Close()
		return nil, nil, err
	}
	return e, func() { closeExtras(); arch.Close(); ref.Close() }, nil
}
func (s *Service) Close() error {
	s.cancel()
	s.wg.Wait()
	return errors.Join(s.Err(), s.Store.Close(), s.lease.Close())
}
func (s *Service) Done() <-chan struct{} { return s.ctx.Done() }
func (s *Service) Err() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.failure
}
func (s *Service) fail(err error) {
	if err == nil {
		return
	}
	s.mu.Lock()
	if s.failure == nil {
		s.failure = err
	}
	s.mu.Unlock()
	s.cancel()
}
func (s *Service) persistJob(id string, status core.TaskStatus, report json.RawMessage, cause string) {
	if err := s.Store.SetJob(context.Background(), id, status, report, cause); err != nil {
		s.fail(err)
	}
}
func (s *Service) signal() {
	select {
	case s.wake <- struct{}{}:
	default:
	}
}
func (s *Service) Submit(ctx context.Context, owner string, r Request) (*store.Job, error) {
	cfg, refreshErr := s.taskConfig()
	if refreshErr != nil {
		return nil, refreshErr
	}
	if s.ctx.Err() != nil {
		return nil, errors.New("service is shutting down")
	}
	agentID := strings.TrimSpace(r.AgentID)
	if owner == "" || len(owner) > 128 || len(r.SessionID) > 128 || len(agentID) > 64 || r.RequestID == "" || len(r.RequestID) > 256 || strings.TrimSpace(r.Instruction) == "" || len(r.Instruction) > 32*1024 || !r.Mode.Valid() {
		return nil, errors.New("owner, request ID, instruction, and valid mode are required")
	}
	if !cfg.Policy.Trusted && (r.Mode == core.ModeVerify || (r.Mode == core.ModeExecute && !directAnswerAllowed(cfg, r.Instruction))) {
		return nil, errors.New("workspace is not trusted for build/test; use review/preview or apw trust")
	}
	hasAgentProvider := false
	if agentID != "" {
		if ag, ok := cfg.FindAgent(agentID); ok && strings.TrimSpace(ag.Provider) != "" {
			if p, exists := cfg.Providers[strings.TrimSpace(ag.Provider)]; exists && p.Model != "" && strings.TrimSpace(ag.Provider) != config.BuiltinProvider {
				hasAgentProvider = true
			}
		}
	}
	if !hasAgentProvider {
		if err := noModelError(cfg); err != nil {
			return nil, err
		}
	}
	j, _, err := s.Store.CreateJob(ctx, store.Job{Task: core.Task{ID: NewID(), Workspace: s.Config.Workspace, Instruction: r.Instruction, Mode: string(r.Mode)}, Owner: owner, RequestID: r.RequestID, SessionID: r.SessionID, AgentID: agentID})
	if err == nil {
		s.signal()
	}
	return j, err
}
func (s *Service) Get(ctx context.Context, id, owner string) (*store.Job, error) {
	return s.Store.Job(ctx, id, owner)
}
func (s *Service) List(ctx context.Context, owner string) ([]store.Job, error) {
	return s.Store.Jobs(ctx, owner)
}
func (s *Service) Events(ctx context.Context, id, owner string, after int64) ([]store.Event, error) {
	return s.Store.Events(ctx, id, owner, after)
}
func (s *Service) Cancel(ctx context.Context, id, owner string) error {
	if err := s.Store.RequestCancel(ctx, id, owner); err != nil {
		return err
	}
	job, err := s.Store.Job(ctx, id, owner)
	if err != nil {
		return err
	}
	switch job.Status {
	case core.StatusReady, core.StatusPreview, core.StatusFailed, core.StatusInterrupted:
		if err := s.Store.SetJob(ctx, id, core.StatusCancelled, nil, "cancelled by owner"); err != nil {
			return err
		}
		s.cleanupTaskWorktree(ctx, id)
		return nil
	}
	s.mu.Lock()
	if cancelFn, ok := s.activeCancels[id]; ok && cancelFn != nil {
		cancelFn()
	}
	s.mu.Unlock()
	s.signal()
	return nil
}

// Steer adds a human direction to an active group orchestrator. The direction is applied
// between coordinator turns; it never interrupts a model/tool call already in progress.
func (s *Service) Steer(ctx context.Context, id, owner, instruction string) error {
	instruction = strings.TrimSpace(instruction)
	if instruction == "" {
		return errors.New("instruction is required")
	}
	job, err := s.Store.Job(ctx, id, owner)
	if err != nil {
		return err
	}
	if job.SessionID == "" {
		return errors.New("task is not attached to a group chat")
	}
	if (job.Action != "run" && job.Action != "resume") || (core.TaskMode(job.Mode) != core.ModeExecute && core.TaskMode(job.Mode) != core.ModePreview && core.TaskMode(job.Mode) != core.ModeUnverified) {
		return errors.New("this task mode cannot receive live directions")
	}
	cfg, err := s.taskConfig()
	if err != nil {
		return err
	}
	sess, err := session.Load(cfg.Workspace, SessionFileID(owner, job.SessionID))
	if err != nil {
		return err
	}
	if sess.Kind != "group" {
		return errors.New("only group chat tasks accept live directions")
	}
	s.mu.Lock()
	if _, running := s.activeCancels[id]; !running {
		s.mu.Unlock()
		return errors.New("task is not currently running")
	}
	if s.steers == nil {
		s.steers = make(map[string][]string)
	}
	if err := s.Store.AddEventPhase(ctx, id, "human_steer", instruction, nil, job.Status); err != nil {
		s.mu.Unlock()
		return err
	}
	s.steers[id] = append(s.steers[id], instruction)
	s.mu.Unlock()
	return nil
}
func (s *Service) Resume(ctx context.Context, id, owner string) (*store.Job, error) {
	cfg, refreshErr := s.taskConfig()
	if refreshErr != nil {
		return nil, refreshErr
	}
	if !cfg.Policy.Trusted {
		return nil, errors.New("workspace is not trusted for build/test")
	}
	job, err := s.Store.Job(ctx, id, owner)
	if err != nil {
		return nil, err
	}
	action := "resume"
	if _, err := executor.CheckpointForTask(s.Config.Workspace, id); err != nil {
		if job.Status == core.StatusFailed || job.Status == core.StatusInterrupted || job.Status == core.StatusCancelled {
			action = "run"
		} else {
			return nil, err
		}
	}
	j, err := s.Store.Requeue(ctx, id, owner, action, core.StatusInterrupted, core.StatusFailed, core.StatusCancelled, core.StatusPreview, core.StatusReady)
	if err == nil {
		s.signal()
	}
	return j, err
}
func (s *Service) Apply(ctx context.Context, id, owner string) (*store.Job, error) {
	job, err := s.Store.Job(ctx, id, owner)
	if err != nil {
		return nil, err
	}
	if job.Status == core.StatusSucceeded {
		if !surgeon.Applied(s.Config.Workspace, id) {
			return nil, errors.New("completed review/verify has no verified source changes to apply")
		}
		return job, nil
	}
	cp, err := executor.CheckpointForTask(s.Config.Workspace, id)
	if err != nil {
		return nil, err
	}
	if cp.Phase != "ready" && cp.Phase != "applied" {
		return nil, errors.New("task is not ready to apply")
	}
	j, err := s.Store.Requeue(ctx, id, owner, "apply", core.StatusReady, core.StatusFailed, core.StatusInterrupted)
	if err == nil {
		s.signal()
	}
	return j, err
}

func (s *Service) cleanupTaskWorktree(ctx context.Context, id string) {
	if s.cleanupWorktreeFn != nil {
		if err := s.cleanupWorktreeFn(ctx, id); err != nil {
			log.Printf("app: cancel worktree cleanup for %s: %v", id, err)
		}
		return
	}
	cfg, err := s.taskConfig()
	if err != nil || cfg == nil {
		cfg = s.Config
	}
	if cfg == nil || cfg.Workspace == "" {
		return
	}
	cp, err := executor.CheckpointForTask(cfg.Workspace, id)
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) && !strings.Contains(err.Error(), "no checkpoint for this task") {
			log.Printf("app: cancel checkpoint lookup for %s: %v", id, err)
		}
		return
	}
	if cp == nil || cp.WorktreePath == "" {
		return
	}
	abs, err := filepath.Abs(cfg.Workspace)
	if err != nil {
		log.Printf("app: cancel workspace path for %s: %v", id, err)
		return
	}
	if _, _, err := surgeon.LocateWorktree(abs, cfg.WorktreeRoot, cp.WorktreePath); err != nil {
		log.Printf("app: cancel locate worktree for %s: %v", id, err)
		return
	}
	if _, err := os.Stat(cp.WorktreePath); errors.Is(err, os.ErrNotExist) {
		return
	}
	wt, err := surgeon.LoadWorktree(cp.WorktreePath)
	if err != nil {
		log.Printf("app: cancel load worktree for %s: %v", id, err)
		return
	}
	if wt.TaskID != "" && wt.TaskID != id {
		log.Printf("app: cancel worktree task mismatch for %s (%s)", id, wt.TaskID)
		return
	}
	if wt.Workspace != "" {
		recorded, e1 := os.Stat(wt.Workspace)
		current, e2 := os.Stat(abs)
		if e1 != nil || e2 != nil || !os.SameFile(recorded, current) {
			log.Printf("app: cancel worktree workspace mismatch for %s", id)
			return
		}
	}
	if wt.Branch != "" && !strings.HasPrefix(wt.Branch, "apw/") {
		log.Printf("app: cancel worktree unexpected branch %q for %s", wt.Branch, id)
		return
	}
	if ctx == nil {
		ctx = context.Background()
	}
	cleanCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
	defer cancel()
	if err := wt.Cleanup(cleanCtx); err != nil {
		log.Printf("app: cancel remove worktree for %s: %v", id, err)
		return
	}
	if cp.PlanID != "" {
		if _, err := executor.RemoveCheckpointFiles(abs, cp.PlanID); err != nil {
			log.Printf("app: cancel remove checkpoint for %s: %v", id, err)
		}
	}
}

func (s *Service) worker() {
	defer s.wg.Done()
	maxParallel := s.MaxParallelTasks
	if maxParallel <= 0 {
		maxParallel = defaultMaxParallelTasks
	}
	sem := make(chan struct{}, maxParallel)
	for {
		select {
		case <-s.ctx.Done():
			return
		case <-s.wake:
		}
		for s.ctx.Err() == nil {
			// Wait for a parallel worktree slot before claiming the next queued task.
			select {
			case <-s.ctx.Done():
				return
			case sem <- struct{}{}:
			}

			j, err := s.Store.Pending(s.ctx)
			if err != nil {
				<-sem
				if !errors.Is(err, sql.ErrNoRows) && s.ctx.Err() == nil {
					s.fail(err)
				}
				break
			}
			claimed, err := s.Store.Claim(s.ctx, j.ID)
			if err != nil {
				<-sem
				if s.ctx.Err() == nil {
					s.fail(err)
				}
				break
			}
			if !claimed {
				<-sem
				break
			}
			s.wg.Add(1)
			go func(job *store.Job) {
				defer func() {
					<-sem
					s.wg.Done()
					s.signal()
				}()
				s.run(job)
			}(j)
		}
	}
}
func (s *Service) run(j *store.Job) {
	cfg, cfgErr := s.taskConfig()
	if cfgErr != nil {
		s.persistJob(j.ID, core.StatusFailed, nil, cfgErr.Error())
		return
	}
	ctx, cancel := context.WithCancel(s.ctx)
	defer cancel()
	s.mu.Lock()
	if s.activeCancels == nil {
		s.activeCancels = make(map[string]context.CancelFunc)
	}
	s.activeCancels[j.ID] = cancel
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.activeCancels, j.ID)
		delete(s.steers, j.ID)
		s.mu.Unlock()
	}()
	current, err := s.Store.Job(ctx, j.ID, j.Owner)
	if err != nil {
		if ctx.Err() == nil {
			s.fail(err)
		}
		s.persistJob(j.ID, core.StatusInterrupted, nil, err.Error())
		return
	}
	if current.CancelRequested {
		s.persistJob(j.ID, core.StatusCancelled, nil, "cancelled before start")
		return
	}
	var e *executor.Executor
	closeProvider := func() {}
	sessionID := SessionFileID(j.Owner, j.SessionID)
	sess, loadErr := session.Load(cfg.Workspace, sessionID)
	if loadErr != nil {
		if !errors.Is(loadErr, os.ErrNotExist) {
			s.persistJob(j.ID, core.StatusFailed, nil, "conversation cannot be loaded; saved file preserved: "+loadErr.Error())
			return
		}
		sess = session.New(cfg.Workspace)
		sess.ID = sessionID
	}
	var customAgent config.AgentProfile
	var isCustomAgent bool
	requestedAgent := strings.TrimSpace(j.AgentID)
	effectiveAgent := requestedAgent
	if effectiveAgent == "" && sess.Kind == "direct" {
		effectiveAgent = strings.TrimSpace(sess.Agent)
	}
	var isLeadSession bool
	if requestedAgent != "" {
		customAgent, isCustomAgent = cfg.FindAgent(requestedAgent)
		isBuiltInRole := requestedAgent == "ceo" || requestedAgent == "architect" || requestedAgent == "reflex" ||
			(cfg.LeadAgentID != "" && requestedAgent == cfg.LeadAgentID)
		if !isCustomAgent && !isBuiltInRole {
			msg := fmt.Sprintf("unknown agent id %q: no matching agent is configured", requestedAgent)
			// Early failures record the event with an empty phase: persistJob must set
			// status and error together, or a reader can see failed with no error.
			_ = s.Store.AddEventPhase(context.Background(), j.ID, "error", msg, executor.ProgressEvent{
				Stage:   "error",
				AgentID: requestedAgent,
				Actor:   requestedAgent,
				Message: msg,
			}, "")
			s.persistJob(j.ID, core.StatusFailed, nil, msg)
			return
		}
		isLeadSession = requestedAgent == "ceo" ||
			(cfg.LeadAgentID != "" && requestedAgent == cfg.LeadAgentID) ||
			(isCustomAgent && (customAgent.IsLead || customAgent.Tier == "ceo" || customAgent.Tier == "lead"))
	} else if sess.Kind == "direct" {
		role := strings.TrimSpace(sess.Agent)
		if role == "" {
			role = "architect"
		}
		effectiveAgent = role
		customAgent, isCustomAgent = cfg.FindAgent(role)
		isLeadSession = role == "ceo" ||
			(cfg.LeadAgentID != "" && role == cfg.LeadAgentID) ||
			(isCustomAgent && (customAgent.IsLead || customAgent.Tier == "ceo" || customAgent.Tier == "lead"))
	} else {
		isLeadSession = true
	}

	fullProviderCfg := cfg
	if core.TaskMode(j.Mode) == core.ModeVerify || j.Action == "apply" {
		e = executor.New(cfg.Workspace, nil, nil, "", "", cfg.Budget.MaxRepairs)
	} else {
		cfgCopy := *cfg
		providerCfg := &cfgCopy
		useSessionProvider := sess.Kind == "direct" && sess.Provider != "" && (requestedAgent == "" || requestedAgent == sess.Agent)
		if useSessionProvider {
			if _, ok := cfg.Providers[sess.Provider]; !ok {
				msg := "conversation provider is no longer configured: " + sess.Provider
				_ = s.Store.AddEventPhase(context.Background(), j.ID, "error", msg, executor.ProgressEvent{
					Stage:   "error",
					AgentID: effectiveAgent,
					Actor:   customAgent.Name,
					Message: msg,
				}, "")
				s.persistJob(j.ID, core.StatusFailed, nil, msg)
				return
			}
			providerCfg.Failover.Architect = buildAgentFailoverChain(sess.Provider, customAgent.Fallbacks, cfg)
			providerCfg.Roles.Architect = sess.Provider
			providerCfg.Roles.Reflex = sess.Provider
		} else if isCustomAgent && strings.TrimSpace(customAgent.Provider) != "" {
			provKey := strings.TrimSpace(customAgent.Provider)
			if _, ok := cfg.Providers[provKey]; !ok {
				if requestedAgent != "" {
					msg := fmt.Sprintf("provider %q for agent %q is not configured", provKey, customAgent.ID)
					_ = s.Store.AddEventPhase(context.Background(), j.ID, "error", msg, executor.ProgressEvent{
						Stage:   "error",
						AgentID: customAgent.ID,
						Actor:   customAgent.Name,
						Message: msg,
					}, "")
					s.persistJob(j.ID, core.StatusFailed, nil, msg)
					return
				}
				providerCfg.Roles.Architect = cfg.Roles.Architect
				providerCfg.Roles.Reflex = cfg.Roles.Architect
			} else {
				providerCfg.Failover.Architect = buildAgentFailoverChain(provKey, customAgent.Fallbacks, cfg)
				providerCfg.Roles.Architect = provKey
				if cfg.Roles.Reflex == "" || cfg.Roles.Reflex == config.BuiltinProvider {
					providerCfg.Roles.Reflex = provKey
				}
			}
		} else if requestedAgent == "" && sess.Kind == "direct" && sess.Agent == "reflex" {
			providerCfg.Roles.Architect = cfg.Roles.Reflex
			providerCfg.Roles.Reflex = cfg.Roles.Reflex
		} else if requestedAgent == "" && sess.Kind == "direct" {
			providerCfg.Roles.Architect = cfg.Roles.Architect
			providerCfg.Roles.Reflex = cfg.Roles.Architect
		}
		fullProviderCfg = providerCfg
		factoryCfg := providerCfg
		if core.TaskMode(j.Mode) == core.ModeReview || (!cfg.Policy.Trusted && core.TaskMode(j.Mode) == core.ModeExecute && directAnswerAllowed(cfg, j.Instruction)) {
			factoryCfg = readOnlyConfig(providerCfg)
		}
		e, closeProvider, err = s.factory(factoryCfg)
	}
	if sess.Owner == "" {
		sess.Owner = j.Owner
	}
	if sess.Conversation == "" {
		sess.Conversation = j.SessionID
	}
	turnAgentID := requestedAgent
	if turnAgentID == "" && isCustomAgent {
		turnAgentID = customAgent.ID
	}
	if j.Action == "run" && j.SessionID != "" {
		if sess.Kind == "" && requestedAgent != "" && !isLeadSession {
			sess.Kind = "direct"
			sess.Agent = requestedAgent
		}
		s.sessionMu.Lock()
		sess.RecordTurn(session.Turn{
			TaskID:      j.ID,
			AgentID:     turnAgentID,
			Timestamp:   current.CreatedAt,
			Instruction: j.Instruction,
		})
		_ = sess.Save()
		s.sessionMu.Unlock()
	}
	var report *executor.ExecutionReport
	if err == nil {
		defer closeProvider()
		e.Session = sess
		e.VerifyOverride = project.FromConfig(cfg.Verify)
		e.WorktreeRoot = cfg.WorktreeRoot
		e.Sandbox = sandbox.FromConfig(cfg.Sandbox)
		e.BrowserCheck = cfg.Verify.Browser
		e.EpisodicContext = s.Store.RecallEpisodicContext(ctx, j.Owner, j.Instruction, 5)
		var prePools map[string]executor.FailoverCandidate
		if len(e.AgentPools) > 0 {
			prePools = make(map[string]executor.FailoverCandidate, len(e.AgentPools))
			for k, v := range e.AgentPools {
				prePools[k] = v
			}
		}
		if closeTeam, _ := e.ConfigureTeamAgents(cfg); closeTeam != nil {
			defer closeTeam()
		}
		for k, pre := range prePools {
			if pre.Provider == nil {
				continue
			}
			if e.AgentPools == nil {
				e.AgentPools = map[string]executor.FailoverCandidate{}
			}
			e.AgentPools[k] = pre
		}
		if isCustomAgent {
			ensureExecutorTeamAgent(e, customAgent)
			e.AgentID = customAgent.ID
			e.AgentName = customAgent.Name
			e.AgentRole = customAgent.Role
			e.AgentProvider = customAgent.Provider
			e.AgentFallbacks = append([]string(nil), customAgent.Fallbacks...)
			e.AgentPrompt = executor.FormatAgentPersona(customAgent.Name, customAgent.Role, customAgent.SystemPrompt)
			if customAgent.Provider != "" && fullProviderCfg.Roles.Architect == customAgent.Provider && e.Architect != nil && e.Architect.Provider != nil {
				if e.AgentPools == nil {
					e.AgentPools = map[string]executor.FailoverCandidate{}
				}
				cur, exists := e.AgentPools[customAgent.Provider]
				if !exists || cur.Provider == nil || (cur.Provider.Name() == config.BuiltinProvider && e.Architect.Provider.Name() != config.BuiltinProvider) {
					e.AgentPools[customAgent.Provider] = executor.FailoverCandidate{
						Provider:    e.Architect.Provider,
						Model:       e.Architect.Model,
						ProviderKey: customAgent.Provider,
					}
				}
			}
		} else if requestedAgent != "" && !isLeadSession {
			e.AgentID = requestedAgent
		}
		configurePlanning(e, cfg)
		if !isLeadSession {
			e.OrchestratorMode = ""
		} else {
			if isCustomAgent {
				e.LeadAgentID = customAgent.ID
				e.LeadAgentName = customAgent.Name
			}
			e.OnSteer = func() []string {
				s.mu.Lock()
				defer s.mu.Unlock()
				messages := s.steers[j.ID]
				delete(s.steers, j.ID)
				return messages
			}
		}

		e.TaskID = j.ID
		e.Mode = core.TaskMode(j.Mode)
		e.Trusted = cfg.Policy.Trusted
		e.OnProgress = func(ev executor.ProgressEvent) {
			if ev.AgentID == "" && e.AgentID != "" {
				ev.AgentID = e.AgentID
			}
			if ev.Actor == "" && e.AgentName != "" {
				ev.Actor = e.AgentName
			}
			status := core.TaskStatus("")
			switch ev.Stage {
			case "analyzing", "reviewing", "review_attempt", "review_done", "review_failed", "review_fallback":
				status = core.StatusAnalyzing
			case "planning", "replanning", "planning_attempt", "replanning_attempt", "research", "research_attempt", "research_source", "research_done", "proposals", "proposal", "proposal_chosen", "proposal_judge", "plan_ready", "planning_fallback", "research_fallback", "orchestrator_start", "orchestrator_focus", "orchestrator_checklist", "orchestrator_attempt", "orchestrator_done", "orchestrator_failed", "agent_hired", "agent_consult_start", "agent_trace", "agent_message", "human_steer":
				status = core.StatusPlanning
			case "step_start", "step_done", "directive_attempt", "step_directive_fallback", "patch_retry", "subagent_wave", "subagent_start", "subagent_done", "worktree_start", "worktree_ready", "orchestrator_action", "worker_wave", "worker_start", "worker_done":
				status = core.StatusPatching
			case "verifying", "baseline", "orchestrator_review":
				status = core.StatusVerifying
			case "applying":
				status = core.StatusApplying
			}
			evCtx, evCancel := context.WithTimeout(context.Background(), 5*time.Second)
			eventErr := s.Store.AddEventPhase(evCtx, j.ID, ev.Stage, ev.Message, ev, status)
			evCancel()
			if eventErr != nil {
				s.fail(eventErr)
				cancel()
			}
		}
		if j.Action != "apply" {
			e.OnProgress(executor.ProgressEvent{
				Stage:   "analyzing",
				AgentID: e.AgentID,
				Actor:   e.AgentName,
				Message: "เริ่มดำเนินการ: กำลังวิเคราะห์โปรเจกต์และเตรียมสภาพแวดล้อม...",
			})
		}
		if core.TaskMode(j.Mode) == core.ModeReview && j.Action != "apply" {
			closeFallbacks, skipped := e.AddArchitectFallbacks(fullProviderCfg)
			defer closeFallbacks()
			for _, skipErr := range skipped {
				e.OnProgress(executor.ProgressEvent{Stage: "review_fallback", Message: "Unavailable fallback skipped: " + skipErr.Error()})
			}
		}
		if j.Action == "apply" || j.Action == "resume" {
			cp, loadErr := executor.CheckpointForTask(s.Config.Workspace, j.ID)
			if loadErr != nil {
				err = loadErr
			} else if j.Action == "apply" {
				s.applyMu.Lock()
				s.persistJob(j.ID, core.StatusApplying, nil, "")
				report, err = e.Apply(ctx, *cp)
				s.applyMu.Unlock()
			} else {
				e.Mode = core.ModeExecute
				if cp.Mode == core.ModeUnverified {
					e.Mode = core.ModeUnverified
				}
				report, err = e.Resume(ctx, *cp)
			}
		} else {
			report, err = e.Execute(ctx, j.Instruction, "")
		}
	}
	status := core.StatusFailed
	if report != nil && err == nil {
		switch {
		case report.Applied:
			status = core.StatusSucceeded
		case (report.Mode == core.ModeReview || report.Mode == core.ModeVerify) && report.Passed:
			status = core.StatusSucceeded
		case report.Mode == core.ModePreview:
			status = core.StatusPreview
		case report.Passed:
			status = core.StatusReady
		}
	}
	latest, _ := s.Store.Job(context.Background(), j.ID, j.Owner)
	if latest != nil && latest.CancelRequested && !surgeon.Applied(s.Config.Workspace, j.ID) {
		status = core.StatusCancelled
	}
	if err != nil {
		if latest != nil && latest.CancelRequested {
			status = core.StatusCancelled
		} else if s.ctx.Err() != nil {
			status = core.StatusInterrupted
		}
	}
	if sess != nil && (report != nil || err != nil) {
		turn := session.Turn{TaskID: j.ID, AgentID: turnAgentID, Timestamp: current.CreatedAt, Instruction: j.Instruction}
		if report != nil {
			if report.AgentID != "" {
				turn.AgentID = report.AgentID
			}
			turn.ModifiedFiles = report.ModifiedFiles
			turn.Summary = report.Summary
			turn.Success = report.Passed
			turn.Applied = report.Applied
			if report.Plan != nil {
				turn.PlanID = report.Plan.PlanID
				turn.TotalSteps = len(report.Plan.Subtasks)
			}
			turn.CompletedSteps = len(report.Steps)
		}
		if err != nil {
			turn.Error = err.Error()
			if turn.Summary == "" {
				turn.Summary = err.Error()
			}
		}
		s.sessionMu.Lock()
		sess.RecordTurn(turn)
		saveErr := sess.Save()
		s.sessionMu.Unlock()
		if saveErr != nil {
			err = errors.Join(err, saveErr)
			status = core.StatusFailed
		}
	}
	var data []byte
	if report != nil {
		data, _ = json.Marshal(report)
	}
	cause := ""
	if status == core.StatusFailed && err == nil && report != nil {
		var unmet []string
		for _, check := range report.Acceptance {
			if !check.Passed {
				unmet = append(unmet, check.Criterion)
			}
		}
		if len(unmet) > 0 {
			cause = "acceptance not satisfied: " + strings.Join(unmet, "; ")
		} else if len(report.ReflexAttempts) > 0 {
			if last := report.ReflexAttempts[len(report.ReflexAttempts)-1].Result; last != nil && !last.Passed {
				cause = "verification failed at stage " + last.FailedStage
				if len(last.Diagnostics) > 0 && last.Diagnostics[0].Message != "" {
					cause += ": " + last.Diagnostics[0].Message
				}
			}
		}
	}
	if err != nil {
		cause = err.Error()
	}
	s.persistJob(j.ID, status, data, cause)
	s.recordAutonomyAndMemory(j, status, report, cause)
}

var _ API = (*Service)(nil)

func (s *Service) Plan(ctx context.Context, owner, instruction string) (*architect.ExecutionPlan, error) {
	if owner == "" || strings.TrimSpace(instruction) == "" || len(instruction) > 32*1024 {
		return nil, errors.New("instruction required")
	}
	cfg, err := s.taskConfig()
	if err != nil {
		return nil, err
	}
	if err := noModelError(cfg); err != nil {
		return nil, err
	}
	e, closeProvider, err := s.factory(readOnlyConfig(cfg))
	if err != nil {
		return nil, err
	}
	defer closeProvider()
	closeFallbacks, _ := e.AddArchitectFallbacks(cfg) // unusable fallbacks must not block planning
	defer closeFallbacks()
	e.VerifyOverride = project.FromConfig(cfg.Verify)
	e.BrowserCheck = cfg.Verify.Browser
	configurePlanning(e, cfg)
	return e.PlanTask(ctx, core.Task{ID: NewID(), Workspace: s.Config.Workspace, Instruction: instruction, Mode: "preview"}, executor.ProjectOverview(cfg.Workspace, executor.ConfiguredProfile(cfg.Workspace, cfg.Verify)))
}

// taskConfig returns the effective per-task config. The parsed file and the
// workspace identity check are cached keyed on the config file's ModTime+Size;
// callers always receive their own shallow copy.
func (s *Service) taskConfig() (*config.Config, error) {
	if s.ConfigPath == "" {
		return s.Config, nil
	}
	info, statErr := os.Stat(s.ConfigPath)
	if statErr == nil {
		s.cfgMu.Lock()
		if s.cfgCache != nil && s.cfgMod.Equal(info.ModTime()) && s.cfgSize == info.Size() {
			cp := *s.cfgCache
			s.cfgMu.Unlock()
			return &cp, nil
		}
		s.cfgMu.Unlock()
	}
	cfg, err := s.loadTaskConfig()
	if err != nil {
		return nil, err
	}
	if statErr == nil {
		cached := *cfg
		s.cfgMu.Lock()
		s.cfgCache, s.cfgMod, s.cfgSize = &cached, info.ModTime(), info.Size()
		s.cfgMu.Unlock()
	}
	return cfg, nil
}

func (s *Service) loadTaskConfig() (*config.Config, error) {
	cfg, err := config.LoadOrDefault(s.ConfigPath)
	if err != nil {
		return nil, err
	}
	if !filepath.IsAbs(cfg.Workspace) {
		cfg.Workspace = filepath.Join(filepath.Dir(s.ConfigPath), cfg.Workspace)
	}
	cfg.Workspace, err = filepath.Abs(cfg.Workspace)
	if err != nil {
		return nil, err
	}
	a, e1 := os.Stat(cfg.Workspace)
	b, e2 := os.Stat(s.Config.Workspace)
	if e1 != nil || e2 != nil || !os.SameFile(a, b) {
		return nil, errors.New("workspace changed; restart daemon for the new workspace")
	}
	return cfg, nil
}

// readOnlyConfig only initializes the selected architect for review/planning.
// Unused repair providers or their missing credentials must not block read-only work.
// Architect fallbacks are added afterwards by Executor.AddArchitectFallbacks, which
// skips any fallback that cannot be constructed.
func directAnswerAllowed(cfg *config.Config, instruction string) bool {
	if cfg == nil {
		return false
	}
	route := cfg.Planning.Route
	if route == "" {
		route = executor.RouteAuto
	}
	return route == executor.RouteAuto && executor.ShouldRouteDirectAnswer(instruction)
}

func readOnlyConfig(cfg *config.Config) *config.Config {
	copyCfg := *cfg
	if r, ok := cfg.Providers[cfg.Roles.Reflex]; !ok {
		copyCfg.Roles.Reflex = cfg.Roles.Architect
	} else {
		r.Workspace = cfg.Workspace
		if p, err := factory.New(r); err != nil {
			copyCfg.Roles.Reflex = cfg.Roles.Architect
		} else {
			_ = p.Close()
		}
	}
	copyCfg.Failover.Reflex = nil
	copyCfg.Failover.Architect = nil
	return &copyCfg
}

func buildAgentFailoverChain(primary string, fallbacks []string, cfg *config.Config) []string {
	var out []string
	seen := map[string]bool{}
	if primary != "" {
		seen[primary] = true
	}
	add := func(key string) {
		key = strings.TrimSpace(key)
		if key == "" || key == config.BuiltinProvider || seen[key] {
			return
		}
		if cfg != nil {
			if _, ok := cfg.Providers[key]; !ok {
				return
			}
		}
		seen[key] = true
		out = append(out, key)
	}
	for _, k := range fallbacks {
		add(k)
	}
	if cfg != nil {
		add(cfg.Roles.Architect)
		for _, k := range cfg.Failover.Architect {
			add(k)
		}
		add(cfg.Roles.Reflex)
	}
	return out
}

func ensureExecutorTeamAgent(e *executor.Executor, ag config.AgentProfile) {
	if e == nil || ag.ID == "" {
		return
	}
	for _, existing := range e.TeamAgents {
		if strings.EqualFold(existing.ID, ag.ID) {
			return
		}
	}
	e.TeamAgents = append(e.TeamAgents, executor.TeamAgentSpec{
		ID:           ag.ID,
		Name:         ag.Name,
		Role:         ag.Role,
		Tier:         ag.Tier,
		Provider:     ag.Provider,
		SystemPrompt: ag.SystemPrompt,
		Avatar:       ag.Avatar,
		Expression:   ag.Expression,
		Color:        ag.Color,
		Capabilities: append([]string(nil), ag.Capabilities...),
		AutoHired:    ag.AutoHired,
		Ephemeral:    ag.Ephemeral,
	})
}
