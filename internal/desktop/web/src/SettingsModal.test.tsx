import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "./App";
import { SettingsModal } from "./components/SettingsModal";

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

function renderSettingsModal(overrides: Partial<React.ComponentProps<typeof SettingsModal>> = {}) {
  return render(
    <SettingsModal
      open={true}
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

describe("SettingsModal version badge", () => {
  it("shows v0.1.0 badge in Settings from mocked /api/status", async () => {
    vi.stubGlobal("fetch", mockDesktopApi({ version: "0.1.0", daemon_running: true, workspace: "D:/Mycelium", trusted: true }));
    try {
      render(<App />);
      const settingsBtn = await screen.findByRole("button", { name: /^(ตั้งค่า|Settings)$/i });
      fireEvent.click(settingsBtn);

      await waitFor(() => {
        expect(screen.getByText(/ตั้งค่า APW|APW Settings/)).toBeInTheDocument();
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
        expect(screen.getByText("ตั้งค่า APW")).toBeInTheDocument();
        expect(screen.getByTestId("settings-version-badge")).toHaveTextContent("รุ่นพัฒนา");
      });

      fireEvent.click(screen.getByRole("button", { name: /ธีมและภาษา/i }));
      fireEvent.click(screen.getByRole("button", { name: "English" }));

      await waitFor(() => {
        expect(screen.getByText("APW Settings")).toBeInTheDocument();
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
        expect(screen.getByText(/ตั้งค่า APW|APW Settings/)).toBeInTheDocument();
      });
      expect(screen.queryByTestId("settings-version-badge")).not.toBeInTheDocument();
    } finally {
      cleanup();
      vi.unstubAllGlobals();
    }
  });

  it("formats prefixed, unprefixed, dev, and empty version props cleanly", () => {
    const baseProps: React.ComponentProps<typeof SettingsModal> = {
      open: true,
      initialTab: "ceo",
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
      onBootstrapCEO: vi.fn().mockResolvedValue(undefined),
      onRefreshProviders: vi.fn().mockResolvedValue(undefined),
      onSaveProvider: vi.fn().mockResolvedValue({ ok: true, message: "" }),
      onDeleteProvider: vi.fn().mockResolvedValue({ ok: true, message: "" }),
      onTrustWorkspace: vi.fn().mockResolvedValue(undefined),
      onInitInstructions: vi.fn().mockResolvedValue(undefined),
    };

    const { rerender } = renderSettingsModal({ ...baseProps, version: "0.1.0-beta.4" });
    expect(screen.getByTestId("settings-version-badge")).toHaveTextContent("v0.1.0-beta.4");

    rerender(<SettingsModal {...baseProps} version="v0.1.0-beta.4" />);
    expect(screen.getByTestId("settings-version-badge")).toHaveTextContent("v0.1.0-beta.4");

    rerender(<SettingsModal {...baseProps} version="dev" lang="en" />);
    expect(screen.getByTestId("settings-version-badge")).toHaveTextContent("dev build");

    rerender(<SettingsModal {...baseProps} version="dev" lang="th" />);
    expect(screen.getByTestId("settings-version-badge")).toHaveTextContent("รุ่นพัฒนา");

    rerender(<SettingsModal {...baseProps} version="" />);
    expect(screen.queryByTestId("settings-version-badge")).not.toBeInTheDocument();

    rerender(<SettingsModal {...baseProps} version={undefined} />);
    expect(screen.queryByTestId("settings-version-badge")).not.toBeInTheDocument();
    cleanup();
  });
});

describe("SettingsModal CEO tab", () => {
  it("hides non-lead agents until ceo-show-all-agents is clicked", () => {
    const onSetLeadAgent = vi.fn().mockResolvedValue(undefined);
    try {
      renderSettingsModal({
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
      });

      expect(screen.getByText("CEO Orchestrator")).toBeInTheDocument();
      expect(screen.getByText("Team Lead")).toBeInTheDocument();
      expect(screen.queryByText("Security Auditor")).not.toBeInTheDocument();
      expect(screen.queryByText("QA Engineer")).not.toBeInTheDocument();

      const toggleBtn = screen.getByTestId("ceo-show-all-agents");
      expect(toggleBtn).toHaveTextContent("Pick from other agents…");
      fireEvent.click(toggleBtn);

      expect(screen.getByText("Security Auditor")).toBeInTheDocument();
      expect(screen.getByText("QA Engineer")).toBeInTheDocument();
      fireEvent.click(screen.getByText("Security Auditor"));
      expect(onSetLeadAgent).toHaveBeenCalledWith("sec");
    } finally {
      cleanup();
    }
  });

  it("shows built-in fallback text and hides non-lead agents until ceo-show-all-agents is clicked when no CEO candidates exist", () => {
    try {
      renderSettingsModal({
        lang: "th",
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
      });

      expect(screen.getByText(/ระบบใช้ CEO Orchestrator อัตโนมัติ/)).toBeInTheDocument();
      expect(screen.queryByText("Security Auditor")).not.toBeInTheDocument();
      const thToggle = screen.getByTestId("ceo-show-all-agents");
      expect(thToggle).toHaveTextContent("เลือกจาก agent อื่น…");
      fireEvent.click(thToggle);
      expect(screen.getByText("Security Auditor")).toBeInTheDocument();
    } finally {
      cleanup();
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
      const { rerender } = renderSettingsModal({ lang: "en", ...baseOverrides });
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
        <SettingsModal
          open={true}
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
        <SettingsModal
          open={true}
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
        <SettingsModal
          open={true}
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
        <SettingsModal
          open={true}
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
});
