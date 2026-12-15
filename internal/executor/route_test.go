package executor

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/apw-dev/apw-agent/internal/core"
	"github.com/apw-dev/apw-agent/internal/provider/mock"
)

func TestIsQuestion(t *testing.T) {
	for text, want := range map[string]bool{
		"CROWDSEC_BOUNCER_KEY, CROWDSEC_MACHINE_ID, and CROWDSEC_MACHINE_PASSWORD ได้มายังไง": true,
		"How does the cache expire?":                true,
		"what port does the api listen on":          true,
		"ระบบนี้ใช้ฐานข้อมูลอะไร":                   true,
		"where is the address book stored?":         true, // "address" is not "add"
		"เพิ่ม NewWithTTL ใน store package":         false,
		"แก้ bug login ทำไมถึงพัง":                  false, // asks for a fix
		"Fix the login bug?":                        false,
		"Add docs that explain how to get the keys": false,
		"Make the cache TTL configurable":           false,
		"ทำไม build ไม่ผ่าน":                        false, // error/failure report: agent must act
		"sqlx feature decimal error":                false, // error report
		"cargo build failed, why?":                  false, // failure report
		"README":                                    false,
		"":                                          false,
	} {
		if got := isQuestion(text); got != want {
			t.Errorf("isQuestion(%q) = %v, want %v", text, got, want)
		}
	}
}

func TestQuestionIsAnsweredWithoutPlanning(t *testing.T) {
	ws := t.TempDir() // not a Git repository: planning a change would fail
	mp := mock.New("Run `cscli bouncers add web-ui` and copy the key (docs/setup.md:12).")
	e := New(ws, mp, mp, "arch", "reflex", 1)
	e.Route = RouteAuto
	e.Audit = AuditModel // auditors must not run for an answer
	e.Mode = core.ModeExecute
	report, err := e.Execute(context.Background(), "CROWDSEC_BOUNCER_KEY ได้มายังไง", "")
	if err != nil {
		t.Fatal(err)
	}
	if !report.Answered || report.Mode != core.ModeReview || !strings.Contains(report.Summary, "cscli bouncers add") {
		t.Fatalf("report = %+v", report)
	}
	if len(mp.Requests) != 1 || !strings.Contains(mp.Requests[0].Prompt, "Answer the user's question") {
		t.Fatalf("expected one answer request, got %d", len(mp.Requests))
	}
}

func TestRouteOffKeepsRequestedMode(t *testing.T) {
	ws := t.TempDir()
	mp := mock.New("unused")
	e := New(ws, mp, mp, "arch", "reflex", 1)
	e.Mode = core.ModePreview
	_, err := e.Execute(context.Background(), "CROWDSEC_BOUNCER_KEY ได้มายังไง", "")
	if err == nil || !strings.Contains(err.Error(), "Git repository") {
		t.Fatalf("expected the change pipeline (Git required), got %v", err)
	}
	if len(mp.Requests) != 0 {
		t.Fatalf("route off asked the model %d times", len(mp.Requests))
	}
}

func TestIsSmallTalk(t *testing.T) {
	cases := map[string]bool{
		// Direct answer greetings / pings
		"ทดสอบ":        true,
		"เทส":          true,
		"เทสๆ":         true,
		"สวัสดี":       true,
		"สวัสดีครับ":   true,
		"สวัสดีค่ะ":    true,
		"สวัสดี ค่ะ🙏":  true,
		"หวัดดี":       true,
		"ดีครับ":       true,
		"ดีค่ะ":        true,
		"ขอบคุณ":       true,
		"ขอบคุณนะครับ": true,
		"โอเค":         true,
		"ok":           true,
		"OK!":          true,
		"okay":         true,
		"test":         true,
		"Test!":        true,
		"testing":      true,
		"ping":         true,
		"hi":           true,
		"hi 👋":         true,
		"hello":        true,
		"hey":          true,
		"thanks":       true,
		"thank you":    true,
		"yo":           true,

		// Tasks / edits / errors / non-small-talk must NOT be routed as small talk
		"ทดสอบ แล้วแก้ build":         false,
		"ทดสอบ แล้วแก้ build ให้ผ่าน": false,
		"add a test for parser":       false,
		"แก้ปุ่ม login":               false,
		"build ไม่ผ่าน":               false,
		"test the login and fix it":   false,
		"test login":                  false,
		"เขียนเทสต์ให้ฟังก์ชัน X":     false,
		"run tests": false,
		"":          false,
	}
	for text, want := range cases {
		if got := isSmallTalk(text); got != want {
			t.Errorf("isSmallTalk(%q) = %v, want %v", text, got, want)
		}
		// RouteAuto uses isQuestion; direct-answer pings must be accepted and task edits rejected.
		if got := isQuestion(text); got != want {
			t.Errorf("isQuestion(%q) = %v, want %v", text, got, want)
		}
	}
}

func TestSmallTalkAnsweredDirectlyInDirectAndTeamModes(t *testing.T) {
	for _, orchMode := range []string{"", OrchestratorAgentic} {
		name := "direct"
		if orchMode != "" {
			name = orchMode
		}
		t.Run(name, func(t *testing.T) {
			ws := t.TempDir() // not a Git repo; confirms planning/editing never started
			mp := mock.New("สวัสดีครับ พร้อมช่วยงานแล้วครับ ต้องการให้ช่วยเรื่องโค้ดส่วนไหนบอกได้เลย")
			e := New(ws, mp, mp, "arch", "reflex", 1)
			e.Route = RouteAuto
			e.Audit = AuditModel
			e.Mode = core.ModeExecute
			e.OrchestratorMode = orchMode

			report, err := e.Execute(context.Background(), "สวัสดีครับ", "")
			if err != nil {
				t.Fatal(err)
			}
			if !report.Answered || !report.Passed || report.Mode != core.ModeReview {
				t.Fatalf("report = %+v", report)
			}
			if len(mp.Requests) != 1 {
				t.Fatalf("expected 1 model call, got %d", len(mp.Requests))
			}
			prompt := mp.Requests[0].Prompt
			if strings.Contains(prompt, "file:line") {
				t.Fatalf("small-talk prompt should not require file:line citations: %q", prompt)
			}
			if !strings.Contains(prompt, "ready") {
				t.Fatalf("small-talk prompt should instruct natural readiness reply: %q", prompt)
			}
		})
	}
}

type routeTestFakeProvider struct {
	name     string
	reply    string
	err      error
	requests []core.ModelRequest
}

func (p *routeTestFakeProvider) Name() string { return p.name }
func (p *routeTestFakeProvider) Close() error { return nil }
func (p *routeTestFakeProvider) Ask(_ context.Context, req core.ModelRequest) (*core.ModelResponse, error) {
	p.requests = append(p.requests, req)
	if p.err != nil {
		return nil, p.err
	}
	return &core.ModelResponse{Completed: true, Provider: p.name, ModelObserved: req.Model, Content: p.reply}, nil
}

func TestExecutorAgentRoutingPersonaFailoverUnknownAndSmallTalk(t *testing.T) {
	t.Run("picks_agent_provider_first_with_persona_and_small_talk_no_worktree", func(t *testing.T) {
		ws := t.TempDir() // not a Git repo: proves no worktree or planning is triggered
		wsArch := &routeTestFakeProvider{name: "workspace-arch", reply: "from workspace arch"}
		wsReflex := &routeTestFakeProvider{name: "workspace-reflex", reply: "from workspace reflex"}
		nvidiaProv := &routeTestFakeProvider{name: "openai", reply: "สวัสดีครับ พร้อมช่วยทดสอบแล้ว"}

		e := New(ws, wsArch, wsReflex, "ws-arch-model", "ws-reflex-model", 1)
		e.Route = RouteAuto
		e.Audit = AuditModel
		e.Mode = core.ModeExecute
		e.AgentID = "nvidia-tester"
		e.TeamAgents = []TeamAgentSpec{
			{
				ID:           "nvidia-tester",
				Name:         "ทดสอบ Nvidia",
				Role:         "QA Specialist",
				Tier:         "specialist",
				Provider:     "nvidia-api",
				SystemPrompt: "Respond concisely in Thai as NVIDIA QA.",
			},
		}
		e.AgentPools = map[string]FailoverCandidate{
			"nvidia-api": {Provider: nvidiaProv, Model: "meta/llama-3.3-70b", ProviderKey: "nvidia-api"},
		}

		var events []ProgressEvent
		e.OnProgress = func(ev ProgressEvent) { events = append(events, ev) }

		report, err := e.Execute(context.Background(), "ทดสอบ", "")
		if err != nil {
			t.Fatal(err)
		}
		if len(nvidiaProv.requests) != 1 || len(wsArch.requests) != 0 || len(wsReflex.requests) != 0 {
			t.Fatalf("unexpected provider calls: nvidia=%d wsArch=%d wsReflex=%d", len(nvidiaProv.requests), len(wsArch.requests), len(wsReflex.requests))
		}
		req := nvidiaProv.requests[0]
		if req.Model != "meta/llama-3.3-70b" {
			t.Fatalf("expected agent model meta/llama-3.3-70b, got %q", req.Model)
		}
		for _, want := range []string{"[Agent Persona]", "ทดสอบ Nvidia", "QA Specialist", "Respond concisely in Thai as NVIDIA QA.", "must never override APW safety", "Do NOT describe or summarize the repository"} {
			if !strings.Contains(req.Prompt, want) {
				t.Fatalf("prompt missing %q:\n%s", want, req.Prompt)
			}
		}
		if !report.Answered || !report.Passed || report.WorktreePath != "" || report.AgentID != "nvidia-tester" || report.AgentName != "ทดสอบ Nvidia" {
			t.Fatalf("unexpected report: %+v", report)
		}
		var sawAgentEvent bool
		for _, ev := range events {
			if ev.AgentID == "nvidia-tester" && ev.Actor == "ทดสอบ Nvidia" {
				sawAgentEvent = true
				break
			}
		}
		if !sawAgentEvent {
			t.Fatalf("expected progress events to include agent identity, got %+v", events)
		}
	})

	t.Run("keeps_workspace_role_as_failover_when_agent_provider_fails", func(t *testing.T) {
		ws := t.TempDir()
		wsArch := &routeTestFakeProvider{name: "workspace-arch", reply: "fallback answer"}
		nvidiaProv := &routeTestFakeProvider{name: "openai", err: errors.New("transient openai status 429")}

		e := New(ws, wsArch, wsArch, "ws-arch-model", "ws-reflex-model", 1)
		e.Route = RouteAuto
		e.Mode = core.ModeExecute
		e.AgentID = "nvidia-tester"
		e.TeamAgents = []TeamAgentSpec{
			{ID: "nvidia-tester", Name: "ทดสอบ Nvidia", Role: "QA", Provider: "nvidia-api"},
		}
		e.AgentPools = map[string]FailoverCandidate{
			"nvidia-api": {Provider: nvidiaProv, Model: "meta/llama-3.3-70b", ProviderKey: "nvidia-api"},
		}

		report, err := e.Execute(context.Background(), "hi", "")
		if err != nil {
			t.Fatalf("expected failover to workspace role to succeed, got: %v", err)
		}
		if len(nvidiaProv.requests) != 1 || len(wsArch.requests) != 1 {
			t.Fatalf("expected nvidia first (1) then workspace failover (1), got nvidia=%d wsArch=%d", len(nvidiaProv.requests), len(wsArch.requests))
		}
		if report.Summary != "fallback answer" {
			t.Fatalf("Summary = %q, want fallback answer", report.Summary)
		}
	})

	t.Run("unknown_agent_id_emits_error_event_without_fallback", func(t *testing.T) {
		ws := t.TempDir()
		wsArch := &routeTestFakeProvider{name: "workspace-arch", reply: "should not run"}

		e := New(ws, wsArch, wsArch, "ws-arch-model", "ws-reflex-model", 1)
		e.Route = RouteAuto
		e.Mode = core.ModeExecute
		e.AgentID = "nonexistent-agent"

		var events []ProgressEvent
		e.OnProgress = func(ev ProgressEvent) { events = append(events, ev) }

		_, err := e.Execute(context.Background(), "ทดสอบ", "")
		if err == nil || !strings.Contains(err.Error(), "unknown agent id") {
			t.Fatalf("expected unknown agent id error, got %v", err)
		}
		if len(wsArch.requests) != 0 {
			t.Fatalf("expected zero model calls on unknown agent id, got %d", len(wsArch.requests))
		}
		var sawError bool
		for _, ev := range events {
			if ev.Stage == "error" && ev.AgentID == "nonexistent-agent" && strings.Contains(ev.Message, "unknown agent id") {
				sawError = true
				break
			}
		}
		if !sawError {
			t.Fatalf("expected clear error progress event for unknown agent id, got %+v", events)
		}
	})
}
