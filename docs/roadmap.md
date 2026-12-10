# APW Roadmap — Core CLI, Native Desktop & Multi-Agent Runtime

Updated 2026-10-30 (Asia/Bangkok). This ordering supersedes the original M0 handoff and revision 6 implementation plan.

## 1. Core Execution & Source Safety

Implemented: review/preview/execute separation, explicit apply, dirty Git snapshots, hash conflicts, rooted path and Windows junction checks, transaction recovery, cancellation of subprocess trees, strict model output, baseline diagnostics, and executable acceptance checks.

Release gate: an actual Go task reaches a reviewable diff, verifies in an isolated worktree, applies only on request, and preserves source on failure, cancellation, or conflict. Offline tests and a disposable-repository CLI smoke cover this. Worktree isolation does not sandbox trusted test code unless `sandbox` mode (`restricted` or `docker`) is enabled.

## 2. CLI Reliability, Multi-Language Pipelines & Configuration

Implemented and validated:

- Reject malformed configuration without silently replacing it with defaults; write config atomically.
- Use the selected configuration/workspace for daemon, verify, auth, model, and shell commands.
- Automatic model discovery on first launch (`discoverProviders`) while refusing placeholder providers (`apw-builtin`) when no real model is connected; keep selected models and explicit fallbacks unchanged during discovery refresh.
- Persist request and conversation IDs; retries deduplicate; `/new` isolates conversation memory. Conversation saves are atomic and corrupt files are preserved with a visible error.
- Support task inspection, plain diff, cancellation, explicit resume, and watch/reattach.
- Preserve UTF-8/Thai input across read boundaries and pasted commands; handle bare `/` and input failures.
- Built-in verification pipelines across Go (`gofmt`/`go vet`/`go build`/`go test`), Node.js/TypeScript (`npm`/`pnpm`/`bun`/`yarn`), Rust (`cargo`), Python (`ruff`/`pytest`), .NET (`dotnet test`), and static HTML/CSS, plus headless Chromium/Edge browser verification (`internal/browser`) and custom `verify.stages`.
- Direct plain-question answering (`askText`) without creating unnecessary worktree execution plans when the user asks a conversational or analytical question.

Validation: passed on disposable CLI fixtures and `scripts/accept_cli.py` (stable request IDs, mismatched retry rejection, watch/reattach, spaced/Thai Windows paths, configuration outside the repository, plan, preview/diff, trust gating, exact-step crash/resume without model replay, console `Ctrl+C` exit 130, explicit repeated apply, and daemon restart).

## 3. Real-Provider Acceptance, Prompt Caching & Release Packaging

Completed on the configured Windows host (`0.1.0-rc.1` through `0.1.0-rc.15`):

- Live selected Codex/AGY/Claude CLI responses, real multi-model planning and surgical patching, independent hidden test suites (`apw eval`), portable pair builder, and NSIS installer (`APW-Setup-<version>.exe`) with safe user `PATH` handling (never truncating long user `PATH` strings).
- Newly opened folders start untrusted by default (`TestBootstrapWorkspaceDoesNotTrustNewFolders`), requiring explicit trust before running repository build/test commands.
- **Anthropic Prompt Caching & Streaming (`internal/provider/api/anthropic.go`)**: 1-hour cache TTL for long-lived task context and 5-minute ephemeral cache breakpoints (`CachePrefix`) for short-lived subagent loops, SSE streaming for large outputs, exponential backoff with jitter on HTTP 429/5xx, and `Retry-After` header support.
- See [acceptance](acceptance.md) and [release instructions](release.md) for evidence and artifact promotion checks.

Remaining before claiming all supported transports and channels production-ready:

- Opt-in real-provider run for each supported transport where credentials/endpoints are configured: direct Anthropic API (`ANTHROPIC_API_KEY`), local OpenAI-compatible server (e.g., Ollama), AGY, Claude CLI, and Codex CLI.
- Obtain independent model identity and quota/reset evidence per account where the provider exposes it.
- Complete a clean Windows VM installation check.
- Run a non-dry `apw cleanup` on a long-lived workspace after reviewing protected legacy tasks.
- Verify live Telegram channel delivery against the real service with an authorized token and allowlist.

## 4. Desktop — Native Windows Shell (`APW.exe`) & React 19 Frontend

Implemented on top of the shared `app.API` service and stored task/events (no separate Desktop executor); the native Wails shell follows [the Wails desktop design spec](superpowers/specs/2026-10-20-apw-desktop-wails-design.md), while the frontend was migrated from Svelte 5 to React 19 in commit `7913167`:

- **Native Windows shell (`cmd/apw-desktop` → `APW.exe`)**:
  - Wails v2.17 native window with in-process `AssetServer.Handler` (no localhost port opened), single-instance lock with workspace forwarding, plus `--new-window` support for independent side-by-side windows.
  - Multi-workspace host (`WorkspaceHost`) keeping opened project servers cached in memory so background tasks continue running across instantaneous project switches.
  - Win32 geometry persistence in `%APPDATA%\APW\desktop.json`, embedded multi-size window/taskbar icons (`WM_SETICON`), Windows 11 Mica backdrop and light/dark caption sync, native folder dialog (`Ctrl+O`), and automatic sibling `APW.exe` launch from `apw desktop`.
- **React 19 + TypeScript + Vite 6 + Tailwind CSS 4 frontend (`internal/desktop/web/`, embedded via `internal/desktop/embed.go`)**:
  - Strict CSP (`script-src 'self'`) with `<meta name="apw-token">` injection, bundled `Noto Sans Thai Variable` (`wght` variable axis `100–900`) & `Google Sans Code` variable fonts (`@fontsource-variable/noto-sans-thai`, `@fontsource-variable/google-sans-code`), light/dark `.dark` theme and `en`/`th` language persisted in `localStorage`, UI text scale (`A-` / `A` / `A+`), global codebase search modal (`Ctrl+K` via `/api/search`), and keyboard-accessible resizable left sidebar (`220px–420px`) and right review panel (`280px–560px`).
  - **Sidebar & Agent Workspace (`WorkspaceSidebar.tsx`, `AgentWorkspaceView.tsx`)**: multi-workspace switcher (`Repositories`), native folder picker button, thread/agent filter, `Lead & Specialist Team` roster (with auto-hired agent saving), `Parallel Worktrees` switcher, session history (`Threads`) with delete, 6 view tabs, run-mode selector (`execute`, `preview`, `review`, `unverified`), `All`/`Chat`/`MCP` stream filter, live `token_stream` and checklist card, and floating composer with `@Agent` mentions, drag-and-drop file attachments, Team/Direct toggle, live steering, and task stop.
  - **Rich Trace Cards & Markdown (`RichAgentTraceCard.tsx`, `MarkdownMessage.tsx`)**: `TimelineMarker`, `ThinkingReasoningBlock`, `ChainOfThoughtStepper`, `CommitBadgeCard`, `InlineFileTree`, `RichCodeBlock` (regex/keyword tokenization, `+`/`-` diff tinting, embedded line numbers, collapse/wrap/download/copy), `McpConversationTurnCard`, and `McpGroupedTurnCard` (grouped MCP turn progress, thinking windows, expandable step rows, and changed-files bar), plus custom `MarkdownContent` (headings, lists, tables, `[!NOTE]`/`[!TIP]`/`[!WARNING]` callouts, clickable file-path chips, and clickable `@Agent` badges).
  - **Right Review Panel, Settings & Agent Studio (`ReviewPanel.tsx`, `SettingsModal.tsx`, `NewAgentView.tsx`)**: `Diff & Verify` and `Files` tabs with pending tool/apply approvals (`Allow Once` / `Always` / `Deny`), `Verification Gate` (`Trust Repo`, `reflex_attempts`, `Run Project Verify`), `App & Dev Runner` script/log controls, unified diff and file previews (`CodeBlock`), and explicit `Apply Verified Changes to Repo` footer; 2-column `SettingsModal` (`CEO & Team Routing`, `Models & Credentials`, `Workspace & Policy`, `Appearance & Language`); and `NewAgentView` with CEO/Builder/Auditor presets and 3D clay `AgentAvatar` customizer.
  - **Visual Pod, Workflow Graph, MCP & Traffic (`VisualAgentConversationView.tsx`, `WorkflowGraphView.tsx`, `McpServerView.tsx`, `TrafficDashboardView.tsx`)**: animated `Visual Agent Collaboration Pod` canvas with acoustic FX (`motion` + `dolphinAcousticEngine.ts`) and live steering; zoomable horizontal/vertical `WorkflowGraphView` execution node graph with detail popover; `McpServerView` for Streamable HTTP MCP, Cloudflare Tunnel (`cloudflared`), semi-harness approvals, and per-agent URL/JSON config copying; and `TrafficDashboardView` for live request/token/latency metrics and USD/THB cost estimates.

Desktop completion gate: covered by Playwright E2E (`internal/desktop/web/e2e/desktop.spec.ts` against `go run ./internal/desktop/e2ehelper`), `tsc --noEmit`, Vitest + Testing Library unit tests (`src/agentkit.test.tsx`), `TestFrontendFixturesMatchGoTypes` (`internal/desktop/devfixture`), and Go desktop tests (`internal/desktop`, `cmd/apw-desktop`).

Known gaps after the React migration:

- No Resume action in the UI for interrupted/cancelled tasks (`POST /v1/tasks/{id}/resume` is only reachable via API/CLI).
- Theme is not synced with the native shell (`SetTheme` / `GetShellState().theme` / `<html data-theme>` are unused; `App.tsx` only toggles `.dark` in `localStorage`).
- No Telegram/Messaging settings tab in `SettingsModal`.
- No "Open in Explorer" context menu on changed files (`RevealInExplorer` is unused).
- Markdown links are not routed through the native external-link handler (`openExternalURL` / `BrowserOpenURL`).
- Browser shortcut guard in `App.tsx` does not block `Ctrl+P`, zoom keys (`Ctrl +/-/0`), or `Ctrl+Shift+I` (`isBlockedBrowserShortcut` in `src/lib/shell.ts` is unused).

## 5. Multi-Agent Orchestration, Subagents & Self-Evolving Autonomy

Implemented on top of the Triad core (`Architect` → `Surgeon` → `Reflex`) and SQLite task store:

- **Domain Codebase Auditors & Parallel Subagent Waves (`internal/executor/subagent.go`)**: pre-plan domain auditors (Backend, Frontend, Security/Test) and parallel execution waves for disjoint file mutations, while keeping overlapping patch subtasks sequential for exact-step checkpointing.
- **Model-Requested Read-Only Subagents (`internal/executor/delegate.go`)**: allows the planner and patch/repair steps to delegate targeted codebase investigations (`grep`, `glob`, `symbol`, line-range `read`) to read-only subagents that return `file:line` cited findings.
- **Cross-File AST Symbol & Call Impact Graph (`internal/surgeon/graph.go`, `GET /api/graph`)**: indexes top-level symbol definitions (`func`, `method`, `struct`, `interface`, `type`) and cross-file call edges across the workspace so repair and re-planning steps know which upstream callers are impacted by a file modification.
- **Diagnostic Context Extraction & Iterative Re-Planning (`internal/executor/replan.go`)**: parses compiler/test diagnostic file references (`file.ext:line`) to attach referenced source files and cross-file call impact to `repairWithReflex`, and invokes `replanWithArchitect` (`MaxReplans`) to synthesize recovery subtasks when initial subtasks fail verification.
- **3-Tier Self-Evolving Memory & Procedural Skill Crystallization (`internal/store/autonomy.go`, `POST /api/autonomy/skills`)**: distills completed task outcomes into persistent `episodic_memory`, automatically recalls relevant lessons (`RecallEpisodicContext`) into the planning prompt, and crystallizes verified task patterns into `.apw/skills/<slug>/SKILL.md`.
- **24/7 Autonomous Runtime & Safety Governor (`internal/app/autonomy.go`, `internal/desktop/autonomy.go`)**: background autonomous loop (`StepAutonomy`) that dispatches due recurring schedules (`autonomy_schedules`) and priority-ordered backlog goals (`autonomy_goals`) inside isolated Git worktrees when the worker is idle, guarded by a rate limit (`max_tasks_per_hour`) and consecutive-failure circuit breaker (`autonomy_governor`).
