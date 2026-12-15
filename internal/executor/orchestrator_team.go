package executor

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"
	"time"

	"github.com/apw-dev/apw-agent/internal/core"
	"github.com/apw-dev/apw-agent/internal/surgeon"
)

var hireAvatarPalette = []struct {
	Shape      string
	Color      string
	Expression string
}{
	{Shape: "cube", Color: "#38BDF8", Expression: "happy"},
	{Shape: "diamond", Color: "#A78BFA", Expression: "sparkle"},
	{Shape: "blob", Color: "#34D399", Expression: "bubbles"},
	{Shape: "cone", Color: "#F59E0B", Expression: "excited"},
	{Shape: "cloud", Color: "#F472B6", Expression: "wink"},
}

func (e *Executor) leadActorName() string {
	if name := strings.TrimSpace(e.LeadAgentName); name != "" {
		return name
	}
	return "CEO Orchestrator"
}

func (e *Executor) allTeamAgents() []TeamAgentSpec {
	e.delegateMu.Lock()
	defer e.delegateMu.Unlock()
	out := make([]TeamAgentSpec, 0, len(e.TeamAgents)+len(e.hiredAgents))
	seen := make(map[string]bool, len(e.TeamAgents)+len(e.hiredAgents))
	for _, ag := range e.TeamAgents {
		if ag.ID != "" && !seen[ag.ID] {
			seen[ag.ID] = true
			out = append(out, ag)
		}
	}
	for _, ag := range e.hiredAgents {
		if ag.ID != "" && !seen[ag.ID] {
			seen[ag.ID] = true
			out = append(out, ag)
		}
	}
	return out
}

func (e *Executor) snapshotHiredAgents() []TeamAgentSpec {
	e.delegateMu.Lock()
	defer e.delegateMu.Unlock()
	if len(e.hiredAgents) == 0 {
		return nil
	}
	out := make([]TeamAgentSpec, len(e.hiredAgents))
	copy(out, e.hiredAgents)
	return out
}

func (e *Executor) findTeamAgent(idOrName string) (TeamAgentSpec, bool) {
	needle := strings.ToLower(strings.TrimSpace(idOrName))
	if needle == "" {
		return TeamAgentSpec{}, false
	}
	for _, ag := range e.allTeamAgents() {
		if strings.ToLower(strings.TrimSpace(ag.ID)) == needle || strings.ToLower(strings.TrimSpace(ag.Name)) == needle {
			return ag, true
		}
	}
	return TeamAgentSpec{}, false
}

func (e *Executor) formatTeamRosterForPrompt() string {
	team := e.allTeamAgents()
	if len(team) == 0 {
		return "\nTeam Roster: (No permanent teammates registered yet — you may use \"hire_agent\" to auto-hire ephemeral specialists whenever needed.)"
	}
	var sb strings.Builder
	sb.WriteString("\nTeam Roster (address via \"consult_agent\" or \"spawn_workers\" using agent_id):")
	for _, ag := range team {
		modelNote := "lead-default"
		if strings.TrimSpace(ag.Provider) != "" {
			modelNote = ag.Provider
		}
		tier := strings.TrimSpace(ag.Tier)
		if tier == "" {
			tier = "specialist"
		}
		ephemeralTag := ""
		if ag.Ephemeral {
			ephemeralTag = ", ephemeral auto-hired"
		}
		fmt.Fprintf(&sb, "\n- @%s (%s) [tier=%s, model=%s%s]: %s", ag.ID, ag.Name, tier, modelNote, ephemeralTag, clip(ag.Role, 120))
	}
	return sb.String()
}

func sanitizeHiredSlug(name string) string {
	var b strings.Builder
	lastDash := false
	for _, r := range strings.ToLower(strings.TrimSpace(name)) {
		switch {
		case (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9'):
			b.WriteRune(r)
			lastDash = false
		case (r == '-' || r == '_' || r == ' ') && b.Len() > 0 && !lastDash:
			b.WriteByte('-')
			lastDash = true
		}
	}
	out := strings.Trim(b.String(), "-_")
	if out == "" {
		return "specialist"
	}
	if len(out) > 36 {
		out = out[:36]
	}
	return out
}

func (e *Executor) runOrchestratorHire(spec *orchestratorHireSpec) (*TeamAgentSpec, string) {
	if spec == nil || strings.TrimSpace(spec.Name) == "" {
		return nil, "hire_agent failed: name is required."
	}
	existing := e.allTeamAgents()
	used := make(map[string]bool, len(existing))
	for _, ag := range existing {
		used[strings.ToLower(ag.ID)] = true
	}

	baseID := strings.ToLower(strings.TrimSpace(spec.ID))
	if baseID == "" || baseID == "architect" || baseID == "reflex" {
		baseID = sanitizeHiredSlug(spec.Name)
	}
	if baseID == "architect" || baseID == "reflex" {
		baseID = "specialist-" + baseID
	}
	id := baseID
	if used[id] {
		for n := 2; n < 100; n++ {
			cand := fmt.Sprintf("%s-%d", baseID, n)
			if !used[cand] {
				id = cand
				break
			}
		}
	}

	e.delegateMu.Lock()
	idx := len(e.hiredAgents)
	preset := hireAvatarPalette[idx%len(hireAvatarPalette)]
	avatar := strings.TrimSpace(spec.Avatar)
	if avatar == "" {
		avatar = preset.Shape
	}
	color := strings.TrimSpace(spec.Color)
	if color == "" {
		color = preset.Color
	}
	expr := strings.TrimSpace(spec.Expression)
	if expr == "" {
		expr = preset.Expression
	}
	specialty := normalizeWorkerRole(spec.Specialty)
	provKey := strings.TrimSpace(spec.Provider)
	if provKey != "" && e.AgentPools != nil {
		if _, ok := e.AgentPools[provKey]; !ok {
			provKey = ""
		}
	}

	hired := TeamAgentSpec{
		ID:           id,
		Name:         clip(strings.TrimSpace(spec.Name), 60),
		Role:         clip(strings.TrimSpace(spec.Role), 140),
		Tier:         "specialist",
		Specialty:    specialty,
		Provider:     provKey,
		SystemPrompt: clip(strings.TrimSpace(spec.SystemPrompt), 1200),
		Avatar:       avatar,
		Expression:   expr,
		Color:        color,
		Capabilities: []string{specialty},
		AutoHired:    true,
		Ephemeral:    true,
		Reason:       clip(strings.TrimSpace(spec.Reason), 240),
	}
	e.hiredAgents = append(e.hiredAgents, hired)
	e.delegateMu.Unlock()

	cp := hired
	e.emit(ProgressEvent{
		Stage:      "agent_hired",
		Actor:      hired.Name,
		AgentID:    hired.ID,
		HiredAgent: &cp,
		Message:    fmt.Sprintf("Auto-hired ephemeral specialist @%s (%s · %s)", hired.Name, hired.Role, hired.Specialty),
	})

	return &cp, fmt.Sprintf("Hired ephemeral specialist @%s (%s) [role=%q, specialty=%s, provider=%q]. You can now address them via consult_agent or spawn_workers.",
		hired.ID, hired.Name, hired.Role, hired.Specialty, hired.Provider)
}

func (e *Executor) askAgentTextSafe(ctx context.Context, ag TeamAgentSpec, cachePrefix, prompt string) (string, error) {
	if ag.Provider != "" && e.AgentPools != nil {
		if cand, ok := e.AgentPools[ag.Provider]; ok && cand.Provider != nil {
			reqCtx := ctx
			cancel := func() {}
			if timeout := e.DelegateTimeout; timeout > 0 {
				reqCtx, cancel = context.WithTimeout(ctx, timeout)
			}
			defer cancel()

			reqID := fmt.Sprintf("%s-agent-%s-%d", e.TaskID, ag.ID, time.Now().UnixNano())
			started := time.Now()
			resp, err := cand.Provider.Ask(reqCtx, core.ModelRequest{
				RequestID:   reqID,
				Model:       cand.Model,
				CachePrefix: cachePrefix,
				Prompt:      prompt,
			})
			if err == nil && resp != nil && strings.TrimSpace(resp.Content) != "" {
				e.emit(ProgressEvent{
					Stage:   "agent_trace",
					Actor:   ag.Name,
					AgentID: ag.ID,
					Trace: &core.PromptTrace{
						RequestID:     reqID,
						Stage:         "consult:" + ag.ID,
						Provider:      cand.Provider.Name(),
						Model:         cand.Model,
						Prompt:        prompt,
						PromptBytes:   len(prompt),
						Response:      resp.Content,
						ResponseBytes: len(resp.Content),
						DurationMs:    time.Since(started).Milliseconds(),
						Timestamp:     started,
						Status:        "completed",
					},
				})
				return resp.Content, nil
			}
		}
	}
	return e.askSubagentTextSafe(ctx, cachePrefix, prompt, e.DelegateTimeout)
}

func parseLookupRequest(raw string) (*orchestratorLookup, bool) {
	var cands []string
	trimmed := strings.TrimSpace(raw)
	if strings.HasPrefix(trimmed, "{") {
		cands = append(cands, trimmed)
	}
	if idx := strings.Index(raw, "```"); idx != -1 {
		rest := raw[idx+3:]
		if nl := strings.IndexByte(rest, '\n'); nl != -1 && !strings.ContainsAny(strings.TrimSpace(rest[:nl]), "{}\" ") {
			rest = rest[nl+1:]
		}
		if last := strings.LastIndex(rest, "```"); last != -1 {
			cands = append(cands, strings.TrimSpace(rest[:last]))
		}
	}
	if start := strings.Index(raw, "{"); start != -1 {
		if end := strings.LastIndex(raw, "}"); end > start {
			cands = append(cands, strings.TrimSpace(raw[start:end+1]))
		}
	}
	hasOps := func(l *orchestratorLookup) bool {
		return l != nil && (len(l.Grep)+len(l.Glob)+len(l.Read)+len(l.Symbol) > 0)
	}
	for _, cand := range cands {
		var wrapped struct {
			Action string              `json:"action"`
			Lookup *orchestratorLookup `json:"lookup"`
			Grep   []grepQuery         `json:"grep"`
			Glob   []string            `json:"glob"`
			Symbol []string            `json:"symbol"`
			Read   []readRange         `json:"read"`
		}
		if json.Unmarshal([]byte(cand), &wrapped) != nil {
			continue
		}
		if hasOps(wrapped.Lookup) {
			return wrapped.Lookup, true
		}
		bare := &orchestratorLookup{
			Grep:   wrapped.Grep,
			Glob:   wrapped.Glob,
			Symbol: wrapped.Symbol,
			Read:   wrapped.Read,
		}
		if hasOps(bare) && wrapped.Action == "" {
			return bare, true
		}
	}
	return nil, false
}

func (e *Executor) runOrchestratorConsult(
	ctx context.Context,
	wt *surgeon.Worktree,
	spec *orchestratorConsultSpec,
	modified []string,
) (string, error) {
	if spec == nil || strings.TrimSpace(spec.Question) == "" {
		return "", fmt.Errorf("consult_agent requires agent_id and question")
	}
	ag, ok := e.findTeamAgent(spec.AgentID)
	if !ok {
		ag = TeamAgentSpec{
			ID:           sanitizeHiredSlug(spec.AgentID),
			Name:         clip(strings.TrimSpace(spec.AgentID), 60),
			Role:         "Specialist Consultant",
			Tier:         "specialist",
			SystemPrompt: "Provide accurate, code-grounded engineering guidance.",
		}
	}

	baseRoot := e.Workspace
	if wt != nil && wt.Path != "" {
		baseRoot = wt.Path
	}

	var contextBody strings.Builder
	if spec.Topic != "" {
		fmt.Fprintf(&contextBody, "Topic: %s\n", spec.Topic)
	}
	fmt.Fprintf(&contextBody, "Question from %s:\n%s\n", e.leadActorName(), spec.Question)

	if len(spec.Files) > 0 && baseRoot != "" {
		contextBody.WriteString("\nRequested Workspace Files:\n")
		writtenFiles := 0
		for _, f := range spec.Files {
			rel := filepath.ToSlash(strings.TrimSpace(f))
			if rel == "" || surgeon.AllowedPath(filepath.FromSlash(rel)) != nil {
				continue
			}
			data, _, err := surgeon.ReadInRoot(baseRoot, filepath.FromSlash(rel))
			if err != nil {
				fmt.Fprintf(&contextBody, "\nFile %s: (unavailable: %v)\n", rel, err)
				continue
			}
			text := string(data)
			e.rememberRead(rel, text)
			block := fmt.Sprintf("\nFile: %s\n```\n%s\n```\n", rel, headUTF8(text, 12*1024))
			if writtenFiles+len(block) > 36*1024 {
				break
			}
			contextBody.WriteString(block)
			writtenFiles += len(block)
		}
	}

	readSnapshot := e.snapshotReadContext()
	if strings.TrimSpace(readSnapshot) != "" {
		contextBody.WriteString("\nWorkspace Context Read So Far:\n")
		contextBody.WriteString(headUTF8(readSnapshot, 24*1024))
		contextBody.WriteString("\n")
	}
	queryHint := strings.TrimSpace(spec.Topic + "\n" + spec.Question)
	if baseRoot != "" {
		if pinned := expandPromptMentions(baseRoot, queryHint, nil); pinned != "" {
			contextBody.WriteString("\nMentioned Workspace Context:\n")
			contextBody.WriteString(headUTF8(pinned, 16*1024))
			contextBody.WriteString("\n")
		}
		if strings.TrimSpace(readSnapshot) == "" && len(spec.Files) == 0 {
			if overview := ProjectOverviewForTask(baseRoot, queryHint, e.Profile(baseRoot)); strings.TrimSpace(overview) != "" {
				contextBody.WriteString("\nInitial Workspace Context:\n")
				contextBody.WriteString(headUTF8(overview, 36*1024))
				contextBody.WriteString("\n")
			}
		}
	}
	if spec.IncludeDiff && wt != nil && len(modified) > 0 {
		if diffText, err := wt.DiffFiles(ctx, modified); err == nil && strings.TrimSpace(diffText) != "" {
			contextBody.WriteString("\nCurrent Worktree Diff:\n")
			contextBody.WriteString(headUTF8(diffText, 16*1024))
			contextBody.WriteString("\n")
		}
	}

	cachePrefix := fmt.Sprintf(`You are %s (@%s), Role: %s.
%s
CRITICAL: Do NOT invoke external shell commands, terminal tools, or local CLI file readers (external filesystem commands run in an isolated sandbox and will be denied).
Rely strictly on the APW-supplied workspace context below. If key files are missing or omitted and you need to inspect them before answering, respond once with ONLY:
{"lookup":{"grep":[{"pattern":"..."}],"glob":["**/*"],"symbol":[],"read":[{"file":"relative/path","start":1,"end":180}]}}
APW's read-only lookup engine will safely fetch those files and pass them back to you. Otherwise respond directly and concisely in the user's language, grounded in the observed code/diff.`,
		ag.Name, ag.ID, ag.Role, ag.SystemPrompt)

	e.emit(ProgressEvent{
		Stage:   "agent_consult_start",
		Actor:   ag.Name,
		AgentID: ag.ID,
		Message: fmt.Sprintf("%s is consulting @%s: %s", e.leadActorName(), ag.Name, clip(spec.Question, 100)),
	})

	const consultLookupMaxTurns = 2
	var reply string
	var err error
	for attempt := 0; attempt <= consultLookupMaxTurns; attempt++ {
		prompt := cachePrefix + "\n\n" + contextBody.String()
		if attempt == consultLookupMaxTurns {
			prompt += "\nLookup budget exhausted. Provide your best direct answer now from the supplied context."
		}
		reply, err = e.askAgentTextSafe(ctx, ag, cachePrefix, prompt)
		if err != nil {
			return "", err
		}
		if attempt < consultLookupMaxTurns && baseRoot != "" {
			if lookupReq, ok := parseLookupRequest(reply); ok {
				results := e.runOrchestratorLookup(ctx, baseRoot, lookupReq)
				contextBody.WriteString("\n[APW Read-Only Lookup Results]\n")
				contextBody.WriteString(headUTF8(results, 28*1024))
				contextBody.WriteString("\n")
				continue
			}
		}
		break
	}

	cleanReply := clip(strings.TrimSpace(reply), 3600)
	e.emit(ProgressEvent{
		Stage:   "agent_message",
		Actor:   ag.Name,
		AgentID: ag.ID,
		Message: clip(strings.TrimSpace(reply), 2400),
	})
	return fmt.Sprintf("Response from @%s (%s):\n%s", ag.ID, ag.Name, cleanReply), nil
}
