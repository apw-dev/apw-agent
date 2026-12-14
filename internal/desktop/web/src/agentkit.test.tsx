import { describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import { AgentAvatar, EXPRESSION_OPTIONS, profileToAvatarConfig } from "./components/AgentAvatar";
import { AgentManagerView } from "./components/AgentManagerView";
import { AgentWorkspaceView } from "./components/AgentWorkspaceView";
import { MarkdownContent } from "./components/MarkdownMessage";
import { McpServerView } from "./components/McpServerView";
import { NavRail } from "./components/NavRail";
import { NewAgentView } from "./components/NewAgentView";
import { ReviewPanel } from "./components/ReviewPanel";
import { MCP_MAYBE_DONE_AFTER_MS, MCP_TURN_WINDOW_MS, McpConversationTurnCard, McpGroupedTurnCard, groupMcpCallsIntoTurns } from "./components/RichAgentTraceCard";
import { TeamActivityPanel } from "./components/TeamActivityPanel";
import { WorkflowGraphView } from "./components/WorkflowGraphView";
import { WorkspaceSidebar } from "./components/WorkspaceSidebar";
import { deriveAgentActivity, jobStatusToActivity, type AgentActivity } from "./lib/agentActivity";
import { parseUnifiedDiff } from "./lib/diff";
import type { AgentProfile, AgentTemplate, MCPCallLog, MCPThread, SessionSummary, TaskEvent, TaskJob } from "./lib/api";

describe("APW Desktop", () => {
  it("renders frameless 3D clay avatars without box frames", () => {
    const { container } = render(
      <AgentAvatar
        avatar={profileToAvatarConfig({
          id: "ceo",
          name: "CEO Orchestrator",
          is_lead: true,
          avatar: "dolphin",
          expression: "pill",
          color: "#5EB2F7",
        })}
        size="md"
      />
    );
    expect(screen.getByLabelText("CEO Orchestrator (pill)")).toBeInTheDocument();
    expect(container.querySelector("svg")).toBeTruthy();
  });

  it("renders @Agent badges with clickable avatar inside markdown", () => {
    const team: AgentProfile[] = [
      { id: "ceo", name: "CEO Orchestrator", tier: "ceo", is_lead: true, color: "#5EB2F7" },
      { id: "security", name: "Security Auditor", tier: "specialist", avatar: "diamond", color: "#A855F7" },
    ];
    const onSelect = vi.fn();
    render(
      <MarkdownContent
        content="ให้ @Security Auditor ตรวจสอบและรายงานกลับ @CEO Orchestrator"
        agents={team}
        onSelectAgent={onSelect}
      />
    );
    expect(screen.getByText("@Security Auditor")).toBeInTheDocument();
    expect(screen.getByText("@CEO Orchestrator")).toBeInTheDocument();
  });

  it("renders WorkflowGraphView with live orchestrator and hired agent nodes", () => {
    render(
      <WorkflowGraphView
        lang="en"
        job={{
          id: "task-1",
          owner: "local",
          instruction: "Refactor auth",
          mode: "execute",
          action: "run",
          status: "ready",
          report: { modified_files: ["internal/auth/discovery.go"] },
        }}
        events={[
          { seq: 1, stage: "agent_hired", message: "Auto-hired Auth Specialist", data: { actor: "Auth Specialist", agent_id: "auth-spec" } },
          { seq: 2, stage: "verified", message: "All tests passed", data: { passed: true } },
        ]}
      />
    );
    expect(screen.getByText("AUTO-HIRE")).toBeInTheDocument();
    expect(screen.getByText("VERIFY")).toBeInTheDocument();
    expect(screen.getByText("1 file(s) changed")).toBeInTheDocument();
  });

  it("parses h4-h6 headings, hashtags, indented bullets, and unclosed fences without hanging", () => {
    const trickyMarkdown = [
      "#### Level 4 heading",
      "#hashtag without space",
      "###",
      "  - initial indented bullet",
      "    - nested child bullet",
      "- normal bullet",
      "1. ordered step",
      "  - sub step under ordered",
      "```ts",
      "const unclosed = true;",
    ].join("\n");
    render(<MarkdownContent content={trickyMarkdown} />);
    expect(screen.getByText("Level 4 heading")).toBeInTheDocument();
    expect(screen.getByText(/hashtag without space/)).toBeInTheDocument();
    expect(screen.getByText("initial indented bullet")).toBeInTheDocument();
    expect(screen.getByText("ordered step")).toBeInTheDocument();
  });

  it("loads array-shaped /api/sessions and /api/files entries into sidebar history", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/status")) {
        return new Response(JSON.stringify({ version: "0.1.0", daemon_running: true, workspace: "D:/Mycelium", trusted: true }), { status: 200 });
      }
      if (url.endsWith("/api/models")) {
        return new Response(JSON.stringify({ architect: "gpt-6", reflex: "gpt-6", providers: [] }), { status: 200 });
      }
      if (url.endsWith("/api/agents")) {
        return new Response(JSON.stringify({ agents: [{ id: "ceo", name: "CEO Orchestrator", is_lead: true }], lead_agent_id: "ceo" }), { status: 200 });
      }
      if (url.endsWith("/api/sessions")) {
        return new Response(
          JSON.stringify([
            { id: "conv-1", updated_at: "2026-12-07T00:00:00Z", turn_count: 2, first_instruction: "Review Mycelium UI", last_instruction: "Review Mycelium UI", kind: "group" },
          ]),
          { status: 200 }
        );
      }
      if (url.startsWith("/api/sessions/conv-1")) {
        return new Response(JSON.stringify({ id: "conv-1", turns: [{ index: 1, timestamp: "2026-12-07T00:00:00Z", instruction: "Review Mycelium UI", success: true, applied: false, summary: "Checked UI" }] }), { status: 200 });
      }
      if (url.endsWith("/api/approvals")) {
        return new Response(JSON.stringify({ pending: [], always_allowed: [] }), { status: 200 });
      }
      if (url.endsWith("/api/files")) {
        return new Response(JSON.stringify({ workspace: "D:/Mycelium", source: "workspace", files: [{ path: "src/App.tsx", size: 120 }] }), { status: 200 });
      }
      if (url.endsWith("/v1/tasks")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<App />);
      await waitFor(() => {
        expect(screen.getAllByTestId("session-item")).toHaveLength(1);
        expect(screen.getAllByText("Review Mycelium UI").length).toBeGreaterThanOrEqual(2);
        expect(screen.getByText("Checked UI")).toBeInTheDocument();
      });
    } finally {
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("shows Verified and live job summary even when persisted turn placeholder still has empty summary", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/status")) {
        return new Response(JSON.stringify({ version: "0.1.0", daemon_running: true, workspace: "D:/Mycelium", trusted: true }), { status: 200 });
      }
      if (url.endsWith("/api/models")) {
        return new Response(JSON.stringify({ architect: "gpt-6", reflex: "gpt-6", providers: [] }), { status: 200 });
      }
      if (url.endsWith("/api/agents")) {
        return new Response(JSON.stringify({ agents: [{ id: "ceo", name: "CEO Orchestrator", is_lead: true }], lead_agent_id: "ceo" }), { status: 200 });
      }
      if (url.endsWith("/api/sessions")) {
        return new Response(JSON.stringify([{ id: "conv-1", updated_at: "2026-12-07T00:00:00Z", turn_count: 1, first_instruction: "Run verify", last_instruction: "Run verify", kind: "group" }]), { status: 200 });
      }
      if (url.startsWith("/api/sessions/conv-1")) {
        return new Response(
          JSON.stringify({
            id: "conv-1",
            turns: [{ index: 1, task_id: "task-1", timestamp: "2026-12-07T00:00:00Z", instruction: "Run verify", success: false, applied: false, summary: "" }],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/approvals")) {
        return new Response(JSON.stringify({ pending: [], always_allowed: [] }), { status: 200 });
      }
      if (url.endsWith("/api/files")) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (url.startsWith("/v1/tasks/task-1/events")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url === "/v1/tasks") {
        return new Response(
          JSON.stringify([
            {
              id: "task-1",
              session_id: "conv-1",
              instruction: "Run verify",
              mode: "execute",
              status: "ready",
              report: { passed: true, summary: "Verification passed cleanly." },
            },
          ]),
          { status: 200 }
        );
      }
      if (url.startsWith("/v1/tasks/task-1")) {
        return new Response(
          JSON.stringify({
            id: "task-1",
            session_id: "conv-1",
            instruction: "Run verify",
            mode: "execute",
            status: "ready",
            report: { passed: true, summary: "Verification passed cleanly." },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<App />);
      await waitFor(() => {
        expect(screen.getByText("Verified")).toBeInTheDocument();
        expect(screen.getByText("Verification passed cleanly.")).toBeInTheDocument();
      });
    } finally {
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("auto-starts managed dev server via /api/terminal/run when auto_start command settles on trusted repo", async () => {
    const startedPayloads: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/terminal/run")) {
        startedPayloads.push(String(init?.body || ""));
        return new Response(
          JSON.stringify({ session: { id: "term-1", command: "npm run dev", status: "running", port: 5173, urls: ["http://localhost:5173"], output: "VITE ready", started_at: "", updated_at: "", exit_code: 0, cwd: "D:/Mycelium" } }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/terminal")) {
        return new Response(
          JSON.stringify({
            workspace: "D:/Mycelium",
            scripts: [{ id: "dev", label: "npm run dev", command: "npm run dev", category: "dev", source: "package.json", target_port: 5173 }],
            sessions: startedPayloads.length
              ? [{ id: "term-1", command: "npm run dev", status: "running", port: 5173, urls: ["http://localhost:5173"], output: "VITE ready", started_at: "", updated_at: "", exit_code: 0, cwd: "D:/Mycelium" }]
              : [],
            active_ports: [],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/status")) {
        return new Response(JSON.stringify({ version: "0.1.0", daemon_running: true, workspace: "D:/Mycelium", trusted: true }), { status: 200 });
      }
      if (url.endsWith("/api/models")) {
        return new Response(JSON.stringify({ architect: "gpt-6", reflex: "gpt-6", providers: [] }), { status: 200 });
      }
      if (url.endsWith("/api/agents")) {
        return new Response(JSON.stringify({ agents: [{ id: "ceo", name: "CEO Orchestrator", is_lead: true }], lead_agent_id: "ceo" }), { status: 200 });
      }
      if (url.endsWith("/api/sessions")) {
        return new Response(JSON.stringify([{ id: "conv-1", updated_at: "2026-12-08T00:00:00Z", turn_count: 1, first_instruction: "start dev", last_instruction: "start dev", kind: "group" }]), { status: 200 });
      }
      if (url.startsWith("/api/sessions/conv-1")) {
        return new Response(
          JSON.stringify({ id: "conv-1", turns: [{ index: 1, task_id: "task-dev", timestamp: "2026-12-08T00:00:00Z", instruction: "start dev", success: true, applied: false, summary: "Starting dev server" }] }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/approvals")) {
        return new Response(JSON.stringify({ pending: [], always_allowed: [] }), { status: 200 });
      }
      if (url.endsWith("/api/files")) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (url.startsWith("/v1/tasks/task-dev/events")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url === "/v1/tasks" || url.startsWith("/v1/tasks/task-dev")) {
        const job = {
          id: "task-dev",
          session_id: "conv-1",
          instruction: "start dev",
          mode: "execute",
          status: "ready",
          report: {
            passed: true,
            summary: "Starting dev server",
            run_commands: [{ command: "npm run dev", kind: "dev", port: 5173, purpose: "Start dev", auto_start: true }],
          },
        };
        return new Response(JSON.stringify(url === "/v1/tasks" ? [job] : job), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<App />);
      await waitFor(() => {
        expect(startedPayloads.length).toBe(1);
        expect(startedPayloads[0]).toContain("npm run dev");
      });
    } finally {
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("renders McpServerView with copyable agent URL and pending Semi-Harness approval", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const onAction = vi.fn().mockResolvedValue({ ok: true, message: "" });
    const onDecideApproval = vi.fn().mockResolvedValue(undefined);

    render(
      <McpServerView
        lang="en"
        mcp={{
          running: true,
          port: 18790,
          configured_port: 18790,
          local_base_url: "http://127.0.0.1:18790",
          tunnel_running: true,
          tunnel_url: "https://example.trycloudflare.com",
          cloudflared_installed: true,
          require_auth: true,
          token: "apw_mcp_secret",
          auto_start: false,
          agents: [
            {
              id: "builder",
              name: "Core Builder",
              role: "Go Engineer",
              enabled: true,
              path: "/mcp/builder",
              local_url: "http://127.0.0.1:18790/mcp/builder",
              public_url: "https://example.trycloudflare.com/mcp/builder",
              plug_url: "https://example.trycloudflare.com/mcp/builder",
              client_config: '{"mcpServers":{"apw-builder":{"url":"https://example.trycloudflare.com/mcp/builder"}}}',
              tools: ["list_files", "run_command"],
            },
          ],
          tools: [],
          recent_calls: [],
        }}
        approvals={{
          pending: [
            {
              id: "appr-1",
              tool_name: "MCP Run Command",
              command: "go test ./...",
              description: "Run tests",
              status: "pending",
              created_at: "2026-12-08T00:00:00Z",
            },
          ],
          always_allowed: [],
        }}
        onAction={onAction}
        onDecideApproval={onDecideApproval}
        onRefresh={vi.fn().mockResolvedValue(undefined)}
        onOpenNewAgent={vi.fn()}
      />
    );

    expect(screen.getByTestId("mcp-agent-card-builder")).toBeInTheDocument();
    expect(screen.getByText("https://example.trycloudflare.com/mcp/builder")).toBeInTheDocument();
    screen.getByText("Copy URL").click();
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("https://example.trycloudflare.com/mcp/builder");
    });
    screen.getByText("Allow Once").click();
    await waitFor(() => {
      expect(onDecideApproval).toHaveBeenCalledWith("appr-1", "once");
    });
  });

  it("renders rich MCP conversation turn with thinking, trace, CoT, commit, file tree, and code block", () => {
    const onOpenFile = vi.fn();
    render(
      <McpConversationTurnCard
        lang="en"
        agent={{ id: "ui", name: "UI", role: "UX/UI Designer" }}
        allAgents={[{ id: "ui", name: "UI", role: "UX/UI Designer" }]}
        onOpenFile={onOpenFile}
        call={{
          id: "call-1",
          timestamp: "2026-12-08T13:30:00Z",
          agent_id: "ui",
          agent_name: "UI",
          tool: "write_file",
          kind: "write",
          success: true,
          duration_ms: 4,
          summary: "Wrote 64 bytes to src/index.css",
          prompt_text: "Write `src/index.css` (64 bytes)",
          reasoning: "Updating Tailwind base layer safely inside workspace.",
          chain_of_thought: [
            { id: "1", label: "Validate request", status: "done" },
            { id: "2", label: "Write file", status: "done", duration_ms: 4 },
          ],
          args_preview: '{"path":"src/index.css"}',
          output: "@tailwind base;\nbody { color: white; }",
          file_path: "src/index.css",
          files: ["src/index.css"],
          language: "css",
          commit: { branch: "main", hash: "abc1234", subject: "feat: styling", dirty: true },
        }}
      />
    );

    expect(screen.getByTestId("timeline-marker")).toBeInTheDocument();
    expect(screen.getByTestId("thinking-reasoning-block")).toBeInTheDocument();
    expect(screen.getByTestId("chain-of-thought-block")).toBeInTheDocument();
    expect(screen.getByTestId("execution-trace-block")).toBeInTheDocument();
    expect(screen.getByTestId("commit-badge-card")).toBeInTheDocument();
    expect(screen.getByTestId("inline-file-tree")).toBeInTheDocument();
    expect(screen.getByTestId("rich-code-block")).toBeInTheDocument();
    expect(screen.getByText("abc1234")).toBeInTheDocument();
  });

  it("groups consecutive MCP calls into 1 clean turn with Pipeline Progress and files changed bar", () => {
    const groups = groupMcpCallsIntoTurns([
      {
        id: "c1",
        timestamp: "2026-12-08T14:00:00Z",
        agent_id: "ui",
        agent_name: "UI",
        tool: "read_file",
        success: true,
        duration_ms: 1,
        file_path: "src/App.tsx",
        output: "10| const x = 1;",
      },
      {
        id: "c2",
        timestamp: "2026-12-08T14:00:05Z",
        agent_id: "ui",
        agent_name: "UI",
        tool: "patch_file",
        success: true,
        duration_ms: 3,
        file_path: "src/App.tsx",
        lines_added: 12,
        lines_removed: 4,
        diff_preview: "@@ -10,1 +10,2 @@\n- const x = 1;\n+ const x = 2;",
      },
    ]);
    expect(groups.length).toBe(1);
    render(
      <McpGroupedTurnCard
        lang="en"
        group={groups[0]}
        agent={{ id: "ui", name: "UI", role: "UX/UI Designer" }}
        allAgents={[{ id: "ui", name: "UI", role: "UX/UI Designer" }]}
        onOpenInspector={vi.fn()}
      />
    );
    expect(screen.getByTestId("mcp-grouped-turn")).toBeInTheDocument();
    const summaryToggle = screen.getByTestId("mcp-turn-summary-toggle");
    expect(summaryToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("mcp-files-changed-bar")).toBeInTheDocument();
    expect(screen.queryByText("2/2")).not.toBeInTheDocument();

    fireEvent.click(summaryToggle);
    expect(screen.getByText("2/2")).toBeInTheDocument();
    expect(screen.getAllByText("+12").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("-4").length).toBeGreaterThanOrEqual(2);
  });

  it("moves live MCP progress to the bottom and hides summary and files footer while a call is running", () => {
    const groups = groupMcpCallsIntoTurns([
      {
        id: "c-run-1",
        timestamp: "2026-12-08T14:00:00Z",
        agent_id: "ui",
        agent_name: "UI",
        tool: "patch_file",
        status: "done",
        success: true,
        duration_ms: 3,
        file_path: "src/App.tsx",
        lines_added: 12,
        lines_removed: 4,
        diff_preview: "@@ -10,1 +10,2 @@\n- const x = 1;\n+ const x = 2;",
      },
      {
        id: "c-run-2",
        timestamp: "2026-12-08T14:00:05Z",
        agent_id: "ui",
        agent_name: "UI",
        tool: "read_file",
        status: "running",
        success: true,
        duration_ms: 0,
        file_path: "src/index.css",
      },
    ]);
    expect(groups.length).toBe(1);
    render(
      <McpGroupedTurnCard
        lang="th"
        group={groups[0]}
        agent={{ id: "ui", name: "UI", role: "UX/UI Designer" }}
        allAgents={[{ id: "ui", name: "UI", role: "UX/UI Designer" }]}
        isLatest={true}
        onOpenInspector={vi.fn()}
      />
    );

    expect(screen.getByTestId("mcp-live-status")).toHaveTextContent("กำลังทำงาน");
    expect(screen.queryByText(/แก้ไขไฟล์ทั้งหมด/)).not.toBeInTheDocument();
    expect(screen.queryByText("ดู Diff")).not.toBeInTheDocument();
    expect(screen.queryByTestId("mcp-files-changed-bar")).not.toBeInTheDocument();
    expect(screen.queryByText("คัดลอกสรุป")).not.toBeInTheDocument();

    const firstTraceRow = screen.getByText("Ran patch_file on src/App.tsx");
    const lastTraceRow = screen.getByText('Running read_file("src/index.css")');
    const liveFooter = screen.getByTestId("mcp-live-footer");
    expect(firstTraceRow.compareDocumentPosition(lastTraceRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(lastTraceRow.compareDocumentPosition(liveFooter) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(liveFooter).getByText("1/2")).toBeInTheDocument();
    expect(within(liveFooter).getByTestId("mcp-thought-row")).toBeInTheDocument();
  });

  it("keeps live status at the bottom and hides summary while thinking after the latest call", () => {
    const recentTs = new Date(Date.now() - 2000).toISOString();
    const groups = groupMcpCallsIntoTurns([
      {
        id: "c-think-1",
        timestamp: recentTs,
        agent_id: "ui",
        agent_name: "UI",
        tool: "patch_file",
        status: "done",
        success: true,
        duration_ms: 5,
        file_path: "src/App.tsx",
        lines_added: 3,
        lines_removed: 1,
      },
    ]);
    expect(groups.length).toBe(1);
    render(
      <McpGroupedTurnCard
        lang="th"
        group={groups[0]}
        agent={{ id: "ui", name: "UI", role: "UX/UI Designer" }}
        allAgents={[{ id: "ui", name: "UI", role: "UX/UI Designer" }]}
        isLatest={true}
        onOpenInspector={vi.fn()}
      />
    );

    const traceRow = screen.getByText("Ran patch_file on src/App.tsx");
    const liveFooter = screen.getByTestId("mcp-live-footer");
    expect(traceRow.compareDocumentPosition(liveFooter) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(liveFooter).getByTestId("mcp-thought-row")).toBeInTheDocument();
    expect(within(liveFooter).getByText(/กำลังคิดและวิเคราะห์ผลลัพธ์/)).toBeInTheDocument();
    expect(screen.queryByText(/แก้ไขไฟล์ทั้งหมด/)).not.toBeInTheDocument();
    expect(screen.queryByTestId("mcp-files-changed-bar")).not.toBeInTheDocument();
    expect(screen.queryByText("ดู Diff")).not.toBeInTheDocument();
    expect(screen.queryByText("คัดลอกสรุป")).not.toBeInTheDocument();
  });

  it("renders summary and files-changed footer without mcp-live-footer when an MCP turn is finished", () => {
    const groups = groupMcpCallsIntoTurns([
      {
        id: "c-done-1",
        timestamp: "2026-12-08T14:00:00Z",
        agent_id: "ui",
        agent_name: "UI",
        tool: "read_file",
        status: "done",
        success: true,
        duration_ms: 1,
        file_path: "src/App.tsx",
        output: "10| const x = 1;",
      },
      {
        id: "c-done-2",
        timestamp: "2026-12-08T14:00:05Z",
        agent_id: "ui",
        agent_name: "UI",
        tool: "patch_file",
        status: "done",
        success: true,
        duration_ms: 3,
        file_path: "src/App.tsx",
        lines_added: 12,
        lines_removed: 4,
        diff_preview: "@@ -10,1 +10,2 @@\n- const x = 1;\n+ const x = 2;",
      },
    ]);
    expect(groups.length).toBe(1);
    render(
      <McpGroupedTurnCard
        lang="th"
        group={groups[0]}
        agent={{ id: "ui", name: "UI", role: "UX/UI Designer" }}
        allAgents={[{ id: "ui", name: "UI", role: "UX/UI Designer" }]}
        isLatest={true}
        onOpenInspector={vi.fn()}
      />
    );

    expect(screen.queryByTestId("mcp-live-footer")).not.toBeInTheDocument();
    expect(screen.getByText(/แก้ไขไฟล์ทั้งหมด/)).toBeInTheDocument();
    expect(screen.getByTestId("mcp-files-changed-bar")).toBeInTheDocument();
    expect(screen.getByText("ดู Diff")).toBeInTheDocument();
    expect(screen.getByText("คัดลอกสรุป")).toBeInTheDocument();
    const summaryToggle = screen.getByTestId("mcp-turn-summary-toggle");
    expect(summaryToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("2/2")).not.toBeInTheDocument();

    fireEvent.click(summaryToggle);
    const progressCounter = screen.getByText("2/2");
    const traceRow = screen.getByText("Ran patch_file on src/App.tsx");
    const filesBar = screen.getByTestId("mcp-files-changed-bar");
    expect(progressCounter.compareDocumentPosition(traceRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(traceRow.compareDocumentPosition(filesBar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps latest MCP card live in waiting-for-Gemini state when last call finished 30s ago", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T14:00:30Z"));
    try {
      const groups = groupMcpCallsIntoTurns([
        {
          id: "c-wait-30",
          timestamp: "2026-12-08T14:00:00Z",
          agent_id: "ui",
          agent_name: "UI",
          tool: "patch_file",
          status: "done",
          success: true,
          duration_ms: 5,
          file_path: "src/App.tsx",
          lines_added: 3,
          lines_removed: 1,
        },
      ]);
      expect(groups).toHaveLength(1);
      const { rerender } = render(
        <McpGroupedTurnCard
          lang="th"
          group={groups[0]}
          agent={{ id: "ui", name: "UI", role: "UX/UI Designer" }}
          allAgents={[{ id: "ui", name: "UI", role: "UX/UI Designer" }]}
          isLatest={true}
          onOpenInspector={vi.fn()}
        />
      );

      expect(screen.getByTestId("mcp-live-status")).toHaveTextContent("รอ Gemini 30s");
      const liveFooter = screen.getByTestId("mcp-live-footer");
      expect(liveFooter).toBeInTheDocument();
      const waitingSpan = screen.getByTestId("mcp-waiting-gemini");
      expect(waitingSpan).toBeInTheDocument();
      expect(waitingSpan).toHaveTextContent("รอ Gemini… (30s)");
      expect(within(liveFooter).getAllByText("รอ Gemini… (30s)")).toHaveLength(2);
      expect(screen.queryByTestId("mcp-maybe-done")).not.toBeInTheDocument();
      expect(screen.queryByTestId("mcp-end-round-btn")).not.toBeInTheDocument();
      expect(screen.queryByText(/แก้ไขไฟล์ทั้งหมด/)).not.toBeInTheDocument();
      expect(screen.queryByTestId("mcp-files-changed-bar")).not.toBeInTheDocument();
      expect(screen.queryByText("คัดลอกสรุป")).not.toBeInTheDocument();

      rerender(
        <McpGroupedTurnCard
          lang="en"
          group={groups[0]}
          agent={{ id: "ui", name: "UI", role: "UX/UI Designer" }}
          allAgents={[{ id: "ui", name: "UI", role: "UX/UI Designer" }]}
          isLatest={true}
          onOpenInspector={vi.fn()}
        />
      );
      expect(screen.getByTestId("mcp-live-status")).toHaveTextContent("Waiting for Gemini 30s");
      expect(screen.getByTestId("mcp-waiting-gemini")).toHaveTextContent("Waiting for Gemini (30s)...");

      act(() => {
        vi.advanceTimersByTime(5_000);
      });
      expect(screen.getByTestId("mcp-live-status")).toHaveTextContent("Waiting for Gemini 35s");
      expect(screen.getByTestId("mcp-waiting-gemini")).toHaveTextContent("Waiting for Gemini (35s)...");
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it("groups two MCP calls 120s apart into 1 turn", () => {
    expect(MCP_TURN_WINDOW_MS).toBe(180_000);
    const groups = groupMcpCallsIntoTurns([
      {
        id: "c-120-1",
        timestamp: "2026-12-08T14:00:00Z",
        agent_id: "ui",
        agent_name: "UI",
        tool: "read_file",
        success: true,
        duration_ms: 2,
        file_path: "src/App.tsx",
      },
      {
        id: "c-120-2",
        timestamp: "2026-12-08T14:02:00Z",
        agent_id: "ui",
        agent_name: "UI",
        tool: "patch_file",
        success: true,
        duration_ms: 4,
        file_path: "src/App.tsx",
      },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].calls.map((c) => c.id)).toEqual(["c-120-1", "c-120-2"]);
  });

  it("splits two MCP calls 200s apart into 2 turns", () => {
    const groups = groupMcpCallsIntoTurns([
      {
        id: "c-200-1",
        timestamp: "2026-12-08T14:00:00Z",
        agent_id: "ui",
        agent_name: "UI",
        tool: "read_file",
        success: true,
        duration_ms: 2,
        file_path: "src/App.tsx",
      },
      {
        id: "c-200-2",
        timestamp: "2026-12-08T14:03:20Z",
        agent_id: "ui",
        agent_name: "UI",
        tool: "patch_file",
        success: true,
        duration_ms: 4,
        file_path: "src/App.tsx",
      },
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0].calls.map((c) => c.id)).toEqual(["c-200-1"]);
    expect(groups[1].calls.map((c) => c.id)).toEqual(["c-200-2"]);
  });

  it("renders finished layout once the latest MCP call finished 200s ago", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T14:03:20Z"));
    try {
      const groups = groupMcpCallsIntoTurns([
        {
          id: "c-done-200",
          timestamp: "2026-12-08T14:00:00Z",
          agent_id: "ui",
          agent_name: "UI",
          tool: "patch_file",
          status: "done",
          success: true,
          duration_ms: 5,
          file_path: "src/App.tsx",
          lines_added: 3,
          lines_removed: 1,
        },
      ]);
      expect(groups).toHaveLength(1);
      render(
        <McpGroupedTurnCard
          lang="th"
          group={groups[0]}
          agent={{ id: "ui", name: "UI", role: "UX/UI Designer" }}
          allAgents={[{ id: "ui", name: "UI", role: "UX/UI Designer" }]}
          isLatest={true}
          onOpenInspector={vi.fn()}
        />
      );

      expect(screen.queryByTestId("mcp-live-footer")).not.toBeInTheDocument();
      expect(screen.queryByTestId("mcp-waiting-gemini")).not.toBeInTheDocument();
      expect(screen.queryByTestId("mcp-live-status")).not.toBeInTheDocument();
      expect(screen.getAllByText("เสร็จสิ้น")).toHaveLength(1);
      expect(screen.getByTestId("mcp-turn-summary-toggle")).toHaveAttribute("aria-expanded", "false");
      expect(screen.getByText(/แก้ไขไฟล์ทั้งหมด/)).toBeInTheDocument();
      expect(screen.getByTestId("mcp-files-changed-bar")).toBeInTheDocument();
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it("transitions latest MCP card from thinking (<15s) to waiting (>=15s) to maybe-done (>=60s) to finished (>=180s) on timer", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T14:00:10Z"));
    try {
      const groups = groupMcpCallsIntoTurns([
        {
          id: "c-trans-1",
          timestamp: "2026-12-08T14:00:00Z",
          agent_id: "ui",
          agent_name: "UI",
          tool: "patch_file",
          status: "done",
          success: true,
          duration_ms: 5,
          file_path: "src/App.tsx",
          lines_added: 2,
          lines_removed: 1,
        },
      ]);
      render(
        <McpGroupedTurnCard
          lang="th"
          group={groups[0]}
          agent={{ id: "ui", name: "UI", role: "UX/UI Designer" }}
          allAgents={[{ id: "ui", name: "UI", role: "UX/UI Designer" }]}
          isLatest={true}
          onOpenInspector={vi.fn()}
        />
      );

      expect(screen.getByTestId("mcp-live-status")).toHaveTextContent("กำลังคิด 10s");
      expect(screen.getByTestId("mcp-live-footer")).toBeInTheDocument();
      expect(screen.queryByTestId("mcp-waiting-gemini")).not.toBeInTheDocument();
      expect(screen.getByText("กำลังคิดและวิเคราะห์ผลลัพธ์ (10s)...")).toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(6_000);
      });
      expect(screen.getByTestId("mcp-live-status")).toHaveTextContent("รอ Gemini 16s");
      expect(screen.getByTestId("mcp-live-footer")).toBeInTheDocument();
      expect(screen.getByTestId("mcp-waiting-gemini")).toHaveTextContent("รอ Gemini… (16s)");

      act(() => {
        vi.advanceTimersByTime(54_000);
      });
      expect(screen.queryByTestId("mcp-waiting-gemini")).not.toBeInTheDocument();
      expect(screen.getByTestId("mcp-maybe-done")).toHaveTextContent("Gemini อาจเสร็จแล้ว (เงียบ 70s)");
      expect(screen.getByTestId("mcp-end-round-btn")).toHaveTextContent("จบรอบนี้");

      act(() => {
        vi.advanceTimersByTime(110_000);
      });
      expect(screen.queryByTestId("mcp-live-footer")).not.toBeInTheDocument();
      expect(screen.queryByTestId("mcp-waiting-gemini")).not.toBeInTheDocument();
      expect(screen.queryByTestId("mcp-maybe-done")).not.toBeInTheDocument();
      expect(screen.queryByTestId("mcp-live-status")).not.toBeInTheDocument();
      expect(screen.getAllByText("เสร็จสิ้น")).toHaveLength(1);
      expect(screen.getByTestId("mcp-turn-summary-toggle")).toHaveAttribute("aria-expanded", "false");
      expect(screen.getByText(/แก้ไขไฟล์ทั้งหมด/)).toBeInTheDocument();
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it("closes MCP turn immediately on finish_turn, renders markdown summary and file chips while collapsed, and starts a new turn on subsequent calls", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T14:00:08Z"));
    const onOpenFile = vi.fn();
    try {
      const calls: MCPCallLog[] = [
        {
          id: "c-f-1",
          timestamp: "2026-12-08T14:00:00Z",
          agent_id: "ui",
          agent_name: "UI",
          client_name: "Gemini CLI",
          tool: "read_file",
          status: "done",
          success: true,
          duration_ms: 4,
          file_path: "src/App.tsx",
        },
        {
          id: "c-f-2",
          timestamp: "2026-12-08T14:00:05Z",
          agent_id: "ui",
          agent_name: "UI",
          client_name: "Gemini CLI",
          tool: "finish_turn",
          kind: "finish",
          status: "done",
          success: true,
          duration_ms: 1,
          summary: "Finished header update",
          output: "## Summary\n\nUpdated **header** cleanly.",
          files: ["src/App.tsx", "src/index.css"],
        },
        {
          id: "c-f-3",
          timestamp: "2026-12-08T14:00:10Z",
          agent_id: "ui",
          agent_name: "UI",
          client_name: "Gemini CLI",
          tool: "search_code",
          status: "done",
          success: true,
          duration_ms: 2,
          prompt_text: "search_code(\"footer\")",
        },
      ];

      // Call after finish_turn starts a new turn even within the 180s window
      const groups = groupMcpCallsIntoTurns(calls);
      expect(groups).toHaveLength(2);
      expect(groups[0].calls.map((c) => c.id)).toEqual(["c-f-1", "c-f-2"]);
      expect(groups[1].calls.map((c) => c.id)).toEqual(["c-f-3"]);

      // Render Turn 1 even with isLatest=true within window -> finished immediately
      const { rerender } = render(
        <McpGroupedTurnCard
          lang="th"
          group={groups[0]}
          agent={{ id: "ui", name: "UI", role: "UX/UI Designer" }}
          allAgents={[{ id: "ui", name: "UI", role: "UX/UI Designer" }]}
          isLatest={true}
          onOpenFile={onOpenFile}
        />
      );

      expect(screen.queryByTestId("mcp-live-footer")).not.toBeInTheDocument();
      expect(screen.queryByTestId("mcp-live-status")).not.toBeInTheDocument();
      expect(screen.getByTestId("mcp-turn-status")).toHaveTextContent("เสร็จสิ้น");

      // Collapsed summary line works and excludes finish_turn from trace rows
      const toggle = screen.getByTestId("mcp-turn-summary-toggle");
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(toggle).toHaveTextContent("ใช้ 1 คำสั่ง");

      // Final answer block stays visible while collapsed with markdown and files_changed chips
      const finishBlock = screen.getByTestId("mcp-finish-summary");
      expect(within(finishBlock).getByText("สรุปจาก Gemini")).toBeInTheDocument();
      expect(within(finishBlock).getByText("Summary")).toBeInTheDocument();
      expect(within(finishBlock).getByText("header").tagName).toBe("STRONG");
      expect(within(finishBlock).getByText("src/index.css")).toBeInTheDocument();
      fireEvent.click(within(finishBlock).getByText("src/App.tsx"));
      expect(onOpenFile).toHaveBeenCalledWith("src/App.tsx");

      fireEvent.click(toggle);
      expect(screen.getByText('Ran read_file("src/App.tsx")')).toBeInTheDocument();
      expect(screen.queryByText(/finish_turn/)).not.toBeInTheDocument();

      // Partial & failed finish_turn status pills
      rerender(
        <McpGroupedTurnCard
          lang="en"
          group={{
            ...groups[0],
            calls: [
              calls[0],
              {
                ...calls[1],
                args_preview: JSON.stringify({ status: "partial", summary: "Partial result" }),
                output: "Partial result",
              },
            ],
          }}
          agent={{ id: "ui", name: "UI", role: "UX/UI Designer" }}
          allAgents={[{ id: "ui", name: "UI", role: "UX/UI Designer" }]}
          isLatest={true}
        />
      );
      expect(screen.getByTestId("mcp-turn-status")).toHaveTextContent("Partial");
      expect(within(screen.getByTestId("mcp-finish-summary")).getByText("Summary from Gemini")).toBeInTheDocument();

      rerender(
        <McpGroupedTurnCard
          lang="en"
          group={{
            ...groups[0],
            calls: [
              calls[0],
              {
                ...calls[1],
                success: false,
                args_preview: JSON.stringify({ status: "failed", summary: "Tests failed" }),
                output: "Tests failed",
              },
            ],
          }}
          agent={{ id: "ui", name: "UI", role: "UX/UI Designer" }}
          allAgents={[{ id: "ui", name: "UI", role: "UX/UI Designer" }]}
          isLatest={true}
        />
      );
      expect(screen.getByTestId("mcp-turn-status")).toHaveTextContent("Failed");

      // Without client_name metadata, finish summary label falls back to the agent display name.
      rerender(
        <McpGroupedTurnCard
          lang="en"
          group={{
            ...groups[0],
            calls: [
              { ...calls[0], client_name: undefined },
              {
                ...calls[1],
                client_name: undefined,
                success: false,
                args_preview: JSON.stringify({ status: "failed", summary: "Tests failed" }),
                output: "Tests failed",
              },
            ],
          }}
          agent={{ id: "ui", name: "UI", role: "UX/UI Designer" }}
          allAgents={[{ id: "ui", name: "UI", role: "UX/UI Designer" }]}
          isLatest={true}
        />
      );
      expect(within(screen.getByTestId("mcp-finish-summary")).getByText("Summary from UI")).toBeInTheDocument();
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it("shows maybe-done and End this round button at 70s idle, closes turn on click, persists in sessionStorage, and splits new calls into a new turn", () => {
    expect(MCP_MAYBE_DONE_AFTER_MS).toBe(60_000);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T14:01:10Z"));
    window.sessionStorage.clear();

    try {
      const builder: AgentProfile = { id: "builder", name: "Core Builder", tier: "specialist" };
      const ceo: AgentProfile = { id: "ceo", name: "CEO Orchestrator", is_lead: true };
      const thread: MCPThread = {
        id: "mcpt_manual_1",
        agent_id: "builder",
        agent_name: "Core Builder",
        title: "Idle turn test",
        started_at: "2026-12-08T14:00:00Z",
        last_at: "2026-12-08T14:00:00Z",
        call_count: 1,
      };
      const call1: MCPCallLog = {
        id: "c-idle-1",
        timestamp: "2026-12-08T14:00:00Z",
        agent_id: "builder",
        agent_name: "Core Builder",
        thread_id: "mcpt_manual_1",
        tool: "patch_file",
        status: "done",
        success: true,
        duration_ms: 4,
        file_path: "src/App.tsx",
        lines_added: 2,
        lines_removed: 1,
      };

      const baseProps = {
        lang: "en" as const,
        status: null,
        activeSession: null,
        turns: [],
        job: null,
        events: [],
        agents: [ceo, builder],
        hiredAgents: [],
        leadAgent: ceo,
        activeAgent: builder,
        runMode: "execute" as const,
        isTeamMode: false,
        onChangeRunMode: vi.fn(),
        onToggleTeamMode: vi.fn(),
        onSelectAgent: vi.fn(),
        onSendMessage: vi.fn().mockResolvedValue(undefined),
        onCancelJob: vi.fn().mockResolvedValue(undefined),
        onApplyJob: vi.fn().mockResolvedValue(undefined),
        onTrustWorkspace: vi.fn().mockResolvedValue(undefined),
        onSaveEphemeralAgent: vi.fn().mockResolvedValue(undefined),
        onOpenFile: vi.fn(),
        onOpenSection: vi.fn(),
        onOpenInspector: vi.fn(),
        mcpThreads: [thread],
        mcpCurrentThreads: { builder: "mcpt_manual_1" },
        historySelection: { kind: "mcp" as const, id: "mcpt_manual_1" },
        selectedMcpThreadId: "mcpt_manual_1",
      };

      const { rerender } = render(<AgentWorkspaceView {...baseProps} mcpCalls={[call1]} />);

      expect(screen.getByTestId("mcp-maybe-done")).toHaveTextContent("Gemini may be done (70s idle)");
      const endBtn = screen.getByTestId("mcp-end-round-btn");
      expect(endBtn).toHaveTextContent("End this round");

      fireEvent.click(endBtn);

      expect(screen.queryByTestId("mcp-live-footer")).not.toBeInTheDocument();
      expect(screen.queryByTestId("mcp-maybe-done")).not.toBeInTheDocument();
      expect(screen.getByTestId("mcp-turn-status")).toHaveTextContent("Done");
      expect(screen.getByTestId("mcp-turn-summary-toggle")).toHaveAttribute("aria-expanded", "false");
      expect(window.sessionStorage.getItem("apw_mcp_closed_turns:mcpt_manual_1")).toBe(JSON.stringify(["c-idle-1"]));

      // New call arriving within 180s after manual close starts a new live turn
      const call2: MCPCallLog = {
        id: "c-idle-2",
        timestamp: "2026-12-08T14:01:05Z",
        agent_id: "builder",
        agent_name: "Core Builder",
        thread_id: "mcpt_manual_1",
        tool: "read_file",
        status: "done",
        success: true,
        duration_ms: 2,
        file_path: "src/index.css",
      };
      rerender(<AgentWorkspaceView {...baseProps} mcpCalls={[call2, call1]} />);

      const turns = screen.getAllByTestId("mcp-grouped-turn");
      expect(turns).toHaveLength(2);
      expect(within(turns[0]).getByTestId("mcp-turn-status")).toHaveTextContent("Done");
      expect(within(turns[1]).getByTestId("mcp-live-status")).toBeInTheDocument();
      expect(within(turns[1]).getByText('Ran read_file("src/index.css")')).toBeInTheDocument();
    } finally {
      window.sessionStorage.clear();
      cleanup();
      vi.useRealTimers();
    }
  });

  it("polls /api/approvals while apply is pending, prevents double clicks, and transitions to Applied on approval", async () => {
    let applyCalls = 0;
    let totalApprovalCalls = 0;
    let approvalPollsDuringApply = 0;
    let applyInFlight = false;
    let isApplied = false;
    let resolveApply!: (res: Response) => void;

    const makeJob = () => ({
      id: "task-1",
      session_id: "conv-1",
      instruction: "Fix governor limits",
      mode: "execute",
      status: isApplied ? "succeeded" : "ready_to_apply",
      report: {
        passed: true,
        applied: isApplied,
        summary: isApplied ? "Verified changes were applied to the workspace." : "Verified: governor keeps configured limits.",
        modified_files: ["internal/store/autonomy.go"],
        diff: "--- a/internal/store/autonomy.go\n+++ b/internal/store/autonomy.go\n@@ -1 +1 @@\n-old\n+new\n",
      },
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/status")) {
        return new Response(JSON.stringify({ version: "0.1.0", daemon_running: true, workspace: "D:/Mycelium", trusted: true }), { status: 200 });
      }
      if (url.endsWith("/api/models")) {
        return new Response(JSON.stringify({ architect: "gpt-6", reflex: "gpt-6", providers: [] }), { status: 200 });
      }
      if (url.endsWith("/api/agents")) {
        return new Response(JSON.stringify({ agents: [{ id: "ceo", name: "CEO Orchestrator", is_lead: true }], lead_agent_id: "ceo" }), { status: 200 });
      }
      if (url.endsWith("/api/sessions")) {
        return new Response(
          JSON.stringify([{ id: "conv-1", updated_at: "2026-12-09T00:00:00Z", turn_count: 1, first_instruction: "Fix governor limits", last_instruction: "Fix governor limits", kind: "group" }]),
          { status: 200 }
        );
      }
      if (url.startsWith("/api/sessions/conv-1")) {
        return new Response(
          JSON.stringify({
            id: "conv-1",
            turns: [{ index: 1, task_id: "task-1", timestamp: "2026-12-09T00:00:00Z", instruction: "Fix governor limits", success: true, applied: isApplied, summary: makeJob().report.summary }],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/approvals")) {
        totalApprovalCalls += 1;
        if (applyInFlight) approvalPollsDuringApply += 1;
        return new Response(
          JSON.stringify({
            pending: applyInFlight
              ? [{ id: "appr-1", task_id: "task-1", tool_name: "Apply", command: "apply task task-1", description: "Apply changes to 1 file(s)", status: "pending", created_at: "2026-12-09T00:00:00Z" }]
              : [],
            always_allowed: [],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/approvals/appr-1/decide")) {
        applyInFlight = false;
        isApplied = true;
        resolveApply(new Response(JSON.stringify(makeJob()), { status: 200 }));
        return new Response(JSON.stringify({ id: "appr-1", status: "approved_once" }), { status: 200 });
      }
      if (url.endsWith("/api/tasks/task-1/apply")) {
        applyCalls += 1;
        applyInFlight = true;
        return new Promise<Response>((resolve) => {
          resolveApply = resolve;
        });
      }
      if (url.endsWith("/api/files")) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (url.startsWith("/v1/tasks/task-1/events")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url === "/v1/tasks" || url.startsWith("/v1/tasks/task-1")) {
        const job = makeJob();
        return new Response(JSON.stringify(url === "/v1/tasks" ? [job] : job), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<App />);
      await waitFor(() => {
        expect(screen.getByTestId("task-status")).toHaveTextContent("Verified");
      });
      const applyBtn = screen.getByTestId("apply-task-btn");
      const reviewApplyBtn = screen.getByTestId("review-apply-btn");

      vi.useFakeTimers({ shouldAdvanceTime: true });
      await act(async () => {
        fireEvent.click(applyBtn);
      });
      expect(applyCalls).toBe(1);

      await act(async () => {
        fireEvent.click(reviewApplyBtn);
      });
      expect(applyCalls).toBe(1);
      expect(screen.getByTestId("apply-task-btn")).toBeDisabled();
      expect(screen.getByTestId("review-apply-btn")).toBeDisabled();

      // Advance past initial 120ms poll and 750ms interval deterministically.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(150);
      });
      expect(approvalPollsDuringApply).toBe(1);
      expect(screen.getByTestId("approve-once-btn")).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(750);
      });
      expect(approvalPollsDuringApply).toBe(2);

      await act(async () => {
        fireEvent.click(screen.getByTestId("approve-once-btn"));
      });

      await waitFor(() => {
        expect(screen.getByTestId("task-status")).toHaveTextContent("Applied");
        expect(screen.queryByTestId("approval-card")).not.toBeInTheDocument();
        expect(screen.queryByTestId("apply-task-btn")).not.toBeInTheDocument();
      });

      // Confirm approval polling stopped after apply settled.
      const callsAtSettle = totalApprovalCalls;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(totalApprovalCalls).toBe(callsAtSettle);
    } finally {
      vi.useRealTimers();
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("surfaces an error banner and re-enables Apply when apply fails", async () => {
    let totalApprovalCalls = 0;
    const readyJob = {
      id: "task-1",
      session_id: "conv-1",
      instruction: "Fix governor limits",
      mode: "execute",
      status: "ready_to_apply",
      report: {
        passed: true,
        applied: false,
        summary: "Verified: governor keeps configured limits.",
        modified_files: ["internal/store/autonomy.go"],
      },
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/status")) {
        return new Response(JSON.stringify({ version: "0.1.0", daemon_running: true, workspace: "D:/Mycelium", trusted: true }), { status: 200 });
      }
      if (url.endsWith("/api/models")) {
        return new Response(JSON.stringify({ architect: "gpt-6", reflex: "gpt-6", providers: [] }), { status: 200 });
      }
      if (url.endsWith("/api/agents")) {
        return new Response(JSON.stringify({ agents: [{ id: "ceo", name: "CEO Orchestrator", is_lead: true }], lead_agent_id: "ceo" }), { status: 200 });
      }
      if (url.endsWith("/api/sessions")) {
        return new Response(
          JSON.stringify([{ id: "conv-1", updated_at: "2026-12-09T00:00:00Z", turn_count: 1, first_instruction: "Fix governor limits", last_instruction: "Fix governor limits", kind: "group" }]),
          { status: 200 }
        );
      }
      if (url.startsWith("/api/sessions/conv-1")) {
        return new Response(
          JSON.stringify({
            id: "conv-1",
            turns: [{ index: 1, task_id: "task-1", timestamp: "2026-12-09T00:00:00Z", instruction: "Fix governor limits", success: true, applied: false, summary: readyJob.report.summary }],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/approvals")) {
        totalApprovalCalls += 1;
        return new Response(JSON.stringify({ pending: [], always_allowed: [] }), { status: 200 });
      }
      if (url.endsWith("/api/tasks/task-1/apply")) {
        return new Response(JSON.stringify({ error: "denied", message: "applying the changes was denied" }), { status: 403 });
      }
      if (url.endsWith("/api/files")) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (url.startsWith("/v1/tasks/task-1/events")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url === "/v1/tasks" || url.startsWith("/v1/tasks/task-1")) {
        return new Response(JSON.stringify(url === "/v1/tasks" ? [readyJob] : readyJob), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<App />);
      await waitFor(() => {
        expect(screen.getByTestId("task-status")).toHaveTextContent("Verified");
      });
      const applyBtn = screen.getByTestId("apply-task-btn");

      vi.useFakeTimers({ shouldAdvanceTime: true });
      await act(async () => {
        fireEvent.click(applyBtn);
      });

      await waitFor(() => {
        expect(screen.getByTestId("apply-error-banner")).toHaveTextContent("applying the changes was denied");
        expect(screen.getByTestId("review-apply-error")).toHaveTextContent("applying the changes was denied");
        expect(screen.getByTestId("apply-task-btn")).not.toBeDisabled();
      });

      const callsAtError = totalApprovalCalls;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(totalApprovalCalls).toBe(callsAtError);
    } finally {
      vi.useRealTimers();
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("keeps selected job diff visible and does not switch to another job in the same session across poll cycles", async () => {
    const diffText = "--- a/internal/store/autonomy.go\n+++ b/internal/store/autonomy.go\n@@ -1 +1 @@\n-oldLimit = 0\n+defaultLimit = 6\n";
    const listJob2 = {
      id: "task-2",
      session_id: "conv-1",
      instruction: "Second running job",
      mode: "execute",
      status: "patching",
      updated_at: "2026-12-09T00:01:00Z",
    };
    const listJob1 = {
      id: "task-1",
      session_id: "conv-1",
      instruction: "First diff job",
      mode: "execute",
      status: "patching",
      updated_at: "2026-12-09T00:00:30Z",
    };
    const fullJob1 = {
      ...listJob1,
      report: {
        passed: true,
        summary: "Patched autonomy limits.",
        modified_files: ["internal/store/autonomy.go"],
        diff: diffText,
      },
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/status")) {
        return new Response(JSON.stringify({ version: "0.1.0", daemon_running: true, workspace: "D:/Mycelium", trusted: true }), { status: 200 });
      }
      if (url.endsWith("/api/models")) {
        return new Response(JSON.stringify({ architect: "gpt-6", reflex: "gpt-6", providers: [] }), { status: 200 });
      }
      if (url.endsWith("/api/agents")) {
        return new Response(JSON.stringify({ agents: [{ id: "ceo", name: "CEO Orchestrator", is_lead: true }], lead_agent_id: "ceo" }), { status: 200 });
      }
      if (url.endsWith("/api/sessions")) {
        return new Response(
          JSON.stringify([{ id: "conv-1", updated_at: "2026-12-09T00:01:00Z", turn_count: 2, first_instruction: "First diff job", last_instruction: "Second running job", kind: "group" }]),
          { status: 200 }
        );
      }
      if (url.startsWith("/api/sessions/conv-1")) {
        return new Response(
          JSON.stringify({
            id: "conv-1",
            turns: [
              { index: 1, task_id: "task-1", timestamp: "2026-12-09T00:00:30Z", instruction: "First diff job", success: true, applied: false, summary: "Patched autonomy limits." },
              { index: 2, task_id: "task-2", timestamp: "2026-12-09T00:01:00Z", instruction: "Second running job", success: false, applied: false, summary: "" },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/approvals")) {
        return new Response(JSON.stringify({ pending: [], always_allowed: [] }), { status: 200 });
      }
      if (url.endsWith("/api/files")) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (url.startsWith("/v1/tasks/task-1/events") || url.startsWith("/v1/tasks/task-2/events")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url === "/v1/tasks") {
        // List endpoint returns newest job task-2 first, and omits report.diff on task-1.
        return new Response(JSON.stringify([listJob2, listJob1]), { status: 200 });
      }
      if (url === "/v1/tasks/task-1") {
        return new Response(JSON.stringify(fullJob1), { status: 200 });
      }
      if (url === "/v1/tasks/task-2") {
        return new Response(JSON.stringify(listJob2), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<App />);
      await waitFor(() => {
        expect(screen.getByTestId("sidebar-worktrees-row")).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId("sidebar-worktrees-row"));
      await waitFor(() => {
        expect(screen.getAllByTestId("worktree-task-item")).toHaveLength(2);
      });

      const task1WorktreeBtn = screen.getAllByTestId("worktree-task-item").find((el) => el.textContent?.includes("First diff job"));
      expect(task1WorktreeBtn).toBeTruthy();

      await act(async () => {
        fireEvent.click(task1WorktreeBtn!);
      });

      await waitFor(() => {
        expect(screen.getByTestId("diff-view")).toHaveTextContent("defaultLimit = 6");
      });

      const initialDiffEl = screen.getByTestId("diff-view");

      // Advance across several 900ms job-poll and 2000ms list-poll cycles.
      for (let cycle = 0; cycle < 5; cycle += 1) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1000);
        });
        const diffEl = screen.getByTestId("diff-view");
        expect(diffEl).toBe(initialDiffEl);
        expect(diffEl).toHaveTextContent("internal/store/autonomy.go");
        expect(diffEl).toHaveTextContent("defaultLimit = 6");
        const selectedCard = document.querySelector('[data-testid="task-card"][data-task-id="task-1"] [data-testid="review-diff-btn"]');
        expect(selectedCard).toBeInTheDocument();
      }

      fireEvent.click(screen.getByTestId("sidebar-worktrees-row"));
      const reopenedTask1Btn = screen.getAllByTestId("worktree-task-item").find((el) => el.textContent?.includes("First diff job"));
      expect(reopenedTask1Btn).toHaveClass("bg-sky-500/12");
    } finally {
      vi.useRealTimers();
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("does not drop report.diff when /v1/tasks list poll omits diff while /v1/tasks/{id} returns full job", async () => {
    const diffText = "--- a/internal/store/autonomy.go\n+++ b/internal/store/autonomy.go\n@@ -1 +1 @@\n-oldLimit = 0\n+defaultLimit = 6\n";
    const listJob1WithoutDiff = {
      id: "task-1",
      session_id: "conv-1",
      instruction: "Settled diff job",
      mode: "execute",
      status: "ready_to_apply",
      updated_at: "2026-12-09T00:00:30Z",
      report: {
        passed: true,
        applied: false,
        summary: "Verified limits.",
        modified_files: ["internal/store/autonomy.go"],
      },
    };
    const fullJob1 = {
      ...listJob1WithoutDiff,
      report: {
        ...listJob1WithoutDiff.report,
        diff: diffText,
      },
    };
    const bgRunningJob2 = {
      id: "task-2",
      session_id: "conv-2",
      instruction: "Background job",
      mode: "execute",
      status: "patching",
      updated_at: "2026-12-09T00:01:00Z",
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/status")) {
        return new Response(JSON.stringify({ version: "0.1.0", daemon_running: true, workspace: "D:/Mycelium", trusted: true }), { status: 200 });
      }
      if (url.endsWith("/api/models")) {
        return new Response(JSON.stringify({ architect: "gpt-6", reflex: "gpt-6", providers: [] }), { status: 200 });
      }
      if (url.endsWith("/api/agents")) {
        return new Response(JSON.stringify({ agents: [{ id: "ceo", name: "CEO Orchestrator", is_lead: true }], lead_agent_id: "ceo" }), { status: 200 });
      }
      if (url.endsWith("/api/sessions")) {
        return new Response(
          JSON.stringify([
            { id: "conv-1", updated_at: "2026-12-09T00:00:30Z", turn_count: 1, first_instruction: "Settled diff job", last_instruction: "Settled diff job", kind: "group" },
            { id: "conv-2", updated_at: "2026-12-09T00:01:00Z", turn_count: 1, first_instruction: "Background job", last_instruction: "Background job", kind: "group" },
          ]),
          { status: 200 }
        );
      }
      if (url.startsWith("/api/sessions/conv-1")) {
        return new Response(
          JSON.stringify({
            id: "conv-1",
            turns: [{ index: 1, task_id: "task-1", timestamp: "2026-12-09T00:00:30Z", instruction: "Settled diff job", success: true, applied: false, summary: "Verified limits." }],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/approvals")) {
        return new Response(JSON.stringify({ pending: [], always_allowed: [] }), { status: 200 });
      }
      if (url.endsWith("/api/files")) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (url.startsWith("/v1/tasks/task-1/events")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url === "/v1/tasks") {
        return new Response(JSON.stringify([bgRunningJob2, listJob1WithoutDiff]), { status: 200 });
      }
      if (url === "/v1/tasks/task-1") {
        return new Response(JSON.stringify(fullJob1), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<App />);
      await waitFor(() => {
        expect(screen.getByTestId("diff-view")).toHaveTextContent("defaultLimit = 6");
      });

      const initialDiffEl = screen.getByTestId("diff-view");

      // Trigger multiple 2000ms /v1/tasks background list polls.
      for (let cycle = 0; cycle < 3; cycle += 1) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(2100);
        });
        const diffEl = screen.getByTestId("diff-view");
        expect(diffEl).toBe(initialDiffEl);
        expect(diffEl).toHaveTextContent("defaultLimit = 6");
        expect(document.querySelector('[data-testid="task-card"][data-task-id="task-1"] [data-testid="review-diff-btn"]')).toBeInTheDocument();
      }
    } finally {
      vi.useRealTimers();
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("parseUnifiedDiff marks fallback-only files as unchanged without marking files present in diff", () => {
    const rawDiff = [
      "diff --git a/internal/store/autonomy.go b/internal/store/autonomy.go",
      "--- a/internal/store/autonomy.go",
      "+++ b/internal/store/autonomy.go",
      "@@ -1 +1 @@",
      "-oldLimit = 0",
      "+defaultLimit = 6",
    ].join("\n");

    const mixed = parseUnifiedDiff(rawDiff, ["internal/store/autonomy.go", "internal/store/restored.go"]);
    expect(mixed).toHaveLength(2);
    expect(mixed[0]).toMatchObject({ file: "internal/store/autonomy.go", added: 1, deleted: 1 });
    expect(mixed[0].unchanged).toBeFalsy();
    expect(mixed[1]).toMatchObject({ file: "internal/store/restored.go", added: 0, deleted: 0, lines: [], unchanged: true });

    const emptyDiffWithFallbacks = parseUnifiedDiff("", ["internal/store/restored.go"]);
    expect(emptyDiffWithFallbacks).toHaveLength(1);
    expect(emptyDiffWithFallbacks[0]).toMatchObject({ file: "internal/store/restored.go", added: 0, deleted: 0, lines: [], unchanged: true });
  });

  it("ReviewPanel renders unchanged files as muted rows after changed files without +0 or empty-state text", async () => {
    const onSelectFile = vi.fn().mockResolvedValue(undefined);
    const rawDiff = [
      "diff --git a/internal/store/changed.go b/internal/store/changed.go",
      "--- a/internal/store/changed.go",
      "+++ b/internal/store/changed.go",
      "@@ -1 +1 @@",
      "-oldVal = 1",
      "+newVal = 2",
    ].join("\n");

    const { rerender } = render(
      <ReviewPanel
        lang="en"
        status={{
          version: "0.1.0",
          brain1_name: "arch",
          brain1_state: "ready",
          brain1_latency_ms: 1,
          brain2_name: "reflex",
          brain2_state: "ready",
          daemon_running: true,
          skills_loaded: 0,
          workspace: "D:/Mycelium",
          stack: "go",
          trusted: true,
          sandbox_mode: "worktree",
          instructions_loaded: false,
          instructions_path: "",
          instructions_lines: 0,
          instructions_size: 0,
        }}
        job={{
          id: "task-1",
          instruction: "Edit files",
          mode: "execute",
          status: "ready",
          report: {
            passed: true,
            modified_files: ["internal/store/restored.go", "internal/store/changed.go"],
            diff: rawDiff,
          },
        }}
        approvals={null}
        repoFiles={[]}
        selectedFilePath=""
        selectedFileContent=""
        onSelectFile={onSelectFile}
        onRefreshFiles={vi.fn().mockResolvedValue(undefined)}
        onApplyJob={vi.fn().mockResolvedValue(undefined)}
        onVerifyProject={vi.fn().mockResolvedValue(undefined)}
        onTrustWorkspace={vi.fn().mockResolvedValue(undefined)}
        onDecideApproval={vi.fn().mockResolvedValue(undefined)}
        onClose={vi.fn()}
      />
    );

    const diffTab = screen.getByTestId("inspector-diff-tab");
    expect(within(diffTab).getByText("1")).toBeInTheDocument();

    const diffView = screen.getByTestId("diff-view");
    expect(diffView).not.toHaveTextContent("+0");
    expect(diffView).not.toHaveTextContent("(file updated)");
    expect(within(diffView).getByText("No net change (edited then restored)")).toBeInTheDocument();

    const fileBtns = within(diffView).getAllByTestId("changes-file-btn");
    expect(fileBtns.map((btn) => btn.textContent)).toEqual([
      "internal/store/changed.go",
      "internal/store/restored.go",
    ]);
    fireEvent.click(fileBtns[1]);
    expect(onSelectFile).toHaveBeenCalledWith("internal/store/restored.go");

    // When every file is unchanged, still show the muted row instead of the empty-state message.
    rerender(
      <ReviewPanel
        lang="th"
        status={null}
        job={{
          id: "task-2",
          instruction: "Edit then restore",
          mode: "execute",
          status: "ready",
          report: {
            passed: true,
            modified_files: ["internal/store/restored.go"],
            diff: "",
          },
        }}
        approvals={null}
        repoFiles={[]}
        selectedFilePath=""
        selectedFileContent=""
        onSelectFile={onSelectFile}
        onRefreshFiles={vi.fn().mockResolvedValue(undefined)}
        onApplyJob={vi.fn().mockResolvedValue(undefined)}
        onVerifyProject={vi.fn().mockResolvedValue(undefined)}
        onTrustWorkspace={vi.fn().mockResolvedValue(undefined)}
        onDecideApproval={vi.fn().mockResolvedValue(undefined)}
        onClose={vi.fn()}
      />
    );

    expect(within(screen.getByTestId("inspector-diff-tab")).queryByText("1")).not.toBeInTheDocument();
    const thDiffView = screen.getByTestId("diff-view");
    expect(thDiffView).toHaveTextContent("ไม่มีการเปลี่ยนแปลงสุทธิ (แก้แล้วคืนค่าเดิม)");
    expect(thDiffView).not.toHaveTextContent("+0");
    expect(screen.queryByText(/When the CEO & team modify files|เมื่อทีมแก้โค้ดใน worktree/)).not.toBeInTheDocument();
  });

  it("maps job statuses to agent activity buckets and falls back to idle for unknown", () => {
    const cases: Array<[string | undefined, AgentActivity]> = [
      ["queued", "working"],
      ["analyzing", "working"],
      ["planning", "working"],
      ["patching", "working"],
      ["verifying", "working"],
      ["applying", "working"],
      ["running", "working"],
      ["in_progress", "working"],
      ["ready", "awaiting"],
      ["ready_to_apply", "awaiting"],
      ["preview", "awaiting"],
      ["preview_ready", "awaiting"],
      ["failed", "error"],
      ["error", "error"],
      ["cancelled", "error"],
      ["canceled", "error"],
      ["interrupted", "error"],
      ["done", "idle"],
      ["succeeded", "idle"],
      ["applied", "idle"],
      ["completed", "idle"],
      ["", "idle"],
      [undefined, "idle"],
      ["unknown_status", "idle"],
    ];
    for (const [status, expected] of cases) {
      expect(jobStatusToActivity(status)).toBe(expected);
    }
  });

  it("derives agent activity from matching session jobs with running precedence and latest timestamp", () => {
    const makeSession = (id: string, agent?: string): SessionSummary => ({
      id,
      updated_at: "2026-12-10T10:00:00Z",
      turn_count: 1,
      last_instruction: "Task",
      agent,
    });
    const makeJob = (
      id: string,
      session_id: string,
      status: string,
      updated_at?: string,
      created_at?: string
    ): TaskJob => ({
      id,
      session_id,
      instruction: id,
      mode: "execute",
      status,
      updated_at,
      created_at,
    });

    const sessions: SessionSummary[] = [
      makeSession("s-sec", "security"),
      makeSession("s-other", "builder"),
      makeSession("s-lead"),
    ];

    expect(deriveAgentActivity("security", [], sessions)).toBe("idle");

    expect(
      deriveAgentActivity(
        "security",
        [
          makeJob("j-other", "s-other", "patching", "2026-12-10T10:05:00Z"),
          makeJob("j-orphan", "s-missing", "failed", "2026-12-10T10:06:00Z"),
        ],
        sessions
      )
    ).toBe("idle");

    expect(
      deriveAgentActivity(
        "security",
        [
          makeJob("j-old", "s-sec", "failed", "2026-12-10T10:00:00Z", "2026-12-10T09:50:00Z"),
          makeJob("j-new", "s-sec", "ready_to_apply", "2026-12-10T10:05:00Z", "2026-12-10T10:01:00Z"),
        ],
        sessions
      )
    ).toBe("awaiting");

    expect(
      deriveAgentActivity(
        "security",
        [
          makeJob("j-tie-1", "s-sec", "succeeded", "2026-12-10T10:05:00Z", "2026-12-10T10:01:00Z"),
          makeJob("j-tie-2", "s-sec", "preview_ready", "2026-12-10T10:05:00Z", "2026-12-10T10:02:00Z"),
        ],
        sessions
      )
    ).toBe("awaiting");

    expect(
      deriveAgentActivity(
        "security",
        [
          makeJob("j-fail", "s-sec", "failed", "2026-12-10T10:10:00Z"),
          makeJob("j-run", "s-sec", "patching", "2026-12-10T10:05:00Z"),
        ],
        sessions
      )
    ).toBe("working");

    expect(
      deriveAgentActivity(
        "security",
        [
          makeJob("j-ok", "s-sec", "succeeded", "2026-12-10T10:01:00Z"),
          makeJob("j-fail", "s-sec", "failed", "2026-12-10T10:05:00Z"),
        ],
        sessions
      )
    ).toBe("error");

    expect(
      deriveAgentActivity(
        "ceo",
        [makeJob("j-lead", "s-lead", "verifying", "2026-12-10T10:05:00Z")],
        sessions
      )
    ).toBe("working");
    expect(
      deriveAgentActivity(
        "security",
        [makeJob("j-lead", "s-lead", "verifying", "2026-12-10T10:05:00Z")],
        sessions
      )
    ).toBe("idle");
  });

  it("renders AgentAvatar activity states with dot and label while staying unchanged when activity is undefined", () => {
    const baseAvatar = profileToAvatarConfig({
      id: "ceo",
      name: "CEO Orchestrator",
      is_lead: true,
      avatar: "dolphin",
      expression: "pill",
      color: "#5EB2F7",
    });

    const { rerender } = render(<AgentAvatar avatar={baseAvatar} size="md" />);
    const staticAvatar = screen.getByLabelText("CEO Orchestrator (pill)");
    expect(staticAvatar).not.toHaveAttribute("data-activity");
    expect(staticAvatar).not.toHaveAttribute("title");
    expect(screen.queryByTestId("agent-activity-dot")).not.toBeInTheDocument();

    rerender(<AgentAvatar avatar={baseAvatar} size="md" activity="working" />);
    const workingAvatar = screen.getByLabelText("CEO Orchestrator (Working)");
    expect(workingAvatar).toHaveAttribute("data-activity", "working");
    expect(workingAvatar).toHaveAttribute("title", "Working");
    const workingDot = screen.getByTestId("agent-activity-dot");
    expect(workingDot).toHaveAttribute("data-activity-dot", "working");
    expect(workingDot).toHaveClass("bg-emerald-400");

    rerender(<AgentAvatar avatar={{ ...baseAvatar, shape: "cube" }} size="md" activity="error" activityLabel="มีข้อผิดพลาด" />);
    const errorAvatar = screen.getByLabelText("CEO Orchestrator (มีข้อผิดพลาด)");
    expect(errorAvatar).toHaveAttribute("data-activity", "error");
    expect(errorAvatar).toHaveAttribute("title", "มีข้อผิดพลาด");
    expect(screen.getByTestId("agent-activity-dot")).toHaveClass("bg-rose-500");

    rerender(<AgentAvatar avatar={baseAvatar} size="md" activity="idle" />);
    const idleAvatar = screen.getByLabelText("CEO Orchestrator (Idle)");
    expect(idleAvatar).toHaveAttribute("data-activity", "idle");
    expect(screen.queryByTestId("agent-activity-dot")).not.toBeInTheDocument();

    expect(EXPRESSION_OPTIONS.some((opt) => opt.id === "worried")).toBe(false);
  });

  it("wires live derived activity to header and mention roster avatars while keeping chat avatars static", () => {
    const ceo: AgentProfile = { id: "ceo", name: "CEO Orchestrator", is_lead: true, avatar: "dolphin", expression: "pill", color: "#5EB2F7" };
    const sec: AgentProfile = { id: "security", name: "Security Auditor", tier: "specialist", avatar: "cube", expression: "happy", color: "#A855F7" };
    const sessions: SessionSummary[] = [
      { id: "s-ceo", updated_at: "2026-12-10T10:00:00Z", turn_count: 1, last_instruction: "Plan", agent: "ceo" },
      { id: "s-sec", updated_at: "2026-12-10T10:00:00Z", turn_count: 1, last_instruction: "Audit", agent: "security" },
    ];
    const jobs: TaskJob[] = [
      { id: "j-ceo", session_id: "s-ceo", instruction: "Plan", mode: "execute", status: "patching", updated_at: "2026-12-10T10:02:00Z" },
      { id: "j-sec", session_id: "s-sec", instruction: "Audit", mode: "execute", status: "failed", updated_at: "2026-12-10T10:01:00Z" },
    ];

    render(
      <AgentWorkspaceView
        lang="th"
        status={null}
        activeSession={sessions[0]}
        sessions={sessions}
        turns={[{ index: 1, task_id: "j-ceo", timestamp: "2026-12-10T10:02:00Z", instruction: "Plan", success: false, applied: false, summary: "Working on it" }]}
        job={jobs[0]}
        jobs={jobs}
        events={[]}
        agents={[ceo, sec]}
        hiredAgents={[]}
        leadAgent={ceo}
        activeAgent={ceo}
        runMode="execute"
        isTeamMode={true}
        onChangeRunMode={vi.fn()}
        onToggleTeamMode={vi.fn()}
        onSelectAgent={vi.fn()}
        onSendMessage={vi.fn().mockResolvedValue(undefined)}
        onCancelJob={vi.fn().mockResolvedValue(undefined)}
        onApplyJob={vi.fn().mockResolvedValue(undefined)}
        onTrustWorkspace={vi.fn().mockResolvedValue(undefined)}
        onSaveEphemeralAgent={vi.fn().mockResolvedValue(undefined)}
        onOpenFile={vi.fn()}
        onOpenSection={vi.fn()}
        onOpenInspector={vi.fn()}
      />
    );

    expect(screen.getByLabelText("CEO Orchestrator (กำลังทำงาน)")).toHaveAttribute("data-activity", "working");

    const taskCard = screen.getByTestId("task-card");
    expect(within(taskCard).getByLabelText("CEO Orchestrator (pill)")).not.toHaveAttribute("data-activity");

    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "@" } });
    expect(screen.getByLabelText("Security Auditor (มีข้อผิดพลาด)")).toHaveAttribute("data-activity", "error");
  });

  it("uses thread.call_count for MCP label, loads older threads via fetchMcpThread, and creates a new MCP chat via API", async () => {
    const newThreadResp: MCPThread = {
      id: "mcpt_new_1",
      agent_id: "builder",
      agent_name: "Core Builder",
      title: "MCP chat",
      started_at: "2026-12-12T10:15:00Z",
      last_at: "2026-12-12T10:15:00Z",
      call_count: 0,
    };
    const postedBodies: string[] = [];
    const fetchedUrls: string[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      fetchedUrls.push(url);
      if (url === "/api/mcp" && init?.method === "POST") {
        postedBodies.push(String(init.body || ""));
        return new Response(JSON.stringify({ thread: newThreadResp }), { status: 200 });
      }
      if (url === "/api/mcp/thread?id=mcpt_old") {
        return new Response(
          JSON.stringify({
            thread: {
              id: "mcpt_old",
              agent_id: "builder",
              agent_name: "Core Builder",
              title: "Inspect old module",
              started_at: "2026-12-12T09:00:00Z",
              last_at: "2026-12-12T09:05:00Z",
              call_count: 42,
            },
            calls: [
              {
                id: "old-call-1",
                timestamp: "2026-12-12T09:00:00Z",
                agent_id: "builder",
                agent_name: "Core Builder",
                thread_id: "mcpt_old",
                tool: "read_file",
                status: "done",
                success: true,
                duration_ms: 5,
                file_path: "src/legacy.go",
                prompt_text: "Read `src/legacy.go`",
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);
    try {
      const builder: AgentProfile = { id: "builder", name: "Core Builder", tier: "specialist" };
      const ceo: AgentProfile = { id: "ceo", name: "CEO Orchestrator", is_lead: true };
      const curThread: MCPThread = {
        id: "mcpt_cur",
        agent_id: "builder",
        agent_name: "Core Builder",
        title: "Current MCP thread",
        started_at: "2026-12-12T10:00:00Z",
        last_at: "2026-12-12T10:10:00Z",
        call_count: 142,
      };
      const oldThread: MCPThread = {
        id: "mcpt_old",
        agent_id: "builder",
        agent_name: "Core Builder",
        title: "Inspect old module",
        started_at: "2026-12-12T09:00:00Z",
        last_at: "2026-12-12T09:05:00Z",
        call_count: 42,
      };

      const baseProps = {
        lang: "en" as const,
        status: null,
        activeSession: null,
        turns: [],
        job: null,
        events: [],
        agents: [ceo, builder],
        hiredAgents: [],
        leadAgent: ceo,
        activeAgent: builder,
        runMode: "execute" as const,
        isTeamMode: false,
        onChangeRunMode: vi.fn(),
        onToggleTeamMode: vi.fn(),
        onSelectAgent: vi.fn(),
        onSendMessage: vi.fn().mockResolvedValue(undefined),
        onCancelJob: vi.fn().mockResolvedValue(undefined),
        onApplyJob: vi.fn().mockResolvedValue(undefined),
        onTrustWorkspace: vi.fn().mockResolvedValue(undefined),
        onSaveEphemeralAgent: vi.fn().mockResolvedValue(undefined),
        onOpenFile: vi.fn(),
        onOpenSection: vi.fn(),
        onOpenInspector: vi.fn(),
        mcpThreads: [curThread, oldThread],
        mcpCurrentThreads: { builder: "mcpt_cur" },
        mcpCalls: [
          {
            id: "cur-2",
            timestamp: "2026-12-12T10:10:00Z",
            agent_id: "builder",
            agent_name: "Core Builder",
            thread_id: "mcpt_cur",
            tool: "read_file",
            status: "done",
            success: true,
            duration_ms: 4,
            file_path: "src/cur2.go",
          },
          {
            id: "cur-1",
            timestamp: "2026-12-12T10:00:00Z",
            agent_id: "builder",
            agent_name: "Core Builder",
            thread_id: "mcpt_cur",
            tool: "read_file",
            status: "done",
            success: true,
            duration_ms: 3,
            file_path: "src/cur1.go",
          },
        ],
      };

      const { rerender } = render(
        <AgentWorkspaceView
          {...baseProps}
          historySelection={{ kind: "mcp", id: "mcpt_cur" }}
          selectedMcpThreadId="mcpt_cur"
        />
      );

      // Label uses thread.call_count (142), not recent_calls length (2)
      expect(screen.getByTestId("mcp-chat-history-stream")).toBeInTheDocument();
      expect(screen.getByTestId("mcp-thread-count-label")).toHaveTextContent("MCP (142)");
      expect(fetchedUrls).not.toContain("/api/mcp/thread?id=mcpt_cur");

      // Selecting an older thread fetches via /api/mcp/thread?id=mcpt_old
      rerender(
        <AgentWorkspaceView
          {...baseProps}
          historySelection={{ kind: "mcp", id: "mcpt_old" }}
          selectedMcpThreadId="mcpt_old"
        />
      );
      await waitFor(() => {
        expect(fetchedUrls).toContain("/api/mcp/thread?id=mcpt_old");
        expect(screen.getByTestId("mcp-thread-count-label")).toHaveTextContent("MCP (42)");
        expect(screen.getAllByText(/src\/legacy\.go/).length).toBeGreaterThan(0);
      });

      // Clicking "New MCP chat" calls POST /api/mcp { action: "new_thread", agent_id: "builder" }
      fireEvent.click(screen.getByRole("button", { name: "New MCP chat" }));
      await waitFor(() => {
        expect(postedBodies).toHaveLength(1);
        expect(JSON.parse(postedBodies[0])).toEqual({ action: "new_thread", agent_id: "builder" });
        expect(screen.getByTestId("mcp-thread-count-label")).toHaveTextContent("MCP (0)");
        expect(screen.getByText("Waiting for Gemini to call this agent…")).toBeInTheDocument();
      });
    } finally {
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("lists MCP threads with badge in WorkspaceSidebar, filters by title, and opens selected thread in App", async () => {
    const onSelectMcpThread = vi.fn();
    const ceo: AgentProfile = { id: "ceo", name: "CEO Orchestrator", is_lead: true };
    const uiAgent: AgentProfile = { id: "ui", name: "UI Designer", tier: "specialist" };
    const sessions: SessionSummary[] = [
      {
        id: "conv-mid",
        updated_at: "2026-12-12T10:05:00Z",
        turn_count: 2,
        first_instruction: "Normal chat task",
        last_instruction: "Normal chat task",
        kind: "group",
      },
    ];
    const mcpThreads: MCPThread[] = [
      {
        id: "mcpt_old",
        agent_id: "ui",
        agent_name: "UI Designer",
        title: "Earlier MCP history",
        started_at: "2026-12-12T09:50:00Z",
        last_at: "2026-12-12T10:00:00Z",
        call_count: 3,
      },
      {
        id: "mcpt_new",
        agent_id: "ui",
        agent_name: "UI Designer",
        title: "Polish sidebar badges",
        started_at: "2026-12-12T10:08:00Z",
        last_at: "2026-12-12T10:10:00Z",
        call_count: 15,
      },
    ];

    render(
      <WorkspaceSidebar
        lang="en"
        status={null}
        projects={[]}
        leadAgent={ceo}
        sessions={sessions}
        activeSessionId=""
        onSelectSession={vi.fn()}
        onDeleteSession={vi.fn()}
        onNewChat={vi.fn()}
        onSwitchWorkspace={vi.fn().mockResolvedValue(undefined)}
        mcpThreads={mcpThreads}
        onSelectMcpThread={onSelectMcpThread}
      />
    );

    const allRows = document.querySelectorAll('[data-testid="mcp-thread-item"], [data-testid="session-item"]');
    expect(allRows).toHaveLength(3);
    expect(Array.from(allRows).map((el) => el.getAttribute("data-mcp-thread-id") || el.getAttribute("data-session-id"))).toEqual([
      "mcpt_new",
      "conv-mid",
      "mcpt_old",
    ]);

    const newRow = document.querySelector('[data-mcp-thread-id="mcpt_new"]') as HTMLElement;
    expect(newRow).toHaveAttribute("title", "UI Designer · 15 calls");
    expect(within(newRow).getByTestId("history-row-who")).toHaveTextContent(/^UI Designer$/);
    expect(within(newRow).getByTestId("mcp-row-tag")).toHaveTextContent(/^MCP$/);
    expect(within(newRow).getByTestId("mcp-avatar-badge")).toBeInTheDocument();
    expect(within(newRow).getByText("Polish sidebar badges")).toBeInTheDocument();
    expect(within(newRow).queryByText("UI Designer · 15 calls")).not.toBeInTheDocument();
    expect(within(newRow).queryByTestId("delete-session-btn")).not.toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText("Filter threads & agents..."), { target: { value: "sidebar" } });
    expect(document.querySelectorAll('[data-testid="mcp-thread-item"], [data-testid="session-item"]')).toHaveLength(1);
    expect(screen.getByText("Polish sidebar badges")).toBeInTheDocument();

    fireEvent.click(newRow);
    expect(onSelectMcpThread).toHaveBeenCalledWith(mcpThreads[1]);
    cleanup();

    // End-to-end App wiring: clicking an older MCP thread in sidebar opens that agent's view and fetches its calls
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/status")) {
        return new Response(JSON.stringify({ version: "0.1.0", daemon_running: true, workspace: "D:/Mycelium", trusted: true }), { status: 200 });
      }
      if (url.endsWith("/api/models")) {
        return new Response(JSON.stringify({ architect: "gpt-6", reflex: "gpt-6", providers: [] }), { status: 200 });
      }
      if (url.endsWith("/api/agents")) {
        return new Response(
          JSON.stringify({
            agents: [
              { id: "ceo", name: "CEO Orchestrator", is_lead: true },
              { id: "builder", name: "Core Builder", tier: "specialist" },
            ],
            lead_agent_id: "ceo",
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/sessions")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith("/api/approvals")) {
        return new Response(JSON.stringify({ pending: [], always_allowed: [] }), { status: 200 });
      }
      if (url.endsWith("/api/files")) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (url.endsWith("/v1/tasks")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith("/api/mcp")) {
        return new Response(
          JSON.stringify({
            running: false,
            port: 0,
            configured_port: 18790,
            cloudflared_installed: false,
            require_auth: true,
            token: "tok",
            auto_start: false,
            agents: [],
            tools: [],
            recent_calls: [],
            current_threads: { builder: "mcpt_cur_builder" },
            threads: [
              {
                id: "mcpt_cur_builder",
                agent_id: "builder",
                agent_name: "Core Builder",
                title: "Current builder chat",
                started_at: "2026-12-12T10:20:00Z",
                last_at: "2026-12-12T10:20:00Z",
                call_count: 1,
              },
              {
                id: "mcpt_old_builder",
                agent_id: "builder",
                agent_name: "Core Builder",
                title: "Fix legacy parser",
                started_at: "2026-12-12T09:00:00Z",
                last_at: "2026-12-12T09:30:00Z",
                call_count: 25,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url === "/api/mcp/thread?id=mcpt_old_builder") {
        return new Response(
          JSON.stringify({
            thread: {
              id: "mcpt_old_builder",
              agent_id: "builder",
              agent_name: "Core Builder",
              title: "Fix legacy parser",
              started_at: "2026-12-12T09:00:00Z",
              last_at: "2026-12-12T09:30:00Z",
              call_count: 25,
            },
            calls: [
              {
                id: "c-old-builder-1",
                timestamp: "2026-12-12T09:30:00Z",
                agent_id: "builder",
                agent_name: "Core Builder",
                thread_id: "mcpt_old_builder",
                tool: "read_file",
                status: "done",
                success: true,
                duration_ms: 8,
                file_path: "internal/parser.go",
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<App />);
      await waitFor(() => {
        expect(document.querySelector('[data-mcp-thread-id="mcpt_old_builder"]')).toBeInTheDocument();
      });
      const targetRow = document.querySelector('[data-mcp-thread-id="mcpt_old_builder"]') as HTMLElement;
      expect(within(targetRow).getByTestId("history-row-who")).toHaveTextContent(/^Core Builder$/);
      expect(within(targetRow).getByTestId("mcp-row-tag")).toHaveTextContent(/^MCP$/);
      expect(within(targetRow).getByTestId("mcp-avatar-badge")).toBeInTheDocument();
      expect(within(targetRow).getByText("Fix legacy parser")).toBeInTheDocument();

      fireEvent.click(targetRow);
      await waitFor(() => {
        expect(screen.getByTestId("mcp-chat-history-stream")).toBeInTheDocument();
        expect(screen.getByTestId("mcp-thread-count-label")).toHaveTextContent("MCP (25)");
        expect(screen.getAllByText(/internal\/parser\.go/).length).toBeGreaterThan(0);
      });
    } finally {
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("declutters WorkspaceSidebar v3 navigation without team list or workspace nav button, keeping Agents/MCP/Traffic/Settings on nav-rail", () => {
    const onSelectSection = vi.fn();
    const ceo: AgentProfile = { id: "ceo", name: "CEO Orchestrator", is_lead: true };

    try {
      const { rerender } = render(
        <div className="flex">
          <NavRail
            lang="th"
            section="workspace"
            status={null}
            mcpRunning={true}
            onSelectSection={onSelectSection}
            onNewChat={vi.fn()}
            onOpenSettings={vi.fn()}
          />
          <WorkspaceSidebar
            lang="th"
            status={null}
            projects={[]}
            leadAgent={ceo}
            sessions={[]}
            activeSessionId=""
            onSelectSession={vi.fn()}
            onDeleteSession={vi.fn()}
            onNewChat={vi.fn()}
            onSwitchWorkspace={vi.fn().mockResolvedValue(undefined)}
          />
        </div>
      );

      const navRail = screen.getByTestId("nav-rail");
      const sidebar = screen.getByTestId("workspace-sidebar");
      expect(within(sidebar).queryByTestId("sidebar-workspace-nav-btn")).not.toBeInTheDocument();
      expect(within(sidebar).queryByTestId("sidebar-team-section")).not.toBeInTheDocument();
      expect(within(sidebar).queryByTestId("sidebar-team-list")).not.toBeInTheDocument();
      expect(within(sidebar).queryByTestId("sidebar-agent-row")).not.toBeInTheDocument();
      expect(within(sidebar).queryByTestId("sidebar-new-agent-btn")).not.toBeInTheDocument();
      expect(within(sidebar).queryByText("หน้าแชทผู้ช่วย")).not.toBeInTheDocument();
      expect(within(sidebar).queryByText("ทีม Agent")).not.toBeInTheDocument();
      expect(within(sidebar).queryByText("โหมดทีม")).not.toBeInTheDocument();
      expect(within(sidebar).queryByText("ห้องทำงานทีม 3D")).not.toBeInTheDocument();
      expect(within(sidebar).queryByText("แผนภาพงาน")).not.toBeInTheDocument();
      expect(within(sidebar).queryByText("Team Room 3D")).not.toBeInTheDocument();
      expect(within(sidebar).queryByText("Workflow")).not.toBeInTheDocument();

      expect(within(sidebar).getByTestId("new-conversation-btn")).toBeInTheDocument();
      const agentsBtn = within(navRail).getByTestId("sidebar-manage-agents-btn");
      expect(agentsBtn).toHaveTextContent("จัดการ Agent");
      fireEvent.click(agentsBtn);
      expect(onSelectSection).toHaveBeenCalledWith("agents");

      const footer = within(navRail).getByTestId("sidebar-footer");
      expect(within(footer).queryByTestId("sidebar-mcp-nav-btn")).not.toBeInTheDocument();
      expect(within(footer).queryByTestId("sidebar-traffic-nav-btn")).not.toBeInTheDocument();

      const mcpBtn = within(navRail).getByTestId("sidebar-mcp-nav-btn");
      expect(mcpBtn).toHaveAttribute("title", "ตั้งค่า Gemini MCP");
      expect(mcpBtn).toHaveAttribute("aria-label", "ตั้งค่า Gemini MCP");
      expect(within(mcpBtn).getByText("MCP")).toBeInTheDocument();
      expect(within(mcpBtn).getByTestId("sidebar-mcp-status-dot")).toHaveClass("bg-emerald-400");
      fireEvent.click(mcpBtn);
      expect(onSelectSection).toHaveBeenCalledWith("mcp");

      const trafficBtn = within(navRail).getByTestId("sidebar-traffic-nav-btn");
      expect(trafficBtn).toHaveAttribute("title", "ทราฟฟิก & Token");
      expect(trafficBtn).toHaveAttribute("aria-label", "ทราฟฟิก & Token");
      expect(within(trafficBtn).getByText("ทราฟฟิก")).toBeInTheDocument();
      fireEvent.click(trafficBtn);
      expect(onSelectSection).toHaveBeenCalledWith("traffic");
      expect(within(footer).getByText("ตั้งค่า")).toBeInTheDocument();

      rerender(
        <div className="flex">
          <NavRail
            lang="en"
            section="mcp"
            status={null}
            mcpRunning={false}
            onSelectSection={onSelectSection}
            onNewChat={vi.fn()}
            onOpenSettings={vi.fn()}
          />
          <WorkspaceSidebar
            lang="en"
            status={null}
            projects={[]}
            leadAgent={ceo}
            sessions={[]}
            activeSessionId=""
            onSelectSession={vi.fn()}
            onDeleteSession={vi.fn()}
            onNewChat={vi.fn()}
            onSwitchWorkspace={vi.fn().mockResolvedValue(undefined)}
          />
        </div>
      );

      expect(within(navRail).getByTestId("sidebar-manage-agents-btn")).toHaveTextContent("Agents");
      const enMcpBtn = within(navRail).getByTestId("sidebar-mcp-nav-btn");
      expect(enMcpBtn).toHaveAttribute("title", "Gemini MCP settings");
      expect(enMcpBtn).toHaveAttribute("aria-label", "Gemini MCP settings");
      expect(enMcpBtn).toHaveAttribute("aria-pressed", "true");
      expect(within(enMcpBtn).getByText("MCP")).toBeInTheDocument();
      expect(within(navRail).getByTestId("sidebar-mcp-status-dot")).toHaveClass("bg-zinc-400/50");
      const enTrafficBtn = within(navRail).getByTestId("sidebar-traffic-nav-btn");
      expect(enTrafficBtn).toHaveAttribute("title", "Traffic & Token");
      expect(enTrafficBtn).toHaveAttribute("aria-label", "Traffic & Token");
      expect(enTrafficBtn).toHaveAttribute("aria-pressed", "false");
      expect(within(enTrafficBtn).getByText("Traffic")).toBeInTheDocument();
      expect(within(within(navRail).getByTestId("sidebar-footer")).getByText("Settings")).toBeInTheDocument();
    } finally {
      cleanup();
    }
  });

  it("hides worktrees row with no active jobs, shows summary row with running/ready jobs, opens popover with show-all and new parallel task", () => {
    const onSelectJob = vi.fn();
    const onNewChat = vi.fn();
    const baseProps = {
      section: "workspace" as const,
      status: null,
      onSelectSection: vi.fn(),
      onNewChat,
      onOpenSettings: vi.fn(),
      onSelectJob,
    };

    const finishedOk: TaskJob = { id: "job-done", instruction: "Done task", mode: "execute", status: "succeeded" };
    const finishedFail: TaskJob = { id: "job-fail", instruction: "Failed task", mode: "execute", status: "failed" };
    const runningJob: TaskJob = { id: "job-run", instruction: "Running task", mode: "execute", status: "patching" };
    const readyJob: TaskJob = { id: "job-ready", instruction: "Ready task", mode: "execute", status: "ready_to_apply" };

    try {
      // 1. No jobs or only finished jobs -> nothing shown about worktrees
      render(<NavRail {...baseProps} lang="th" jobs={[]} />);
      expect(screen.queryByTestId("sidebar-worktrees-row")).not.toBeInTheDocument();
      expect(screen.queryByTestId("parallel-worktree-tasks")).not.toBeInTheDocument();
      cleanup();

      render(<NavRail {...baseProps} lang="th" jobs={[finishedOk, finishedFail]} />);
      expect(screen.queryByTestId("sidebar-worktrees-row")).not.toBeInTheDocument();
      expect(screen.queryByTestId("parallel-worktree-tasks")).not.toBeInTheDocument();
      cleanup();

      // 2. Ready-only active job -> row shows "รอ apply"
      render(<NavRail {...baseProps} lang="th" jobs={[readyJob, finishedOk]} />);
      expect(screen.getByTestId("sidebar-worktrees-row")).toHaveTextContent("งานขนาน · 1 รอ apply");
      expect(screen.queryByTestId("parallel-worktree-tasks")).not.toBeInTheDocument();
      cleanup();

      // 3. Running + ready + finished jobs -> row shows summary, clicking opens popover with active jobs & show-all
      render(
        <NavRail
          {...baseProps}
          lang="en"
          jobs={[runningJob, readyJob, finishedOk]}
        />
      );
      const rowBtn = screen.getByTestId("sidebar-worktrees-row");
      expect(rowBtn).toHaveTextContent("Parallel tasks · 1 running, 1 ready");
      expect(screen.queryByTestId("parallel-worktree-tasks")).not.toBeInTheDocument();

      fireEvent.click(rowBtn);
      const popover = screen.getByTestId("parallel-worktree-tasks");
      expect(within(popover).getAllByTestId("worktree-task-item")).toHaveLength(2);
      expect(within(popover).getByText("Running task")).toBeInTheDocument();
      expect(within(popover).getByText("Ready task")).toBeInTheDocument();
      expect(within(popover).queryByText("Done task")).not.toBeInTheDocument();

      const showAllEn = within(popover).getByTestId("worktrees-show-all");
      expect(showAllEn).toHaveTextContent("Show all (3)");
      fireEvent.click(showAllEn);
      expect(within(popover).getAllByTestId("worktree-task-item")).toHaveLength(3);
      expect(within(popover).getByText("Done task")).toBeInTheDocument();

      // Selecting a job calls onSelectJob and closes popover
      fireEvent.click(within(popover).getByText("Ready task"));
      expect(onSelectJob).toHaveBeenCalledWith(readyJob);
      expect(screen.queryByTestId("parallel-worktree-tasks")).not.toBeInTheDocument();

      // Reopen and trigger "+ New parallel task"
      fireEvent.click(rowBtn);
      fireEvent.click(within(screen.getByTestId("parallel-worktree-tasks")).getByTestId("worktrees-new-btn"));
      expect(onNewChat).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId("parallel-worktree-tasks")).not.toBeInTheDocument();

      // Escape closes popover
      fireEvent.click(rowBtn);
      expect(screen.getByTestId("parallel-worktree-tasks")).toBeInTheDocument();
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByTestId("parallel-worktree-tasks")).not.toBeInTheDocument();
      cleanup();

      // 4. Caps visible worktree items at 10 when showing all
      const manyFinished: TaskJob[] = Array.from({ length: 12 }, (_, idx) => ({
        id: `job-${idx}`,
        instruction: `Task ${idx}`,
        mode: "execute",
        status: "succeeded",
      }));
      render(
        <NavRail
          {...baseProps}
          lang="th"
          jobs={[runningJob, ...manyFinished]}
        />
      );
      const thRowBtn = screen.getByTestId("sidebar-worktrees-row");
      expect(thRowBtn).toHaveTextContent("งานขนาน · 1 กำลังทำ");
      fireEvent.click(thRowBtn);
      const thPopover = screen.getByTestId("parallel-worktree-tasks");
      expect(within(thPopover).getByText("+ งานขนานใหม่")).toBeInTheDocument();
      fireEvent.click(within(thPopover).getByTestId("worktrees-show-all"));
      expect(within(thPopover).getAllByTestId("worktree-task-item")).toHaveLength(10);
    } finally {
      cleanup();
    }
  });

  it("removes recent-projects block from sidebar body and whole project header row opens project-menu", () => {
    const ceo: AgentProfile = { id: "ceo", name: "CEO Orchestrator", is_lead: true };
    const onSwitchWorkspace = vi.fn().mockResolvedValue(undefined);
    const chooseWorkspaceSpy = vi.fn().mockResolvedValue(undefined);
    const prevGo = window.go;
    window.go = {
      main: {
        App: {
          ChooseWorkspace: chooseWorkspaceSpy,
          OpenWorkspace: vi.fn().mockResolvedValue(undefined),
          SetTheme: vi.fn().mockResolvedValue(undefined),
        },
      },
    };

    const baseProps = {
      lang: "th" as const,
      status: {
        brain1_name: "ceo",
        brain1_state: "ready",
        brain1_latency_ms: 10,
        brain2_name: "worker",
        brain2_state: "ready",
        daemon_running: true,
        daemon_pid: 1,
        skills_loaded: 0,
        workspace: "D:/Mycelium",
        stack: "go",
        trusted: true,
        sandbox_mode: "worktree",
        instructions_loaded: false,
        instructions_path: "",
        instructions_lines: 0,
        instructions_size: 0,
      },
      leadAgent: ceo,
      sessions: [],
      activeSessionId: "",
      onSelectSession: vi.fn(),
      onDeleteSession: vi.fn(),
      onNewChat: vi.fn(),
      onSwitchWorkspace,
    };

    try {
      const { rerender } = render(
        <WorkspaceSidebar
          {...baseProps}
          projects={[
            { path: "D:/Alpha", name: "Alpha", active: true, sessions: [] },
            { path: "D:/Beta", name: "Beta", active: false, running: true, sessions: [] },
          ]}
        />
      );

      const sidebar = screen.getByTestId("workspace-sidebar");
      expect(within(sidebar).queryByText("โปรเจกต์ที่เปิดล่าสุด")).not.toBeInTheDocument();
      expect(within(sidebar).queryByText("Repositories")).not.toBeInTheDocument();
      expect(within(sidebar).queryByTestId("project-menu")).not.toBeInTheDocument();
      expect(within(sidebar).queryByText("Beta")).not.toBeInTheDocument();

      const projectTrigger = within(sidebar).getByTestId("project-menu-trigger");
      expect(projectTrigger).toHaveTextContent("Mycelium");
      fireEvent.click(projectTrigger);
      const menu = within(sidebar).getByTestId("project-menu");
      expect(within(menu).getByText("Alpha").closest("button")).toHaveAttribute("data-active", "true");
      expect(within(menu).getByText("Beta")).toBeInTheDocument();
      expect(within(menu).getByText("เปิดโฟลเดอร์… (Ctrl+O)")).toBeInTheDocument();

      // Escape closes the menu
      fireEvent.keyDown(document, { key: "Escape" });
      expect(within(sidebar).queryByTestId("project-menu")).not.toBeInTheDocument();

      // Outside click closes the menu
      fireEvent.click(projectTrigger);
      expect(within(sidebar).getByTestId("project-menu")).toBeInTheDocument();
      fireEvent.mouseDown(document.body);
      expect(within(sidebar).queryByTestId("project-menu")).not.toBeInTheDocument();

      // Clicking a project switches workspace and closes the menu
      fireEvent.click(projectTrigger);
      fireEvent.click(within(within(sidebar).getByTestId("project-menu")).getByText("Beta"));
      expect(onSwitchWorkspace).toHaveBeenCalledWith("D:/Beta");
      expect(within(sidebar).queryByTestId("project-menu")).not.toBeInTheDocument();

      // Clicking "Open folder… (Ctrl+O)" triggers chooseWorkspace
      fireEvent.click(projectTrigger);
      fireEvent.click(within(within(sidebar).getByTestId("project-menu")).getByText("เปิดโฟลเดอร์… (Ctrl+O)"));
      expect(chooseWorkspaceSpy).toHaveBeenCalledTimes(1);
      expect(within(sidebar).queryByTestId("project-menu")).not.toBeInTheDocument();

      // Empty projects calls chooseWorkspace directly without opening a menu
      rerender(<WorkspaceSidebar {...baseProps} lang="en" projects={[]} />);
      fireEvent.click(within(sidebar).getByTestId("project-menu-trigger"));
      expect(within(sidebar).queryByTestId("project-menu")).not.toBeInTheDocument();
      expect(chooseWorkspaceSpy).toHaveBeenCalledTimes(2);
    } finally {
      window.go = prevGo;
      cleanup();
    }
  });

  it("opens new-agent and agents from header agent picker, MCP/Traffic from sidebar, switches agent in App, and returns to workspace via history/new chat", async () => {
    const onOpenSection = vi.fn();
    const ceo: AgentProfile = { id: "ceo", name: "CEO Orchestrator", is_lead: true };

    try {
      render(
        <AgentWorkspaceView
          lang="th"
          status={null}
          activeSession={null}
          turns={[]}
          job={null}
          events={[]}
          agents={[ceo]}
          hiredAgents={[]}
          leadAgent={ceo}
          activeAgent={ceo}
          runMode="execute"
          isTeamMode={true}
          onChangeRunMode={vi.fn()}
          onToggleTeamMode={vi.fn()}
          onSelectAgent={vi.fn()}
          onSendMessage={vi.fn().mockResolvedValue(undefined)}
          onCancelJob={vi.fn().mockResolvedValue(undefined)}
          onApplyJob={vi.fn().mockResolvedValue(undefined)}
          onTrustWorkspace={vi.fn().mockResolvedValue(undefined)}
          onSaveEphemeralAgent={vi.fn().mockResolvedValue(undefined)}
          onOpenFile={vi.fn()}
          onOpenSection={onOpenSection}
          onOpenInspector={vi.fn()}
        />
      );

      fireEvent.click(screen.getByTestId("workspace-more-menu"));
      fireEvent.click(within(screen.getByTestId("workspace-more-popover")).getByRole("menuitem", { name: "3D Pod" }));
      expect(onOpenSection).toHaveBeenCalledWith("visual");
      fireEvent.click(screen.getByTestId("workspace-more-menu"));
      fireEvent.click(within(screen.getByTestId("workspace-more-popover")).getByRole("menuitem", { name: "กราฟ" }));
      expect(onOpenSection).toHaveBeenCalledWith("graph");
    } finally {
      cleanup();
    }

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/status")) {
        return new Response(JSON.stringify({ version: "0.1.0", daemon_running: true, workspace: "D:/Mycelium", trusted: true }), { status: 200 });
      }
      if (url.endsWith("/api/models")) {
        return new Response(JSON.stringify({ architect: "gpt-6", reflex: "gpt-6", providers: [] }), { status: 200 });
      }
      if (url.endsWith("/api/agents")) {
        return new Response(
          JSON.stringify({
            agents: [
              { id: "ceo", name: "CEO Orchestrator", is_lead: true },
              { id: "ui", name: "UI Designer", tier: "specialist", role: "Frontend" },
            ],
            lead_agent_id: "ceo",
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/sessions") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "conv-new" }), { status: 200 });
      }
      if (url.endsWith("/api/sessions")) {
        return new Response(
          JSON.stringify([
            { id: "conv-1", updated_at: "2026-12-12T10:00:00Z", turn_count: 1, first_instruction: "Existing thread", last_instruction: "Existing thread", kind: "group" },
          ]),
          { status: 200 }
        );
      }
      if (url.startsWith("/api/sessions/conv-1") || url.startsWith("/api/sessions/conv-new")) {
        return new Response(JSON.stringify({ id: "conv-1", turns: [] }), { status: 200 });
      }
      if (url.endsWith("/api/approvals")) {
        return new Response(JSON.stringify({ pending: [], always_allowed: [] }), { status: 200 });
      }
      if (url.endsWith("/api/files")) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (url.endsWith("/v1/tasks")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith("/api/mcp")) {
        return new Response(
          JSON.stringify({
            running: false,
            port: 0,
            configured_port: 18790,
            cloudflared_installed: false,
            require_auth: true,
            token: "tok",
            auto_start: false,
            agents: [],
            tools: [],
            recent_calls: [],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<App />);
      await waitFor(() => {
        expect(screen.getByTestId("workspace-sidebar")).toBeInTheDocument();
        expect(screen.getByTestId("workspace-agent-picker")).toBeInTheDocument();
      });

      const navRail = screen.getByTestId("nav-rail");
      const sidebar = screen.getByTestId("workspace-sidebar");
      expect(within(sidebar).queryByTestId("sidebar-workspace-nav-btn")).not.toBeInTheDocument();
      expect(within(sidebar).queryByTestId("sidebar-team-section")).not.toBeInTheDocument();
      expect(within(sidebar).queryByTestId("sidebar-team-list")).not.toBeInTheDocument();
      expect(within(sidebar).queryByTestId("sidebar-new-agent-btn")).not.toBeInTheDocument();
      expect(within(sidebar).queryByText(/ห้องทำงานทีม 3D|Team Room 3D/)).not.toBeInTheDocument();
      expect(within(sidebar).queryByText(/แผนภาพงาน|Workflow/)).not.toBeInTheDocument();

      // Switch active agent from header agent picker
      fireEvent.click(screen.getByTestId("workspace-agent-picker"));
      const pickerMenu = screen.getByTestId("workspace-agent-picker-menu");
      const options = within(pickerMenu).getAllByRole("option");
      expect(options[0]).toHaveAttribute("data-agent-id", "ceo");
      expect(options[1]).toHaveAttribute("data-agent-id", "ui");
      fireEvent.click(options[1]);
      expect(screen.getByTestId("workspace-agent-picker")).toHaveTextContent("UI Designer");

      // Open new-agent from header agent picker
      fireEvent.click(screen.getByTestId("workspace-agent-picker"));
      fireEvent.click(within(screen.getByTestId("workspace-agent-picker-menu")).getByTestId("workspace-agent-picker-new"));
      await waitFor(() => {
        expect(screen.getByText(/สร้าง Agent ใหม่ในทีม|New Agent Studio/)).toBeInTheDocument();
      });

      fireEvent.click(within(navRail).getByTestId("sidebar-mcp-nav-btn"));
      await waitFor(() => {
        expect(screen.getByTestId("mcp-server-view")).toBeInTheDocument();
      });

      fireEvent.click(within(navRail).getByTestId("sidebar-traffic-nav-btn"));
      await waitFor(() => {
        expect(screen.getByTestId("traffic-kpi-grid")).toBeInTheDocument();
      });

      // Return to workspace via NavRail chats button first (WorkspaceSidebar is hidden on full-screen views)
      fireEvent.click(within(navRail).getByTestId("nav-rail-chats-btn"));
      await waitFor(() => {
        expect(screen.getByTestId("composer-input")).toBeInTheDocument();
        expect(screen.getByTestId("workspace-sidebar")).toBeInTheDocument();
      });

      // Trigger New chat button from the live sidebar
      const returnedSidebar = screen.getByTestId("workspace-sidebar");
      fireEvent.click(within(returnedSidebar).getByTestId("new-conversation-btn"));
      await waitFor(() => {
        expect(screen.getByTestId("composer-input")).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId("workspace-more-menu"));
      fireEvent.click(within(screen.getByTestId("workspace-more-popover")).getByRole("menuitem", { name: /กราฟ|Graph/ }));
      await waitFor(() => {
        expect(screen.getByText(/แผนภาพขั้นตอนงานจริง|Live Execution Graph/)).toBeInTheDocument();
      });

      // Return to workspace by clicking a history row (both conv-new and conv-1 remain in sidebar)
      const activeSidebar = screen.getByTestId("workspace-sidebar");
      expect(activeSidebar.querySelector('[data-testid="session-item"][data-session-id="conv-new"]')).toBeInTheDocument();
      const existingSessionRow = activeSidebar.querySelector('[data-testid="session-item"][data-session-id="conv-1"]') as HTMLElement;
      expect(existingSessionRow).toBeInTheDocument();
      fireEvent.click(existingSessionRow);
      await waitFor(() => {
        expect(screen.getByTestId("composer-input")).toBeInTheDocument();
      });
    } finally {
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("loads user agent templates after built-in presets, fills form on click, saves template without creating agent, and confirms delete", async () => {
    let storeTemplates = [
      {
        id: "sec-tpl",
        name: "Sec Reviewer",
        role: "Security Lead",
        tier: "lead",
        capabilities: ["audit", "review"],
        provider: "openai-gpt",
        system_prompt: "Audit every auth path carefully.",
        avatar: "diamond",
        expression: "sparkle",
        color: "#A855F7",
      },
      {
        id: "portable-tpl",
        name: "Portable Bot",
        role: "Cross-Workspace Helper",
        tier: "specialist",
        capabilities: ["code"],
        provider: "missing-provider",
        system_prompt: "Use another workspace provider.",
        avatar: "blob",
        expression: "wink",
        color: "#3DC7B0",
      },
    ];
    const postedPayloads: Array<Record<string, any>> = [];
    const onSave = vi.fn().mockResolvedValue({ ok: true, message: "" });
    const confirmSpy = vi.spyOn(window, "confirm");

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/agent-templates" && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify({ templates: storeTemplates }), { status: 200 });
      }
      if (url === "/api/agent-templates" && init?.method === "POST") {
        const body = JSON.parse(String(init.body || "{}"));
        postedPayloads.push(body);
        if (body.action === "save") {
          const t = body.template;
          const id = t.id || t.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
          const saved = { ...t, id };
          const idx = storeTemplates.findIndex((item) => item.id === id);
          if (idx >= 0) {
            storeTemplates = storeTemplates.map((item, i) => (i === idx ? saved : item));
          } else {
            storeTemplates = [...storeTemplates, saved];
          }
          return new Response(JSON.stringify({ templates: storeTemplates, template: saved }), { status: 200 });
        }
        if (body.action === "delete") {
          storeTemplates = storeTemplates.filter((item) => item.id !== body.id);
          return new Response(JSON.stringify({ templates: storeTemplates }), { status: 200 });
        }
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);
    try {
      render(
        <NewAgentView
          lang="en"
          providers={[
            { key: "openai-gpt", type: "openai", model: "gpt-4.1" },
            { key: "fast-local", type: "local", model: "qwen" },
          ]}
          defaultProvider="fast-local"
          hasCEO={true}
          onSave={onSave}
          onBootstrapCEO={vi.fn().mockResolvedValue({ ok: true, message: "" })}
          onCancel={vi.fn()}
        />
      );

      // User templates appear after the 3 built-in presets
      const chips = await screen.findAllByTestId("user-template-chip");
      expect(chips).toHaveLength(2);
      expect(chips[0]).toHaveTextContent("Sec Reviewer");
      expect(chips[1]).toHaveTextContent("Portable Bot");

      const lastBuiltinPreset = screen.getByRole("button", { name: /Preset: Quality Auditor/i });
      expect(lastBuiltinPreset.compareDocumentPosition(chips[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

      // Clicking a user template fills form fields including avatar/expression/color
      fireEvent.click(chips[0]);
      expect(screen.getByLabelText("Agent Name")).toHaveValue("Sec Reviewer");
      expect(screen.getByLabelText("Specialty / Title")).toHaveValue("Security Lead");
      expect(screen.getByLabelText("Role Tier")).toHaveValue("lead");
      expect(screen.getByLabelText("Capabilities (comma separated)")).toHaveValue("audit, review");
      expect(screen.getByLabelText("Model / Provider")).toHaveValue("openai-gpt");
      expect(screen.getByLabelText("System Prompt & Instructions")).toHaveValue("Audit every auth path carefully.");
      expect(screen.getByLabelText("Sec Reviewer (sparkle)")).toBeInTheDocument();
      expect(screen.queryByTestId("template-provider-note")).not.toBeInTheDocument();

      // Clicking a template whose provider is unavailable leaves defaultProvider and shows note
      fireEvent.click(chips[1]);
      expect(screen.getByLabelText("Agent Name")).toHaveValue("Portable Bot");
      expect(screen.getByLabelText("Model / Provider")).toHaveValue("fast-local");
      expect(screen.getByTestId("template-provider-note")).toHaveTextContent("missing-provider");

      // Saving as template posts to /api/agent-templates without calling onSave
      fireEvent.change(screen.getByLabelText("Agent Name"), { target: { value: "Go Architect" } });
      fireEvent.change(screen.getByLabelText("Specialty / Title"), { target: { value: "Systems Designer" } });
      fireEvent.change(screen.getByLabelText("Role Tier"), { target: { value: "ceo" } });
      fireEvent.change(screen.getByLabelText("Capabilities (comma separated)"), { target: { value: "plan, review" } });
      fireEvent.change(screen.getByLabelText("Model / Provider"), { target: { value: "openai-gpt" } });
      fireEvent.change(screen.getByLabelText("System Prompt & Instructions"), { target: { value: "Keep diffs minimal." } });

      fireEvent.click(screen.getByTestId("save-as-template-btn"));
      await waitFor(() => {
        expect(postedPayloads).toHaveLength(1);
        expect(screen.getAllByTestId("user-template-chip")).toHaveLength(3);
      });
      expect(onSave).not.toHaveBeenCalled();
      expect(postedPayloads[0]).toEqual({
        action: "save",
        template: {
          name: "Go Architect",
          role: "Systems Designer",
          tier: "ceo",
          capabilities: ["plan", "review"],
          provider: "openai-gpt",
          system_prompt: "Keep diffs minimal.",
          avatar: "blob",
          expression: "wink",
          color: "#3DC7B0",
        },
      });
      expect(screen.getByTestId("template-status-msg")).toHaveTextContent('Saved template "Go Architect".');

      // Saving again with the same name upserts using its existing id
      fireEvent.change(screen.getByLabelText("Specialty / Title"), { target: { value: "Principal Architect" } });
      fireEvent.click(screen.getByTestId("save-as-template-btn"));
      await waitFor(() => {
        expect(postedPayloads).toHaveLength(2);
      });
      expect(postedPayloads[1].template.id).toBe("go-architect");
      expect(postedPayloads[1].template.role).toBe("Principal Architect");
      expect(screen.getAllByTestId("user-template-chip")).toHaveLength(3);
      expect(onSave).not.toHaveBeenCalled();

      // Cancelling delete confirmation does not post delete
      confirmSpy.mockReturnValueOnce(false);
      const deleteButtons = screen.getAllByTestId("user-template-delete");
      fireEvent.click(deleteButtons[0]);
      expect(confirmSpy).toHaveBeenCalledTimes(1);
      expect(postedPayloads).toHaveLength(2);

      // Confirming delete calls delete endpoint and removes chip without filling form
      confirmSpy.mockReturnValueOnce(true);
      fireEvent.click(screen.getAllByTestId("user-template-delete")[0]);
      await waitFor(() => {
        expect(postedPayloads).toHaveLength(3);
        expect(screen.getAllByTestId("user-template-chip")).toHaveLength(2);
      });
      expect(postedPayloads[2]).toEqual({ action: "delete", id: "sec-tpl" });
      expect(screen.getByLabelText("Agent Name")).toHaveValue("Go Architect");

      // Only "Create & Add to Team" calls onSave
      fireEvent.click(screen.getByRole("button", { name: /Create & Add to Team/i }));
      await waitFor(() => {
        expect(onSave).toHaveBeenCalledTimes(1);
      });
    } finally {
      confirmSpy.mockRestore();
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("renders AgentManagerView agents & templates tabs with edit, duplicate, set CEO, delete confirm, and template CRUD", async () => {
    let storeTemplates: AgentTemplate[] = [
      {
        id: "tpl-sec",
        name: "Security Reviewer",
        role: "AppSec Audit",
        tier: "lead",
        capabilities: ["audit", "review"],
        provider: "openai-gpt",
        system_prompt: "Check auth boundaries.",
        avatar: "diamond",
        expression: "sparkle",
        color: "#A855F7",
      },
    ];
    const templatePosts: Array<Record<string, any>> = [];
    const confirmSpy = vi.spyOn(window, "confirm");
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/agent-templates" && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify({ templates: storeTemplates }), { status: 200 });
      }
      if (url === "/api/agent-templates" && init?.method === "POST") {
        const body = JSON.parse(String(init.body || "{}"));
        templatePosts.push(body);
        if (body.action === "save") {
          const t = body.template;
          const id = t.id || "new-tpl";
          const saved = { ...t, id };
          const idx = storeTemplates.findIndex((item) => item.id === id);
          storeTemplates =
            idx >= 0
              ? storeTemplates.map((item, i) => (i === idx ? saved : item))
              : [...storeTemplates, saved];
          return new Response(JSON.stringify({ templates: storeTemplates, template: saved }), { status: 200 });
        }
        if (body.action === "delete") {
          storeTemplates = storeTemplates.filter((item) => item.id !== body.id);
          return new Response(JSON.stringify({ templates: storeTemplates }), { status: 200 });
        }
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const onNewAgent = vi.fn();
    const onEditAgent = vi.fn();
    const onDuplicateAgent = vi.fn();
    const onSetLeadAgent = vi.fn().mockResolvedValue(undefined);
    const onUseBuiltinCEO = vi.fn().mockResolvedValue(undefined);
    const onDeleteAgent = vi.fn().mockResolvedValue({ ok: true, message: "" });
    const onUseTemplate = vi.fn();

    const agents: AgentProfile[] = [
      { id: "ceo", name: "Chief Architect", role: "Lead Planner", tier: "ceo", is_lead: true, provider: "openai-gpt" },
      { id: "qa", name: "QA Specialist", role: "Test Engineer", tier: "specialist", provider: "fast-local" },
    ];

    vi.stubGlobal("fetch", fetchMock);
    try {
      const { rerender } = render(
        <AgentManagerView
          lang="en"
          agents={agents}
          leadAgentId="ceo"
          providers={[
            { key: "openai-gpt", type: "openai", model: "gpt-4.1" },
            { key: "fast-local", type: "local", model: "qwen" },
          ]}
          defaultProvider="openai-gpt"
          onNewAgent={onNewAgent}
          onEditAgent={onEditAgent}
          onDuplicateAgent={onDuplicateAgent}
          onSetLeadAgent={onSetLeadAgent}
          onUseBuiltinCEO={onUseBuiltinCEO}
          onDeleteAgent={onDeleteAgent}
          onUseTemplate={onUseTemplate}
        />
      );

      // Built-in CEO row + 2 custom rows render
      const builtinRow = screen.getByTestId("agent-manager-builtin-row");
      expect(builtinRow).toHaveTextContent("CEO Orchestrator");
      expect(within(builtinRow).queryByTestId("agent-manager-builtin-ceo-badge")).not.toBeInTheDocument();
      fireEvent.click(within(builtinRow).getByTestId("agent-manager-use-builtin-ceo"));
      await waitFor(() => {
        expect(onUseBuiltinCEO).toHaveBeenCalledTimes(1);
        expect(within(builtinRow).getByTestId("agent-manager-use-builtin-ceo")).toBeEnabled();
      });

      const rows = screen.getAllByTestId("agent-manager-row");
      expect(rows).toHaveLength(2);
      expect(rows[0]).toHaveTextContent("Chief Architect");
      expect(within(rows[0]).getByTestId("agent-manager-lead-crown")).toBeInTheDocument();
      expect(within(rows[0]).queryByTestId("agent-manager-set-ceo")).not.toBeInTheDocument();

      expect(rows[1]).toHaveTextContent("QA Specialist");
      expect(within(rows[1]).getByText("Specialist")).toBeInTheDocument();
      expect(within(rows[1]).getByText("fast-local (qwen)")).toBeInTheDocument();
      expect(within(rows[1]).queryByTestId("agent-manager-lead-crown")).not.toBeInTheDocument();

      // Edit, Duplicate, Set CEO
      fireEvent.click(within(rows[1]).getByTestId("agent-manager-edit"));
      expect(onEditAgent).toHaveBeenCalledWith(agents[1]);

      fireEvent.click(within(rows[1]).getByTestId("agent-manager-duplicate"));
      expect(onDuplicateAgent).toHaveBeenCalledWith(agents[1]);

      fireEvent.click(within(rows[1]).getByTestId("agent-manager-set-ceo"));
      await waitFor(() => {
        expect(onSetLeadAgent).toHaveBeenCalledWith("qa");
        expect(within(rows[1]).getByTestId("agent-manager-delete")).toBeEnabled();
      });

      // Top-right New agent button
      fireEvent.click(screen.getByTestId("agent-manager-new-btn"));
      expect(onNewAgent).toHaveBeenCalledTimes(1);

      // Delete: cancel confirm does nothing; accept calls onDeleteAgent
      confirmSpy.mockReturnValueOnce(false);
      fireEvent.click(within(rows[1]).getByTestId("agent-manager-delete"));
      expect(confirmSpy).toHaveBeenCalledWith('Delete "QA Specialist"? This cannot be undone.');
      expect(onDeleteAgent).not.toHaveBeenCalled();

      confirmSpy.mockReturnValueOnce(true);
      fireEvent.click(within(rows[1]).getByTestId("agent-manager-delete"));
      await waitFor(() => {
        expect(onDeleteAgent).toHaveBeenCalledWith("qa");
        expect(within(rows[1]).getByTestId("agent-manager-delete")).toBeEnabled();
      });

      // Templates tab: list, use, inline edit, new template, delete
      fireEvent.click(screen.getByTestId("agent-manager-tab-templates"));
      const tplManager = screen.getByTestId("template-manager");
      const tplRows = await within(tplManager).findAllByTestId("template-manager-row");
      expect(tplRows).toHaveLength(1);
      expect(tplRows[0]).toHaveTextContent("Security Reviewer");

      // Use template
      fireEvent.click(within(tplRows[0]).getByTestId("template-manager-use"));
      expect(onUseTemplate).toHaveBeenCalledWith(storeTemplates[0]);

      // Inline edit template
      fireEvent.click(within(tplRows[0]).getByTestId("template-manager-edit"));
      fireEvent.change(screen.getByTestId("template-editor-name"), { target: { value: "Security Lead" } });
      fireEvent.change(screen.getByTestId("template-editor-role"), { target: { value: "AppSec Lead" } });
      fireEvent.change(screen.getByTestId("template-editor-tier"), { target: { value: "ceo" } });
      fireEvent.change(screen.getByTestId("template-editor-capabilities"), { target: { value: "audit, verify" } });
      fireEvent.change(screen.getByTestId("template-editor-provider"), { target: { value: "fast-local" } });
      fireEvent.change(screen.getByTestId("template-editor-system-prompt"), { target: { value: "Verify all routes." } });
      fireEvent.click(screen.getByTestId("template-editor-save"));

      await waitFor(() => {
        expect(templatePosts).toHaveLength(1);
        expect(screen.getByTestId("template-manager")).toHaveTextContent("Security Lead");
      });
      expect(templatePosts[0]).toEqual({
        action: "save",
        template: {
          id: "tpl-sec",
          name: "Security Lead",
          role: "AppSec Lead",
          tier: "ceo",
          capabilities: ["audit", "verify"],
          provider: "fast-local",
          system_prompt: "Verify all routes.",
          avatar: "diamond",
          expression: "sparkle",
          color: "#A855F7",
        },
      });

      // New template inline editor
      fireEvent.click(screen.getByTestId("template-manager-new"));
      expect(screen.getByTestId("template-editor-name")).toHaveValue("");
      fireEvent.change(screen.getByTestId("template-editor-name"), { target: { value: "Docs Writer" } });
      fireEvent.click(screen.getByTestId("template-editor-save"));
      await waitFor(() => {
        expect(templatePosts).toHaveLength(2);
        expect(screen.getAllByTestId("template-manager-row")).toHaveLength(2);
      });

      // Delete template: cancel then confirm
      confirmSpy.mockReturnValueOnce(false);
      fireEvent.click(screen.getAllByTestId("template-manager-delete")[0]);
      expect(templatePosts).toHaveLength(2);

      confirmSpy.mockReturnValueOnce(true);
      fireEvent.click(screen.getAllByTestId("template-manager-delete")[0]);
      await waitFor(() => {
        expect(templatePosts).toHaveLength(3);
        expect(screen.getAllByTestId("template-manager-row")).toHaveLength(1);
      });
      expect(templatePosts[2]).toEqual({ action: "delete", id: "tpl-sec" });

      // Empty agents state & built-in CEO badge
      fireEvent.click(screen.getByTestId("agent-manager-tab-agents"));
      rerender(
        <AgentManagerView
          lang="en"
          agents={[]}
          leadAgentId=""
          providers={[]}
          onNewAgent={onNewAgent}
          onEditAgent={onEditAgent}
          onDuplicateAgent={onDuplicateAgent}
          onSetLeadAgent={onSetLeadAgent}
          onUseBuiltinCEO={onUseBuiltinCEO}
          onDeleteAgent={onDeleteAgent}
          onUseTemplate={onUseTemplate}
        />
      );
      expect(screen.getByTestId("agent-manager-builtin-ceo-badge")).toBeInTheDocument();
      expect(screen.getByTestId("agent-manager-empty")).toBeInTheDocument();
    } finally {
      confirmSpy.mockRestore();
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("supports initialDraft prefill without edit mode and delete-agent-btn only in NewAgentView edit mode", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    const onSave = vi.fn().mockResolvedValue({ ok: true, message: "" });
    const onDelete = vi.fn().mockResolvedValue({ ok: true, message: "" });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/agent-templates") {
        return new Response(JSON.stringify({ templates: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);
    try {
      const { rerender } = render(
        <NewAgentView
          lang="en"
          editingAgent={null}
          initialDraft={{
            name: "QA Specialist (copy)",
            role: "Regression Tester",
            tier: "specialist",
            capabilities: ["test", "audit"],
            provider: "fast-local",
            system_prompt: "Check edge cases.",
            avatar: "diamond",
            expression: "wink",
            color: "#A855F7",
          }}
          providers={[
            { key: "openai-gpt", type: "openai", model: "gpt-4.1" },
            { key: "fast-local", type: "local", model: "qwen" },
          ]}
          defaultProvider="openai-gpt"
          hasCEO={true}
          onSave={onSave}
          onDelete={onDelete}
          onBootstrapCEO={vi.fn().mockResolvedValue({ ok: true, message: "" })}
          onCancel={vi.fn()}
        />
      );

      // Prefilled as new agent (no delete button, Create button shown, id omitted on save)
      expect(screen.queryByTestId("delete-agent-btn")).not.toBeInTheDocument();
      expect(screen.getByLabelText("Agent Name")).toHaveValue("QA Specialist (copy)");
      expect(screen.getByLabelText("Specialty / Title")).toHaveValue("Regression Tester");
      expect(screen.getByLabelText("Role Tier")).toHaveValue("specialist");
      expect(screen.getByLabelText("Model / Provider")).toHaveValue("fast-local");
      expect(screen.getByLabelText("Capabilities (comma separated)")).toHaveValue("test, audit");
      expect(screen.getByLabelText("System Prompt & Instructions")).toHaveValue("Check edge cases.");

      fireEvent.click(screen.getByRole("button", { name: /Create & Add to Team/i }));
      await waitFor(() => {
        expect(onSave).toHaveBeenCalledTimes(1);
      });
      expect(onSave.mock.calls[0][0].id).toBeUndefined();
      expect(onSave.mock.calls[0][0].name).toBe("QA Specialist (copy)");

      // Edit mode shows delete-agent-btn; cancel confirm does nothing; confirm calls onDelete
      const editTarget: AgentProfile = {
        id: "qa",
        name: "QA Specialist",
        role: "Test Engineer",
        tier: "specialist",
        provider: "fast-local",
      };
      rerender(
        <NewAgentView
          lang="en"
          editingAgent={editTarget}
          initialDraft={null}
          providers={[
            { key: "openai-gpt", type: "openai", model: "gpt-4.1" },
            { key: "fast-local", type: "local", model: "qwen" },
          ]}
          defaultProvider="openai-gpt"
          hasCEO={true}
          onSave={onSave}
          onDelete={onDelete}
          onBootstrapCEO={vi.fn().mockResolvedValue({ ok: true, message: "" })}
          onCancel={vi.fn()}
        />
      );

      const deleteBtn = screen.getByTestId("delete-agent-btn");
      expect(deleteBtn).toHaveTextContent("Delete agent");

      confirmSpy.mockReturnValueOnce(false);
      fireEvent.click(deleteBtn);
      expect(confirmSpy).toHaveBeenCalledWith('Delete "QA Specialist"? This cannot be undone.');
      expect(onDelete).not.toHaveBeenCalled();

      confirmSpy.mockReturnValueOnce(true);
      fireEvent.click(deleteBtn);
      await waitFor(() => {
        expect(onDelete).toHaveBeenCalledWith("qa");
        expect(deleteBtn).toBeEnabled();
      });

      // Failure from onDelete displays inline error
      onDelete.mockResolvedValueOnce({ ok: false, message: "Cannot remove active agent" });
      confirmSpy.mockReturnValueOnce(true);
      fireEvent.click(deleteBtn);
      await waitFor(() => {
        expect(screen.getByTestId("agent-form-error")).toHaveTextContent("Cannot remove active agent");
      });
    } finally {
      confirmSpy.mockRestore();
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("opens agents section via sidebar-manage-agents-btn with no agent delete buttons in sidebar, and wires Duplicate/Delete end-to-end in App", async () => {
    const onSelectSection = vi.fn();
    const ceo: AgentProfile = { id: "ceo", name: "CEO Orchestrator", is_lead: true };

    try {
      render(
        <div className="flex">
          <NavRail
            lang="en"
            section="workspace"
            status={null}
            onSelectSection={onSelectSection}
            onNewChat={vi.fn()}
            onOpenSettings={vi.fn()}
          />
          <WorkspaceSidebar
            lang="en"
            status={null}
            projects={[]}
            leadAgent={ceo}
            sessions={[]}
            activeSessionId=""
            onSelectSession={vi.fn()}
            onDeleteSession={vi.fn()}
            onNewChat={vi.fn()}
            onSwitchWorkspace={vi.fn().mockResolvedValue(undefined)}
          />
        </div>
      );

      const navRail = screen.getByTestId("nav-rail");
      const sidebar = screen.getByTestId("workspace-sidebar");
      const manageBtn = within(navRail).getByTestId("sidebar-manage-agents-btn");
      expect(manageBtn).toHaveAttribute("title", "Manage agents");
      expect(within(sidebar).queryByTestId("agent-manager-delete")).not.toBeInTheDocument();
      expect(within(sidebar).queryByTestId("delete-agent-btn")).not.toBeInTheDocument();
      expect(within(sidebar).queryByRole("button", { name: /delete/i })).not.toBeInTheDocument();

      fireEvent.click(manageBtn);
      expect(onSelectSection).toHaveBeenCalledWith("agents");
    } finally {
      cleanup();
    }

    // End-to-end App: sidebar-manage-agents-btn -> AgentManagerView -> Duplicate -> Save -> Delete lead falls back to built-in CEO
    let currentAgents: AgentProfile[] = [
      { id: "lead-1", name: "Custom CEO", tier: "ceo", is_lead: true, provider: "fast" },
      { id: "builder", name: "Core Builder", tier: "specialist", role: "Coder", provider: "fast" },
    ];
    let currentLeadId = "lead-1";
    const postedAgents: Array<Record<string, any>> = [];
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/status")) {
        return new Response(JSON.stringify({ version: "0.1.0", daemon_running: true, workspace: "D:/Mycelium", trusted: true }), { status: 200 });
      }
      if (url.endsWith("/api/models")) {
        return new Response(
          JSON.stringify({
            lead_agent_id: currentLeadId,
            lead_provider: "fast",
            architect: "fast",
            reflex: "fast",
            approval: "ask",
            sandbox_mode: "off",
            providers: [{ key: "fast", type: "mock", model: "Fast Mock" }],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/agents") && init?.method === "POST") {
        const body = JSON.parse(String(init.body || "{}"));
        postedAgents.push(body);
        if (body.action === "save") {
          const id = body.id || "core-builder-copy";
          const saved: AgentProfile = { ...body, id };
          const idx = currentAgents.findIndex((a) => a.id === id);
          currentAgents = idx >= 0 ? currentAgents.map((a, i) => (i === idx ? saved : a)) : [...currentAgents, saved];
          return new Response(JSON.stringify({ agents: currentAgents, agent: saved, lead_agent_id: currentLeadId }), { status: 200 });
        }
        if (body.action === "delete") {
          currentAgents = currentAgents.filter((a) => a.id !== body.id);
          if (currentLeadId === body.id) {
            currentLeadId = "";
          }
          return new Response(JSON.stringify({ agents: currentAgents, lead_agent_id: currentLeadId }), { status: 200 });
        }
      }
      if (url.endsWith("/api/agents")) {
        return new Response(JSON.stringify({ agents: currentAgents, lead_agent_id: currentLeadId }), { status: 200 });
      }
      if (url.endsWith("/api/agent-templates")) {
        return new Response(JSON.stringify({ templates: [] }), { status: 200 });
      }
      if (url.endsWith("/api/sessions")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith("/api/approvals")) {
        return new Response(JSON.stringify({ pending: [], always_allowed: [] }), { status: 200 });
      }
      if (url.endsWith("/api/files")) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (url.endsWith("/v1/tasks")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<App />);
      const manageBtn = await screen.findByTestId("sidebar-manage-agents-btn");
      fireEvent.click(manageBtn);

      const manager = await screen.findByTestId("agent-manager");
      expect(within(manager).getAllByTestId("agent-manager-row")).toHaveLength(2);

      // Duplicate Core Builder -> opens NewAgentView with "(copy)" and no id
      const builderRow = within(manager).getAllByTestId("agent-manager-row")[1];
      fireEvent.click(within(builderRow).getByTestId("agent-manager-duplicate"));
      await waitFor(() => {
        expect(screen.getByLabelText(/Agent Name|ชื่อ Agent/)).toHaveValue("Core Builder (copy)");
      });
      expect(screen.queryByTestId("delete-agent-btn")).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /Create & Add to Team|สร้างและเพิ่มเข้าทีม/ }));
      await waitFor(() => {
        expect(screen.getByTestId("agent-manager")).toBeInTheDocument();
        expect(screen.getAllByTestId("agent-manager-row")).toHaveLength(3);
      });
      expect(postedAgents[0].id).toBeUndefined();

      // Edit lead-1 and delete from edit form -> falls back to built-in CEO & returns to agents manager
      const leadRow = screen.getAllByTestId("agent-manager-row")[0];
      fireEvent.click(within(leadRow).getByTestId("agent-manager-edit"));
      const delBtn = await screen.findByTestId("delete-agent-btn");
      fireEvent.click(delBtn);

      await waitFor(() => {
        expect(screen.getByTestId("agent-manager")).toBeInTheDocument();
        expect(screen.getByTestId("agent-manager-builtin-ceo-badge")).toBeInTheDocument();
        expect(screen.getAllByTestId("agent-manager-row")).toHaveLength(2);
      });
      expect(postedAgents[1]).toEqual({ action: "delete", id: "lead-1" });
    } finally {
      confirmSpy.mockRestore();
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("renders TeamActivityPanel counts, badges, status, ordering, collapsible default, and ephemeral Save, and renders nothing without team events", async () => {
    const ceo: AgentProfile = { id: "ceo", name: "CEO Orchestrator", is_lead: true, tier: "ceo" };
    const sec: AgentProfile = { id: "sec", name: "Security Auditor", tier: "specialist" };
    const hired: AgentProfile = {
      id: "sql-opt",
      name: "SQL Optimizer",
      role: "Query tuning",
      tier: "specialist",
      ephemeral: true,
      auto_hired: true,
    };
    const onSaveEphemeralAgent = vi.fn().mockResolvedValue(undefined);

    try {
      // 1. No team events -> renders nothing
      const { rerender } = render(
        <TeamActivityPanel
          lang="th"
          isRunning={true}
          events={[
            { seq: 1, stage: "analyzing", message: "Scanning files" },
            { seq: 2, stage: "orchestrator_focus", message: "Planning" },
          ]}
          agents={[ceo, sec]}
          leadAgent={ceo}
        />
      );
      expect(screen.queryByTestId("team-activity-panel")).not.toBeInTheDocument();

      // 2. Running job with full team events -> expanded by default, CEO first, teammates then hired
      const sampleEvents: TaskEvent[] = [
        {
          seq: 1,
          stage: "agent_hired",
          message: "Auto-hired ephemeral specialist @SQL Optimizer",
          data: { actor: "SQL Optimizer", agent_id: "sql-opt", hired_agent: hired },
        },
        {
          seq: 2,
          stage: "agent_consult_start",
          message: "CEO Orchestrator is consulting @Security Auditor: Check auth",
          data: { actor: "Security Auditor", agent_id: "sec" },
        },
        {
          seq: 3,
          stage: "agent_message",
          message: "Auth middleware looks safe.",
          data: { actor: "Security Auditor", agent_id: "sec" },
        },
        {
          seq: 4,
          stage: "worker_start",
          message: "[WORKER · start] SQL Optimizer (coder) — Optimize query",
          data: { actor: "SQL Optimizer", agent_id: "sql-opt" },
        },
        {
          seq: 5,
          stage: "verifying",
          message: "Verifying isolated changes",
          data: {},
        },
      ];

      rerender(
        <TeamActivityPanel
          lang="th"
          jobId="job-1"
          isRunning={true}
          events={sampleEvents}
          agents={[ceo, sec]}
          hiredAgents={[hired]}
          leadAgent={ceo}
          onSaveEphemeralAgent={onSaveEphemeralAgent}
        />
      );

      const panel = screen.getByTestId("team-activity-panel");
      expect(within(panel).getByText("ทีมทำอะไรอยู่")).toBeInTheDocument();
      expect(within(panel).getByTestId("team-activity-counts")).toHaveTextContent("จ้าง 1 · ปรึกษา 1 · ทำงานย่อย 1");
      expect(within(panel).getByTestId("team-activity-toggle")).toHaveAttribute("aria-expanded", "true");

      const rows = within(panel).getAllByTestId("team-activity-row");
      expect(rows).toHaveLength(3);
      // Order: CEO -> Security Auditor -> SQL Optimizer (hired)
      expect(rows[0]).toHaveTextContent("CEO Orchestrator");
      expect(within(rows[0]).getByTestId("team-activity-badge")).toHaveTextContent("ตรวจ");
      expect(within(rows[0]).getByTestId("team-activity-status")).toHaveAttribute("data-status", "running");

      expect(rows[1]).toHaveTextContent("Security Auditor");
      expect(within(rows[1]).getByTestId("team-activity-badge")).toHaveTextContent("ปรึกษา");
      expect(within(rows[1]).getByTestId("team-activity-status")).toHaveAttribute("data-status", "done");

      expect(rows[2]).toHaveTextContent("SQL Optimizer");
      expect(within(rows[2]).getByTestId("team-activity-badge")).toHaveTextContent("ทำงานย่อย");
      expect(within(rows[2]).getByTestId("team-activity-status")).toHaveAttribute("data-status", "running");

      // Save ephemeral agent action
      fireEvent.click(within(rows[2]).getByTestId("team-activity-save-agent"));
      await waitFor(() => {
        expect(onSaveEphemeralAgent).toHaveBeenCalledWith(expect.objectContaining({ id: "sql-opt" }));
      });

      // 3. Job finished -> auto-collapses; expanding shows done/failed statuses + English counts
      const finishedEvents: TaskEvent[] = [
        ...sampleEvents,
        {
          seq: 6,
          stage: "worker_done",
          message: "[WORKER · failed] SQL Optimizer (coder) — syntax error",
          data: { actor: "SQL Optimizer", agent_id: "sql-opt", passed: false },
        },
        {
          seq: 7,
          stage: "verified",
          message: "Verification and acceptance checks complete",
          data: { passed: true },
        },
      ];
      rerender(
        <TeamActivityPanel
          lang="en"
          jobId="job-1"
          jobStatus="ready_to_apply"
          isRunning={false}
          events={finishedEvents}
          agents={[ceo, sec]}
          hiredAgents={[hired]}
          leadAgent={ceo}
          onSaveEphemeralAgent={onSaveEphemeralAgent}
        />
      );

      expect(screen.getByText("Team activity")).toBeInTheDocument();
      expect(screen.getByTestId("team-activity-counts")).toHaveTextContent("hired 1 · consulted 1 · workers 1");
      expect(screen.getByTestId("team-activity-toggle")).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByTestId("team-activity-rows")).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId("team-activity-toggle"));
      const finishedRows = screen.getAllByTestId("team-activity-row");
      expect(within(finishedRows[0]).getByTestId("team-activity-status")).toHaveAttribute("data-status", "done");
      expect(within(finishedRows[2]).getByTestId("team-activity-status")).toHaveAttribute("data-status", "failed");
      cleanup();

      // 4. AgentWorkspaceView only shows TeamActivityPanel when team mode is on
      const wsProps = {
        lang: "en" as const,
        status: null,
        activeSession: null,
        turns: [],
        job: { id: "job-ws", instruction: "Build feature", mode: "execute", status: "patching" },
        events: sampleEvents,
        agents: [ceo, sec],
        hiredAgents: [hired],
        leadAgent: ceo,
        activeAgent: ceo,
        runMode: "execute" as const,
        isTeamMode: true,
        onChangeRunMode: vi.fn(),
        onToggleTeamMode: vi.fn(),
        onSelectAgent: vi.fn(),
        onSendMessage: vi.fn().mockResolvedValue(undefined),
        onCancelJob: vi.fn().mockResolvedValue(undefined),
        onApplyJob: vi.fn().mockResolvedValue(undefined),
        onTrustWorkspace: vi.fn().mockResolvedValue(undefined),
        onSaveEphemeralAgent,
        onOpenFile: vi.fn(),
        onOpenSection: vi.fn(),
        onOpenInspector: vi.fn(),
      };
      const ws = render(<AgentWorkspaceView {...wsProps} />);
      expect(screen.getByTestId("team-activity-panel")).toBeInTheDocument();

      ws.rerender(<AgentWorkspaceView {...wsProps} isTeamMode={false} />);
      expect(screen.queryByTestId("team-activity-panel")).not.toBeInTheDocument();
    } finally {
      cleanup();
    }
  });

  it("selecting a worktree job switches to team mode + lead + exits MCP view, opens ReviewPanel without overwriting apw_inspector_open, and scrolls/highlights task card", async () => {
    const diffText = "--- a/internal/store/autonomy.go\n+++ b/internal/store/autonomy.go\n@@ -1 +1 @@\n-oldLimit = 0\n+defaultLimit = 6\n";
    const job1 = {
      id: "task-1",
      session_id: "conv-1",
      instruction: "Fix governor limits",
      mode: "execute",
      status: "ready_to_apply",
      updated_at: "2026-12-09T00:00:30Z",
      report: {
        passed: true,
        applied: false,
        summary: "Patched autonomy limits.",
        modified_files: ["internal/store/autonomy.go"],
        diff: diffText,
      },
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/status")) {
        return new Response(JSON.stringify({ version: "0.1.0", daemon_running: true, workspace: "D:/Mycelium", trusted: true }), { status: 200 });
      }
      if (url.endsWith("/api/models")) {
        return new Response(JSON.stringify({ architect: "gpt-6", reflex: "gpt-6", providers: [] }), { status: 200 });
      }
      if (url.endsWith("/api/agents")) {
        return new Response(
          JSON.stringify({
            agents: [
              { id: "ceo", name: "CEO Orchestrator", is_lead: true },
              { id: "coder", name: "Go Coder", role: "Backend Coder" },
            ],
            lead_agent_id: "ceo",
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/sessions")) {
        return new Response(
          JSON.stringify([{ id: "conv-1", updated_at: "2026-12-09T00:00:30Z", turn_count: 1, first_instruction: "Fix governor limits", last_instruction: "Fix governor limits", kind: "group" }]),
          { status: 200 }
        );
      }
      if (url.startsWith("/api/sessions/conv-1")) {
        return new Response(
          JSON.stringify({
            id: "conv-1",
            turns: [{ index: 1, task_id: "task-1", timestamp: "2026-12-09T00:00:30Z", instruction: "Fix governor limits", success: true, applied: false, summary: "Patched autonomy limits." }],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/approvals")) {
        return new Response(JSON.stringify({ pending: [], always_allowed: [] }), { status: 200 });
      }
      if (url.endsWith("/api/files")) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (url.endsWith("/api/terminal")) {
        return new Response(JSON.stringify({ sessions: [], scripts: [] }), { status: 200 });
      }
      if (url.endsWith("/api/mcp")) {
        return new Response(
          JSON.stringify({
            running: false,
            port: 0,
            configured_port: 18790,
            tunnel_running: false,
            cloudflared_installed: false,
            require_auth: true,
            token: "",
            auto_start: false,
            agents: [],
            tools: [],
            recent_calls: [
              {
                id: "mc-1",
                timestamp: "2026-12-09T00:00:10Z",
                agent_id: "ceo",
                agent_name: "CEO Orchestrator",
                thread_id: "mcpt_wt_1",
                tool: "read_file",
                status: "done",
                success: true,
                duration_ms: 4,
              },
            ],
            threads: [
              {
                id: "mcpt_wt_1",
                agent_id: "ceo",
                agent_name: "CEO Orchestrator",
                title: "Background MCP inspection",
                started_at: "2026-12-09T00:00:10Z",
                last_at: "2026-12-09T00:00:10Z",
                call_count: 1,
              },
            ],
            current_threads: { ceo: "mcpt_wt_1" },
          }),
          { status: 200 }
        );
      }
      if (url === "/v1/tasks") {
        return new Response(JSON.stringify([job1]), { status: 200 });
      }
      if (url === "/v1/tasks/task-1") {
        return new Response(JSON.stringify(job1), { status: 200 });
      }
      if (url.startsWith("/v1/tasks/task-1/events")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const origScrollIntoView = HTMLElement.prototype.scrollIntoView;
    const scrollIntoViewSpy = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoViewSpy;
    vi.stubGlobal("fetch", fetchMock);
    localStorage.setItem("apw_inspector_open", "false");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<App />);
      await waitFor(() => {
        expect(screen.getByTestId("workspace-agent-picker")).toBeInTheDocument();
        expect(screen.getByTestId("sidebar-worktrees-row")).toBeInTheDocument();
      });
      expect(screen.queryByTestId("review-panel")).not.toBeInTheDocument();

      // Switch to non-lead agent (disables team mode), MCP-only filter, and traffic section.
      fireEvent.click(screen.getByTestId("workspace-agent-picker"));
      const coderOption = screen
        .getAllByTestId("workspace-agent-option")
        .find((el) => el.getAttribute("data-agent-id") === "coder");
      expect(coderOption).toBeTruthy();
      fireEvent.click(coderOption!);
      expect(screen.getByTestId("workspace-agent-picker")).toHaveTextContent("Go Coder");

      fireEvent.click(document.querySelector('[data-mcp-thread-id="mcpt_wt_1"]') as HTMLElement);
      expect(screen.getByTestId("mcp-chat-history-stream")).toBeInTheDocument();
      expect(screen.queryByTestId("task-card")).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId("sidebar-traffic-nav-btn"));
      expect(screen.queryByTestId("workspace-agent-picker")).not.toBeInTheDocument();

      // Click the worktree job from the sidebar popover.
      fireEvent.click(screen.getByTestId("sidebar-worktrees-row"));
      const popover = screen.getByTestId("parallel-worktree-tasks");
      const item = within(popover).getAllByTestId("worktree-task-item")[0];
      await act(async () => {
        fireEvent.click(item);
      });

      await waitFor(() => {
        expect(screen.queryByTestId("parallel-worktree-tasks")).not.toBeInTheDocument();
        expect(screen.getByTestId("review-panel")).toBeInTheDocument();
        expect(document.querySelector('[data-testid="task-card"][data-task-id="task-1"]')).toBeInTheDocument();
      });

      expect(localStorage.getItem("apw_inspector_open")).toBe("false");
      expect(screen.getByTestId("workspace-agent-picker")).toHaveTextContent("CEO Orchestrator");
      expect(screen.queryByTestId("mcp-chat-history-stream")).not.toBeInTheDocument();
      expect(screen.getByText(/Team Mode: ON|โหมดทีม: เปิด/)).toBeInTheDocument();
      expect(screen.getByTestId("diff-view")).toHaveTextContent("defaultLimit = 6");

      const taskCard = document.querySelector('[data-testid="task-card"][data-task-id="task-1"]');
      expect(taskCard).toBeInTheDocument();
      expect(taskCard).toHaveClass("ring-2");
      expect(scrollIntoViewSpy).toHaveBeenCalled();

      // Highlight clears after ~1.5s.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1600);
      });
      expect(taskCard).not.toHaveClass("ring-2");
    } finally {
      vi.useRealTimers();
      HTMLElement.prototype.scrollIntoView = origScrollIntoView;
      cleanup();
      vi.unstubAllGlobals();
      localStorage.clear();
    }
  });

  it("worktrees popover shows explanation, friendly labels with raw tooltip, relative age, discard confirm, and >7d cleanup", async () => {
    const ceo: AgentProfile = { id: "ceo", name: "CEO Orchestrator", is_lead: true };
    const now = Date.now();
    const hoursAgo = (h: number) => new Date(now - h * 60 * 60 * 1000).toISOString();
    const daysAgo = (d: number) => new Date(now - d * 24 * 60 * 60 * 1000).toISOString();

    const readyRecent: TaskJob = { id: "job-ready", instruction: "Recent ready", mode: "execute", status: "ready_to_apply", updated_at: hoursAgo(2) };
    const previewOld: TaskJob = { id: "job-preview-old", instruction: "Old preview", mode: "preview", status: "preview_ready", updated_at: daysAgo(10) };
    const runningNow: TaskJob = { id: "job-run", instruction: "Running task", mode: "execute", status: "patching", updated_at: hoursAgo(1) };
    const failedOld: TaskJob = { id: "job-fail-old", instruction: "Old failed", mode: "execute", status: "failed", updated_at: daysAgo(9) };
    const cancelledOld: TaskJob = { id: "job-cancel", instruction: "Old cancelled", mode: "execute", status: "cancelled", updated_at: daysAgo(12) };
    const succeededOld: TaskJob = { id: "job-ok", instruction: "Old done", mode: "execute", status: "succeeded", updated_at: daysAgo(15) };

    const onDiscardJob = vi.fn().mockResolvedValue({ ok: true, status: 200, message: "" });
    const baseProps = {
      lang: "th" as const,
      section: "workspace" as const,
      status: null,
      onSelectSection: vi.fn(),
      onNewChat: vi.fn(),
      onOpenSettings: vi.fn(),
      onSelectJob: vi.fn(),
      onDiscardJob,
    };

    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    try {
      const { rerender } = render(
        <NavRail
          {...baseProps}
          jobs={[readyRecent, previewOld, runningNow, failedOld, cancelledOld, succeededOld]}
        />
      );

      fireEvent.click(screen.getByTestId("sidebar-worktrees-row"));
      const popover = screen.getByTestId("parallel-worktree-tasks");
      expect(within(popover).getByText("งานขนาน")).toBeInTheDocument();
      expect(
        within(popover).getByText("งานที่ทีมแก้ในสำเนาแยก ตรวจ diff แล้วกด Apply เพื่อเอาเข้าโปรเจกต์")
      ).toBeInTheDocument();

      fireEvent.click(within(popover).getByTestId("worktrees-show-all"));
      expect(within(popover).getByTitle("ready_to_apply")).toHaveTextContent("รอ apply");
      expect(within(popover).getByTitle("preview_ready")).toHaveTextContent("พรีวิว");
      expect(within(popover).getByTitle("patching")).toHaveTextContent("กำลังทำ");
      expect(within(popover).getByTitle("failed")).toHaveTextContent("ล้มเหลว");
      expect(within(popover).getByTitle("cancelled")).toHaveTextContent("ยกเลิก");
      expect(within(popover).getByTitle("succeeded")).toHaveTextContent("สำเร็จ");
      expect(within(popover).getByText("2h")).toBeInTheDocument();
      expect(within(popover).getByText("10d")).toBeInTheDocument();

      // Only ready_to_apply, preview_ready, failed (3 jobs) expose per-row discard button.
      const discardBtns = within(popover).getAllByTestId("worktree-discard-btn");
      expect(discardBtns).toHaveLength(3);

      // Cancelling confirmation does not call onDiscardJob.
      confirmSpy.mockReturnValue(false);
      fireEvent.click(discardBtns[0]);
      expect(confirmSpy).toHaveBeenCalledTimes(1);
      expect(onDiscardJob).not.toHaveBeenCalled();

      // Confirming row discard calls onDiscardJob for that job.
      confirmSpy.mockReturnValue(true);
      await act(async () => {
        fireEvent.click(discardBtns[0]);
      });
      expect(onDiscardJob).toHaveBeenCalledTimes(1);
      expect(onDiscardJob).toHaveBeenCalledWith("job-ready");

      onDiscardJob.mockClear();
      confirmSpy.mockClear();

      // >7d cleanup button targets only discardable jobs older than 7 days (previewOld & failedOld = 2).
      const cleanupBtn = within(popover).getByTestId("worktrees-cleanup-old-btn");
      expect(cleanupBtn).toHaveTextContent("ล้างงานที่ค้างเกิน 7 วัน");
      expect(cleanupBtn).toHaveTextContent("2");

      confirmSpy.mockReturnValue(false);
      fireEvent.click(cleanupBtn);
      expect(onDiscardJob).not.toHaveBeenCalled();

      confirmSpy.mockReturnValue(true);
      await act(async () => {
        fireEvent.click(cleanupBtn);
      });
      expect(onDiscardJob).toHaveBeenCalledTimes(2);
      expect(onDiscardJob.mock.calls.map((c) => c[0])).toEqual(["job-preview-old", "job-fail-old"]);
      expect(within(popover).getByTestId("worktrees-cleanup-result")).toHaveTextContent("ทิ้งแล้ว 2 งาน");

      // Without discardable >7d jobs, cleanup-old button is hidden.
      rerender(<NavRail {...baseProps} jobs={[readyRecent, succeededOld]} />);
      expect(screen.queryByTestId("worktrees-cleanup-old-btn")).not.toBeInTheDocument();
    } finally {
      confirmSpy.mockRestore();
      cleanup();
    }
  });

  it("ReviewPanel renders secondary discard button for discardable tasks and calls POST /api/tasks/{id}/discard in App", async () => {
    const diffText = "--- a/main.go\n+++ b/main.go\n@@ -1 +1 @@\n-old\n+new\n";
    const readyJob: TaskJob = {
      id: "task-ready",
      session_id: "conv-1",
      instruction: "Update main",
      mode: "execute",
      status: "ready_to_apply",
      report: { passed: true, applied: false, modified_files: ["main.go"], diff: diffText, summary: "Ready" },
    };
    const previewJob: TaskJob = {
      id: "task-preview",
      instruction: "Preview main",
      mode: "preview",
      status: "preview_ready",
      report: { passed: true, applied: false, modified_files: ["main.go"], diff: diffText, summary: "Preview" },
    };
    const succeededJob: TaskJob = {
      ...readyJob,
      id: "task-done",
      status: "succeeded",
      report: { ...readyJob.report, applied: true },
    };

    const onDiscardUnit = vi.fn().mockResolvedValue(undefined);
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    try {
      const rpProps = {
        lang: "th" as const,
        status: null,
        approvals: { pending: [], always_allowed: [] },
        repoFiles: [],
        selectedFilePath: "",
        selectedFileContent: "",
        onSelectFile: vi.fn().mockResolvedValue(undefined),
        onRefreshFiles: vi.fn().mockResolvedValue(undefined),
        onApplyJob: vi.fn().mockResolvedValue(undefined),
        onDiscardJob: onDiscardUnit,
        onVerifyProject: vi.fn().mockResolvedValue(undefined),
        onTrustWorkspace: vi.fn().mockResolvedValue(undefined),
        onDecideApproval: vi.fn().mockResolvedValue(undefined),
        onClose: vi.fn(),
      };
      const { rerender } = render(<ReviewPanel {...rpProps} job={readyJob} />);
      expect(screen.getByTestId("review-apply-btn")).toBeInTheDocument();
      const discardBtn = screen.getByTestId("review-discard-btn");
      expect(discardBtn).toHaveTextContent("ทิ้งงานนี้");

      fireEvent.click(discardBtn);
      expect(onDiscardUnit).not.toHaveBeenCalled();

      confirmSpy.mockReturnValue(true);
      await act(async () => {
        fireEvent.click(discardBtn);
      });
      expect(onDiscardUnit).toHaveBeenCalledWith("task-ready");

      rerender(<ReviewPanel {...rpProps} job={previewJob} />);
      expect(screen.queryByTestId("review-apply-btn")).not.toBeInTheDocument();
      expect(screen.getByTestId("review-discard-btn")).toBeInTheDocument();

      rerender(<ReviewPanel {...rpProps} job={succeededJob} />);
      expect(screen.queryByTestId("review-discard-btn")).not.toBeInTheDocument();

      rerender(<ReviewPanel {...rpProps} job={{ ...previewJob, status: "cancelled" }} />);
      expect(screen.getByTestId("review-discarded-empty")).toHaveTextContent("งานนี้ถูกทิ้งแล้ว");
      expect(screen.queryByTestId("diff-view")).not.toBeInTheDocument();
      expect(screen.queryByTestId("review-discard-btn")).not.toBeInTheDocument();
      cleanup();

      // App end-to-end discard flow hits POST /api/tasks/{id}/discard, closes ReviewPanel, and clears stale task-card UI.
      let discarded = false;
      const previewCardJob: TaskJob = {
        ...readyJob,
        id: "task-preview",
        mode: "preview",
        status: "preview_ready",
        report: {
          passed: true,
          applied: false,
          modified_files: ["main.go"],
          diff: diffText,
          summary: "Preview ready: governor keeps configured limits.",
        },
      };
      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method || "GET";
        if (url.endsWith("/api/status")) {
          return new Response(JSON.stringify({ version: "0.1.0", daemon_running: true, workspace: "D:/Mycelium", trusted: true }), { status: 200 });
        }
        if (url.endsWith("/api/models")) {
          return new Response(JSON.stringify({ architect: "gpt-6", reflex: "gpt-6", providers: [] }), { status: 200 });
        }
        if (url.endsWith("/api/agents")) {
          return new Response(JSON.stringify({ agents: [{ id: "ceo", name: "CEO Orchestrator", is_lead: true }], lead_agent_id: "ceo" }), { status: 200 });
        }
        if (url.endsWith("/api/sessions")) {
          return new Response(JSON.stringify([{ id: "conv-1", updated_at: "2026-12-09T00:00:30Z", turn_count: 1, first_instruction: "Update main", last_instruction: "Update main", kind: "group" }]), { status: 200 });
        }
        if (url.startsWith("/api/sessions/conv-1")) {
          return new Response(JSON.stringify({ id: "conv-1", turns: [{ index: 1, task_id: "task-preview", timestamp: "2026-12-09T00:00:30Z", instruction: "Update main", success: true, applied: false, summary: "Preview ready: governor keeps configured limits." }] }), { status: 200 });
        }
        if (url.endsWith("/api/approvals")) {
          return new Response(JSON.stringify({ pending: [], always_allowed: [] }), { status: 200 });
        }
        if (url.endsWith("/api/files")) {
          return new Response(JSON.stringify({ files: [] }), { status: 200 });
        }
        if (url === "/api/tasks/task-preview/discard" && method === "POST") {
          discarded = true;
          return new Response(JSON.stringify({ ...previewCardJob, status: "cancelled", cancel_requested: true }), { status: 200 });
        }
        if (url === "/v1/tasks") {
          return new Response(JSON.stringify([discarded ? { ...previewCardJob, status: "cancelled", cancel_requested: true } : previewCardJob]), { status: 200 });
        }
        if (url === "/v1/tasks/task-preview") {
          return new Response(JSON.stringify(discarded ? { ...previewCardJob, status: "cancelled", cancel_requested: true } : previewCardJob), { status: 200 });
        }
        if (url.startsWith("/v1/tasks/task-preview/events")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      });
      vi.stubGlobal("fetch", fetchMock);
      render(<App />);
      await waitFor(() => {
        expect(screen.getByTestId("sidebar-worktrees-row")).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId("sidebar-worktrees-row"));
      await act(async () => {
        fireEvent.click(screen.getByTestId("worktree-task-item"));
      });
      await waitFor(() => {
        expect(screen.getByTestId("review-discard-btn")).toBeInTheDocument();
      });
      await act(async () => {
        fireEvent.click(screen.getByTestId("review-discard-btn"));
      });
      await waitFor(() => {
        expect(screen.queryByTestId("review-panel")).not.toBeInTheDocument();
      });
      expect(
        fetchMock.mock.calls.some(
          ([u, init]) => String(u) === "/api/tasks/task-preview/discard" && (init as RequestInit | undefined)?.method === "POST"
        )
      ).toBe(true);

      const discardedCard = document.querySelector('[data-testid="task-card"][data-task-id="task-preview"]') as HTMLElement;
      expect(discardedCard).toBeInTheDocument();
      const statusBadge = within(discardedCard).getByTestId("task-status");
      expect(statusBadge).toHaveTextContent("ทิ้งแล้ว");
      expect(statusBadge).toHaveAttribute("title", "cancelled");
      expect(statusBadge).not.toHaveClass("text-emerald-600");
      expect(discardedCard).not.toHaveTextContent("Verified");
      expect(discardedCard).not.toHaveTextContent("Preview ready");
      expect(discardedCard).not.toHaveTextContent("ไฟล์ที่แก้ใน worktree");
      expect(discardedCard).not.toHaveTextContent("cancelled");
      expect(within(discardedCard).queryByTestId("review-diff-btn")).not.toBeInTheDocument();
      expect(within(discardedCard).queryByTestId("apply-task-btn")).not.toBeInTheDocument();
    } finally {
      confirmSpy.mockRestore();
      vi.unstubAllGlobals();
      cleanup();
    }
  });

  it("orders session chat turns/tasks chronologically without MCP cards, scrolls on send, and orders MCP turns chronologically in MCP view", async () => {
    const ceo: AgentProfile = { id: "ceo", name: "CEO Orchestrator", is_lead: true };
    const origScrollIntoView = HTMLElement.prototype.scrollIntoView;
    const scrollIntoViewSpy = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoViewSpy;
    const onSendMessage = vi.fn().mockResolvedValue(undefined);

    const cronSession: SessionSummary = {
      id: "sess-cron",
      updated_at: "2026-12-12T10:15:00Z",
      turn_count: 2,
      first_instruction: "Early chat question",
      last_instruction: "Middle chat question",
      kind: "group",
      agent: "",
    };

    const cronThread: MCPThread = {
      id: "mcpt_cron",
      agent_id: "ceo",
      agent_name: "CEO Orchestrator",
      title: "Chronological MCP thread",
      started_at: "2026-12-12T10:00:00Z",
      last_at: "2026-12-12T10:10:00Z",
      call_count: 2,
    };

    const mcpCalls: MCPCallLog[] = [
      {
        id: "mcp-new-call",
        timestamp: "2026-12-12T10:10:00Z",
        agent_id: "ceo",
        agent_name: "CEO Orchestrator",
        thread_id: "mcpt_cron",
        tool: "read_file",
        status: "done",
        success: true,
        duration_ms: 10,
        file_path: "src/newer_mcp.ts",
      },
      {
        id: "mcp-old-call",
        timestamp: "2026-12-12T10:00:00Z",
        agent_id: "ceo",
        agent_name: "CEO Orchestrator",
        thread_id: "mcpt_cron",
        tool: "read_file",
        status: "done",
        success: true,
        duration_ms: 8,
        file_path: "src/older_mcp.ts",
      },
    ];

    const turns = [
      {
        index: 1,
        task_id: "task-early",
        timestamp: "2026-12-12T10:02:00Z",
        instruction: "Early chat question",
        success: true,
        applied: false,
        summary: "Early chat answer",
      },
      {
        index: 2,
        task_id: "task-mid",
        timestamp: "2026-12-12T10:05:00Z",
        instruction: "Middle chat question",
        success: true,
        applied: false,
        summary: "Middle chat answer",
      },
    ];

    const newestJob: TaskJob = {
      id: "task-newest",
      instruction: "/preview fix governor limit",
      mode: "preview",
      status: "patching",
      created_at: "2026-12-12T10:15:00Z",
      updated_at: "2026-12-12T10:15:00Z",
    };

    try {
      const baseProps = {
        lang: "th" as const,
        status: null,
        turns,
        job: newestJob,
        jobs: [newestJob],
        events: [],
        agents: [ceo],
        hiredAgents: [],
        leadAgent: ceo,
        activeAgent: ceo,
        runMode: "preview" as const,
        isTeamMode: true,
        onChangeRunMode: vi.fn(),
        onToggleTeamMode: vi.fn(),
        onSelectAgent: vi.fn(),
        onSendMessage,
        onCancelJob: vi.fn().mockResolvedValue(undefined),
        onApplyJob: vi.fn().mockResolvedValue(undefined),
        onTrustWorkspace: vi.fn().mockResolvedValue(undefined),
        onSaveEphemeralAgent: vi.fn().mockResolvedValue(undefined),
        onOpenFile: vi.fn(),
        onOpenSection: vi.fn(),
        onOpenInspector: vi.fn(),
        mcpCalls,
        mcpThreads: [cronThread],
        mcpCurrentThreads: { ceo: "mcpt_cron" },
      };

      const { rerender } = render(
        <AgentWorkspaceView
          {...baseProps}
          activeSession={cronSession}
          historySelection={{ kind: "session", id: "sess-cron" }}
        />
      );

      expect(screen.queryByTestId("mcp-grouped-turn")).not.toBeInTheDocument();
      const sessionTurnNodes = screen.getAllByTestId("conversation-turn");
      expect(sessionTurnNodes).toHaveLength(3);
      expect(sessionTurnNodes[0]).toHaveTextContent("Early chat question");
      expect(sessionTurnNodes[1]).toHaveTextContent("Middle chat question");
      expect(sessionTurnNodes[2]).toHaveTextContent("/preview fix governor limit");

      scrollIntoViewSpy.mockClear();
      fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "Follow-up task" } });
      await act(async () => {
        fireEvent.click(screen.getByTestId("composer-send-btn"));
      });
      expect(onSendMessage).toHaveBeenCalledWith("Follow-up task");
      await waitFor(() => {
        expect(scrollIntoViewSpy).toHaveBeenCalled();
      });

      // Switch to MCP thread view -> renders MCP turns chronologically (oldest -> newest) without session turns
      rerender(
        <AgentWorkspaceView
          {...baseProps}
          activeSession={null}
          turns={[]}
          job={null}
          jobs={[]}
          historySelection={{ kind: "mcp", id: "mcpt_cron" }}
          selectedMcpThreadId="mcpt_cron"
        />
      );

      expect(screen.queryByTestId("conversation-turn")).not.toBeInTheDocument();
      const mcpTurnNodes = screen.getAllByTestId("mcp-grouped-turn");
      expect(mcpTurnNodes).toHaveLength(2);
      expect(mcpTurnNodes[0]).toHaveTextContent("src/older_mcp.ts");
      expect(mcpTurnNodes[1]).toHaveTextContent("src/newer_mcp.ts");
    } finally {
      HTMLElement.prototype.scrollIntoView = origScrollIntoView;
      cleanup();
    }
  });

  it("counts running, ready, and preview jobs separately in NavRail row summary", () => {
    const baseProps = {
      lang: "th" as const,
      section: "workspace" as const,
      status: null,
      onSelectSection: vi.fn(),
      onNewChat: vi.fn(),
      onOpenSettings: vi.fn(),
    };
    const previewJob: TaskJob = { id: "j-prev", instruction: "Preview", mode: "preview", status: "preview_ready" };
    const ready1: TaskJob = { id: "j-r1", instruction: "Ready 1", mode: "execute", status: "ready_to_apply" };
    const ready2: TaskJob = { id: "j-r2", instruction: "Ready 2", mode: "execute", status: "ready_to_apply" };
    const runJob: TaskJob = { id: "j-run", instruction: "Running", mode: "execute", status: "patching" };

    try {
      const { rerender } = render(<NavRail {...baseProps} jobs={[previewJob]} />);
      expect(screen.getByTestId("sidebar-worktrees-row")).toHaveTextContent("งานขนาน · 1 พรีวิว");
      expect(screen.getByTestId("sidebar-worktrees-row")).not.toHaveTextContent("รอ apply");

      rerender(<NavRail {...baseProps} jobs={[runJob, ready1, ready2, previewJob]} />);
      expect(screen.getByTestId("sidebar-worktrees-row")).toHaveTextContent("งานขนาน · 1 กำลังทำ · 2 รอ apply · 1 พรีวิว");

      rerender(<NavRail {...baseProps} lang="en" jobs={[previewJob]} />);
      expect(screen.getByTestId("sidebar-worktrees-row")).toHaveTextContent("Parallel tasks · 1 preview");
    } finally {
      cleanup();
    }
  });

  it("renders ReviewPanel only in workspace section and preserves its open state when navigating to agents/mcp and back", async () => {
    const diffText = "--- a/main.go\n+++ b/main.go\n@@ -1 +1 @@\n-old\n+new\n";
    const readyJob = {
      id: "task-sec",
      session_id: "conv-1",
      instruction: "Fix limits",
      mode: "execute",
      status: "ready_to_apply",
      report: { passed: true, applied: false, modified_files: ["main.go"], diff: diffText, summary: "Done" },
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/status")) {
        return new Response(JSON.stringify({ version: "0.1.0", daemon_running: true, workspace: "D:/Mycelium", trusted: true }), { status: 200 });
      }
      if (url.endsWith("/api/models")) {
        return new Response(JSON.stringify({ architect: "gpt-6", reflex: "gpt-6", providers: [] }), { status: 200 });
      }
      if (url.endsWith("/api/agents")) {
        return new Response(JSON.stringify({ agents: [{ id: "ceo", name: "CEO Orchestrator", is_lead: true }], lead_agent_id: "ceo" }), { status: 200 });
      }
      if (url.endsWith("/api/sessions")) {
        return new Response(JSON.stringify([{ id: "conv-1", updated_at: "2026-12-09T00:00:30Z", turn_count: 1, first_instruction: "Fix limits", last_instruction: "Fix limits", kind: "group" }]), { status: 200 });
      }
      if (url.startsWith("/api/sessions/conv-1")) {
        return new Response(JSON.stringify({ id: "conv-1", turns: [{ index: 1, task_id: "task-sec", timestamp: "2026-12-09T00:00:30Z", instruction: "Fix limits", success: true, applied: false, summary: "Done" }] }), { status: 200 });
      }
      if (url.endsWith("/api/approvals")) {
        return new Response(JSON.stringify({ pending: [], always_allowed: [] }), { status: 200 });
      }
      if (url.endsWith("/api/files")) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (url.endsWith("/api/terminal")) {
        return new Response(JSON.stringify({ sessions: [], scripts: [] }), { status: 200 });
      }
      if (url.endsWith("/api/mcp")) {
        return new Response(
          JSON.stringify({
            running: false,
            port: 0,
            configured_port: 18790,
            tunnel_running: false,
            cloudflared_installed: false,
            require_auth: true,
            token: "",
            auto_start: false,
            agents: [],
            tools: [],
            recent_calls: [],
            threads: [],
            current_threads: {},
          }),
          { status: 200 }
        );
      }
      if (url === "/v1/tasks") {
        return new Response(JSON.stringify([readyJob]), { status: 200 });
      }
      if (url === "/v1/tasks/task-sec") {
        return new Response(JSON.stringify(readyJob), { status: 200 });
      }
      if (url.startsWith("/v1/tasks/task-sec/events")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    localStorage.clear();
    try {
      render(<App />);
      await waitFor(() => {
        expect(screen.getByTestId("review-panel")).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId("sidebar-manage-agents-btn"));
      expect(screen.queryByTestId("review-panel")).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId("sidebar-mcp-nav-btn"));
      expect(screen.queryByTestId("review-panel")).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId("app-title-home-btn"));
      expect(screen.getByTestId("review-panel")).toBeInTheDocument();
      expect(screen.getByTestId("diff-view")).toHaveTextContent("main.go");
    } finally {
      vi.unstubAllGlobals();
      localStorage.clear();
      cleanup();
    }
  });

  it("replaces raw task status strings in task cards with friendly Thai labels and keeps raw status in tooltips", () => {
    const ceo: AgentProfile = { id: "ceo", name: "CEO Orchestrator", is_lead: true };
    const previewJob: TaskJob = {
      id: "task-prev",
      instruction: "Preview patch",
      mode: "preview",
      status: "preview_ready",
      report: {
        passed: false,
        modified_files: ["a.go"],
        checklist: [{ id: "c1", title: "Edit a.go", status: "done" }],
      },
    };
    const failedJob: TaskJob = {
      id: "task-fail",
      instruction: "Failing patch",
      mode: "execute",
      status: "failed",
      error: "build broken",
    };

    try {
      const { rerender } = render(
        <AgentWorkspaceView
          lang="th"
          status={{ workspace: "D:/repo" } as never}
          activeSession={null}
          turns={[{ index: 1, task_id: "task-prev", timestamp: "2026-12-12T10:00:00Z", instruction: "Preview patch", success: false, applied: false, summary: "Preview note" }]}
          job={previewJob}
          jobs={[previewJob]}
          events={[{ seq: 1, task_id: "task-prev", stage: "patching", message: "Patching" }]}
          agents={[ceo]}
          hiredAgents={[]}
          leadAgent={ceo}
          activeAgent={ceo}
          runMode="preview"
          isTeamMode={true}
          onChangeRunMode={vi.fn()}
          onToggleTeamMode={vi.fn()}
          onSelectAgent={vi.fn()}
          onSendMessage={vi.fn().mockResolvedValue(undefined)}
          onCancelJob={vi.fn().mockResolvedValue(undefined)}
          onApplyJob={vi.fn().mockResolvedValue(undefined)}
          onTrustWorkspace={vi.fn().mockResolvedValue(undefined)}
          onSaveEphemeralAgent={vi.fn().mockResolvedValue(undefined)}
          onOpenFile={vi.fn()}
          onOpenSection={vi.fn()}
          onOpenInspector={vi.fn()}
        />
      );

      const previewCard = screen.getByTestId("task-card");
      expect(previewCard).not.toHaveTextContent("preview_ready");
      expect(within(previewCard).getByTestId("task-status")).toHaveTextContent("พรีวิว");
      expect(within(previewCard).getByTestId("task-status")).toHaveAttribute("title", "preview_ready");
      expect(within(previewCard).getByTestId("task-trace-toggle")).toHaveTextContent("CEO Orchestrator · พรีวิว");
      expect(within(previewCard).getByTestId("commit-badge-card")).toHaveTextContent("พรีวิว");
      expect(within(within(previewCard).getByTestId("commit-badge-card")).getByTitle("preview_ready")).toBeInTheDocument();

      rerender(
        <AgentWorkspaceView
          lang="th"
          status={null}
          activeSession={null}
          turns={[{ index: 1, task_id: "task-fail", timestamp: "2026-12-12T10:01:00Z", instruction: "Failing patch", success: false, applied: false, summary: "" }]}
          job={failedJob}
          jobs={[failedJob]}
          events={[]}
          agents={[ceo]}
          hiredAgents={[]}
          leadAgent={ceo}
          activeAgent={ceo}
          runMode="execute"
          isTeamMode={true}
          onChangeRunMode={vi.fn()}
          onToggleTeamMode={vi.fn()}
          onSelectAgent={vi.fn()}
          onSendMessage={vi.fn().mockResolvedValue(undefined)}
          onCancelJob={vi.fn().mockResolvedValue(undefined)}
          onApplyJob={vi.fn().mockResolvedValue(undefined)}
          onTrustWorkspace={vi.fn().mockResolvedValue(undefined)}
          onSaveEphemeralAgent={vi.fn().mockResolvedValue(undefined)}
          onOpenFile={vi.fn()}
          onOpenSection={vi.fn()}
          onOpenInspector={vi.fn()}
        />
      );

      const failCard = screen.getByTestId("task-card");
      expect(failCard).not.toHaveTextContent("failed");
      expect(within(failCard).getByTestId("task-status")).toHaveTextContent("ล้มเหลว");
      expect(within(failCard).getByTestId("task-status")).toHaveAttribute("title", "failed");
    } finally {
      cleanup();
    }
  });

  it("keeps review-apply-btn visible on a ready job after opening ReviewPanel from the task card, across refreshes, and while applying with pending approval", async () => {
    const diffText = "--- a/main.go\n+++ b/main.go\n@@ -1 +1 @@\n-old\n+new\n";
    let jobVersion = 1;
    let currentStatus: "ready_to_apply" | "applying" | "succeeded" = "ready_to_apply";
    let applied = false;
    let applyInFlight = false;
    let resolveApply!: (res: Response) => void;

    const buildJob = () => ({
      id: "task-keep",
      session_id: "conv-1",
      instruction: "Patch main.go",
      mode: "execute",
      status: currentStatus,
      updated_at: `2026-12-13T10:0${jobVersion}:00Z`,
      report: {
        passed: true,
        applied,
        summary: "Ready to apply changes.",
        modified_files: ["main.go"],
        diff: diffText,
      },
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/status")) {
        return new Response(JSON.stringify({ version: "0.1.0", daemon_running: true, workspace: "D:/Mycelium", trusted: true }), { status: 200 });
      }
      if (url.endsWith("/api/models")) {
        return new Response(JSON.stringify({ architect: "gpt-6", reflex: "gpt-6", providers: [] }), { status: 200 });
      }
      if (url.endsWith("/api/agents")) {
        return new Response(JSON.stringify({ agents: [{ id: "ceo", name: "CEO Orchestrator", is_lead: true }], lead_agent_id: "ceo" }), { status: 200 });
      }
      if (url.endsWith("/api/sessions")) {
        return new Response(JSON.stringify([{ id: "conv-1", updated_at: "2026-12-13T10:00:00Z", turn_count: 1, first_instruction: "Patch main.go", last_instruction: "Patch main.go", kind: "group" }]), { status: 200 });
      }
      if (url.startsWith("/api/sessions/conv-1")) {
        return new Response(
          JSON.stringify({
            id: "conv-1",
            turns: [{ index: 1, task_id: "task-keep", timestamp: "2026-12-13T10:00:00Z", instruction: "Patch main.go", success: true, applied, summary: "Ready to apply changes." }],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/approvals")) {
        return new Response(
          JSON.stringify({
            pending: applyInFlight
              ? [{ id: "appr-keep", task_id: "task-keep", tool_name: "Apply", command: "apply task task-keep", description: "Apply main.go", status: "pending", created_at: "2026-12-13T10:02:00Z" }]
              : [],
            always_allowed: [],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/approvals/appr-keep/decide")) {
        applyInFlight = false;
        applied = true;
        currentStatus = "succeeded";
        jobVersion += 1;
        resolveApply(new Response(JSON.stringify(buildJob()), { status: 200 }));
        return new Response(JSON.stringify({ id: "appr-keep", status: "approved_once" }), { status: 200 });
      }
      if (url.endsWith("/api/tasks/task-keep/apply")) {
        applyInFlight = true;
        currentStatus = "applying";
        jobVersion += 1;
        return new Promise<Response>((resolve) => {
          resolveApply = resolve;
        });
      }
      if (url.endsWith("/api/files")) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (url === "/v1/tasks" || url === "/v1/tasks/task-keep") {
        const j = buildJob();
        return new Response(JSON.stringify(url === "/v1/tasks" ? [j] : j), { status: 200 });
      }
      if (url.startsWith("/v1/tasks/task-keep/events")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);
    localStorage.setItem("apw_inspector_open", "false");
    try {
      render(<App />);
      await waitFor(() => {
        expect(screen.getByTestId("review-diff-btn")).toBeInTheDocument();
      });
      expect(screen.queryByTestId("review-panel")).not.toBeInTheDocument();

      // Open ReviewPanel from the task card.
      fireEvent.click(screen.getByTestId("review-diff-btn"));
      await waitFor(() => {
        expect(screen.getByTestId("review-panel")).toBeInTheDocument();
        expect(screen.getByTestId("review-apply-btn")).toBeEnabled();
      });

      // Trigger a job refresh while still ready_to_apply -> ReviewPanel stays open and review-apply-btn remains visible.
      jobVersion += 1;
      await act(async () => {
        fireEvent.keyDown(window, { key: "r", ctrlKey: true });
      });
      await waitFor(() => {
        expect(screen.getByTestId("review-panel")).toBeInTheDocument();
        expect(screen.getByTestId("review-apply-btn")).toBeEnabled();
      });

      // Start apply -> status becomes "applying" and pending approval polls; review-apply-btn stays visible & disabled.
      vi.useFakeTimers({ shouldAdvanceTime: true });
      await act(async () => {
        fireEvent.click(screen.getByTestId("review-apply-btn"));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(150);
      });
      expect(screen.getByTestId("review-panel")).toBeInTheDocument();
      expect(screen.getByTestId("approval-card")).toBeInTheDocument();
      expect(screen.getByTestId("review-apply-btn")).toBeDisabled();

      // Refresh while applying -> still visible and disabled until succeeded/applied.
      await act(async () => {
        fireEvent.keyDown(window, { key: "r", ctrlKey: true });
      });
      expect(screen.getByTestId("review-panel")).toBeInTheDocument();
      expect(screen.getByTestId("review-apply-btn")).toBeDisabled();

      // Approve -> settles to succeeded/applied, hiding review-apply-btn.
      await act(async () => {
        fireEvent.click(screen.getByTestId("approve-once-btn"));
      });
      await waitFor(() => {
        expect(screen.getByTestId("task-status")).toHaveTextContent("Applied");
        expect(screen.queryByTestId("review-apply-btn")).not.toBeInTheDocument();
      });
    } finally {
      vi.useRealTimers();
      localStorage.clear();
      vi.unstubAllGlobals();
      cleanup();
    }
  });

  it("keeps single sidebar selection and switches center content across MCP thread, session A, session B, and new chat", async () => {
    let sessionList: SessionSummary[] = [
      {
        id: "conv-a",
        updated_at: "2026-12-12T10:10:00Z",
        turn_count: 1,
        first_instruction: "Alpha session task",
        last_instruction: "Alpha session task",
        kind: "group",
      },
      {
        id: "conv-b",
        updated_at: "2026-12-12T10:05:00Z",
        turn_count: 1,
        first_instruction: "Beta session task",
        last_instruction: "Beta session task",
        kind: "direct",
        agent: "builder",
      },
    ];
    const taskA: TaskJob = {
      id: "task-a",
      session_id: "conv-a",
      instruction: "Alpha session task",
      mode: "preview",
      status: "preview_ready",
      report: { passed: true, summary: "Alpha unique summary" },
    };
    const taskB: TaskJob = {
      id: "task-b",
      session_id: "conv-b",
      instruction: "Beta session task",
      mode: "preview",
      status: "preview_ready",
      report: { passed: true, summary: "Beta unique summary" },
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/status")) {
        return new Response(JSON.stringify({ version: "0.1.0", daemon_running: true, workspace: "D:/Mycelium", trusted: true }), { status: 200 });
      }
      if (url.endsWith("/api/models")) {
        return new Response(JSON.stringify({ architect: "gpt-6", reflex: "gpt-6", providers: [] }), { status: 200 });
      }
      if (url.endsWith("/api/agents")) {
        return new Response(
          JSON.stringify({
            agents: [
              { id: "ceo", name: "CEO Orchestrator", is_lead: true },
              { id: "builder", name: "Core Builder", tier: "specialist", role: "Coder" },
            ],
            lead_agent_id: "ceo",
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/sessions") && init?.method === "POST") {
        const newSess: SessionSummary = {
          id: "conv-new",
          updated_at: "2026-12-12T10:20:00Z",
          turn_count: 0,
          last_instruction: "",
          kind: "group",
        };
        sessionList = [newSess, ...sessionList.filter((s) => s.id !== "conv-new")];
        return new Response(JSON.stringify({ id: "conv-new" }), { status: 200 });
      }
      if (url.endsWith("/api/sessions")) {
        return new Response(JSON.stringify(sessionList), { status: 200 });
      }
      if (url.startsWith("/api/sessions/conv-a")) {
        return new Response(
          JSON.stringify({
            id: "conv-a",
            turns: [
              {
                index: 1,
                task_id: "task-a",
                timestamp: "2026-12-12T10:10:00Z",
                instruction: "Alpha session task",
                success: true,
                applied: false,
                summary: "Alpha unique summary",
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.startsWith("/api/sessions/conv-b")) {
        return new Response(
          JSON.stringify({
            id: "conv-b",
            turns: [
              {
                index: 1,
                task_id: "task-b",
                timestamp: "2026-12-12T10:05:00Z",
                instruction: "Beta session task",
                success: true,
                applied: false,
                summary: "Beta unique summary",
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.startsWith("/api/sessions/conv-new")) {
        return new Response(JSON.stringify({ id: "conv-new", turns: [] }), { status: 200 });
      }
      if (url.endsWith("/api/approvals")) {
        return new Response(JSON.stringify({ pending: [], always_allowed: [] }), { status: 200 });
      }
      if (url.endsWith("/api/files")) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (url.endsWith("/api/terminal")) {
        return new Response(JSON.stringify({ sessions: [], scripts: [] }), { status: 200 });
      }
      if (url.endsWith("/api/mcp")) {
        return new Response(
          JSON.stringify({
            running: false,
            port: 0,
            configured_port: 18790,
            tunnel_running: false,
            cloudflared_installed: false,
            require_auth: true,
            token: "tok",
            auto_start: false,
            agents: [],
            tools: [],
            recent_calls: [
              {
                id: "mc-1",
                timestamp: "2026-12-12T10:08:00Z",
                agent_id: "builder",
                agent_name: "Core Builder",
                thread_id: "mcpt_1",
                tool: "read_file",
                status: "done",
                success: true,
                duration_ms: 5,
                file_path: "src/mcp_parser.ts",
              },
            ],
            current_threads: { builder: "mcpt_1" },
            threads: [
              {
                id: "mcpt_1",
                agent_id: "builder",
                agent_name: "Core Builder",
                title: "Inspect MCP parser",
                started_at: "2026-12-12T10:08:00Z",
                last_at: "2026-12-12T10:08:00Z",
                call_count: 1,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url === "/v1/tasks") {
        return new Response(JSON.stringify([taskA, taskB]), { status: 200 });
      }
      if (url === "/v1/tasks/task-a") {
        return new Response(JSON.stringify(taskA), { status: 200 });
      }
      if (url === "/v1/tasks/task-b") {
        return new Response(JSON.stringify(taskB), { status: 200 });
      }
      if (url.startsWith("/v1/tasks/") && url.endsWith("/events")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<App />);
      const sidebar = await screen.findByTestId("workspace-sidebar");
      const main = document.querySelector("main") as HTMLElement;

      const getActiveHistoryRows = () =>
        Array.from(
          sidebar.querySelectorAll<HTMLElement>(
            '[data-testid="session-item"][data-active="true"], [data-testid="mcp-thread-item"][data-active="true"]'
          )
        );
      const getAriaCurrentRows = () =>
        Array.from(
          sidebar.querySelectorAll<HTMLElement>(
            '[data-testid="session-item"][aria-current="true"], [data-testid="mcp-thread-item"][aria-current="true"]'
          )
        );

      await waitFor(() => {
        expect(within(main).getByText("Alpha unique summary")).toBeInTheDocument();
      });
      expect(getActiveHistoryRows()).toHaveLength(1);
      expect(getActiveHistoryRows()[0]).toHaveAttribute("data-session-id", "conv-a");
      expect(getAriaCurrentRows()).toHaveLength(1);
      expect(getAriaCurrentRows()[0]).toHaveAttribute("data-session-id", "conv-a");

      // 1. Click MCP thread -> only MCP row highlighted and MCP stream shown.
      const mcpRow = sidebar.querySelector('[data-mcp-thread-id="mcpt_1"]') as HTMLElement;
      expect(mcpRow).toBeInTheDocument();
      fireEvent.click(mcpRow);

      await waitFor(() => {
        expect(within(main).getByTestId("mcp-chat-history-stream")).toBeInTheDocument();
        expect(within(main).getByText(/src\/mcp_parser\.ts/)).toBeInTheDocument();
      });
      expect(getActiveHistoryRows()).toHaveLength(1);
      expect(getActiveHistoryRows()[0]).toHaveAttribute("data-mcp-thread-id", "mcpt_1");
      expect(getAriaCurrentRows()).toHaveLength(1);
      expect(within(main).queryByText("Alpha unique summary")).not.toBeInTheDocument();
      expect(within(main).queryByText("Beta unique summary")).not.toBeInTheDocument();
      expect(screen.getByTestId("workspace-agent-picker")).toHaveTextContent("Core Builder");

      // 2. Click session A -> only A highlighted, team/CEO restored, and A's turns visible (not replaced by MCP).
      const sessionARow = sidebar.querySelector('[data-session-id="conv-a"]') as HTMLElement;
      fireEvent.click(sessionARow);

      await waitFor(() => {
        expect(within(main).getByText("Alpha session task")).toBeInTheDocument();
        expect(within(main).getByText("Alpha unique summary")).toBeInTheDocument();
      });
      expect(getActiveHistoryRows()).toHaveLength(1);
      expect(getActiveHistoryRows()[0]).toHaveAttribute("data-session-id", "conv-a");
      expect(getAriaCurrentRows()).toHaveLength(1);
      expect(within(main).queryByTestId("mcp-chat-history-stream")).not.toBeInTheDocument();
      expect(within(main).queryByText(/src\/mcp_parser\.ts/)).not.toBeInTheDocument();
      expect(within(main).queryByText("Beta unique summary")).not.toBeInTheDocument();
      expect(screen.getByTestId("workspace-agent-picker")).toHaveTextContent("CEO Orchestrator + Agent Team");
      expect(within(main).queryByTestId("stream-filter-all")).not.toBeInTheDocument();
      expect(within(main).queryByTestId("stream-filter-mcp")).not.toBeInTheDocument();
      expect(within(main).getByText(/Team Mode: ON|โหมดทีม: เปิด/)).toBeInTheDocument();

      // 3. Click session B -> only B highlighted, single agent restored, B's text visible, A's text gone.
      const sessionBRow = sidebar.querySelector('[data-session-id="conv-b"]') as HTMLElement;
      fireEvent.click(sessionBRow);

      await waitFor(() => {
        expect(within(main).getByText("Beta session task")).toBeInTheDocument();
        expect(within(main).getByText("Beta unique summary")).toBeInTheDocument();
      });
      expect(getActiveHistoryRows()).toHaveLength(1);
      expect(getActiveHistoryRows()[0]).toHaveAttribute("data-session-id", "conv-b");
      expect(getAriaCurrentRows()).toHaveLength(1);
      expect(within(main).queryByText("Alpha session task")).not.toBeInTheDocument();
      expect(within(main).queryByText("Alpha unique summary")).not.toBeInTheDocument();
      expect(screen.getByTestId("workspace-agent-picker")).toHaveTextContent("Core Builder");

      // 4. Click MCP thread again, then + New chat -> selects only the new session in team mode.
      fireEvent.click(mcpRow);
      await waitFor(() => {
        expect(within(main).getByTestId("mcp-chat-history-stream")).toBeInTheDocument();
      });
      fireEvent.click(within(sidebar).getByTestId("new-conversation-btn"));

      await waitFor(() => {
        expect(sidebar.querySelector('[data-session-id="conv-new"]')).toBeInTheDocument();
        expect(within(main).getByTestId("workspace-empty-state")).toBeInTheDocument();
      });
      expect(getActiveHistoryRows()).toHaveLength(1);
      expect(getActiveHistoryRows()[0]).toHaveAttribute("data-session-id", "conv-new");
      expect(getAriaCurrentRows()).toHaveLength(1);
      expect(screen.getByTestId("workspace-agent-picker")).toHaveTextContent("CEO Orchestrator + Agent Team");
    } finally {
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("never auto-highlights current MCP thread in sidebar, shows mcp-live-banner on live calls, and isolates session turns from MCP stream", async () => {
    const taskA: TaskJob = {
      id: "task-ceo-a",
      session_id: "conv-ceo-a",
      instruction: "Alpha CEO task",
      mode: "preview",
      status: "preview_ready",
      report: { passed: true, summary: "Alpha CEO answer" },
    };
    const taskB: TaskJob = {
      id: "task-ceo-b",
      session_id: "conv-ceo-b",
      instruction: "Beta CEO task",
      mode: "preview",
      status: "preview_ready",
      report: { passed: true, summary: "Beta CEO answer" },
    };

    const liveMcpCall: MCPCallLog = {
      id: "mc-ceo-1",
      timestamp: "2026-12-12T10:06:00Z",
      agent_id: "ceo",
      agent_name: "CEO Orchestrator",
      thread_id: "mcpt_ceo",
      tool: "read_file",
      status: "running",
      success: true,
      duration_ms: 4,
      file_path: "src/live_mcp.ts",
    };
    const liveMcpThread: MCPThread = {
      id: "mcpt_ceo",
      agent_id: "ceo",
      agent_name: "CEO Orchestrator",
      title: "Live CEO MCP",
      started_at: "2026-12-12T10:06:00Z",
      last_at: "2026-12-12T10:06:00Z",
      call_count: 1,
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/status")) {
        return new Response(JSON.stringify({ version: "0.1.0", daemon_running: true, workspace: "D:/Mycelium", trusted: true }), { status: 200 });
      }
      if (url.endsWith("/api/models")) {
        return new Response(JSON.stringify({ architect: "gpt-6", reflex: "gpt-6", providers: [] }), { status: 200 });
      }
      if (url.endsWith("/api/agents")) {
        return new Response(JSON.stringify({ agents: [{ id: "ceo", name: "CEO Orchestrator", is_lead: true }], lead_agent_id: "ceo" }), { status: 200 });
      }
      if (url.endsWith("/api/sessions")) {
        return new Response(
          JSON.stringify([
            { id: "conv-ceo-a", updated_at: "2026-12-12T10:12:00Z", turn_count: 1, first_instruction: "Alpha CEO task", last_instruction: "Alpha CEO task", kind: "group" },
            { id: "conv-ceo-b", updated_at: "2026-12-12T10:02:00Z", turn_count: 1, first_instruction: "Beta CEO task", last_instruction: "Beta CEO task", kind: "group" },
          ]),
          { status: 200 }
        );
      }
      if (url.startsWith("/api/sessions/conv-ceo-a")) {
        return new Response(
          JSON.stringify({
            id: "conv-ceo-a",
            turns: [{ index: 1, task_id: "task-ceo-a", timestamp: "2026-12-12T10:12:00Z", instruction: "Alpha CEO task", success: true, applied: false, summary: "Alpha CEO answer" }],
          }),
          { status: 200 }
        );
      }
      if (url.startsWith("/api/sessions/conv-ceo-b")) {
        return new Response(
          JSON.stringify({
            id: "conv-ceo-b",
            turns: [{ index: 1, task_id: "task-ceo-b", timestamp: "2026-12-12T10:02:00Z", instruction: "Beta CEO task", success: true, applied: false, summary: "Beta CEO answer" }],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/approvals")) {
        return new Response(JSON.stringify({ pending: [], always_allowed: [] }), { status: 200 });
      }
      if (url.endsWith("/api/files")) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (url.endsWith("/api/terminal")) {
        return new Response(JSON.stringify({ sessions: [], scripts: [] }), { status: 200 });
      }
      if (url === "/api/mcp/thread?id=mcpt_ceo") {
        return new Response(JSON.stringify({ thread: liveMcpThread, calls: [liveMcpCall] }), { status: 200 });
      }
      if (url.endsWith("/api/mcp")) {
        return new Response(
          JSON.stringify({
            running: false,
            port: 0,
            configured_port: 18790,
            tunnel_running: false,
            cloudflared_installed: false,
            require_auth: true,
            token: "tok",
            auto_start: false,
            agents: [],
            tools: [],
            recent_calls: [liveMcpCall],
            current_threads: { ceo: "mcpt_ceo" },
            threads: [liveMcpThread],
          }),
          { status: 200 }
        );
      }
      if (url === "/v1/tasks") {
        return new Response(JSON.stringify([taskA, taskB]), { status: 200 });
      }
      if (url === "/v1/tasks/task-ceo-a") {
        return new Response(JSON.stringify(taskA), { status: 200 });
      }
      if (url === "/v1/tasks/task-ceo-b") {
        return new Response(JSON.stringify(taskB), { status: 200 });
      }
      if (url.startsWith("/v1/tasks/") && url.endsWith("/events")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<App />);
      const sidebar = await screen.findByTestId("workspace-sidebar");
      const main = document.querySelector("main") as HTMLElement;

      const getActiveHistoryRows = () =>
        Array.from(
          sidebar.querySelectorAll<HTMLElement>(
            '[data-testid="session-item"][data-active="true"], [data-testid="mcp-thread-item"][data-active="true"]'
          )
        );

      // On initial load, current_threads.ceo does NOT auto-highlight mcpt_ceo; Alpha CEO answer renders without leaking MCP turns inline, while mcp-live-banner links to the live MCP thread.
      await waitFor(() => {
        expect(within(main).getByText("Alpha CEO answer")).toBeInTheDocument();
        expect(within(main).getByTestId("mcp-live-banner")).toBeInTheDocument();
      });
      expect(within(main).queryByText(/src\/live_mcp\.ts/)).not.toBeInTheDocument();
      expect(getActiveHistoryRows()).toHaveLength(1);
      expect(getActiveHistoryRows()[0]).toHaveAttribute("data-session-id", "conv-ceo-a");

      // Open live MCP thread via mcp-live-open-btn -> only mcpt_ceo highlighted and MCP-only stream shown.
      fireEvent.click(within(main).getByTestId("mcp-live-open-btn"));
      await waitFor(() => {
        expect(within(main).getByTestId("mcp-chat-history-stream")).toBeInTheDocument();
        expect(within(main).getByText(/src\/live_mcp\.ts/)).toBeInTheDocument();
        expect(within(main).queryByText("Alpha CEO answer")).not.toBeInTheDocument();
        expect(within(main).queryByTestId("mcp-live-banner")).not.toBeInTheDocument();
      });
      expect(getActiveHistoryRows()).toHaveLength(1);
      expect(getActiveHistoryRows()[0]).toHaveAttribute("data-mcp-thread-id", "mcpt_ceo");

      // Click session A -> only A highlighted and Alpha CEO answer visible again with mcp-live-banner.
      fireEvent.click(sidebar.querySelector('[data-session-id="conv-ceo-a"]') as HTMLElement);
      await waitFor(() => {
        expect(within(main).queryByTestId("mcp-chat-history-stream")).not.toBeInTheDocument();
        expect(within(main).getByText("Alpha CEO answer")).toBeInTheDocument();
        expect(within(main).getByTestId("mcp-live-banner")).toBeInTheDocument();
      });
      expect(getActiveHistoryRows()).toHaveLength(1);
      expect(getActiveHistoryRows()[0]).toHaveAttribute("data-session-id", "conv-ceo-a");

      // Click session B -> only B highlighted, Beta CEO answer visible, Alpha CEO answer gone.
      fireEvent.click(sidebar.querySelector('[data-session-id="conv-ceo-b"]') as HTMLElement);
      await waitFor(() => {
        expect(within(main).getByText("Beta CEO answer")).toBeInTheDocument();
        expect(within(main).queryByText("Alpha CEO answer")).not.toBeInTheDocument();
      });
      expect(getActiveHistoryRows()).toHaveLength(1);
      expect(getActiveHistoryRows()[0]).toHaveAttribute("data-session-id", "conv-ceo-b");
    } finally {
      cleanup();
      vi.unstubAllGlobals();
    }
  });
});
