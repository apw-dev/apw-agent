import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from './App';
import type { AgentProfile, MCPCallLog, MCPStatusPayload, MCPThread, SessionSummary } from './lib/api';

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const LEAD_AGENT: AgentProfile = {
  id: 'ceo',
  name: 'CEO Orchestrator',
  role: 'Lead Coordinator',
  tier: 'ceo',
  is_lead: true,
  avatar: 'dolphin',
  expression: 'pill',
  color: '#5EB2F7',
};

const BUILDER_AGENT: AgentProfile = {
  id: 'builder',
  name: 'Core Builder',
  role: 'Go Engineer',
  tier: 'specialist',
  avatar: 'cube',
  expression: 'happy',
  color: '#38BDF8',
};

function setupAppFetchMock({
  agents = [LEAD_AGENT, BUILDER_AGENT],
  initialSessions = [],
  mcpThreads = [],
  mcpCalls = [],
  mcpCurrentThreads = {},
  daemonRunning = true,
  onFetch,
}: {
  agents?: AgentProfile[];
  initialSessions?: SessionSummary[];
  mcpThreads?: MCPThread[];
  mcpCalls?: MCPCallLog[];
  mcpCurrentThreads?: Record<string, string>;
  daemonRunning?: boolean | (() => boolean);
  onFetch?: (path: string, method: string) => void;
} = {}) {
  let sessions: SessionSummary[] = [...initialSessions];
  let seq = 0;

  const mcpStatus: MCPStatusPayload = {
    running: false,
    port: 0,
    configured_port: 18790,
    tunnel_running: false,
    cloudflared_installed: false,
    require_auth: false,
    token: '',
    auto_start: false,
    agents: [],
    tools: [],
    recent_calls: mcpCalls,
    threads: mcpThreads,
    current_threads: mcpCurrentThreads,
  };

  const sessionPosts: Array<{ kind?: string; agent?: string; reuse_empty?: boolean }> = [];

  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
    const url = new URL(rawUrl, 'http://localhost');
    const path = url.pathname;
    const method = (init?.method || 'GET').toUpperCase();
    onFetch?.(path, method);

    if (path === '/api/status') {
      const isDaemonRunning = typeof daemonRunning === 'function' ? daemonRunning() : daemonRunning;
      return jsonResponse({
        version: '0.2.0',
        brain1_name: 'Reflex',
        brain1_state: 'Available',
        brain1_latency_ms: 10,
        brain2_name: 'Architect',
        brain2_state: 'Standby',
        daemon_running: isDaemonRunning,
        daemon_pid: isDaemonRunning ? 101 : 0,
        skills_loaded: 0,
        workspace: 'D:/repo',
        stack: 'TypeScript',
        trusted: true,
        sandbox_mode: 'off',
        instructions_loaded: false,
        instructions_path: '',
        instructions_lines: 0,
        instructions_size: 0,
      });
    }
    if (path === '/api/models') {
      return jsonResponse({
        lead_agent_id: '',
        architect: 'm',
        reflex: 'm',
        approval: 'ask',
        sandbox_mode: 'off',
        providers: [{ key: 'm', type: 'mock', model: 'APW Engine' }],
      });
    }
    if (path === '/api/agents') {
      return jsonResponse({ agents, lead_agent_id: '' });
    }
    if (path === '/api/agent-templates') {
      return jsonResponse({ templates: [] });
    }
    if (path === '/api/files') {
      return jsonResponse({ files: [] });
    }
    if (path === '/api/terminal') {
      return jsonResponse({ workspace: 'D:/repo', scripts: [], sessions: [], active_ports: [] });
    }
    if (path === '/api/approvals') {
      return jsonResponse({ pending: [], always_allowed: [] });
    }
    if (path === '/v1/tasks') {
      return jsonResponse({ tasks: [] });
    }
    if (path === '/api/mcp') {
      return jsonResponse(mcpStatus);
    }
    if (path === '/api/mcp/thread') {
      const id = url.searchParams.get('id') || '';
      const thread = mcpThreads.find((t) => t.id === id) || mcpThreads[0];
      const calls = [...mcpCalls].filter((c) => !id || c.thread_id === id).reverse();
      return jsonResponse({ thread, calls });
    }
    if (path === '/api/sessions' && method === 'GET') {
      return jsonResponse(sessions);
    }
    if (path === '/api/sessions' && method === 'POST') {
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
        kind?: 'direct' | 'group';
        agent?: string;
        reuse_empty?: boolean;
      };
      sessionPosts.push(body);
      const kind = body.kind || 'direct';
      const agent = kind === 'group' ? '' : body.agent || 'ceo';
      if (body.reuse_empty) {
        const reusable = sessions.find(
          (s) => s.turn_count === 0 && (s.kind || 'direct') === kind && (kind === 'group' || (s.agent || '') === agent)
        );
        if (reusable) {
          return jsonResponse({ id: reusable.id });
        }
      }
      seq += 1;
      const id = `conv-test-${seq}`;
      sessions = [
        {
          id,
          updated_at: new Date(Date.now() + seq * 1000).toISOString(),
          turn_count: 0,
          last_instruction: '',
          kind,
          agent,
        },
        ...sessions,
      ];
      return jsonResponse({ id });
    }
    if (path.startsWith('/api/sessions/') && method === 'GET') {
      const id = decodeURIComponent(path.slice('/api/sessions/'.length));
      return jsonResponse({ id, turns: [] });
    }
    return jsonResponse({});
  });

  return { sessionPosts };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('App chat clarity integration', () => {
  it('(a) new chat after viewing an MCP thread is empty and hides MCP cards', async () => {
    const thread: MCPThread = {
      id: 'mcpt_1',
      agent_id: 'ceo',
      agent_name: 'CEO Orchestrator',
      title: 'Existing MCP investigation',
      started_at: '2026-12-13T08:00:00Z',
      last_at: '2026-12-13T08:05:00Z',
      call_count: 1,
    };
    const calls: MCPCallLog[] = [
      {
        id: 'call_1',
        timestamp: '2026-12-13T08:05:00Z',
        agent_id: 'ceo',
        agent_name: 'CEO Orchestrator',
        thread_id: 'mcpt_1',
        tool: 'finish_turn',
        kind: 'finish',
        status: 'done',
        success: true,
        duration_ms: 10,
        output: 'Old Gemini summary card content',
      },
    ];

    setupAppFetchMock({
      mcpThreads: [thread],
      mcpCalls: calls,
      mcpCurrentThreads: { ceo: 'mcpt_1' },
    });

    render(<App />);

    const mcpRow = await screen.findByTestId('mcp-thread-item');
    expect(within(mcpRow).getByTestId('mcp-row-preview')).toHaveTextContent('Old Gemini summary card content');
    fireEvent.click(mcpRow);

    const mainPane = screen.getByRole('main');
    await waitFor(() => {
      expect(within(mainPane).getByTestId('mcp-chat-history-stream')).toBeInTheDocument();
    });
    expect(within(mainPane).getByTestId('mcp-finish-summary')).toHaveTextContent('Old Gemini summary card content');

    fireEvent.click(screen.getByTestId('new-conversation-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('session-item')).toBeInTheDocument();
    });
    expect(within(mainPane).queryByTestId('mcp-chat-history-stream')).toBeNull();
    expect(within(mainPane).queryByTestId('mcp-grouped-turn')).toBeNull();
    expect(within(mainPane).queryByTestId('mcp-finish-summary')).toBeNull();
    expect(within(mainPane).queryByText(/Old Gemini summary card content/)).toBeNull();
    expect(within(mainPane).getByTestId('workspace-empty-state')).toBeInTheDocument();

    const sidebar = screen.getByTestId('workspace-sidebar');
    expect(within(sidebar).getByTestId('mcp-row-preview')).toHaveTextContent('Old Gemini summary card content');
  });

  it('(b) shows mcp-live-banner during a live MCP call on a session and clicking Open selects the MCP thread', async () => {
    const liveThread: MCPThread = {
      id: 'mcpt_live',
      agent_id: 'ceo',
      agent_name: 'CEO Orchestrator',
      title: 'Live MCP call',
      started_at: '2026-12-13T08:00:00Z',
      last_at: '2026-12-13T08:05:00Z',
      call_count: 1,
    };
    const runningCall: MCPCallLog = {
      id: 'call_live_1',
      timestamp: new Date().toISOString(),
      agent_id: 'ceo',
      agent_name: 'CEO Orchestrator',
      thread_id: 'mcpt_live',
      tool: 'read_file',
      status: 'running',
      success: true,
      duration_ms: 0,
      file_path: 'src/App.tsx',
    };

    setupAppFetchMock({
      initialSessions: [
        {
          id: 'sess-existing',
          updated_at: '2026-12-13T09:00:00Z',
          turn_count: 0,
          last_instruction: '',
          kind: 'group',
          agent: '',
        },
      ],
      mcpThreads: [liveThread],
      mcpCalls: [runningCall],
      mcpCurrentThreads: { ceo: 'mcpt_live' },
    });

    render(<App />);

    const banner = await screen.findByTestId('mcp-live-banner');
    expect(banner).toHaveTextContent('Gemini กำลังทำงานผ่าน MCP');

    fireEvent.click(screen.getByTestId('mcp-live-open-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('mcp-chat-history-stream')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('mcp-live-banner')).toBeNull();
    expect(screen.getByTestId('mcp-thread-item')).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('mcp-thread-item')).toHaveAttribute('aria-current', 'true');
  });

  it('(c) agent-chat-btn opens workspace in direct mode for non-lead and team mode for lead', async () => {
    const { sessionPosts } = setupAppFetchMock();
    render(<App />);

    await screen.findByTestId('workspace-sidebar');

    // Go to Agents page and click Chat on non-lead specialist (builder)
    fireEvent.click(screen.getByTestId('sidebar-manage-agents-btn'));
    await screen.findByTestId('agent-manager');

    const builderChatBtn = screen
      .getAllByTestId('agent-chat-btn')
      .find((el) => el.getAttribute('data-agent-id') === 'builder')!;
    fireEvent.click(builderChatBtn);

    await waitFor(() => {
      expect(screen.getByTestId('workspace-agent-picker')).toHaveTextContent('Core Builder');
    });
    expect(sessionPosts[0]).toMatchObject({ kind: 'direct', agent: 'builder' });
    expect(screen.getByText('คุยเดี่ยว')).toBeInTheDocument();

    const activeDirectRow = screen
      .getAllByTestId('session-item')
      .find((el) => el.getAttribute('data-active') === 'true')!;
    expect(activeDirectRow).toHaveAttribute('aria-current', 'true');
    expect(activeDirectRow.querySelector('[data-testid="history-row-who"]')).toHaveTextContent('Core Builder');

    // Go back to Agents page and click Chat on lead CEO
    fireEvent.click(screen.getByTestId('sidebar-manage-agents-btn'));
    await screen.findByTestId('agent-manager');

    const ceoChatBtn = screen
      .getAllByTestId('agent-chat-btn')
      .find((el) => el.getAttribute('data-agent-id') === 'ceo')!;
    fireEvent.click(ceoChatBtn);

    await waitFor(() => {
      expect(screen.getByTestId('workspace-agent-picker')).toHaveTextContent('CEO Orchestrator + Agent Team');
    });
    expect(sessionPosts[1]).toMatchObject({ kind: 'group' });
    expect(screen.getByText('โหมดทีม: เปิด')).toBeInTheDocument();

    const activeGroupRow = screen
      .getAllByTestId('session-item')
      .find((el) => el.getAttribute('data-active') === 'true')!;
    expect(activeGroupRow.querySelector('[data-testid="history-row-who"]')).toHaveTextContent('CEO + ทีม');
  });

  it('(d & e) new-chat agent menu starts agent chats and history rows show who-lines for group, direct and MCP', async () => {
    const mcpThread: MCPThread = {
      id: 'mcpt_builder',
      agent_id: 'builder',
      agent_name: 'Core Builder',
      title: 'MCP builder thread',
      started_at: '2026-12-13T07:00:00Z',
      last_at: '2026-12-13T07:00:00Z',
      call_count: 1,
    };

    setupAppFetchMock({
      initialSessions: [
        {
          id: 'sess-group-1',
          updated_at: '2026-12-13T08:00:00Z',
          turn_count: 0,
          last_instruction: '',
          kind: 'group',
          agent: '',
        },
      ],
      mcpThreads: [mcpThread],
    });

    render(<App />);
    await screen.findByTestId('new-chat-agent-menu-btn');

    fireEvent.click(screen.getByTestId('new-chat-agent-menu-btn'));
    const options = screen.getAllByTestId('new-chat-agent-option');
    expect(options[0]).toHaveAttribute('data-agent-id', 'ceo');
    expect(options[0]).toHaveTextContent('CEO + ทีม');
    expect(options[1]).toHaveAttribute('data-agent-id', 'builder');
    expect(options[1]).toHaveTextContent('Core Builder');

    fireEvent.click(options[1]);
    fireEvent.click(within(screen.getByTestId('new-chat-agent-menu')).getByTestId('new-chat-create-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('workspace-agent-picker')).toHaveTextContent('Core Builder');
    });

    const sessionWhoTexts = screen
      .getAllByTestId('session-item')
      .map((el) => el.querySelector('[data-testid="history-row-who"]')?.textContent);
    expect(sessionWhoTexts).toContain('Core Builder');
    expect(sessionWhoTexts).toContain('CEO + ทีม');

    const mcpRow = screen.getByTestId('mcp-thread-item');
    expect(within(mcpRow).getByTestId('history-row-who')).toHaveTextContent(/^Core Builder$/);
    expect(within(mcpRow).getByTestId('mcp-row-tag')).toHaveTextContent(/^MCP$/);
    expect(within(mcpRow).getByTestId('mcp-avatar-badge')).toBeInTheDocument();
  });

  it('(f) resolves MCP thread with raw ceo id and empty agent_name to lead display name in sidebar row and chat header', async () => {
    const customLead: AgentProfile = {
      id: 'chief',
      name: 'Chief Planner',
      role: 'Lead Architect',
      tier: 'ceo',
      is_lead: true,
    };
    const mcpThread: MCPThread = {
      id: 'mcpt_ceo_raw',
      agent_id: 'ceo',
      agent_name: '',
      title: 'Inspect repository architecture',
      started_at: '2026-12-13T07:00:00Z',
      last_at: '2026-12-13T07:05:00Z',
      call_count: 1,
    };

    setupAppFetchMock({
      agents: [customLead, BUILDER_AGENT],
      mcpThreads: [mcpThread],
    });

    render(<App />);
    const mcpRow = await screen.findByTestId('mcp-thread-item');
    expect(within(mcpRow).getByTestId('history-row-who')).toHaveTextContent(/^Chief Planner$/);
    expect(within(mcpRow).getByTestId('history-row-who')).not.toHaveTextContent(/\bceo\b|MCP\s*·/);
    expect(within(mcpRow).getByTestId('mcp-row-tag')).toHaveTextContent(/^MCP$/);
    expect(within(mcpRow).getByTestId('mcp-avatar-badge')).toBeInTheDocument();

    fireEvent.click(mcpRow);
    await waitFor(() => {
      expect(screen.getByTestId('workspace-agent-picker')).toHaveTextContent('Chief Planner');
    });
  });

  it('(g) polls /api/status cheaply when daemon_running starts false and updates nav-rail-connection-dot', async () => {
    vi.useFakeTimers();
    try {
      let daemonRunning = false;
      let statusFetches = 0;
      let modelsFetches = 0;
      setupAppFetchMock({
        daemonRunning: () => daemonRunning,
        onFetch: (path) => {
          if (path === '/api/status') statusFetches += 1;
          if (path === '/api/models') modelsFetches += 1;
        },
      });

      const { unmount } = render(<App />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(statusFetches).toBe(1);
      expect(modelsFetches).toBe(1);
      expect(screen.getByTestId('nav-rail-connection-dot')).toHaveAttribute('title', 'connecting');

      daemonRunning = true;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(statusFetches).toBe(2);
      expect(modelsFetches).toBe(1);
      expect(screen.getByTestId('nav-rail-connection-dot')).toHaveAttribute('title', 'apwd ready');

      // Once daemon_running is true, polling switches from 5s to 30s
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
        await Promise.resolve();
      });
      expect(statusFetches).toBe(2);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_100);
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(statusFetches).toBe(3);
      expect(modelsFetches).toBe(1);

      unmount();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(35_000);
        await Promise.resolve();
      });
      expect(statusFetches).toBe(3);
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });
});
