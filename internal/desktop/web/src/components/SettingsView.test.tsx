import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '../App';
import type { ManagedProvider } from '../lib/api';
import {
  SettingsView,
  resolveSettingsSection,
  type SettingsTabId,
  type SettingsViewProps,
} from './SettingsView';

const SAMPLE_PROVIDER: ManagedProvider = {
  key: 'openai-gpt',
  type: 'openai',
  model: 'gpt-4.1',
  credential_set: true,
  credential_masked: 'sk-***',
};

function mockAppFetch(overrides: {
  status?: Record<string, unknown>;
  mcp?: Record<string, unknown>;
  providers?: Record<string, unknown>;
  models?: Record<string, unknown>;
} = {}) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
    const url = new URL(rawUrl, 'http://localhost');
    const path = url.pathname;
    if (path === '/api/status') {
      return new Response(
        JSON.stringify({
          version: '0.2.0',
          daemon_running: true,
          workspace: 'D:/repo',
          trusted: true,
          instructions_loaded: true,
          instructions_path: 'APW.md',
          instructions_lines: 12,
          ...(overrides.status || {}),
        }),
        { status: 200 }
      );
    }
    if (path === '/api/models') {
      return new Response(
        JSON.stringify({
          lead_agent_id: '',
          lead_provider: 'openai-gpt',
          architect: 'openai-gpt',
          reflex: 'openai-gpt',
          approval: 'ask',
          sandbox_mode: 'off',
          providers: [
            { key: 'openai-gpt', type: 'openai', model: 'gpt-4.1' },
            { key: 'gemini-api', type: 'openai', model: 'gemini-2.5-flash' },
          ],
          ...(overrides.models || {}),
        }),
        { status: 200 }
      );
    }
    if (path === '/api/agents') {
      return new Response(
        JSON.stringify({
          agents: [{ id: 'ceo', name: 'CEO Orchestrator', is_lead: true, tier: 'ceo' }],
          lead_agent_id: 'ceo',
        }),
        { status: 200 }
      );
    }
    if (path === '/api/providers') {
      return new Response(
        JSON.stringify({
          providers: [SAMPLE_PROVIDER],
          connections: [],
          ...(overrides.providers || {}),
        }),
        { status: 200 }
      );
    }
    if (path === '/api/mcp') {
      return new Response(
        JSON.stringify({
          running: true,
          port: 18790,
          configured_port: 18790,
          tunnel_running: true,
          tunnel_url: 'https://apw.example.trycloudflare.com',
          cloudflared_installed: true,
          require_auth: true,
          token: 'secret-token',
          auto_start: false,
          agents: [],
          tools: [],
          recent_calls: [],
          threads: [],
          ...(overrides.mcp || {}),
        }),
        { status: 200 }
      );
    }
    if (path === '/api/sessions' || path === '/api/files' || path === '/v1/tasks') {
      return new Response(JSON.stringify(path === '/api/files' ? { files: [] } : path === '/v1/tasks' ? { tasks: [] } : []), { status: 200 });
    }
    if (path === '/api/approvals') {
      return new Response(JSON.stringify({ pending: [], always_allowed: [] }), { status: 200 });
    }
    if (path === '/api/agent-templates') {
      return new Response(JSON.stringify({ templates: [] }), { status: 200 });
    }
    if (path === '/api/file') {
      return new Response(JSON.stringify({ path: 'APW.md', content: '# Repo rules\n' }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  });
}

function makeStandaloneProps(overrides: Partial<SettingsViewProps> = {}): SettingsViewProps {
  return {
    initialTab: 'general' as SettingsTabId,
    lang: 'th' as const,
    theme: 'dark' as const,
    status: {
      version: '0.2.0',
      brain1_name: 'Reflex',
      brain1_state: 'Available',
      brain1_latency_ms: 5,
      brain2_name: 'Architect',
      brain2_state: 'Standby',
      daemon_running: true,
      daemon_pid: 42,
      skills_loaded: 0,
      workspace: 'D:/repo',
      stack: 'Go',
      trusted: false,
      sandbox_mode: 'off',
      instructions_loaded: true,
      instructions_path: 'APW.md',
      instructions_lines: 18,
      instructions_size: 256,
    },
    models: {
      lead_agent_id: '',
      lead_provider: 'openai-gpt',
      architect: 'openai-gpt',
      reflex: 'openai-gpt',
      approval: 'ask',
      sandbox_mode: 'off',
      providers: [
        { key: 'openai-gpt', type: 'openai', model: 'gpt-4.1' },
        { key: 'gemini-api', type: 'openai', model: 'gemini-2.5-flash' },
      ],
    },
    providers: {
      providers: [SAMPLE_PROVIDER],
      connections: [],
    },
    mcp: {
      running: true,
      port: 18790,
      configured_port: 18790,
      tunnel_running: true,
      tunnel_url: 'https://apw.example.trycloudflare.com',
      cloudflared_installed: true,
      require_auth: true,
      token: 'tok',
      auto_start: false,
      agents: [],
      tools: [],
      recent_calls: [],
    },
    agents: [],
    onClose: vi.fn(),
    onSetTheme: vi.fn(),
    onSetLang: vi.fn(),
    onSaveModels: vi.fn().mockResolvedValue({ ok: true, message: '' }),
    onSetLeadAgent: vi.fn().mockResolvedValue(undefined),
    onUseBuiltinCEO: vi.fn().mockResolvedValue(undefined),
    onBootstrapCEO: vi.fn().mockResolvedValue(undefined),
    onManageAgents: vi.fn(),
    onOpenMCP: vi.fn(),
    onRefreshProviders: vi.fn().mockResolvedValue(undefined),
    onSaveProvider: vi.fn().mockResolvedValue({ ok: true, message: '' }),
    onDeleteProvider: vi.fn().mockResolvedValue({ ok: true, message: '' }),
    onTrustWorkspace: vi.fn().mockResolvedValue(undefined),
    onInitInstructions: vi.fn().mockResolvedValue(undefined),
    onOpenInstructions: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('SettingsView full-screen page', () => {
  it('switches sections across all 6 nav items and shows expected controls', () => {
    const props = makeStandaloneProps();
    render(<SettingsView {...props} />);

    expect(screen.getByTestId('settings-nav-general')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('settings-section-general')).toBeInTheDocument();
    const defaultModelSelect = screen.getByTestId('settings-default-model-select');
    expect(defaultModelSelect).toBeInTheDocument();
    expect(defaultModelSelect.parentElement).toHaveClass('sm:min-w-[320px]');
    expect(screen.queryByTestId('settings-approval-mode-select')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ceo-approval-mode-select')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('settings-nav-appearance'));
    expect(screen.getByTestId('settings-nav-appearance')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('settings-section-appearance')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Light' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'English' })).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('settings-nav-providers'));
    expect(screen.getByTestId('settings-section-providers')).toBeInTheDocument();
    const ollamaBtn = screen.getByRole('button', { name: /^Ollama/ });
    expect(ollamaBtn).toBeInTheDocument();
    expect(screen.getByPlaceholderText('วาง API Key ที่นี่')).toHaveAttribute('type', 'password');
    // Selecting Ollama preset activates Local Free and hides password field
    fireEvent.click(ollamaBtn);
    expect(screen.queryByPlaceholderText('วาง API Key ที่นี่')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('settings-nav-team'));
    expect(screen.getByTestId('settings-section-team')).toBeInTheDocument();
    expect(screen.getByTestId('ceo-builtin-card')).toBeInTheDocument();
    expect(screen.getByLabelText('โมเดลหลักของ CEO')).toBeInTheDocument();
    const approvalSelect = screen.getByTestId('ceo-approval-mode-select');
    expect(approvalSelect).toBeInTheDocument();
    expect(approvalSelect.parentElement).toHaveClass('sm:min-w-[320px]');

    fireEvent.click(screen.getByTestId('settings-nav-mcp'));
    expect(screen.getByTestId('settings-section-mcp')).toBeInTheDocument();
    expect(screen.getByTestId('settings-mcp-status-card')).toBeInTheDocument();
    expect(screen.getByTestId('settings-mcp-online-link')).toBeInTheDocument();
    expect(screen.getByTestId('settings-open-mcp-btn')).toHaveTextContent('เปิดหน้า MCP');

    fireEvent.click(screen.getByTestId('settings-nav-machine'));
    expect(screen.getByTestId('settings-section-machine')).toBeInTheDocument();
    expect(screen.getByTestId('settings-version-badge')).toHaveTextContent('v0.2.0');
    expect(screen.getByTestId('settings-daemon-status')).toHaveTextContent(/apwd/);
    expect(screen.getByTestId('settings-open-instructions-btn')).toBeInTheDocument();
  });

  it('deep-links legacy and new SettingsTabId values to the matching nav item', () => {
    const cases: Array<[SettingsTabId, string, string]> = [
      ['ceo', 'settings-nav-team', 'settings-section-team'],
      ['workspace', 'settings-nav-machine', 'settings-section-machine'],
      ['general', 'settings-nav-general', 'settings-section-general'],
      ['appearance', 'settings-nav-appearance', 'settings-section-appearance'],
      ['providers', 'settings-nav-providers', 'settings-section-providers'],
      ['team', 'settings-nav-team', 'settings-section-team'],
      ['mcp', 'settings-nav-mcp', 'settings-section-mcp'],
      ['machine', 'settings-nav-machine', 'settings-section-machine'],
    ];

    expect(resolveSettingsSection('ceo')).toBe('team');
    expect(resolveSettingsSection('workspace')).toBe('machine');

    for (const [tab, navId, sectionId] of cases) {
      const { unmount } = render(<SettingsView {...makeStandaloneProps({ initialTab: tab })} />);
      expect(screen.getByTestId(navId)).toHaveAttribute('aria-current', 'page');
      expect(screen.getByTestId(sectionId)).toBeInTheDocument();
      unmount();
    }
  });

  it('calls back handlers on "← กลับ" click and Escape key', () => {
    const onClose = vi.fn();
    render(<SettingsView {...makeStandaloneProps({ onClose })} />);

    fireEvent.click(screen.getByTestId('settings-back-btn'));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('keeps NavRail active, navigates from MCP card to MCP page, returns to previous page, and remembers last nav item', async () => {
    vi.stubGlobal('fetch', mockAppFetch());
    render(<App />);

    // Navigate to MCP page first so "previous page" != default workspace
    const mcpNavBtn = await screen.findByTestId('sidebar-mcp-nav-btn');
    fireEvent.click(mcpNavBtn);
    await waitFor(() => {
      expect(screen.getByTestId('sidebar-mcp-nav-btn')).toHaveAttribute('aria-pressed', 'true');
    });

    // Open Settings via NavRail -> NavRail stays visible & settings button shows active state
    const settingsBtn = screen.getByTestId('nav-rail-settings-btn');
    fireEvent.click(settingsBtn);

    await waitFor(() => {
      expect(screen.getByTestId('nav-rail')).toBeInTheDocument();
      expect(settingsBtn).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('settings-view')).toBeInTheDocument();
      expect(screen.getByTestId('settings-nav-general')).toHaveAttribute('aria-current', 'page');
    });

    // Switch to Appearance, then return via Back button -> goes back to MCP page
    fireEvent.click(screen.getByTestId('settings-nav-appearance'));
    expect(screen.getByTestId('settings-section-appearance')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('settings-back-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('settings-view')).not.toBeInTheDocument();
      expect(screen.getByTestId('sidebar-mcp-nav-btn')).toHaveAttribute('aria-pressed', 'true');
      expect(settingsBtn).toHaveAttribute('aria-pressed', 'false');
    });

    // Re-open Settings -> remembers last selected nav item ('appearance')
    fireEvent.click(settingsBtn);
    await waitFor(() => {
      expect(screen.getByTestId('settings-section-appearance')).toBeInTheDocument();
      expect(screen.getByTestId('settings-nav-appearance')).toHaveAttribute('aria-current', 'page');
    });

    // Click MCP nav card -> click "เปิดหน้า MCP" -> navigates to MCP page
    fireEvent.click(screen.getByTestId('settings-nav-mcp'));
    fireEvent.click(screen.getByTestId('settings-open-mcp-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('settings-view')).not.toBeInTheDocument();
      expect(screen.getByTestId('sidebar-mcp-nav-btn')).toHaveAttribute('aria-pressed', 'true');
    });

    // Re-open Settings -> remembers 'mcp' -> press Escape -> returns to MCP page
    fireEvent.click(settingsBtn);
    await waitFor(() => {
      expect(screen.getByTestId('settings-section-mcp')).toBeInTheDocument();
    });
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByTestId('settings-view')).not.toBeInTheDocument();
      expect(screen.getByTestId('sidebar-mcp-nav-btn')).toHaveAttribute('aria-pressed', 'true');
    });
  });

  it('saves default model in General and saves Task Approval Mode in CEO & team policy', async () => {
    const onSaveModels = vi.fn().mockResolvedValue({ ok: true, message: '' });
    render(<SettingsView {...makeStandaloneProps({ onSaveModels })} />);

    fireEvent.change(screen.getByTestId('settings-default-model-select'), {
      target: { value: 'gemini-api' },
    });
    await waitFor(() => {
      expect(onSaveModels).toHaveBeenCalledWith({
        lead_provider: 'gemini-api',
        approval: 'ask',
        sandbox_mode: 'off',
      });
    });

    fireEvent.click(screen.getByTestId('settings-nav-team'));
    fireEvent.change(screen.getByTestId('ceo-approval-mode-select'), {
      target: { value: 'auto' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกนโยบาย CEO' }));
    await waitFor(() => {
      expect(onSaveModels).toHaveBeenLastCalledWith({
        lead_provider: 'openai-gpt',
        approval: 'auto',
        sandbox_mode: 'off',
      });
    });
  });

  it('hides chat history sidebar while Settings, MCP, or Agent Manager is open and restores it on back', async () => {
    vi.stubGlobal('fetch', mockAppFetch());
    render(<App />);

    // Chat page displays workspace-sidebar
    expect(await screen.findByTestId('workspace-sidebar')).toBeInTheDocument();

    // Open Settings -> workspace-sidebar hides
    const settingsBtn = screen.getByTestId('nav-rail-settings-btn');
    fireEvent.click(settingsBtn);
    await waitFor(() => {
      expect(screen.getByTestId('settings-view')).toBeInTheDocument();
      expect(screen.queryByTestId('workspace-sidebar')).not.toBeInTheDocument();
    });

    // Leave Settings via "← กลับ" -> workspace-sidebar returns
    fireEvent.click(screen.getByTestId('settings-back-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('settings-view')).not.toBeInTheDocument();
      expect(screen.getByTestId('workspace-sidebar')).toBeInTheDocument();
    });

    // Open Settings again and leave via Escape -> workspace-sidebar returns
    fireEvent.click(settingsBtn);
    await waitFor(() => {
      expect(screen.queryByTestId('workspace-sidebar')).not.toBeInTheDocument();
    });
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByTestId('settings-view')).not.toBeInTheDocument();
      expect(screen.getByTestId('workspace-sidebar')).toBeInTheDocument();
    });

    // Full-screen MCP & Agent Manager pages also hide chat history list, while Chats shows it again
    fireEvent.click(screen.getByTestId('sidebar-mcp-nav-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('mcp-server-view')).toBeInTheDocument();
      expect(screen.queryByTestId('workspace-sidebar')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('nav-rail-chats-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('workspace-sidebar')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('sidebar-manage-agents-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('agent-manager')).toBeInTheDocument();
      expect(screen.queryByTestId('workspace-sidebar')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('nav-rail-chats-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('workspace-sidebar')).toBeInTheDocument();
    });
  });

  it('wires MCP open button, APW.md open/create, workspace trust, and escDisabled guard', () => {
    const onOpenMCP = vi.fn();
    const onOpenInstructions = vi.fn();
    const onTrustWorkspace = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    const props = makeStandaloneProps({
      initialTab: 'mcp',
      onOpenMCP,
      onOpenInstructions,
      onTrustWorkspace,
      onClose,
      escDisabled: true,
    });

    const { rerender } = render(<SettingsView {...props} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('settings-open-mcp-btn'));
    expect(onOpenMCP).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('settings-nav-machine'));
    fireEvent.click(screen.getByTestId('settings-open-instructions-btn'));
    expect(onOpenInstructions).toHaveBeenCalledWith('APW.md');

    fireEvent.click(screen.getByRole('button', { name: /เชื่อถือโฟลเดอร์นี้/ }));
    expect(onTrustWorkspace).toHaveBeenCalledTimes(1);

    // When escDisabled clears, Escape triggers back callback
    rerender(<SettingsView {...props} escDisabled={false} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('fills provider presets (NVIDIA, Claude 5.5, OpenRouter, Groq, DeepSeek, Custom) and shows empty-model placeholder', () => {
    render(<SettingsView {...makeStandaloneProps({ initialTab: 'providers' })} />);

    const modelInput = screen.getByTestId('provider-model-select') as HTMLInputElement;
    expect(modelInput).toHaveAttribute('placeholder', 'กด ทดสอบการเชื่อมต่อ เพื่อดึงรายชื่อโมเดล');

    // NVIDIA preset: empty model, specific endpoint, key nvidia-api
    fireEvent.click(screen.getByRole('button', { name: /^NVIDIA/ }));
    const keyInput = screen.getByPlaceholderText('ตั้งชื่อเรียก (เช่น gemini-api)') as HTMLInputElement;
    expect(keyInput.value).toBe('nvidia-api');
    expect(modelInput.value).toBe('');

    // Anthropic Claude preset uses claude-sonnet-5-5
    fireEvent.click(screen.getByRole('button', { name: /^Anthropic Claude/ }));
    expect(keyInput.value).toBe('claude-api');
    expect(modelInput.value).toBe('claude-sonnet-5-5');

    // OpenRouter, Groq, DeepSeek presets
    fireEvent.click(screen.getByRole('button', { name: /^OpenRouter/ }));
    expect(keyInput.value).toBe('openrouter-api');
    expect(modelInput.value).toBe('');

    fireEvent.click(screen.getByRole('button', { name: /^Groq/ }));
    expect(keyInput.value).toBe('groq-api');
    expect(modelInput.value).toBe('');

    fireEvent.click(screen.getByRole('button', { name: /^DeepSeek/ }));
    expect(keyInput.value).toBe('deepseek-api');
    expect(modelInput.value).toBe('deepseek-chat');

    // Custom preset opens advanced Endpoint & Protocol fields
    expect(screen.queryByPlaceholderText('Endpoint URL (optional)')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^กำหนดเอง/ }));
    const endpointInput = screen.getByPlaceholderText('Endpoint URL (optional)') as HTMLInputElement;
    expect(endpointInput).toBeInTheDocument();
    expect(endpointInput.value).toBe('');

    // Re-selecting NVIDIA closes advanced fields cleanly, and passes exact NVIDIA endpoint when testing
    const onTestProvider = vi.fn().mockResolvedValue({
      ok: true,
      latency_ms: 42,
      models: ['nvidia/llama-3.3-70b-instruct', 'qwen/qwen2.5-72b'],
    });
    cleanup();
    render(
      <SettingsView {...makeStandaloneProps({ initialTab: 'providers', onTestProvider })} />
    );
    fireEvent.click(screen.getByRole('button', { name: /^NVIDIA/ }));
    fireEvent.change(screen.getByPlaceholderText('วาง API Key ที่นี่'), {
      target: { value: 'nvapi-test-123' },
    });
    fireEvent.click(screen.getByTestId('provider-test-btn'));
    expect(onTestProvider).toHaveBeenCalledWith({
      type: 'openai',
      endpoint: 'https://integrate.api.nvidia.com/v1',
      api_key: 'nvapi-test-123',
      model: '',
    });
  });

  it('tests connection, populates searchable model combobox, warns on unknown model, maps error codes, and tests saved providers cleanly', async () => {
    const onTestProvider = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        latency_ms: 35,
        models: ['meta/llama-3.3-70b-instruct', 'qwen/qwen2.5-72b-instruct'],
      })
      .mockResolvedValueOnce({
        ok: false,
        latency_ms: 12,
        models: [],
        error_code: 'unauthorized',
      })
      .mockResolvedValueOnce({
        ok: false,
        latency_ms: 10,
        models: [],
        error_code: 'not_found',
      })
      .mockResolvedValueOnce({
        ok: false,
        latency_ms: 15001,
        models: [],
        error_code: 'timeout',
      })
      .mockResolvedValueOnce({
        ok: false,
        latency_ms: 5,
        models: [],
        error_code: 'network',
      })
      .mockResolvedValueOnce({
        ok: true,
        latency_ms: 18,
        models: ['gpt-4.1', 'gpt-4.1-mini'],
        model_found: true,
      });

    render(
      <SettingsView {...makeStandaloneProps({ initialTab: 'providers', onTestProvider })} />
    );

    // 1. Success populates dropdown & shows Thai status
    fireEvent.click(screen.getByRole('button', { name: /^NVIDIA/ }));
    fireEvent.click(screen.getByTestId('provider-test-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('provider-test-result')).toHaveTextContent(
        'เชื่อมต่อได้ · 35 ms · 2 โมเดล'
      );
    });

    const optionsList = screen.getByTestId('provider-model-options');
    expect(optionsList).toHaveTextContent('meta/llama-3.3-70b-instruct');
    expect(optionsList).toHaveTextContent('qwen/qwen2.5-72b-instruct');

    // Selecting option updates model input and closes dropdown
    fireEvent.click(screen.getByRole('option', { name: 'meta/llama-3.3-70b-instruct' }));
    const modelInput = screen.getByTestId('provider-model-select') as HTMLInputElement;
    expect(modelInput.value).toBe('meta/llama-3.3-70b-instruct');
    expect(screen.queryByTestId('provider-model-warning')).not.toBeInTheDocument();

    // Typing a custom model not in fetched list shows warning
    fireEvent.change(modelInput, { target: { value: 'custom-unlisted-model' } });
    expect(modelInput.value).toBe('custom-unlisted-model');
    expect(screen.getByTestId('provider-model-warning')).toHaveTextContent(
      'ไม่พบโมเดลนี้ในรายการของผู้ให้บริการ'
    );

    // 2. Error codes render exact Thai errors
    fireEvent.click(screen.getByTestId('provider-test-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('provider-test-result')).toHaveTextContent(
        'API key ไม่ถูกต้องหรือไม่มีสิทธิ์'
      );
    });

    fireEvent.click(screen.getByTestId('provider-test-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('provider-test-result')).toHaveTextContent(
        'ไม่พบ endpoint นี้ ตรวจ URL'
      );
    });

    fireEvent.click(screen.getByTestId('provider-test-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('provider-test-result')).toHaveTextContent('เชื่อมต่อไม่ทันเวลา');
    });

    fireEvent.click(screen.getByTestId('provider-test-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('provider-test-result')).toHaveTextContent('ต่อเครือข่ายไม่ได้');
    });

    // 3. Saved provider test sends provider_key only (no secret) and renders inline result
    fireEvent.click(screen.getByTestId('saved-provider-test-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('saved-provider-test-result')).toHaveTextContent(
        'เชื่อมต่อได้ · 18 ms · 2 โมเดล'
      );
    });
    expect(onTestProvider).toHaveBeenLastCalledWith({ provider_key: 'openai-gpt' });
  });

  it('clears API key, test result, and fetched models when switching presets but keeps them when re-clicking the same preset', async () => {
    const onTestProvider = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        latency_ms: 25,
        models: ['custom-model-a', 'custom-model-b'],
      })
      .mockResolvedValueOnce({
        ok: true,
        latency_ms: 30,
        models: ['nvidia/llama-3.3-70b-instruct'],
      });

    render(
      <SettingsView {...makeStandaloneProps({ initialTab: 'providers', onTestProvider })} />
    );

    // 1. Start on Custom, type key, and test connection
    fireEvent.click(screen.getByRole('button', { name: /^กำหนดเอง/ }));
    const apiKeyInput = screen.getByPlaceholderText('วาง API Key ที่นี่') as HTMLInputElement;
    fireEvent.change(apiKeyInput, { target: { value: 'custom-secret-key' } });
    fireEvent.click(screen.getByTestId('provider-test-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('provider-test-result')).toHaveTextContent(
        'เชื่อมต่อได้ · 25 ms · 2 โมเดล'
      );
    });
    expect(screen.getByTestId('provider-model-options')).toHaveTextContent('custom-model-a');

    // Re-clicking the same preset (Custom) preserves key, test result, and fetched models
    fireEvent.click(screen.getByRole('button', { name: /^กำหนดเอง/ }));
    expect(apiKeyInput.value).toBe('custom-secret-key');
    expect(screen.getByTestId('provider-test-result')).toBeInTheDocument();
    expect(screen.getByTestId('provider-model-options')).toHaveTextContent('custom-model-a');

    // 2. Switching preset to NVIDIA clears API key, result, and fetched model list
    fireEvent.click(screen.getByRole('button', { name: /^NVIDIA/ }));
    expect((screen.getByPlaceholderText('วาง API Key ที่นี่') as HTMLInputElement).value).toBe('');
    expect(screen.queryByTestId('provider-test-result')).not.toBeInTheDocument();
    expect(screen.queryByTestId('provider-model-options')).not.toBeInTheDocument();
    expect(screen.queryByTestId('provider-model-dropdown-toggle')).not.toBeInTheDocument();

    // 3. Type NVIDIA key, test connection, re-click NVIDIA (keeps), then switch to Custom (clears)
    fireEvent.change(screen.getByPlaceholderText('วาง API Key ที่นี่'), {
      target: { value: 'nvapi-secret-key' },
    });
    fireEvent.click(screen.getByTestId('provider-test-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('provider-test-result')).toHaveTextContent(
        'เชื่อมต่อได้ · 30 ms · 1 โมเดล'
      );
    });
    expect(screen.getByTestId('provider-model-options')).toHaveTextContent(
      'nvidia/llama-3.3-70b-instruct'
    );

    fireEvent.click(screen.getByRole('button', { name: /^NVIDIA/ }));
    expect((screen.getByPlaceholderText('วาง API Key ที่นี่') as HTMLInputElement).value).toBe(
      'nvapi-secret-key'
    );
    expect(screen.getByTestId('provider-test-result')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^กำหนดเอง/ }));
    expect((screen.getByPlaceholderText('วาง API Key ที่นี่') as HTMLInputElement).value).toBe('');
    expect(screen.queryByTestId('provider-test-result')).not.toBeInTheDocument();
    expect(screen.queryByTestId('provider-model-options')).not.toBeInTheDocument();
    expect(screen.queryByTestId('provider-model-dropdown-toggle')).not.toBeInTheDocument();
  });

  it('renders Settings update card across unsupported, up-to-date, available, and error states', () => {
    const onCheckForUpdate = vi.fn();
    const onSetUpdateAutoCheck = vi.fn();
    const onOpenReleasePage = vi.fn();
    const onOpenWhatsNew = vi.fn();

    // 1. No shell / unsupported dev build
    const { rerender } = render(
      <SettingsView
        {...makeStandaloneProps({
          initialTab: 'machine',
          lang: 'en',
          updateState: null,
          onCheckForUpdate,
          onSetUpdateAutoCheck,
        })}
      />
    );

    const card = screen.getByTestId('settings-update-card');
    expect(card).toHaveTextContent(/not supported/i);
    expect(screen.getByTestId('settings-update-check')).toBeDisabled();
    expect(screen.getByTestId('settings-update-autocheck')).toBeDisabled();

    // 2. Up to date state
    rerender(
      <SettingsView
        {...makeStandaloneProps({
          initialTab: 'machine',
          lang: 'en',
          updateState: {
            supported: true,
            current_version: '0.1.2',
            auto_check: true,
            checking: false,
            last_checked_at: '2026-12-14T08:30:00Z',
            available: false,
            skipped: false,
            phase: 'idle',
          },
          onCheckForUpdate,
          onSetUpdateAutoCheck,
        })}
      />
    );

    expect(card).toHaveTextContent(/v0\.1\.2/);
    expect(card).toHaveTextContent(/up to date/i);
    expect(screen.getByTestId('settings-update-check')).toBeEnabled();
    expect(screen.getByTestId('settings-update-autocheck')).toBeEnabled();
    expect(screen.getByTestId('settings-update-autocheck')).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(screen.getByTestId('settings-update-check'));
    expect(onCheckForUpdate).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('settings-update-autocheck'));
    expect(onSetUpdateAutoCheck).toHaveBeenCalledWith(false);

    // 3. Update available state
    rerender(
      <SettingsView
        {...makeStandaloneProps({
          initialTab: 'machine',
          lang: 'en',
          updateState: {
            supported: true,
            current_version: '0.1.1',
            auto_check: true,
            checking: false,
            last_checked_at: '2026-12-14T08:30:00Z',
            available: true,
            skipped: false,
            latest: {
              version: '0.1.2',
              tag: 'v0.1.2',
              html_url: 'https://github.com/apw-dev/apw-agent/releases/tag/v0.1.2',
              installer: {
                name: 'APW-Setup-0.1.2.exe',
                url: 'https://github.com/apw-dev/apw-agent/releases/download/v0.1.2/APW-Setup-0.1.2.exe',
                size: 100,
              },
            },
            phase: 'idle',
          },
          onCheckForUpdate,
          onSetUpdateAutoCheck,
          onOpenReleasePage,
          onOpenWhatsNew,
        })}
      />
    );

    expect(card).toHaveTextContent(/0\.1\.2/);
    fireEvent.click(screen.getByRole('button', { name: /what's new/i }));
    expect(onOpenWhatsNew).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /^update$/i }));
    expect(onOpenReleasePage).toHaveBeenCalledTimes(1);

    // 3b. Skipped version still shows available with (skipped)/(ข้ามไว้), What's new, and Update
    rerender(
      <SettingsView
        {...makeStandaloneProps({
          initialTab: 'machine',
          lang: 'en',
          updateState: {
            supported: true,
            current_version: '0.1.1',
            auto_check: true,
            checking: false,
            last_checked_at: '2026-12-14T08:30:00Z',
            available: true,
            skipped: true,
            latest: {
              version: '0.1.2',
              tag: 'v0.1.2',
              html_url: 'https://github.com/apw-dev/apw-agent/releases/tag/v0.1.2',
              installer: {
                name: 'APW-Setup-0.1.2.exe',
                url: 'https://github.com/apw-dev/apw-agent/releases/download/v0.1.2/APW-Setup-0.1.2.exe',
                size: 100,
              },
            },
            phase: 'idle',
          },
          onCheckForUpdate,
          onSetUpdateAutoCheck,
          onOpenReleasePage,
          onOpenWhatsNew,
        })}
      />
    );

    expect(card).toHaveTextContent('APW v0.1.2 is available');
    expect(screen.getByTestId('settings-update-skipped')).toHaveTextContent('(skipped)');
    fireEvent.click(screen.getByRole('button', { name: /what's new/i }));
    expect(onOpenWhatsNew).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: /^update$/i }));
    expect(onOpenReleasePage).toHaveBeenCalledTimes(2);

    // 4. Error state with quiet retry
    rerender(
      <SettingsView
        {...makeStandaloneProps({
          initialTab: 'machine',
          lang: 'th',
          updateState: {
            supported: true,
            current_version: '0.1.1',
            auto_check: true,
            checking: false,
            available: false,
            skipped: false,
            error: 'GitHub API rate limit exceeded (HTTP 403)',
            phase: 'idle',
          },
          onCheckForUpdate,
          onSetUpdateAutoCheck,
        })}
      />
    );

    expect(card).toHaveTextContent('GitHub API rate limit exceeded (HTTP 403)');
    fireEvent.click(screen.getByRole('button', { name: 'ลองใหม่' }));
    expect(onCheckForUpdate).toHaveBeenCalledTimes(2);
  });

  it('renders Settings update card Phase 2 download progress, ready install, and failed retry states', () => {
    const onDownloadUpdate = vi.fn();
    const onCancelDownload = vi.fn();
    const onInstallUpdate = vi.fn();
    const onOpenReleasePage = vi.fn();

    const baseLatest = {
      version: '0.1.2',
      tag: 'v0.1.2',
      html_url: 'https://github.com/apw-dev/apw-agent/releases/tag/v0.1.2',
      installer: {
        name: 'APW-Setup-0.1.2.exe',
        url: 'https://github.com/apw-dev/apw-agent/releases/download/v0.1.2/APW-Setup-0.1.2.exe',
        size: 200,
      },
    };

    const { rerender } = render(
      <SettingsView
        {...makeStandaloneProps({
          initialTab: 'machine',
          lang: 'en',
          updateState: {
            supported: true,
            current_version: '0.1.1',
            auto_check: true,
            checking: false,
            available: true,
            skipped: false,
            latest: baseLatest,
            phase: 'idle',
          },
          onDownloadUpdate,
          onCancelDownload,
          onInstallUpdate,
          onOpenReleasePage,
        })}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /^update$/i }));
    expect(onDownloadUpdate).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('settings-update-release-page'));
    expect(onOpenReleasePage).toHaveBeenCalledTimes(1);

    rerender(
      <SettingsView
        {...makeStandaloneProps({
          initialTab: 'machine',
          lang: 'en',
          updateState: {
            supported: true,
            current_version: '0.1.1',
            auto_check: true,
            checking: false,
            available: true,
            skipped: false,
            latest: baseLatest,
            phase: 'downloading',
            downloaded_bytes: 150,
            total_bytes: 200,
          },
          onDownloadUpdate,
          onCancelDownload,
          onInstallUpdate,
          onOpenReleasePage,
        })}
      />
    );

    expect(screen.getByTestId('update-download-progress')).toHaveTextContent('75%');
    fireEvent.click(screen.getByTestId('update-download-cancel'));
    expect(onCancelDownload).toHaveBeenCalledTimes(1);

    rerender(
      <SettingsView
        {...makeStandaloneProps({
          initialTab: 'machine',
          lang: 'en',
          updateState: {
            supported: true,
            current_version: '0.1.1',
            auto_check: true,
            checking: false,
            available: true,
            skipped: false,
            latest: baseLatest,
            phase: 'ready',
            downloaded_bytes: 200,
            total_bytes: 200,
          },
          onDownloadUpdate,
          onCancelDownload,
          onInstallUpdate,
          onOpenReleasePage,
        })}
      />
    );

    const installBtn = screen.getByTestId('update-install');
    expect(installBtn).toHaveTextContent('Install and restart');
    fireEvent.click(installBtn);
    expect(onInstallUpdate).toHaveBeenCalledTimes(1);

    rerender(
      <SettingsView
        {...makeStandaloneProps({
          initialTab: 'machine',
          lang: 'en',
          updateState: {
            supported: true,
            current_version: '0.1.1',
            auto_check: true,
            checking: false,
            available: true,
            skipped: false,
            latest: baseLatest,
            phase: 'failed',
            error: 'Download was damaged, try again',
          },
          onDownloadUpdate,
          onCancelDownload,
          onInstallUpdate,
          onOpenReleasePage,
        })}
      />
    );

    const card = screen.getByTestId('settings-update-card');
    expect(card).toHaveTextContent('Download was damaged, try again');
    fireEvent.click(screen.getByTestId('update-retry'));
    expect(onDownloadUpdate).toHaveBeenCalledTimes(2);
  });

  it('renders localized Thai/English messages for update error codes and falls back on unknown', () => {
    const latest = {
      version: '0.1.2',
      tag: 'v0.1.2',
      published_at: '2026-12-14T09:00:00Z',
      html_url: 'https://github.com/apw-dev/apw-agent/releases/tag/v0.1.2',
      notes: 'Release notes',
      installer: {
        name: 'APW-Setup-0.1.2.exe',
        url: 'https://github.com/apw-dev/apw-agent/releases/download/v0.1.2/APW-Setup-0.1.2.exe',
        size: 200,
      },
    };
    const onCheckForUpdate = vi.fn();
    const onDownloadUpdate = vi.fn();
    const onOpenReleasePage = vi.fn();

    const { rerender } = render(
      <SettingsView
        {...makeStandaloneProps({
          initialTab: 'machine',
          lang: 'th',
          updateState: {
            supported: true,
            current_version: '0.1.1',
            auto_check: true,
            checking: false,
            available: true,
            skipped: false,
            latest,
            phase: 'failed',
            error_code: 'download_damaged',
            error: 'download was damaged, try again',
          },
          onCheckForUpdate,
          onDownloadUpdate,
          onOpenReleasePage,
        })}
      />
    );

    expect(screen.getByTestId('settings-update-status')).toHaveTextContent(
      'ไฟล์ที่ดาวน์โหลดเสียหาย ลองใหม่อีกครั้ง'
    );

    rerender(
      <SettingsView
        {...makeStandaloneProps({
          initialTab: 'machine',
          lang: 'th',
          updateState: {
            supported: true,
            current_version: '0.1.1',
            auto_check: true,
            checking: false,
            available: false,
            skipped: false,
            phase: 'idle',
            error_code: 'check_rate_limited',
            error: 'GitHub API rate limit exceeded (HTTP 403)',
          },
          onCheckForUpdate,
          onDownloadUpdate,
          onOpenReleasePage,
        })}
      />
    );
    expect(screen.getByTestId('settings-update-status')).toHaveTextContent(
      'GitHub จำกัดจำนวนครั้ง ลองใหม่ภายหลัง'
    );

    rerender(
      <SettingsView
        {...makeStandaloneProps({
          initialTab: 'machine',
          lang: 'en',
          updateState: {
            supported: true,
            current_version: '0.1.1',
            auto_check: true,
            checking: false,
            available: false,
            skipped: false,
            phase: 'idle',
            error_code: 'check_timeout',
            error: 'raw timeout',
          },
          onCheckForUpdate,
          onDownloadUpdate,
          onOpenReleasePage,
        })}
      />
    );
    expect(screen.getByTestId('settings-update-status')).toHaveTextContent('Update check timed out');

    rerender(
      <SettingsView
        {...makeStandaloneProps({
          initialTab: 'machine',
          lang: 'th',
          updateState: {
            supported: true,
            current_version: '0.1.1',
            auto_check: true,
            checking: false,
            available: true,
            skipped: false,
            latest,
            phase: 'failed',
            error_code: 'unknown',
            error: 'Fallback raw error message',
          },
          onCheckForUpdate,
          onDownloadUpdate,
          onOpenReleasePage,
        })}
      />
    );
    expect(screen.getByTestId('settings-update-status')).toHaveTextContent(
      'Fallback raw error message'
    );
  });
});
