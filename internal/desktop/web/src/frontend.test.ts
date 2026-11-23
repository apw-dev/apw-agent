import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/svelte";
import { mapTaskSteps, extractTaskSubagents, extractOrchestratorState } from "./lib/stores/tasks";
import { detectActiveToken, queryMentionCandidates, parseInstructionSkillPills } from "./lib/stores/search";
import { workspaceFiles } from "./lib/stores/workspace";
import { parseUnifiedDiff, tokenizeCodeLines, MAX_HIGHLIGHT_LINES } from "./lib/diff";
import TaskCard from "./components/TaskCard.svelte";
import Message from "./components/Message.svelte";
import SubagentsCard from "./components/cards/SubagentsCard.svelte";
import FileTreeView from "./components/FileTreeView.svelte";
import AgentBoardView from "./components/AgentBoardView.svelte";
import ChangesCard from "./components/cards/ChangesCard.svelte";
import VerificationCard from "./components/cards/VerificationCard.svelte";
import DiffView from "./components/DiffView.svelte";
import type { TaskJob, SearchPayload } from "./lib/api";
import failedJobFixture from "./fixtures/failed-job.json";

describe("stores & helpers", () => {
  it("maps real task status to Plan -> Patch -> Verify -> Apply steps without simulated progress", () => {
    const runningJob: TaskJob = {
      id: "task-1",
      instruction: "แก้บั๊ก governor",
      mode: "execute",
      status: "patching",
      report: { plan: { plan_id: "p1", objective: "obj" }, steps: [{ subtask_id: "s1", action: "modify", success: true, message: "ok" }] }
    };
    const runningSteps = mapTaskSteps(runningJob);
    expect(runningSteps.steps).toEqual([
      { label: "Plan", state: "done" },
      { label: "Patch", state: "active" },
      { label: "Verify", state: "pending" },
      { label: "Apply", state: "pending" }
    ]);

    const readyJob: TaskJob = { ...runningJob, status: "ready_to_apply" };
    expect(mapTaskSteps(readyJob).steps).toEqual([
      { label: "Plan", state: "done" },
      { label: "Patch", state: "done" },
      { label: "Verify", state: "done" },
      { label: "Apply", state: "active" }
    ]);

    const doneJob: TaskJob = { ...runningJob, status: "succeeded" };
    expect(mapTaskSteps(doneJob).steps.every((s) => s.state === "done")).toBe(true);
  });

  it("discards stale mention search responses when a newer query supersedes it", async () => {
    let resolveFirst!: (val: SearchPayload | null) => void;
    const firstPromise = new Promise<SearchPayload | null>((r) => {
      resolveFirst = r;
    });
    const secondPromise = Promise.resolve<SearchPayload>({
      files: ["src/new_match.ts"],
      symbols: [],
      skills: []
    });

    const fetcher = vi
      .fn<(q: string) => Promise<SearchPayload | null>>()
      .mockReturnValueOnce(firstPromise)
      .mockReturnValueOnce(secondPromise);

    const tok1 = detectActiveToken("@old", 4);
    const tok2 = detectActiveToken("@new", 4);

    const p1 = queryMentionCandidates(tok1, undefined, fetcher);
    const p2 = queryMentionCandidates(tok2, undefined, fetcher);

    const res2 = await p2;
    expect(res2.map((c) => c.insert)).toEqual(["src/new_match.ts"]);

    resolveFirst({ files: ["src/stale_old.ts"], symbols: [], skills: [] });
    const res1 = await p1;
    expect(res1).toEqual([]);
  });
});

describe("components", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders TaskCard actions per status and keeps Thai text intact", () => {
    const readyJob: TaskJob = {
      id: "task-thai-1",
      instruction: "ปรับปรุงหน้าตั้งค่าภาษาไทยและตรวจสอบสระไม่ซ้อนทับ",
      mode: "execute",
      status: "ready_to_apply",
      report: {
        passed: true,
        modified_files: ["internal/desktop/server.go"],
        summary: "แก้ไขการแสดงผลภาษาไทยเรียบร้อยแล้ว"
      }
    };

    const { unmount } = render(TaskCard, { props: { job: readyJob, events: [] } });
    expect(screen.getByText("ปรับปรุงหน้าตั้งค่าภาษาไทยและตรวจสอบสระไม่ซ้อนทับ")).toBeInTheDocument();
    expect(screen.getByTestId("apply-task-btn")).toBeInTheDocument();
    expect(screen.queryByTestId("cancel-task-btn")).not.toBeInTheDocument();
    unmount();

    const runningJob: TaskJob = {
      ...readyJob,
      status: "patching"
    };
    const r2 = render(TaskCard, { props: { job: runningJob, events: [] } });
    expect(screen.getByTestId("cancel-task-btn")).toBeInTheDocument();
    expect(screen.queryByTestId("apply-task-btn")).not.toBeInTheDocument();
    r2.unmount();

    const failedJob: TaskJob = {
      ...readyJob,
      status: "failed",
      error: "go test failed"
    };
    render(TaskCard, { props: { job: failedJob, events: [] } });
    expect(screen.getByTestId("resume-task-btn")).toBeInTheDocument();
    expect(screen.getByTestId("task-error")).toHaveTextContent("go test failed");
  });

  it("renders ChangesCard with +/- counts and VerificationCard with expandable failed log", async () => {
    // Real report shape (generated from the Go types by internal/desktop/devfixture).
    const job = failedJobFixture as unknown as TaskJob;

    render(ChangesCard, { job });
    expect(screen.getByTestId("changes-card")).toHaveTextContent("internal/store/autonomy.go");
    expect(screen.getByTestId("changes-card")).toHaveTextContent("+2");
    expect(screen.getByTestId("changes-card")).toHaveTextContent("−1");

    render(VerificationCard, { job });
    expect(screen.getByTestId("verification-card")).toHaveTextContent("0/2");
    expect(screen.getAllByTestId("verification-log")[0]).toHaveTextContent("--- FAIL: TestGovernorPause");
  });

  it("highlights supported languages in DiffView, falls back to plain text on unknown language and >3000-line diffs", async () => {
    const goTokens = await tokenizeCodeLines(["package main", "func Hello() int { return 42 }"], "main.go", false);
    expect(goTokens).not.toBeNull();
    expect(goTokens!.length).toBe(2);

    const unknownTokens = await tokenizeCodeLines(["some custom content"], "file.unknownext", false);
    expect(unknownTokens).toBeNull();

    const bigLines: string[] = ["--- a/big.go", "+++ b/big.go", "@@ -1,1 +1,3005 @@"];
    for (let i = 0; i < MAX_HIGHLIGHT_LINES + 5; i++) {
      bigLines.push(`+line ${i}`);
    }
    const bigJob: TaskJob = {
      id: "task-big",
      instruction: "big diff",
      mode: "preview",
      status: "preview_ready",
      report: {
        modified_files: ["big.go"],
        diff: bigLines.join("\n")
      }
    };
    render(DiffView, { job: bigJob });
    expect(screen.getByTestId("plain-fallback-banner")).toBeInTheDocument();
  }, 30_000); // first Shiki grammar/theme load takes ~4s, more on a busy machine

  it("renders Skill Pills, SubagentsCard, and FileTreeView", async () => {
    const parsed = parseInstructionSkillPills("@skill:diagram-design ช่วยทำ diagram ของทุกระบบ");
    expect(parsed.skills).toEqual(["diagram-design"]);
    expect(parsed.cleanText).toBe("ช่วยทำ diagram ของทุกระบบ");

    const { unmount: unmountMsg } = render(Message, {
      props: {
        turn: {
          index: 1,
          timestamp: "2026-10-21T00:00:00Z",
          instruction: "@skill:diagram-design ช่วยทำ diagram ของทุกระบบ",
          success: true,
          applied: false,
          summary: "done"
        }
      }
    });
    expect(screen.getByTestId("skill-pill")).toHaveTextContent("diagram-design");
    unmountMsg();

    const subJob: TaskJob = {
      id: "task-sub-1",
      instruction: "@skill:diagram-design วิเคราะห์ระบบ",
      mode: "review",
      status: "planning",
      report: {}
    };
    const subEvents = [
      {
        seq: 1,
        stage: "subagent_start",
        message: "[SUBAGENT · start] Backend Codebase Auditor — internal/app/service.go (auditor-backend)"
      },
      {
        seq: 2,
        stage: "subagent_start",
        message: "[SUBAGENT · start] Frontend Codebase Auditor — internal/desktop/web/src/App.svelte (auditor-frontend)"
      }
    ];
    const extracted = extractTaskSubagents(subJob, subEvents);
    expect(extracted.length).toBe(2);
    expect(extracted[0].role).toBe("Backend Codebase Auditor");
    expect(extracted[1].role).toBe("Frontend Codebase Auditor");

    const { unmount: unmountSub } = render(SubagentsCard, { props: { job: subJob, events: subEvents } });
    expect(screen.getByTestId("subagents-card")).toHaveTextContent("Subagents (2)");
    expect(screen.getByTestId("subagents-card")).toHaveTextContent("2 running");
    unmountSub();

    workspaceFiles.set([
      { path: ".apw/skills/diagram-design/SKILL.md", size: 120 },
      { path: "cmd/apw-desktop/main.go", size: 340 },
      { path: "internal/executor/subagent.go", size: 900 }
    ]);
    render(FileTreeView);
    expect(screen.getByTestId("files-tree-view")).toHaveTextContent(".apw");
    expect(screen.getByTestId("files-tree-view")).toHaveTextContent("cmd");
    expect(screen.getByTestId("files-tree-view")).toHaveTextContent("internal");
  });

  it("renders AgentBoardView with Interactive Diagram Canvas, Structural Diff (Auto-collapsed Tests/Docs), Decision Log Red Pins, and Privacy Telemetry switch", async () => {
    render(AgentBoardView);
    expect(screen.getByTestId("agent-board-view")).toBeInTheDocument();
    expect(screen.getByTestId("board-readonly-badge")).toHaveTextContent("READ-ONLY REVIEW");

    // 1. Visual Sequence Lifeline SVG & XYFlow Interactive Node Canvas are rendered
    const sequence = screen.getByTestId("visual-sequence-diagram");
    expect(within(sequence).getByRole("img", { name: /Sequence Diagram/ })).toBeInTheDocument();
    expect(screen.getByTestId("xyflow-canvas-shell")).toBeInTheDocument();
    expect(screen.getByTestId("xyflow-viewport")).toBeInTheDocument();

    // Highlight element on Diagram Canvas -> Visual Feedback Loop dock shows up
    const highlightBtn = screen.getByTestId("highlight-node-mcp");
    await fireEvent.click(highlightBtn);
    expect(screen.getByTestId("copy-visual-feedback-btn")).toBeInTheDocument();

    // 2. Structural Diff has Core expanded by default and Tests/Docs auto-collapsed
    expect(screen.getByTestId("diff-group-core")).toHaveTextContent("INPUT");
    expect(screen.getByTestId("diff-group-test")).toHaveTextContent(/Auto-collapsed|พับเก็บอัตโนมัติ/);
    await fireEvent.click(screen.getByTestId("toggle-test-group-btn"));
    expect(screen.getByTestId("diff-group-test")).toHaveTextContent(/Expanded|กางออกแล้ว/);

    // 3. Decision Log shows red pins for unprompted agent decisions
    expect(screen.getAllByTestId("red-pin-indicator").length).toBeGreaterThan(0);

    // 4. Privacy telemetry switch can be toggled
    const telemetryToggle = screen.getByTestId("telemetry-switch-input") as HTMLInputElement;
    expect(telemetryToggle.checked).toBe(false);
    await fireEvent.click(telemetryToggle);
    expect(telemetryToggle.checked).toBe(true);
  });
});

describe("run console dock", () => {
  it("shows no command bar until a response starts a command, then only the console", async () => {
    const { terminalDockOpen, terminalSessions, terminalScripts } = await import("./lib/stores/terminal");
    const { default: RunConsoleDock } = await import("./components/RunConsoleDock.svelte");
    const { tick } = await import("svelte");
    terminalScripts.set([
      { id: "dev", label: "dev", command: "npm run dev", target_port: 5173 } as any
    ]);
    terminalSessions.set([]);
    terminalDockOpen.set(false);
    const { unmount } = render(RunConsoleDock);
    // Project commands belong to each response's launch block, not to a bar above the composer.
    expect(screen.queryByTestId("apw-run-dock")).toBeNull();
    expect(screen.queryByText("npm run dev")).toBeNull();

    terminalDockOpen.set(true);
    await tick();
    expect(screen.getByTestId("apw-console-drawer")).toBeInTheDocument();
    expect(screen.queryByText("คำสั่งของโปรเจกต์:")).toBeNull();
    unmount();
    terminalDockOpen.set(false);
  });
});

describe("answered questions & i18n language switching", () => {
  it("shows an answer without the change pipeline in English (default) and switches to Thai", async () => {
    const { locale } = await import("./lib/i18n");
    const { tick } = await import("svelte");
    locale.set("en");
    const answered: TaskJob = {
      id: "task-answer",
      instruction: "CROWDSEC_BOUNCER_KEY ได้มายังไง",
      mode: "execute",
      status: "succeeded",
      report: { mode: "review", passed: true, answered: true, summary: "รัน `cscli bouncers add web-ui` แล้วคัดลอก key" } as any
    };
    const { container, unmount } = render(TaskCard, { props: { job: answered, events: [] } });
    expect(screen.getByText("Answered")).toBeInTheDocument();
    expect(container.querySelector(".step-bar")).toBeNull();
    expect(screen.queryByTestId("apply-task-btn")).not.toBeInTheDocument();

    locale.set("th");
    await tick();
    expect(screen.getByText("ตอบคำถาม")).toBeInTheDocument();

    locale.set("en");
    unmount();
  });
});

describe("task launch strip (AI run commands vs heuristic fallback)", () => {
  it("renders report.run_commands with AI tag and port badge only when port > 0", async () => {
    const jobWithAiCmds: TaskJob = {
      id: "task-ai-cmds",
      instruction: "Add run commands",
      mode: "execute",
      status: "succeeded",
      report: {
        mode: "review",
        passed: true,
        run_commands: [
          { command: "npm run tauri dev", purpose: "Run Tauri App", kind: "app" },
          { command: "npm run dev", purpose: "Dev server", kind: "dev", port: 5173 },
          { command: "npm run build", purpose: "Build project", kind: "build", port: 0 }
        ]
      } as any
    };

    const { unmount } = render(TaskCard, { props: { job: jobWithAiCmds, events: [] } });
    const strip = screen.getByTestId("task-launch-strip");
    expect(strip).toBeInTheDocument();

    const aiTags = screen.getAllByTestId("launch-ai-tag");
    expect(aiTags.length).toBe(3);

    expect(screen.getByText("npm run tauri dev")).toBeInTheDocument();
    expect(screen.getByText("npm run dev")).toBeInTheDocument();
    expect(screen.getByText("npm run build")).toBeInTheDocument();

    expect(screen.getByText("Port :5173")).toBeInTheDocument();
    expect(screen.queryByText(/Port :0\b/)).toBeNull();

    unmount();
  });

  it("falls back to terminalScripts when run_commands is empty or absent", async () => {
    const { terminalScripts } = await import("./lib/stores/terminal");
    terminalScripts.set([
      { id: "heur-dev", label: "dev", command: "npm run dev", target_port: 3000 } as any
    ]);

    const jobWithoutAiCmds: TaskJob = {
      id: "task-heur-cmds",
      instruction: "Heuristic fallback",
      mode: "execute",
      status: "succeeded",
      report: {
        mode: "review",
        passed: true,
        run_commands: []
      } as any
    };

    const { unmount } = render(TaskCard, { props: { job: jobWithoutAiCmds, events: [] } });
    const strip = screen.getByTestId("task-launch-strip");
    expect(strip).toBeInTheDocument();

    expect(screen.queryByTestId("launch-ai-tag")).toBeNull();
    expect(screen.getByText("npm run dev")).toBeInTheDocument();
    expect(screen.getByText("Port :3000")).toBeInTheDocument();

    unmount();
  });

  it("TaskCard AI item calls the run helper with source 'run_command'", async () => {
    const api = await import("./lib/api");
    const postSpy = vi.spyOn(api, "postAPI").mockResolvedValue({
      ok: true,
      data: { session: { id: "test-sess", command: "npm run dev", status: "running" } }
    } as any);

    const jobWithAiCmds: TaskJob = {
      id: "task-ai-run",
      instruction: "Add run commands",
      mode: "execute",
      status: "succeeded",
      report: {
        mode: "review",
        passed: true,
        run_commands: [
          { command: "npm run dev", purpose: "Dev server", kind: "dev", port: 5173, dir: "web" }
        ]
      } as any
    };

    const { unmount } = render(TaskCard, { props: { job: jobWithAiCmds, events: [] } });
    const runBtn = screen.getByRole("button", { name: /Run in APW/i });
    expect(runBtn).toBeInTheDocument();

    await fireEvent.click(runBtn);

    expect(postSpy).toHaveBeenCalledWith("/api/terminal/run", {
      command: "npm run dev",
      mode: "integrated",
      hint_url: "http://localhost:5173",
      port: 5173,
      dir: "web",
      source: "run_command"
    });

    unmount();
  });

  it("extracts orchestrator focus, checklist, and worker subagents and renders Orchestrator panel", () => {
    const runningJob: TaskJob = {
      id: "task-orch-1",
      instruction: "Add orchestrator support",
      mode: "execute",
      status: "patching",
      report: {
        orchestrator_mode: "agentic"
      }
    };
    const events = [
      {
        seq: 1,
        stage: "orchestrator_focus",
        message: "Inspecting auth flow",
        data: {
          focus: "Inspecting auth flow",
          checklist: [
            { id: "c1", title: "Inspect auth files", status: "done" },
            { id: "c2", title: "Update token refresh", status: "in_progress" }
          ]
        }
      },
      {
        seq: 2,
        stage: "orchestrator_action",
        message: "[Turn 2/12] spawn_workers",
        data: { step_index: 2 }
      },
      {
        seq: 3,
        stage: "worker_start",
        message: "[WORKER · start] Auth Researcher (research) — Find refresh callers (worker-research-1)"
      },
      {
        seq: 4,
        stage: "worker_done",
        message: "[WORKER · done] Auth Researcher (research) — Found 2 callers (worker-research-1)"
      }
    ];

    const state = extractOrchestratorState(runningJob, events);
    expect(state.active).toBe(true);
    expect(state.focus).toBe("Inspecting auth flow");
    expect(state.turnCount).toBe(2);
    expect(state.checklist).toHaveLength(2);

    const workers = extractTaskSubagents(runningJob, events);
    expect(workers).toHaveLength(1);
    expect(workers[0].role).toBe("Auth Researcher");
    expect(workers[0].status).toBe("done");

    const { unmount } = render(TaskCard, { props: { job: runningJob, events } });
    const panel = screen.getByTestId("orchestrator-focus-panel");
    expect(panel).toHaveTextContent("Orchestrator");
    expect(panel).toHaveTextContent("Inspecting auth flow");
    expect(panel).toHaveTextContent("1/2");
    expect(panel).toHaveTextContent("Update token refresh");
    unmount();
  });
});

