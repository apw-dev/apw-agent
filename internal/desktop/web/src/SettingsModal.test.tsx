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
      const settingsBtn = await screen.findByRole("button", { name: /ตั้งค่า|Settings/i });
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
      const settingsBtn = await screen.findByRole("button", { name: /ตั้งค่า|Settings/i });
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
      const settingsBtn = await screen.findByRole("button", { name: /ตั้งค่า|Settings/i });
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
