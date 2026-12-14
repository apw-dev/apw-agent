import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "./App";
import { SettingsView } from "./components/SettingsView";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

function mockDesktopApi(statusPayload: Record<string, unknown>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/api/status")) {
      return new Response(JSON.stringify(statusPayload), { status: 200 });
    }
    if (url.endsWith("/api/models")) {
      return new Response(JSON.stringify({ architect: "gpt-6", reflex: "gpt-6", providers: [] }), { status: 200 });
    }
    if (url.endsWith("/api/agents")) {
      return new Response(JSON.stringify({ agents: [{ id: "ceo", name: "CEO Orchestrator", is_lead: true }], lead_agent_id: "ceo" }), { status: 200 });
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
    if (url.endsWith("/api/providers")) {
      return new Response(JSON.stringify({ providers: [], connections: [] }), { status: 200 });
    }
    if (url.endsWith("/v1/tasks")) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  });
}

function renderSettingsView(overrides: Partial<React.ComponentProps<typeof SettingsView>> = {}) {
  return render(
    <SettingsView
      initialTab="ceo"
      lang="en"
      theme="dark"
      status={null}
      models={null}
      providers={null}
      agents={[]}
      onClose={vi.fn()}
      onSetTheme={vi.fn()}
      onSetLang={vi.fn()}
      onSaveModels={vi.fn().mockResolvedValue({ ok: true, message: "" })}
      onSetLeadAgent={vi.fn().mockResolvedValue(undefined)}
      onUseBuiltinCEO={vi.fn().mockResolvedValue(undefined)}
      onBootstrapCEO={vi.fn().mockResolvedValue(undefined)}
      onRefreshProviders={vi.fn().mockResolvedValue(undefined)}
      onSaveProvider={vi.fn().mockResolvedValue({ ok: true, message: "" })}
      onDeleteProvider={vi.fn().mockResolvedValue({ ok: true, message: "" })}
      onTrustWorkspace={vi.fn().mockResolvedValue(undefined)}
      onInitInstructions={vi.fn().mockResolvedValue(undefined)}
      {...overrides}
    />
  );
}

describe("SettingsView version badge", () => {
  it("shows v0.1.0 badge in Settings from mocked /api/status", async () => {
    vi.stubGlobal("fetch", mockDesktopApi({ version: "0.1.0", daemon_running: true, workspace: "D:/Mycelium", trusted: true }));
    try {
      render(<App />);
      const settingsBtn = await screen.findByRole("button", { name: /^(ตั้งค่า|Settings)$/i });
      fireEvent.click(settingsBtn);

      await waitFor(() => {
        expect(screen.getByTestId("settings-view")).toBeInTheDocument();
        expect(screen.getByRole("heading", { level: 1, name: /^(ตั้งค่า|Settings)$/ })).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId("settings-nav-machine"));

      await waitFor(() => {
        const badge = screen.getByTestId("settings-version-badge");
        expect(badge).toHaveTextContent("v0.1.0");
        expect(badge).toHaveClass("select-text");
        expect(badge).toHaveAttribute("title", expect.stringContaining("v0.1.0"));
        expect(badge).toHaveAttribute("aria-label", expect.stringContaining("v0.1.0"));
      });
    } finally {
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("shows localized dev build badge when /api/status returns version 'dev'", async () => {
    vi.stubGlobal("fetch", mockDesktopApi({ version: "dev", daemon_running: true, workspace: "D:/Mycelium", trusted: true }));
    try {
      render(<App />);
      const settingsBtn = await screen.findByRole("button", { name: /^(ตั้งค่า|Settings)$/i });
      fireEvent.click(settingsBtn);

      await waitFor(() => {
        expect(screen.getByRole("heading", { level: 1, name: "ตั้งค่า" })).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId("settings-nav-machine"));
      await waitFor(() => {
        expect(screen.getByTestId("settings-version-badge")).toHaveTextContent("รุ่นพัฒนา");
      });

      fireEvent.click(screen.getByTestId("settings-nav-appearance"));
      fireEvent.click(screen.getByRole("button", { name: "English" }));
      fireEvent.click(screen.getByTestId("settings-nav-machine"));

      await waitFor(() => {
        expect(screen.getByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
        const badge = screen.getByTestId("settings-version-badge");
        expect(badge).toHaveTextContent("dev build");
        expect(badge).toHaveAttribute("title", "APW version dev build");
        expect(badge).toHaveAttribute("aria-label", "APW version dev build");
      });
    } finally {
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("renders no version badge when /api/status omits version", async () => {
    vi.stubGlobal("fetch", mockDesktopApi({ daemon_running: true, workspace: "D:/Mycelium", trusted: true }));
    try {
      render(<App />);
      const settingsBtn = await screen.findByRole("button", { name: /^(ตั้งค่า|Settings)$/i });
      fireEvent.click(settingsBtn);

      await waitFor(() => {
        expect(screen.getByTestId("settings-view")).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId("settings-nav-machine"));
      await waitFor(() => {
        expect(screen.getByTestId("settings-daemon-status")).toBeInTheDocument();
      });
      expect(screen.queryByTestId("settings-version-badge")).not.toBeInTheDocument();
    } finally {
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("formats prefixed, unprefixed, dev, and empty version props cleanly", () => {
    const baseProps: React.ComponentProps<typeof SettingsView> = {
      initialTab: "machine",
      lang: "en",
      theme: "dark",
      status: null,
      models: null,
      providers: null,
      agents: [],
      onClose: vi.fn(),
      onSetTheme: vi.fn(),
      onSetLang: vi.fn(),
      onSaveModels: vi.fn().mockResolvedValue({ ok: true, message: "" }),
      onSetLeadAgent: vi.fn().mockResolvedValue(undefined),
      onUseBuiltinCEO: vi.fn().mockResolvedValue(undefined),
      onBootstrapCEO: vi.fn().mockResolvedValue(undefined),
      onRefreshProviders: vi.fn().mockResolvedValue(undefined),
      onSaveProvider: vi.fn().mockResolvedValue({ ok: true, message: "" }),
      onDeleteProvider: vi.fn().mockResolvedValue({ ok: true, message: "" }),
      onTrustWorkspace: vi.fn().mockResolvedValue(undefined),
      onInitInstructions: vi.fn().mockResolvedValue(undefined),
    };

    const { rerender } = renderSettingsView({ ...baseProps, version: "0.1.0-beta.4" });
    expect(screen.getByTestId("settings-version-badge")).toHaveTextContent("v0.1.0-beta.4");

    rerender(<SettingsView {...baseProps} version="v0.1.0-beta.4" />);
    expect(screen.getByTestId("settings-version-badge")).toHaveTextContent("v0.1.0-beta.4");

    rerender(<SettingsView {...baseProps} version="dev" lang="en" />);
    expect(screen.getByTestId("settings-version-badge")).toHaveTextContent("dev build");

    rerender(<SettingsView {...baseProps} version="dev" lang="th" />);
    expect(screen.getByTestId("settings-version-badge")).toHaveTextContent("รุ่นพัฒนา");

    rerender(<SettingsView {...baseProps} version="" />);
    expect(screen.queryByTestId("settings-version-badge")).not.toBeInTheDocument();

    rerender(<SettingsView {...baseProps} version={undefined} />);
    expect(screen.queryByTestId("settings-version-badge")).not.toBeInTheDocument();
    cleanup();
  });
});

describe("SettingsView CEO tab", () => {
  it("shows built-in CEO card first and displays all agents without any toggle", () => {
    const onSetLeadAgent = vi.fn().mockResolvedValue(undefined);
    const onUseBuiltinCEO = vi.fn().mockResolvedValue(undefined);
    try {
      renderSettingsView({
        lang: "en",
        agents: [
          { id: "ceo", name: "CEO Orchestrator", is_lead: true, tier: "ceo", provider: "openai-gpt" },
          { id: "lead-2", name: "Team Lead", tier: "LEAD" },
          { id: "sec", name: "Security Auditor", tier: "specialist", provider: "claude-api" },
          { id: "qa", name: "QA Engineer", tier: "specialist" },
        ],
        models: {
          lead_agent_id: "ceo",
          lead_provider: "openai-gpt",
          architect: "openai-gpt",
          reflex: "openai-gpt",
          approval: "ask",
          sandbox_mode: "off",
          providers: [{ key: "openai-gpt", type: "openai", model: "gpt-4.1" }],
        },
        onSetLeadAgent,
        onUseBuiltinCEO,
      });

      expect(screen.queryByTestId("ceo-show-all-agents")).not.toBeInTheDocument();

      const builtinCard = screen.getByTestId("ceo-builtin-card");
      const ceoCard = screen.getByTestId("ceo-agent-card-ceo");
      expect(builtinCard).toHaveTextContent("Built-in CEO Orchestrator");
      expect(builtinCard).toHaveTextContent("Uses the primary CEO model below");
      expect(builtinCard).not.toHaveClass("bg-sky-500/10");
      expect(builtinCard).toHaveAttribute("aria-pressed", "false");
      expect(ceoCard).toHaveClass("bg-sky-500/10");
      expect(builtinCard.compareDocumentPosition(ceoCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

      expect(screen.getByText("CEO Orchestrator")).toBeInTheDocument();
      expect(screen.getByText("Team Lead")).toBeInTheDocument();
      expect(screen.getByText("Security Auditor")).toBeInTheDocument();
      expect(screen.getByText("QA Engineer")).toBeInTheDocument();

      fireEvent.click(screen.getByText("Security Auditor"));
      expect(onSetLeadAgent).toHaveBeenCalledWith("sec");

      fireEvent.click(builtinCard);
      expect(onUseBuiltinCEO).toHaveBeenCalledTimes(1);
    } finally {
      cleanup();
    }
  });

  it("selects built-in CEO card when no agent is lead, keeps model select enabled, and saves lead_provider", async () => {
    const onUseBuiltinCEO = vi.fn().mockResolvedValue(undefined);
    const onSaveModels = vi.fn().mockResolvedValue({ ok: true, message: "" });
    const baseProps = {
      models: {
        lead_agent_id: "",
        lead_provider: "openai-gpt",
        architect: "openai-gpt",
        reflex: "openai-gpt",
        approval: "ask",
        sandbox_mode: "off",
        providers: [{ key: "openai-gpt", type: "openai", model: "gpt-4.1" }],
      },
      agents: [{ id: "sec", name: "Security Auditor", tier: "specialist" }],
      onUseBuiltinCEO,
      onSaveModels,
    };

    try {
      const { rerender } = renderSettingsView({ lang: "th", ...baseProps });

      expect(screen.queryByTestId("ceo-show-all-agents")).not.toBeInTheDocument();
      const builtinCard = screen.getByTestId("ceo-builtin-card");
      expect(builtinCard).toHaveClass("border-sky-500/40", "bg-sky-500/10");
      expect(builtinCard).toHaveAttribute("aria-pressed", "true");
      expect(builtinCard).toHaveTextContent("CEO ของระบบ (CEO Orchestrator)");
      expect(builtinCard).toHaveTextContent("ใช้โมเดลหลักของ CEO ด้านล่าง");
      expect(screen.getByText("Security Auditor")).toBeInTheDocument();
      expect(screen.getByLabelText("โมเดลหลักของ CEO")).toBeEnabled();

      rerender(
        <SettingsView
          initialTab="ceo"
          lang="en"
          theme="dark"
          status={null}
          providers={null}
          onClose={vi.fn()}
          onSetTheme={vi.fn()}
          onSetLang={vi.fn()}
          onSetLeadAgent={vi.fn().mockResolvedValue(undefined)}
          onBootstrapCEO={vi.fn().mockResolvedValue(undefined)}
          onRefreshProviders={vi.fn().mockResolvedValue(undefined)}
          onSaveProvider={vi.fn().mockResolvedValue({ ok: true, message: "" })}
          onDeleteProvider={vi.fn().mockResolvedValue({ ok: true, message: "" })}
          onTrustWorkspace={vi.fn().mockResolvedValue(undefined)}
          onInitInstructions={vi.fn().mockResolvedValue(undefined)}
          {...baseProps}
        />
      );

      expect(screen.getByTestId("ceo-builtin-card")).toHaveTextContent("Built-in CEO Orchestrator");
      expect(screen.getByTestId("ceo-builtin-card")).toHaveTextContent("Uses the primary CEO model below");
      expect(screen.getByLabelText("Primary CEO Model")).toBeEnabled();

      fireEvent.click(screen.getByRole("button", { name: "Save Orchestrator Policy" }));
      await waitFor(() => {
        expect(onSaveModels).toHaveBeenLastCalledWith({
          lead_provider: "openai-gpt",
          approval: "ask",
          sandbox_mode: "off",
        });
      });

      fireEvent.click(screen.getByTestId("ceo-builtin-card"));
      expect(onUseBuiltinCEO).toHaveBeenCalledTimes(1);
    } finally {
      cleanup();
    }
  });

  it("wires App onUseBuiltinCEO to POST /api/agents clear_lead and refreshes models", async () => {
    let leadId = "sec";
    let currentAgents = [{ id: "sec", name: "Security Auditor", is_lead: true, tier: "ceo", provider: "openai-gpt" }];
    const postedBodies: string[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/status")) {
        return new Response(JSON.stringify({ version: "0.1.0", daemon_running: true, workspace: "D:/Mycelium", trusted: true }), { status: 200 });
      }
      if (url.endsWith("/api/models")) {
        return new Response(
          JSON.stringify({
            lead_agent_id: leadId,
            lead_provider: "openai-gpt",
            architect: "openai-gpt",
            reflex: "openai-gpt",
            approval: "ask",
            sandbox_mode: "off",
            providers: [{ key: "openai-gpt", type: "openai", model: "gpt-4.1" }],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/agents") && init?.method === "POST") {
        const bodyStr = String(init.body || "");
        postedBodies.push(bodyStr);
        const parsed = JSON.parse(bodyStr);
        if (parsed.action === "clear_lead") {
          leadId = "";
          currentAgents = [{ id: "sec", name: "Security Auditor", is_lead: false, tier: "specialist", provider: "openai-gpt" }];
        }
        return new Response(JSON.stringify({ agents: currentAgents, lead_agent_id: leadId }), { status: 200 });
      }
      if (url.endsWith("/api/agents")) {
        return new Response(JSON.stringify({ agents: currentAgents, lead_agent_id: leadId }), { status: 200 });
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
      if (url.endsWith("/api/providers")) {
        return new Response(JSON.stringify({ providers: [], connections: [] }), { status: 200 });
      }
      if (url.endsWith("/v1/tasks")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<App />);
      const settingsBtn = await screen.findByRole("button", { name: /^(ตั้งค่า|Settings)$/i });
      fireEvent.click(settingsBtn);

      fireEvent.click(await screen.findByTestId("settings-nav-team"));

      const builtinCard = await screen.findByTestId("ceo-builtin-card");
      await waitFor(() => {
        expect(screen.getByTestId("ceo-agent-card-sec")).toBeInTheDocument();
        expect(builtinCard).toHaveAttribute("aria-pressed", "false");
      });

      fireEvent.click(builtinCard);
      await waitFor(() => {
        expect(postedBodies).toContain(JSON.stringify({ action: "clear_lead" }));
        expect(screen.getByTestId("ceo-builtin-card")).toHaveAttribute("aria-pressed", "true");
        expect(screen.getByTestId("ceo-builtin-card")).toHaveClass("bg-sky-500/10");
        expect(screen.getByTestId("ceo-agent-card-sec")).not.toHaveClass("bg-sky-500/10");
      });
    } finally {
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("shows ceo-provider-mismatch warning and controls select disabled state and save payload based on lead agent provider", async () => {
    const onSaveModels = vi.fn().mockResolvedValue({ ok: true, message: "" });
    const baseOverrides = {
      agents: [{ id: "ceo", name: "CEO Orchestrator", is_lead: true, provider: "agy:gemini-2.5" }],
      models: {
        lead_agent_id: "ceo",
        lead_provider: "chatgpt-sub:gpt-6-luna",
        architect: "chatgpt-sub:gpt-6-luna",
        reflex: "chatgpt-sub:gpt-6-luna",
        approval: "ask",
        sandbox_mode: "off",
        providers: [{ key: "chatgpt-sub:gpt-6-luna", type: "codex-cli", model: "gpt-6-luna" }],
      },
      onSaveModels,
    };

    try {
      const { rerender } = renderSettingsView({ lang: "en", ...baseOverrides });
      const warning = screen.getByTestId("ceo-provider-mismatch");
      expect(warning).toHaveTextContent(
        'This agent\'s model "agy:gemini-2.5" is not a configured provider, so the CEO actually runs on "chatgpt-sub:gpt-6-luna".'
      );
      expect(screen.queryByTestId("ceo-provider-from-agent")).not.toBeInTheDocument();
      expect(screen.getByLabelText("Primary CEO Model")).toBeEnabled();

      fireEvent.click(screen.getByRole("button", { name: "Save Orchestrator Policy" }));
      await waitFor(() => {
        expect(onSaveModels).toHaveBeenLastCalledWith({
          lead_provider: "chatgpt-sub:gpt-6-luna",
          approval: "ask",
          sandbox_mode: "off",
        });
      });

      rerender(
        <SettingsView
          initialTab="ceo"
          lang="th"
          theme="dark"
          status={null}
          providers={null}
          onClose={vi.fn()}
          onSetTheme={vi.fn()}
          onSetLang={vi.fn()}
          onSetLeadAgent={vi.fn().mockResolvedValue(undefined)}
          onBootstrapCEO={vi.fn().mockResolvedValue(undefined)}
          onRefreshProviders={vi.fn().mockResolvedValue(undefined)}
          onSaveProvider={vi.fn().mockResolvedValue({ ok: true, message: "" })}
          onDeleteProvider={vi.fn().mockResolvedValue({ ok: true, message: "" })}
          onTrustWorkspace={vi.fn().mockResolvedValue(undefined)}
          onInitInstructions={vi.fn().mockResolvedValue(undefined)}
          {...baseOverrides}
        />
      );
      expect(screen.getByTestId("ceo-provider-mismatch")).toHaveTextContent(
        'โมเดลของ agent นี้ "agy:gemini-2.5" ไม่อยู่ในรายการ provider ระบบเลยใช้ "chatgpt-sub:gpt-6-luna" แทน'
      );

      // Configured provider on lead agent -> no mismatch warning, select disabled with agent value, hint shown, Save omits lead_provider
      onSaveModels.mockClear();
      const configuredModels = {
        lead_agent_id: "ceo",
        lead_provider: "agy:gemini-2.5",
        architect: "chatgpt-sub:gpt-6-luna",
        reflex: "chatgpt-sub:gpt-6-luna",
        approval: "ask",
        sandbox_mode: "off",
        providers: [
          { key: "agy:gemini-2.5", type: "agy", model: "gemini-2.5" },
          { key: "chatgpt-sub:gpt-6-luna", type: "codex-cli", model: "gpt-6-luna" },
        ],
      };
      const configuredAgents = [{ id: "ceo", name: "CEO Orchestrator", is_lead: true, provider: "agy:gemini-2.5" }];
      rerender(
        <SettingsView
          initialTab="ceo"
          lang="en"
          theme="dark"
          status={null}
          providers={null}
          onClose={vi.fn()}
          onSetTheme={vi.fn()}
          onSetLang={vi.fn()}
          onSaveModels={onSaveModels}
          onSetLeadAgent={vi.fn().mockResolvedValue(undefined)}
          onBootstrapCEO={vi.fn().mockResolvedValue(undefined)}
          onRefreshProviders={vi.fn().mockResolvedValue(undefined)}
          onSaveProvider={vi.fn().mockResolvedValue({ ok: true, message: "" })}
          onDeleteProvider={vi.fn().mockResolvedValue({ ok: true, message: "" })}
          onTrustWorkspace={vi.fn().mockResolvedValue(undefined)}
          onInitInstructions={vi.fn().mockResolvedValue(undefined)}
          agents={configuredAgents}
          models={configuredModels}
        />
      );
      expect(screen.queryByTestId("ceo-provider-mismatch")).not.toBeInTheDocument();
      const configuredSelect = screen.getByLabelText("Primary CEO Model");
      expect(configuredSelect).toBeDisabled();
      expect(configuredSelect).toHaveValue("agy:gemini-2.5");
      expect(screen.getByTestId("ceo-provider-from-agent")).toHaveTextContent(
        'Set by lead agent "CEO Orchestrator". Change that agent\'s model to switch.'
      );

      fireEvent.click(screen.getByRole("button", { name: "Save Orchestrator Policy" }));
      await waitFor(() => {
        expect(onSaveModels).toHaveBeenLastCalledWith({
          approval: "ask",
          sandbox_mode: "off",
        });
      });

      rerender(
        <SettingsView
          initialTab="ceo"
          lang="th"
          theme="dark"
          status={null}
          providers={null}
          onClose={vi.fn()}
          onSetTheme={vi.fn()}
          onSetLang={vi.fn()}
          onSaveModels={onSaveModels}
          onSetLeadAgent={vi.fn().mockResolvedValue(undefined)}
          onBootstrapCEO={vi.fn().mockResolvedValue(undefined)}
          onRefreshProviders={vi.fn().mockResolvedValue(undefined)}
          onSaveProvider={vi.fn().mockResolvedValue({ ok: true, message: "" })}
          onDeleteProvider={vi.fn().mockResolvedValue({ ok: true, message: "" })}
          onTrustWorkspace={vi.fn().mockResolvedValue(undefined)}
          onInitInstructions={vi.fn().mockResolvedValue(undefined)}
          agents={configuredAgents}
          models={configuredModels}
        />
      );
      expect(screen.getByTestId("ceo-provider-from-agent")).toHaveTextContent(
        'ตั้งตามโมเดลของ agent หัวหน้าทีม "CEO Orchestrator" — เปลี่ยนที่ตัว agent ถ้าจะสลับ'
      );

      // Empty provider on lead agent -> no mismatch warning, no agent hint, select enabled, Save includes lead_provider
      onSaveModels.mockClear();
      rerender(
        <SettingsView
          initialTab="ceo"
          lang="en"
          theme="dark"
          status={null}
          providers={null}
          onClose={vi.fn()}
          onSetTheme={vi.fn()}
          onSetLang={vi.fn()}
          onSaveModels={onSaveModels}
          onSetLeadAgent={vi.fn().mockResolvedValue(undefined)}
          onBootstrapCEO={vi.fn().mockResolvedValue(undefined)}
          onRefreshProviders={vi.fn().mockResolvedValue(undefined)}
          onSaveProvider={vi.fn().mockResolvedValue({ ok: true, message: "" })}
          onDeleteProvider={vi.fn().mockResolvedValue({ ok: true, message: "" })}
          onTrustWorkspace={vi.fn().mockResolvedValue(undefined)}
          onInitInstructions={vi.fn().mockResolvedValue(undefined)}
          agents={[{ id: "ceo", name: "CEO Orchestrator", is_lead: true, provider: "" }]}
          models={{
            lead_agent_id: "ceo",
            lead_provider: "chatgpt-sub:gpt-6-luna",
            architect: "chatgpt-sub:gpt-6-luna",
            reflex: "chatgpt-sub:gpt-6-luna",
            approval: "ask",
            sandbox_mode: "off",
            providers: [{ key: "chatgpt-sub:gpt-6-luna", type: "codex-cli", model: "gpt-6-luna" }],
          }}
        />
      );
      expect(screen.queryByTestId("ceo-provider-mismatch")).not.toBeInTheDocument();
      expect(screen.queryByTestId("ceo-provider-from-agent")).not.toBeInTheDocument();
      expect(screen.getByLabelText("Primary CEO Model")).toBeEnabled();

      fireEvent.click(screen.getByRole("button", { name: "Save Orchestrator Policy" }));
      await waitFor(() => {
        expect(onSaveModels).toHaveBeenLastCalledWith({
          lead_provider: "chatgpt-sub:gpt-6-luna",
          approval: "ask",
          sandbox_mode: "off",
        });
      });
    } finally {
      cleanup();
    }
  });

  it("renders settings-manage-agents-link in CEO tab, closes Settings, and opens agents section", async () => {
    const onClose = vi.fn();
    const onManageAgents = vi.fn();
    try {
      const { rerender } = renderSettingsView({ lang: "en", onClose, onManageAgents });
      const link = screen.getByTestId("settings-manage-agents-link");
      expect(link).toHaveTextContent("Manage agents…");
      fireEvent.click(link);
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onManageAgents).toHaveBeenCalledTimes(1);

      rerender(
        <SettingsView
          initialTab="ceo"
          lang="th"
          theme="dark"
          status={null}
          models={null}
          providers={null}
          agents={[]}
          onClose={onClose}
          onSetTheme={vi.fn()}
          onSetLang={vi.fn()}
          onSaveModels={vi.fn().mockResolvedValue({ ok: true, message: "" })}
          onSetLeadAgent={vi.fn().mockResolvedValue(undefined)}
          onBootstrapCEO={vi.fn().mockResolvedValue(undefined)}
          onManageAgents={onManageAgents}
          onRefreshProviders={vi.fn().mockResolvedValue(undefined)}
          onSaveProvider={vi.fn().mockResolvedValue({ ok: true, message: "" })}
          onDeleteProvider={vi.fn().mockResolvedValue({ ok: true, message: "" })}
          onTrustWorkspace={vi.fn().mockResolvedValue(undefined)}
          onInitInstructions={vi.fn().mockResolvedValue(undefined)}
        />
      );
      expect(screen.getByTestId("settings-manage-agents-link")).toHaveTextContent("จัดการ Agent…");
    } finally {
      cleanup();
    }

    vi.stubGlobal("fetch", mockDesktopApi({ version: "0.1.0", daemon_running: true, workspace: "D:/Mycelium", trusted: true }));
    try {
      render(<App />);
      const settingsBtn = await screen.findByRole("button", { name: /^(ตั้งค่า|Settings)$/i });
      fireEvent.click(settingsBtn);

      fireEvent.click(await screen.findByTestId("settings-nav-team"));
      const link = await screen.findByTestId("settings-manage-agents-link");
      fireEvent.click(link);

      await waitFor(() => {
        expect(screen.queryByTestId("settings-view")).not.toBeInTheDocument();
        expect(screen.getByTestId("agent-manager")).toBeInTheDocument();
      });
    } finally {
      cleanup();
      vi.unstubAllGlobals();
    }
  });
});
