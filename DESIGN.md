# APW Desktop Design System (`DESIGN.md`)

## 1. Design Direction & Domain

- **Product:** APW Desktop (`apw-desktop`), a native Windows AI workspace powered by Wails v2 + React 19.
- **Visual Direction:** Calm Everyday AI Workspace (Neutral Obsidian in Dark Mode, Crisp Clean Paper in Light Mode). Reading-first, approachable 3-pane workspace inspired by Antigravity and T3 Code: clean typography, low visual noise, borderless AI prose responses, and human-friendly labels — while keeping inspection, diffs, and verification accessible on demand.

---

## 2. Color Tokens & WCAG AA Contrast Contract

All text/surface pairings meet or exceed **WCAG 2.1 AA** (`4.5:1` for normal text, `3.0:1` for large text and active UI indicators).

### Light Mode (`:root`, `[data-theme="light"]`)

| Token | Value | Role |
| :--- | :--- | :--- |
| `--bg` | `#ffffff` | Primary reading & conversation canvas |
| `--side-solid` | `#f7f8fa` | Left navigation sidebar & settings rail |
| `--panel` | `#ffffff` | Modal, popover, and composer surface |
| `--card` | `#f6f7f9` | Borderless tonal card and section surface |
| `--panel-subtle` | `#eff1f5` | Code block, badge, and chip container surface |
| `--line` / `--line-strong` | `rgba(15, 23, 42, 0.065)` / `rgba(15, 23, 42, 0.13)` | Whisper-soft structural hairlines and input outlines |
| `--text` | `#111827` | Primary copy |
| `--muted` | `#4b5563` | Secondary copy |
| `--faint` | `#6b7280` | Metadata, line numbers, kbd hints |
| `--accent` | `#3b5bdb` | Calm indigo brand & interactive accent |
| `--accent-fg` | `#ffffff` | Foreground on solid `--accent` controls |
| `--ok` / `--warn` / `--err` | `#15803d` / `#b45309` / `#b91c1c` | Semantic verification, trust, and failure states |

### Dark Mode (`[data-theme="dark"]`)

| Token | Value | Role |
| :--- | :--- | :--- |
| `--bg` | `#0f1012` | Primary obsidian canvas |
| `--side-solid` | `#141518` | Left navigation sidebar & settings rail |
| `--panel` | `#181a1f` | Modal, popover, and composer surface |
| `--card` | `#16181d` | Borderless tonal card and section surface |
| `--panel-subtle` | `#1f2229` | Code block, badge, and chip container surface |
| `--line` / `--line-strong` | `rgba(255, 255, 255, 0.06)` / `rgba(255, 255, 255, 0.12)` | Whisper-soft structural hairlines and input outlines |
| `--text` | `#f3f4f6` | Primary copy |
| `--muted` | `#a1a7b3` | Secondary copy |
| `--faint` | `#7b8190` | Metadata, line numbers, kbd hints |
| `--accent` | `#6384ff` | Calm periwinkle-indigo accent |
| `--accent-fg` | `#ffffff` | Foreground on solid `--accent` controls |
| `--ok` / `--warn` / `--err` | `#4ade80` / `#fbbf24` / `#f87171` | Semantic verification, trust, and failure states |

---

## 3. Typography

- **UI & Thai Copy:** `"Noto Sans Thai Variable"`, `"Noto Sans Thai"`, `"Leelawadee UI"`, `system-ui`, `sans-serif` (bundled offline via `@fontsource-variable/noto-sans-thai` `thai`, `latin`, and `latin-ext` subsets on the `wght` variable axis `100–900`; no remote font requests).
- **Code, Diffs, & Identifiers:** `"Google Sans Code Variable"`, `"Google Sans Code"`, `"Noto Sans Thai Variable"`, `ui-monospace`, `Consolas`, `monospace` (bundled offline via `@fontsource-variable/google-sans-code` `wght` variable axis `300–800`, falling back to `Noto Sans Thai Variable` for Thai text in code/logs).
- **Slashed Zero & Numerals:** Monospace elements (`.font-mono`, `code`, `pre`, `kbd`, `samp`) apply `font-feature-settings: "zero" 1;` (`Google Sans Code` renders a native slashed `0` glyph by default, while neither `Google Sans Code` nor `Noto Sans Thai Variable` exposes an OpenType `zero` feature); aligned tables and counters apply `font-variant-numeric: tabular-nums`.
- **Scale & Rhythm:** Base `14px` with `line-height: 1.65`; Markdown prose `14.5px` with `line-height: 1.75` and `letter-spacing: 0` to preserve Thai vowel/tone-mark vertical clearance (`สระและวรรณยุกต์ไม่ซ้อนทับ`).

---

## 4. Layout & Interaction Principles

1. **Three-Pane Workbench:**
   - **Left Sidebar (`256px` default, `160px–380px`):** Brand, `+ New Conversation`, clean navigation (`History`, `Automations`), approachable Assistants list, clean project/conversation list, and pinned `Settings` footer.
   - **Center Pane (`flex: 1`, `max-width: 780px` column):** Clean assistant header strip, reading-first conversation thread, quiet borderless AI prose, collapsible technical details, and floating rounded composer.
   - **Right Review Panel (`280px–560px`):** `Diff & Verify` and `Files` tabs (pending approvals, verification gate, dev terminal runner, unified diff, and file viewer) with explicit `Apply` footer. Code blocks and diffs use client-side regex/keyword tokenization (`CodeBlock` / `RichCodeBlock`) with `+`/`-` diff highlighting, while `MarkdownMessage` renders plain monospace code blocks with copy controls (no Shiki).
2. **Wide 2-Column Settings (`min(920px, 100vw - 48px)`):**
   - Left navigation rail (`220px`) with icon+label sections and spacious right content pane with card-grouped controls and collapsible advanced options.
3. **Keyboard & Screen Reader Operability:**
   - Global shortcuts (`Ctrl+N`, `Ctrl+K`, `Ctrl+B`, `Ctrl+J`, `Ctrl+,`, `Ctrl+O`, `Escape`).
   - Pane resizers expose `role="separator"`, `aria-orientation="vertical"`, `tabindex="0"`, and arrow-key resizing.
   - Interactive diff previews and modals expose semantic roles, focus visibility (`:focus-visible`), and keyboard activation.
