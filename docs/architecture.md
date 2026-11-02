# APW Architecture

This page is for contributors and people who want to know how APW works inside. For installing and using APW, see the [README](../README.md).

## Core Philosophy

| Pillar | Engineering Guarantee | Core Packages |
| --- | --- | --- |
| **1. System 1 — Fast Reflex & Verification** | Sub-10ms intent routing, deterministic type-safe schemas, AST symbol inspection, and automated compiler/linter/test repair loops. | `internal/reflex`, `internal/project` |
| **2. System 2 — Spec-First Architecture** | Decomposes complex goals into validated DAG execution plans (`ExecutionPlan` / `plan.json`) with executable acceptance criteria before touching source files. | `internal/architect`, `internal/executor` |
| **3. Precision Code Surgery** | Enforces Read-Before-Write snapshots, SHA-256 base-hash drift detection, and surgical block patching inside isolated Git worktrees—never corrupting dirty working trees. | `internal/surgeon`, `internal/workspace` |
| **4. Multi-Agent Subagents & Self-Evolving Memory** | Dispatches read-only investigation subagents (`delegate`), pre-plan domain auditors, cross-file call-impact graphs, and 3-tier episodic memory that crystallizes verified tasks into reusable `SKILL.md` assets. | `internal/executor`, `internal/store`, `skills/` |
| **5. Headless Core & Multi-Client Surface** | Decouples the 24/7 background daemon (`apwd`) from user surfaces: Interactive CLI (`apw`), Native Windows Desktop (`APW.exe`), Editor Agent Client Protocol (`apw acp`), and Messaging Gateways (`Telegram`). | `cmd/apw`, `cmd/apw-desktop`, `internal/desktop`, `internal/acp`, `internal/channels` |

## System Architecture

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                        Surface Layer (Multi-Client)                        │
│   [ $ apw CLI ]    [ APW.exe Native Desktop ]    [ ACP Editors / Chat ]    │
└─────────────────────────────────────┬──────────────────────────────────────┘
                                      │ JSON-RPC 2.0 / In-Process / HTTP
┌─────────────────────────────────────▼──────────────────────────────────────┐
│                       APW Core Daemon ($ apwd - 24/7)                      │
│                                                                            │
│  ┌──────────────────────────────────────────────────────────────────────┐  │
│  │                    1. Reflex Engine (System 1)                       │  │
│  │  • Fast Intent Router (<10ms)    • AST Symbol & Call-Impact Graph    │  │
│  │  • Direct Q&A & Fast Patching    • Deterministic Type-Safe Schema    │  │
│  └──────────────────┬───────────────────────────────┬───────────────────┘  │
│                     │ (Fast Path)                   │ (Deep Spec Path)     │
│                     │                               ▼                      │
│                     │              ┌────────────────────────────────────┐  │
│                     │              │   2. Architect Engine (System 2)   │  │
│                     │              │  • Multi-Model Plan Proposals      │  │
│                     │              │  • Domain Auditors & Delegates     │  │
│                     │              │  • DAG Decomposition (plan.json)   │  │
│                     │              └────────────────┬───────────────────┘  │
│                     │                               │ (Verified Plan)      │
│                     ▼                               ▼                      │
│  ┌──────────────────────────────────────────────────────────────────────┐  │
│  │                3. Surgeon & Verification Sandbox                     │  │
│  │  • Read-Before-Write & SHA-256   • Auto Compiler/Test Gatekeeper     │  │
│  │  • Isolated Git Worktrees        • Self-Healing & Re-Planning Loop   │  │
│  └──────────────────────────────────┬───────────────────────────────────┘  │
│                                     │                                      │
│  ┌──────────────────────────────────▼───────────────────────────────────┐  │
│  │                4. Memory & Self-Evolving Skill Hub                   │  │
│  │  • Cross-File Call Graph         • Procedural Skill Crystallizer     │  │
│  │  • Episodic Memory (SQLite)      • 24/7 Autonomous Safety Governor   │  │
│  └──────────────────────────────────────────────────────────────────────┘  │
└────────────────────────────────────────────────────────────────────────────┘
```

## Repository Structure

```text
apw-agent/
├── cmd/
│   ├── apw/                        # Surface CLI & Interactive Shell (apw > _)
│   ├── apwd/                       # 24/7 Background Core Daemon
│   └── apw-desktop/                # Native Windows Desktop Shell (APW.exe via Wails v2)
├── internal/
│   ├── core/                       # Core Domain Models (Task, Request, PromptTrace, RouteCandidate)
│   ├── config/                     # Atomic Configuration Loader & Validator (apw.json)
│   ├── reflex/                     # [System 1] Verification Pipeline & Self-Healing Loop
│   ├── architect/                  # [System 2] Spec-First Planner, Multi-Proposal Judge & Validator
│   ├── surgeon/                    # [Surgeon] Read-Before-Write, SHA-256 Guard, AST & Call Graph
│   ├── executor/                   # Triad Orchestrator, Subagent Waves, Delegates & Failover Routing
│   ├── daemon/                     # Lifecycle Manager for apwd & Skill Discovery
│   ├── desktop/                    # Desktop Server & Embedded Svelte 5 Frontend (internal/desktop/web/)
│   ├── acp/                        # Agent Client Protocol (ACP) stdio server for IDE/Editor integration
│   ├── eval/                       # Benchmark Runner with Hidden Test Fixtures (apw eval)
│   ├── project/                    # Automatic Language & Build Pipeline Detection (Go/TS/Rust/Python/.NET/HTML)
│   ├── sandbox/                    # Process Isolation (Windows Low-Integrity Job Objects, Bubblewrap, Docker)
│   ├── browser/                    # Headless Chromium/Edge Runner for UI & Runtime Error Verification
│   ├── research/                   # Allowlisted Documentation Fetcher & Web Search before Planning
│   ├── retention/                  # Safe Task Pruning & Worktree Retention Policy (apw cleanup)
│   ├── workspace/                  # Exclusive & Shared Workspace File Leases
│   ├── channels/telegram/          # Telegram Bot Gateway (Long-polling, Allowlist, Task Commands)
│   ├── provider/                   # AI Providers (Anthropic API, Local OpenAI-compatible, CLI, Mock)
│   └── store/                      # SQLite Persistent Store (Tasks, Sessions, Episodic Memory, Autonomy)
└── docs/                           # Architecture Specs, Lifecycle Guides, Acceptance & Release Docs
```

## Planning Internals

- **Codebase Lookup (`internal/executor/lookup.go`):** When a repository exceeds the inline context budget, the Architect performs read-only `grep`, `glob`, and line-range `read` queries before generating a plan (excluding `.git`, `.apw`, `.env`, and private keys).
- **Read-Only Delegate Subagents (`internal/executor/delegate.go`):** Both planning and patch/repair steps can spawn read-only subagents to investigate targeted questions across the codebase and return cited `file:line` evidence.
- **Domain Auditors & Parallel Waves (`internal/executor/subagent.go`):** Optional model-backed domain auditors (Backend, Frontend, Security/Test) review relevant files before planning, while disjoint file patches execute in parallel waves.
- **Multi-Model Plan Proposals (`planning.proposals` & `planning.judge`):** Request multiple Architect models to propose plans concurrently. APW scores each plan deterministically (executable checks, valid stage references, minimal file blast radius) and optionally combines with an Architect judge score to select the highest-ranked plan.
- **Cross-File AST Impact & Iterative Re-Planning:** Indexes top-level symbols and cross-file call edges (`internal/surgeon/graph.go`) so compiler/test failures automatically pull upstream callers into the repair context or trigger dynamic architectural re-planning.

## Failover Routing

- **Smart Cooldowns:** Quota exhaustion errors pause only the affected provider quota group for the duration reported by `Resets in ...` (or 5 minutes by default), while timeouts cool down only the specific model for 5 minutes.
- **Sticky Winner:** Once a fallback model succeeds during a task, subsequent steps in that same task prioritize the working model automatically.
- **Prompt Caching:** The Anthropic API provider uses 1-hour and 5-minute ephemeral prompt caching with SSE streaming.

## Sandbox Internals

- **`restricted` (Windows):** Executes inside a Win32 Job Object with a Low-Integrity access token, UI restrictions, and memory limits. Write access is restricted strictly to the isolated worktree—preventing writes to the primary repository, `.git` hooks, task manifests, or user profile directories.
- **`restricted` (Linux):** Uses `bubblewrap` (`bwrap`) with a read-only root filesystem, writable worktree, isolated `/tmp`, and network disabled except during `install` stages.
- **`docker`:** Runs every verification stage inside a fresh container (`sandbox.image`) with all Linux capabilities dropped and only the worktree mounted.
- **Secret Scrubbing:** Both `restricted` and `docker` modes strip environment variables matching sensitive patterns (`*KEY*`, `*TOKEN*`, `*SECRET*`, `*PASSWORD*`, `APW_*`) unless explicitly allowlisted in `pass_env`.

## Related Docs

- [Task Lifecycle & Security Model](task-lifecycle.md)
- [Roadmap](roadmap.md)
- [Verification & Acceptance Evidence](acceptance.md)
- [Evaluation](eval.md)
- [Release & Packaging](release.md)
