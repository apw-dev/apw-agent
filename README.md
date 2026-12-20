<div align="center">

<img src="cmd/apw-desktop/build/appicon.png" alt="APW logo" width="112" height="112">

# APW Agent

**Your AI coding team on the desktop.**
It plans, edits and tests in a separate Git worktree, and only touches your files when you approve.

**English** · [ภาษาไทย](README.th.md)

[![Latest release](https://img.shields.io/github/v/release/apw-dev/apw-agent?label=release&color=0A84FF)](https://github.com/apw-dev/apw-agent/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/apw-dev/apw-agent/total?color=34C759)](https://github.com/apw-dev/apw-agent/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64-0078D4?logo=windows&logoColor=white)](#-quick-start)
[![Go](https://img.shields.io/badge/Go-1.27+-00ADD8?logo=go&logoColor=white)](go.mod)
[![Desktop](https://img.shields.io/badge/Wails_v2-React_19-61DAFB?logo=react&logoColor=white)](internal/desktop/web)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[**Download for Windows**](https://github.com/apw-dev/apw-agent/releases/latest) · [Quick start](#-quick-start) · [Features](#-features) · [Full guide](#-full-guide)

<img src="docs/images/agents.png" alt="APW desktop: agent team with a CEO lead" width="860">

</div>

---

## 💡 Why APW?

Most coding assistants edit the files in your project directly. If the change is wrong, you clean up the mess. **APW works the other way round:**

- 🛡️ **Edits in a separate copy.** Every change happens in its own Git worktree. Your working folder stays untouched until the change passes your checks and you press **Apply**.
- 🧠 **Two brains.** The **Architect** plans and reviews with your strongest model; the **Reflex** writes patches and fixes failures with a fast, cheaper one.
- 🧪 **Self-healing verification.** APW runs your project's own `lint`, `build` and `test` (plus a headless browser check for web apps) and repairs failures until they pass.
- 🔄 **Any model, with failover.** Signed-in Antigravity, Claude Code or Codex, API keys, Ollama or LM Studio. When a model hits its quota, APW switches to your backup.
- 💻 **Use it your way.** Desktop app (`APW.exe`), terminal shell (`apw`), one-shot CLI, editors through the Agent Client Protocol, or Gemini on the web through MCP. All share one background service, `apwd`, so tasks keep running when you close a window.

---

## ✨ Features

<table>
<tr>
<td width="50%" valign="top">

### 👥 An AI team with a CEO
Create agents for UI, review, security and more, each with its own model and role. Pick a **CEO** to lead: it splits the work, hands parts to teammates and checks the result.

</td>
<td width="50%" valign="top">

### 💬 One room per job
When the CEO hands work to a teammate, the whole job stays in **one chat**: who asked whom, each teammate's steps, and a short finish summary of what was done, what was checked and what is left.

</td>
</tr>
<tr>
<td valign="top">

### ✨ Works with Gemini on the web (MCP)
APW runs an MCP server for your agents. Add it as a custom connector in Gemini and Gemini can read, edit and test your project through APW, with a stable online link, optional token and live status.

</td>
<td valign="top">

### 🔌 Bring any model
Presets for **Gemini, OpenAI, Claude, NVIDIA, OpenRouter, Groq, DeepSeek, Ollama** or any OpenAI-compatible endpoint. **Test connection** lists the provider's models without spending tokens.

</td>
</tr>
</table>

<div align="center">
<img src="docs/images/mcp.png" alt="Connect your agent team to Gemini through MCP" width="49%">
<img src="docs/images/providers.png" alt="AI provider presets with connection test" width="49%">
</div>

---

## 🚀 Quick start

### 1. Install

- **Windows:** download `APW-Setup-<version>.exe` from the [latest release](https://github.com/apw-dev/apw-agent/releases/latest) and run it.
- **From source** (Go 1.27+):

  ```bash
  git clone https://github.com/apw-dev/apw-agent.git
  cd apw-agent
  go install ./cmd/...
  ```

### 2. Connect a model

Open APW and add a model under **Settings → AI providers**, or from your project folder:

```bash
apw auth    # finds signed-in accounts, API keys and local servers such as Ollama
apw model   # pick the Architect and Reflex models
```

### 3. Trust the project and give it a task

```bash
apw trust   # allow APW to run this project's build and test commands
apw run "Add a --json flag to the export command and cover it with a test"
```

APW plans, edits in a worktree, verifies, shows a summary and asks `Apply ... [y/N]`.

> 💡 Prefer a window? Run `apw desktop`, or start **APW** from the Start Menu.

---

## 🛠️ Cheat sheet

| I want to… | Command |
| :--- | :--- |
| Make a change, test it, then review the diff before applying | `apw run "<task>"` |
| Make a change and apply it automatically when tests pass | `apw run --auto "<task>"` |
| Get a plan only (no edits) | `apw plan "<task>"` |
| Get a code review with `file:line` citations | `apw review "<what to check>"` |
| See or apply a task's diff | `apw diff <id>` / `apw apply <id>` |
| Continue a task that stopped halfway | `apw resume [id]` |

---

## ✨ Connect Gemini through MCP

Let **Gemini on the web** work on your project with your agent team, without an API key.

1. In APW, open **MCP** and press **Start server**.
2. Press **Open online link** to start a public HTTPS link for this machine (named Cloudflare tunnel, set under *Advanced settings*).
3. Copy the **CEO** URL and add it as a custom connector on Gemini's [Connectors page](https://gemini.google.com/customize/connectors) (APW's **Gemini Connectors** button opens it).
4. Ask Gemini for a task. Each step appears live in APW: file reads, edits, commands, handoffs to teammates, and the finish summary.

Tools exposed to Gemini include `workspace_info`, `list_files`, `search_code`, `read_file`, `batch_read_files`, `write_file`, `patch_file`, `run_command`, `git_diff`, `list_team_agents`, `delegate_as_agent` and `finish_turn`. You can require a token, choose which agents are exposed, and approve risky commands from the app. The tunnel process stops together with APW.

---

## 🛡️ Safety in one minute

- **Your folder stays untouched** until you apply, and apply checks for conflicts with your own edits.
- **New folders start untrusted.** APW can read, plan and review, but runs the project's install, build and test scripts only after `apw trust`.
- **A worktree is not a sandbox.** Trust only repositories you would run yourself, or turn on the `restricted` or `docker` [sandbox](#-full-guide).
- **Keys stay on your machine.** API keys are stored locally, never shown back in the UI, and errors are redacted.

---

## 📖 Full guide

<details>
<summary><b>Requirements & install options</b></summary>

### Requirements

- **Git**. APW works inside Git repositories.
- **At least one AI model**, any of:
  - a signed-in **Antigravity (`agy`)**, **Claude Code**, or **Codex / ChatGPT** CLI account,
  - an API key for **Gemini, OpenAI, Anthropic, NVIDIA, OpenRouter, Groq, DeepSeek** or another OpenAI-compatible API,
  - a local model server such as **Ollama**, **LM Studio**, or **vLLM**,
  - or **Gemini on the web** through MCP (no API key needed).
- **Your project's own toolchain** (Go, Node.js, Rust, Python, .NET, …) so APW can build and test the changes it makes.
- For building from source: **Go 1.27+** (and Node.js for the desktop frontend).

### Install

**Windows installer (recommended).** Run `APW-Setup-<version>.exe`. It installs `APW.exe`, `apw.exe`, and `apwd.exe`, adds a Start Menu shortcut and an uninstaller, and can optionally add APW to your `PATH`. Each release ships `.sha256` files so you can check the download.

> The builds are not code-signed yet, so Windows SmartScreen may warn you. Choose **More info → Run anyway** if you trust the source.

**Portable ZIP.** Extract the ZIP into one folder. Keep `APW.exe` (shipped as `apw-desktop.exe`), `apw.exe`, and `apwd.exe` **together in the same folder**: the CLI and the desktop app always prefer the `apwd.exe` next to them.

**From source.** `go install ./cmd/...` installs the `apw` CLI and the `apwd` daemon. To build the desktop app and the installer, see [docs/release.md](docs/release.md). On Linux (CachyOS / Arch), see [docs/linux.md](docs/linux.md). Check the install with `apw version`.

</details>

<details>
<summary><b>The two roles: Architect and Reflex</b></summary>

| Role | What it does | Good choice |
| --- | --- | --- |
| **Architect** (Brain 2) | Plans larger changes and reviews code | Your strongest model |
| **Reflex** (Brain 1) | Answers quick questions, writes patches, fixes build/test failures | A fast, cheaper model |

```bash
apw model                          # interactive picker
apw model set architect <provider> # or set directly
apw model set reflex <provider>
```

In the desktop app use **Settings** (`Ctrl+,`). Until both roles point at a real model, APW refuses tasks and tells you which models it found or what to connect.

</details>

<details>
<summary><b>Using the desktop app</b></summary>

Start it from the Start Menu, by running `APW.exe`, or with `apw desktop`. (If `APW.exe` is missing, `apw desktop` opens the same UI in an Edge app window.)

- **Chats**: history of every conversation, grouped per agent and per team job. Start a new chat with any agent.
- **Agents**: create, edit, duplicate and delete agents; save your own templates; choose the CEO.
- **MCP**: turn on the MCP server, open the online link, copy each agent's URL, and follow Gemini's work live.
- **Settings**: a full-screen page for general options, appearance, AI providers, CEO & team, MCP and this machine.
- **Review panel**: read the split or unified diff, verification logs, and acceptance results, then apply or discard.
- **Language & theme**: English / Thai UI, light and dark themes, adjustable text size.

| Shortcut | Action |
| --- | --- |
| `Ctrl+K` | Command menu |
| `Ctrl+,` | Settings |
| `Ctrl+B` | Show / hide left sidebar |
| `Ctrl+J` | Show / hide review panel |
| `Esc` | Leave Settings |

To trust a folder in the desktop app, use the workspace popover (or run `apw trust` in that folder).

</details>

<details>
<summary><b>Using the terminal shell</b></summary>

Run `apw` with no arguments to open the shell. Type a task in plain words, or a question; simple questions get a direct answer without starting a task.

```text
  ▄▀█ █▀█ █░█░█
  █▀█ █▀▀ ▀▄▀▄▀   v0.1.0 (APW Agent)
 ───────────────────────────────────────────────────────
  Brain 1 (Reflex) : Reflex Engine [Available]
  Brain 2 (Deep)   : Architect     [Standby]
  Daemon (apwd)    : Running (PID: 14820) | 17 Skills Loaded
 ───────────────────────────────────────────────────────
  Workspace        : ~/projects/my-app (Go)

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

</details>

<details>
<summary><b>Approval modes</b></summary>

| Mode | Edits files? | Runs build/test? | Needs `apw trust`? | Applies to your folder |
| --- | --- | --- | --- | --- |
| **`ask`** (default) | In a worktree | Yes | Yes | After you confirm |
| **`auto`** | In a worktree | Yes | Yes | Automatically once verification passes |
| **`plan`** | No | No | No | Never: plan only |
| **`unverified`** | In a worktree | No (file checks only) | No | After you confirm; report is marked `UNVERIFIED` |

Set the default with `"approval"` in `apw.json` or under **Settings → CEO & team**, switch live with `/mode` or `Shift+Tab`, or use the CLI flags `--auto` / `--no-verify`.

</details>

<details>
<summary><b>All commands</b></summary>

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

</details>

<details>
<summary><b>Supported projects & verification</b></summary>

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

**Custom checks**: for monorepos or other toolchains, list your own stages. Each runs as a plain argument list (no shell):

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

</details>

<details>
<summary><b>Configuration (<code>apw.json</code>)</b></summary>

APW reads **`apw.json`** in your project root. `apw auth`, `apw model`, and the desktop Settings write it for you; [`apw.example.json`](apw.example.json) shows every section. Do not overwrite an existing `apw.json` with the example file.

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

- **`roles`**: the Architect and Reflex models.
- **`failover`**: backup models, tried in order when a model hits its quota or times out. APW waits out only the affected quota and remembers which backup worked for the rest of the task.
- **`budget`**: how many repair attempts and how long a task may take.
- **`research`**: let the Architect read official docs (pkg.go.dev, docs.rs, MDN, react.dev, vite.dev, npm, plus your own `research.hosts`) or Brave Search (`BRAVE_API_KEY`) before planning.
- **`planning.proposals`** / **`planning.judge`**: ask several models for plans and keep the best one.
- **`retention`**: how long finished tasks are kept (used by `apw cleanup`).

**Project instructions**: put an **`APW.md`** (or `AGENTS.md`) in the repository root with your conventions: style rules, architecture rules, preferred UI language, and so on. APW adds up to 12 KiB of it to every plan, review, and patch prompt. It cannot override APW's safety rules.

</details>

<details>
<summary><b>Safety & sandbox</b></summary>

- **Your folder stays untouched** until you apply. Work happens in a separate worktree: `%LOCALAPPDATA%\apw\wt\<workspace>\<task>` on Windows, `~/.cache/apw/wt/...` on Linux.
- **Apply checks for conflicts.** If you edited the same files meanwhile, APW detects it instead of overwriting your work.
- **Untrusted by default.** Repository scripts run only after `apw trust`. A worktree alone does **not** protect you from malicious build or test code; trust only repositories you would run yourself.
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

  - `restricted`: Windows low-integrity job object, or `bubblewrap` on Linux; writes allowed only inside the worktree.
  - `docker`: each stage runs in a fresh container (`sandbox.image`) with only the worktree mounted.
  - Both modes hide environment variables that look like secrets (`*KEY*`, `*TOKEN*`, `*SECRET*`, `*PASSWORD*`, `APW_*`) unless you list them in `pass_env`.

See [docs/task-lifecycle.md](docs/task-lifecycle.md) for the full security model.

</details>

<details>
<summary><b>More integrations</b></summary>

```bash
apw issue 42     # GitHub issue → verified fix on a new branch → draft PR (needs gh)
apw acp          # Agent Client Protocol server on stdio, for ACP-compatible editors
apw channel      # Set up a Telegram bot (token + allowed user IDs) to send tasks from chat
apw eval         # Benchmark APW on fixture repos with hidden tests (see docs/eval.md)
```

- **`apw issue`** asks before pushing, uses a clean `apw/issue-<n>-...` branch, and never touches your local working tree.
- **`apw acp`** exposes the same modes (`ask`, `auto`, `plan`, `unverified`), live progress, and apply prompts to your editor.

</details>

<details>
<summary><b>Troubleshooting</b></summary>

| Problem | Fix |
| --- | --- |
| Tasks are refused and mention `apw-builtin` | No real model is set yet. Run `apw auth`, then `apw model` (or desktop **Settings**, `Ctrl+,`). |
| `run` or `verify` refuses to execute | The folder is untrusted. Run `apw trust`, or use `apw preview` / `--no-verify` instead. |
| **Test connection** says the API key is wrong | Check the key and that the preset matches the provider; switching presets clears the key on purpose. |
| The online link shows "maximum number of connections" | Another copy of the tunnel is still running. Stop the server in APW and start it again; APW cleans up its own leftover tunnel processes. |
| A model keeps failing with quota errors | Add backup models under `failover` in `apw.json`. |
| The CLI rejects the running daemon | `apw`, `apwd`, and `APW.exe` come from different versions. Run `apw daemon stop`, then use binaries from the same release. Check with `apw version --json` and `apwd --version`. |
| A task stopped halfway | `apw resume <task-id>` continues from the last completed step. |
| Verification fails on a web app with a blank page | Open the screenshot at `<worktree>/.apw/browser/index.png`, or disable the browser check with `"verify": { "browser": "off" }`. |
| Disk usage grows | `apw cleanup --dry-run` shows what would be removed; stop the daemon first for a full prune. |
| Windows SmartScreen blocks the installer | The build is unsigned. Choose **More info → Run anyway** if you trust the source. |

</details>

<details>
<summary><b>Upgrading</b></summary>

1. Check running work with `apw tasks`, then stop the daemon: `apw daemon stop`.
2. Close all `apw` shells and `APW.exe` windows. (The installer also closes APW processes in its own folder.)
3. Keep a copy of the old binaries in case you need to roll back.
4. Replace **all three** binaries together (`APW.exe`, `apw.exe`, `apwd.exe`), or just run the new installer.
5. Keep your project's `apw.json`, `.apw`, and `.git` folders as they are.
6. Start APW again, check `apw tasks`, and `apw resume` anything that was interrupted.

</details>

---

## 📚 Further reading

- [Architecture & internals](docs/architecture.md): how the Reflex/Architect engines, surgeon, and sandbox work
- [Task lifecycle & security model](docs/task-lifecycle.md)
- [Release & packaging](docs/release.md): building the binaries and the NSIS installer
- [Evaluation](docs/eval.md)
- [Verification & acceptance evidence](docs/acceptance.md)
- [Roadmap](docs/roadmap.md)

## License

Released under the [MIT License](LICENSE).
