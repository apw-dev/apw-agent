# APW — Apiwat Agent

**An AI coding agent that plans, edits, and tests your code in a safe copy of your repo — and only touches your files when you say so.**

[![Go Version](https://img.shields.io/badge/Go-1.27+-00ADD8?logo=go&logoColor=white)](go.mod)
[![Frontend](https://img.shields.io/badge/Desktop-Wails_v2_%2B_Svelte_5-FF3E00?logo=svelte&logoColor=white)](internal/desktop/web)
[![Protocol](https://img.shields.io/badge/Protocol-ACP_%7C_JSON--RPC_2.0-4A90E2)](internal/acp)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

You describe a feature or a bug fix. APW:

1. **Plans** the change and writes acceptance criteria before editing anything.
2. **Edits** the code in an isolated Git worktree, not in your working folder.
3. **Verifies** it by running your project's own format, lint, build, and test commands, and repairs failures on its own.
4. **Asks you** to review the diff and apply it. Nothing reaches your files until you approve (unless you choose `auto` mode).

You can use APW from a **desktop app** (`APW.exe`, Windows), an **interactive terminal shell** (`apw`), one-shot **CLI commands**, or an **editor** that speaks the Agent Client Protocol. All of them talk to the same background service, `apwd`, so tasks keep running when you close a window.

---

## Contents

- [Requirements](#requirements)
- [Install](#install)
- [First Run in 4 Steps](#first-run-in-4-steps)
- [Using the Desktop App](#using-the-desktop-app)
- [Using the Terminal Shell](#using-the-terminal-shell)
- [Approval Modes](#approval-modes)
- [Which Command Do I Need?](#which-command-do-i-need)
- [Supported Projects & Verification](#supported-projects--verification)
- [Configuration](#configuration)
- [Safety](#safety)
- [More Integrations](#more-integrations)
- [Troubleshooting](#troubleshooting)
- [Upgrading](#upgrading)
- [Further Reading](#further-reading)

---

## Requirements

- **Git** — APW works inside Git repositories.
- **At least one AI model**, any of:
  - a signed-in **Antigravity (`agy`)**, **Claude Code**, or **Codex / ChatGPT** CLI account,
  - an **Anthropic API key** (`ANTHROPIC_API_KEY`) or an OpenAI-compatible API,
  - a local model server such as **Ollama**, **LM Studio**, or **vLLM**.
- **Your project's own toolchain** (Go, Node.js, Rust, Python, .NET, …) so APW can build and test the changes it makes.
- For building from source: **Go 1.27+** (and Node.js for the desktop frontend).

---

## Install

### Option A — Windows installer (recommended)

Run `APW-Setup-<version>.exe`. It installs `APW.exe`, `apw.exe`, and `apwd.exe`, adds a Start Menu shortcut and an uninstaller, and can optionally add APW to your `PATH`.

> The builds are not code-signed yet, so Windows SmartScreen may warn you. Choose **More info → Run anyway** if you trust the source.

### Option B — Portable ZIP

Extract the ZIP into one folder. Keep `APW.exe`, `apw.exe`, and `apwd.exe` **together in the same folder** — the CLI and the desktop app always prefer the `apwd.exe` next to them. Add that folder to `PATH`, or run the programs by their full path.

### Option C — Build from source

```bash
git clone https://github.com/apw-dev/apw-agent.git
cd apw-agent
go install ./cmd/...
```

This installs the `apw` CLI and the `apwd` daemon. To build the desktop app and the installer, see [docs/release.md](docs/release.md).

Check the install:

```bash
apw version
```

---

## First Run in 4 Steps

### 1. Open your project

```bash
cd path/to/your-project
apw              # terminal shell
apw desktop      # or the desktop app
```

`apw` starts the background service `apwd` automatically.

### 2. Connect a model

```bash
apw auth
```

APW detects the accounts and local servers you already have (AGY, Claude Code, Codex/OpenAI, Anthropic API, Ollama) and lists the models it found. In the desktop app, opening a workspace does the same detection.

### 3. Choose your two models

APW uses two roles:

| Role | What it does | Good choice |
| --- | --- | --- |
| **Architect** (Brain 2) | Plans larger changes and reviews code | Your strongest model |
| **Reflex** (Brain 1) | Answers quick questions, writes patches, fixes build/test failures | A fast, cheaper model |

Pick them with:

```bash
apw model                          # interactive picker
apw model set architect <provider> # or set directly
apw model set reflex <provider>
```

In the desktop app use **Settings** (`Ctrl+,`). Until both roles point at a real model, APW refuses tasks and tells you which models it found or what to connect.

### 4. Trust the project, then give it a task

New folders start **untrusted**: APW can read, plan, and review, but it will not run your project's install/build/test scripts. When you are sure the repository is safe to execute:

```bash
apw trust
```

Then describe what you want:

```bash
apw run "Add a --json flag to the export command and cover it with a test"
```

APW plans, edits in a worktree, verifies, shows a summary, and asks `Apply ... [y/N]`. You can also apply later with `apw apply <task-id>`.

---

## Using the Desktop App

Start it from the Start Menu, by running `APW.exe`, or with `apw desktop`. (If `APW.exe` is missing, `apw desktop` opens the same UI in an Edge app window.)

- **Workspaces** — keep several projects open in the left tree and switch between them; background tasks keep running. `APW.exe --new-window` opens a second window.
- **Composer** — type a task or a question. Use `@` to mention files or skills (`@skill:`), and `/` for commands.
- **Review panel** — read the split or unified diff, verification logs, and acceptance results, then apply or discard.
- **Agent board** — watch planning, subagents, and model failover live.
- **Prompt inspector** — see the exact prompt, response, size, and latency of every model call.
- **Language & theme** — English / Thai UI, light (*Warm Paper*) and dark (*Warm Ink*) themes.

| Shortcut | Action |
| --- | --- |
| `Ctrl+K` | Command menu |
| `Ctrl+,` | Settings (models, approval mode) |
| `Ctrl+B` | Show / hide left sidebar |
| `Ctrl+J` | Show / hide review panel |

To trust a folder in the desktop app, use the workspace popover (or run `apw trust` in that folder).

---

## Using the Terminal Shell

Run `apw` with no arguments to open the shell. Type a task in plain words, or a question — simple questions get a direct answer without starting a task.

```text
  ▄▀█ █▀█ █░█░█
  █▀█ █▀▀ ▀▄▀▄▀   v0.1.0-alpha (Apiwat Agent)
 ───────────────────────────────────────────────────────
  Brain 1 (Reflex) : Reflex Engine [Available]
  Brain 2 (Deep)   : Architect     [Standby]
  Daemon (apwd)    : Running (PID: 14820) | 17 Skills Loaded
 ───────────────────────────────────────────────────────
  Workspace        : D:/APW_Project/apw-agent (Go)

apw > _
```

| Command | What it does |
| --- | --- |
| `/help` | List all commands |
| `/mode ask\|auto\|plan\|unverified` | Change approval mode (`Shift+Tab` cycles) |
| `/model`, `/auth` | Choose models, connect providers |
| `/trust` | Allow build/test for this workspace |
| `/plan <task>`, `/review <task>` | Plan only, or read-only review |
| `/tasks`, `/diff <id>`, `/apply <id>` | List tasks, show a diff, apply it |
| `/cancel <id>`, `/resume [id]` | Stop a task, or continue an interrupted one from its checkpoint |
| `/status`, `/skills` | Health and active models, loaded skills |
| `/new`, `/clear` | New session, redraw screen |
| `/quit` | Leave the shell (`apwd` keeps running). `Ctrl+C` twice or `Ctrl+D` also exits |

---

## Approval Modes

| Mode | Edits files? | Runs build/test? | Needs `apw trust`? | Applies to your folder |
| --- | --- | --- | --- | --- |
| **`ask`** (default) | In a worktree | Yes | Yes | After you confirm |
| **`auto`** | In a worktree | Yes | Yes | Automatically once verification passes |
| **`plan`** | No | No | No | Never — plan only |
| **`unverified`** | In a worktree | No (file checks only) | No | After you confirm; report is marked `UNVERIFIED` |

Set the default with `"approval"` in `apw.json`, switch live with `/mode` or `Shift+Tab`, or use the CLI flags `--auto` / `--no-verify`.

---

## Which Command Do I Need?

| I want to… | Command |
| --- | --- |
| Make a change, tested, then approve it | `apw run "<task>"` |
| Make a change and apply it automatically if tests pass | `apw run --auto "<task>"` |
| Get a diff without running any project code | `apw preview "<task>"` |
| Make a change without build/test (untrusted repo) | `apw run --no-verify "<task>"` |
| Get a plan only | `apw plan "<task>"` (saved to `.apw/plans/`) |
| Get a code review with `file:line` citations | `apw review "<what to check>"` |
| See my tasks / one task's report | `apw tasks` / `apw task <id>` |
| See or apply a task's diff | `apw diff <id>` / `apw apply <id>` |
| Follow a running task | `apw watch <id>` (`Ctrl+C` detaches) |
| Stop or continue a task | `apw cancel <id>` / `apw resume [id]` |
| Run my project's checks myself | `apw verify .` |
| Free disk space from old tasks | `apw cleanup --dry-run`, then `apw cleanup` |
| Control the background service | `apw daemon status\|start\|stop` |

Every task command accepts `--config <path>` to use a different `apw.json`. Run `apw help` for the full list.

---

## Supported Projects & Verification

APW detects your stack from the files at the repository root and runs these checks in the worktree:

| Project (detected by) | Checks |
| --- | --- |
| **Go** (`go.mod`) | `gofmt` → `go vet` → `go build` → `go test` |
| **Node.js / TypeScript** (`package.json`) | `install` → `format:check` → `lint` → `typecheck` → `build` → `test` (only scripts you have) |
| **Rust** (`Cargo.toml`) | `cargo fmt --check` → `cargo build` → `cargo test` |
| **Python** (`pyproject.toml`, `requirements.txt`) | `ruff check` (if installed) → `pytest` (if tests exist) |
| **.NET / C# / F#** (`*.sln`, `*.csproj`, `*.fsproj`) | `dotnet test` |
| **Static HTML/CSS** (`index.html`) | Checks that local `src` / `href` files exist |

**Web apps** (Vite, React, Vue, Svelte, Preact, Solid with a `build` script, and static HTML) also get a headless browser check after the build: APW loads the page on `127.0.0.1` and fails on runtime errors or a blank white screen. A screenshot is saved to `<worktree>/.apw/browser/index.png`. Turn it off with `"verify": { "browser": "off" }`.

**Custom checks** — for monorepos or other toolchains, list your own stages. Each runs as a plain argument list (no shell):

```json
{
  "verify": {
    "stages": [
      { "name": "lint", "run": ["pnpm", "lint"] },
      { "name": "typecheck", "run": ["pnpm", "exec", "tsc", "--noEmit"] },
      { "name": "test", "run": ["pnpm", "test"], "env": { "CI": "true" }, "timeout_sec": 600 }
    ]
  }
}
```

---

## Configuration

APW reads **`apw.json`** in your project root. `apw auth`, `apw model`, and the desktop Settings write it for you; [`apw.example.json`](apw.example.json) shows every section. Do not overwrite an existing `apw.json` with the example file.

Commonly changed settings:

```json
{
  "approval": "ask",
  "roles": {
    "architect": "agy:claude-sonnet-5-5-high",
    "reflex": "agy:gemini-3.8-flash-high"
  },
  "failover": {
    "architect": ["agy:claude-opus-5-5-high"],
    "reflex": ["claude-sub:claude-haiku-5-5"]
  },
  "budget": { "max_repairs": 3, "task_timeout_sec": 600 },
  "research": { "enabled": false }
}
```

- **`roles`** — the Architect and Reflex models.
- **`failover`** — backup models, tried in order when a model hits its quota or times out. APW waits out only the affected quota and remembers which backup worked for the rest of the task.
- **`budget`** — how many repair attempts and how long a task may take.
- **`research`** — let the Architect read official docs (pkg.go.dev, docs.rs, MDN, react.dev, vite.dev, npm, plus your own `research.hosts`) or Brave Search (`BRAVE_API_KEY`) before planning.
- **`planning.proposals`** / **`planning.judge`** — ask several models for plans and keep the best one.
- **`retention`** — how long finished tasks are kept (used by `apw cleanup`).

**Project instructions** — put an **`APW.md`** (or `AGENTS.md`) in the repository root with your conventions: style rules, architecture rules, preferred UI language, and so on. APW adds up to 12 KiB of it to every plan, review, and patch prompt. It cannot override APW's safety rules.

---

## Safety

- **Your folder stays untouched** until you apply. Work happens in a separate worktree: `%LOCALAPPDATA%\apw\wt\<workspace>\<task>` on Windows, `~/.cache/apw/wt/...` on Linux.
- **Apply checks for conflicts.** If you edited the same files meanwhile, APW detects it instead of overwriting your work.
- **Untrusted by default.** Repository scripts run only after `apw trust`. A worktree alone does **not** protect you from malicious build or test code — trust only repositories you would run yourself.
- **Sandbox for untrusted code.** Run verification with OS or container isolation:

  ```json
  {
    "sandbox": {
      "mode": "restricted",
      "network": "install",
      "memory_mb": 4096,
      "pass_env": ["NPM_TOKEN"]
    }
  }
  ```

  - `restricted` — Windows low-integrity job object, or `bubblewrap` on Linux; writes allowed only inside the worktree.
  - `docker` — each stage runs in a fresh container (`sandbox.image`) with only the worktree mounted.
  - Both modes hide environment variables that look like secrets (`*KEY*`, `*TOKEN*`, `*SECRET*`, `*PASSWORD*`, `APW_*`) unless you list them in `pass_env`.

See [docs/task-lifecycle.md](docs/task-lifecycle.md) for the full security model.

---

## More Integrations

```bash
apw issue 42     # GitHub issue → verified fix on a new branch → draft PR (needs gh)
apw acp          # Agent Client Protocol server on stdio, for ACP-compatible editors
apw channel      # Set up a Telegram bot (token + allowed user IDs) to send tasks from chat
apw eval         # Benchmark APW on fixture repos with hidden tests (see docs/eval.md)
```

- **`apw issue`** asks before pushing, uses a clean `apw/issue-<n>-...` branch, and never touches your local working tree.
- **`apw acp`** exposes the same modes (`ask`, `auto`, `plan`, `unverified`), live progress, and apply prompts to your editor.

---

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Tasks are refused and mention `apw-builtin` | No real model is set yet. Run `apw auth`, then `apw model` (or desktop **Settings**, `Ctrl+,`). |
| `run` or `verify` refuses to execute | The folder is untrusted. Run `apw trust` — or use `apw preview` / `--no-verify` instead. |
| A model keeps failing with quota errors | Add backup models under `failover` in `apw.json`. |
| The CLI rejects the running daemon | `apw`, `apwd`, and `APW.exe` come from different versions. Run `apw daemon stop`, then use binaries from the same release. Check with `apw version --json` and `apwd --version`. |
| A task stopped halfway | `apw resume <task-id>` continues from the last completed step. |
| Verification fails on a web app with a blank page | Open the screenshot at `<worktree>/.apw/browser/index.png`, or disable the browser check with `"verify": { "browser": "off" }`. |
| Disk usage grows | `apw cleanup --dry-run` shows what would be removed; stop the daemon first for a full prune. |
| Windows SmartScreen blocks the installer | The build is unsigned. Choose **More info → Run anyway** if you trust the source. |

---

## Upgrading

1. Check running work with `apw tasks`, then stop the daemon: `apw daemon stop`.
2. Close all `apw` shells and `APW.exe` windows.
3. Keep a copy of the old binaries in case you need to roll back.
4. Replace **all three** binaries together (`APW.exe`, `apw.exe`, `apwd.exe`).
5. Keep your project's `apw.json`, `.apw`, and `.git` folders as they are.
6. Start APW again, check `apw tasks`, and `apw resume` anything that was interrupted.

---

## Further Reading

- [Architecture & internals](docs/architecture.md) — how the Reflex/Architect engines, surgeon, and sandbox work
- [Task lifecycle & security model](docs/task-lifecycle.md)
- [Release & packaging](docs/release.md) — building the binaries and the NSIS installer
- [Evaluation](docs/eval.md)
- [Verification & acceptance evidence](docs/acceptance.md)
- [Roadmap](docs/roadmap.md)

## License

Released under the [MIT License](LICENSE).
