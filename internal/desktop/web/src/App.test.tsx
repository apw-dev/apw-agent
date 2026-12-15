import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from './App';
import type {
  AgentProfile,
  ApprovalDecision,
  MCPCallLog,
  MCPStatusPayload,
  MCPThread,
  SessionSummary,
  TaskEvent,
  TaskJob,
  ToolApprovalRequest,
} from './lib/api';
import type { UpdateState } from './lib/shell';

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
  initialApprovals = [],
  initialRequireApwApproval = true,
  initialRequireAuth = false,
  daemonRunning = true,
  onFetch,
  onDeleteMcpThread,
  onRunPost,
}: {
  agents?: AgentProfile[];
  initialSessions?: SessionSummary[];
  mcpThreads?: MCPThread[];
  mcpCalls?: MCPCallLog[];
  mcpCurrentThreads?: Record<string, string>;
  initialApprovals?: ToolApprovalRequest[];
  initialRequireApwApproval?: boolean;
  initialRequireAuth?: boolean;
  daemonRunning?: boolean | (() => boolean);
  onFetch?: (path: string, method: string) => void;
  onDeleteMcpThread?: (id: string) => { status: number; body: unknown } | void;
  onRunPost?: (body: {
    request_id?: string;
    session_id?: string;
    agent_id?: string;
    instruction?: string;
    mode?: string;
  }) => TaskJob | void;
} = {}) {
  let sessions: SessionSummary[] = [...initialSessions];
  let liveMcpThreads: MCPThread[] = [...mcpThreads];
  let liveMcpCalls: MCPCallLog[] = [...mcpCalls];
  const liveMcpCurrentThreads: Record<string, string> = { ...mcpCurrentThreads };
  let livePendingApprovals: ToolApprovalRequest[] = [...initialApprovals];
  let storedJobs: TaskJob[] = [];
  const storedEventsByJob: Record<string, TaskEvent[]> = {};
  let seq = 0;

  const mcpStatusBase: Omit<MCPStatusPayload, 'threads' | 'recent_calls' | 'current_threads'> = {
    running: false,
    port: 0,
    configured_port: 18790,
    tunnel_running: false,
    cloudflared_installed: false,
    require_auth: initialRequireAuth,
    require_apw_approval: initialRequireApwApproval,
    run_command_enabled: false,
    token: '',
    auto_start: false,
    agents: [],
    tools: [],
  };

  const sessionPosts: Array<{ kind?: string; agent?: string; reuse_empty?: boolean }> = [];
  const approvalDecisions: Array<{ id: string; decision: ApprovalDecision }> = [];
  const mcpSettingPosts: Array<Record<string, unknown>> = [];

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
    if (path === '/v1/tasks') {
      return jsonResponse({ tasks: storedJobs });
    }
    if (path.startsWith('/v1/tasks/') && path.endsWith('/events')) {
      const id = decodeURIComponent(path.slice('/v1/tasks/'.length, -'/events'.length));
      return jsonResponse({ events: storedEventsByJob[id] || [] });
    }
    if (path.startsWith('/v1/tasks/') && method === 'GET') {
      const id = decodeURIComponent(path.slice('/v1/tasks/'.length));
      const found = storedJobs.find((j) => j.id === id);
      return found ? jsonResponse(found) : jsonResponse({ error: 'not found' }, 404);
    }
    if (path === '/api/run' && method === 'POST') {
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
        request_id?: string;
        session_id?: string;
        agent_id?: string;
        instruction?: string;
        mode?: string;
      };
      seq += 1;
      const defaultJob: TaskJob = {
        id: `task-test-${seq}`,
        session_id: body.session_id || '',
        ...(body.agent_id ? { agent_id: body.agent_id } : {}),
        instruction: body.instruction || '',
        mode: body.mode || 'execute',
        status: 'succeeded',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        report: {
          task_id: `task-test-${seq}`,
          ...(body.agent_id ? { agent_id: body.agent_id } : {}),
          passed: true,
          answered: true,
          summary: body.agent_id ? `Direct reply from ${body.agent_id}` : 'Team reply from CEO',
        },
      };
      const job = onRunPost?.(body) || defaultJob;
      storedJobs = [job, ...storedJobs];
      storedEventsByJob[job.id] = [
        {
          seq: 1,
          task_id: job.id,
          stage: 'analyzing',
          message: 'Started',
          data: body.agent_id ? { agent_id: body.agent_id } : {},
        },
      ];
      return jsonResponse(job);
    }
    if (path === '/api/approvals' && method === 'GET') {
      return jsonResponse({ pending: livePendingApprovals, always_allowed: [] });
    }
    if (path.startsWith('/api/approvals/') && path.endsWith('/decide') && method === 'POST') {
      const id = decodeURIComponent(path.slice('/api/approvals/'.length, -'/decide'.length));
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { decision: ApprovalDecision };
      approvalDecisions.push({ id, decision: body.decision });
      livePendingApprovals = livePendingApprovals.filter((a) => a.id !== id);
      return jsonResponse({ id, status: `approved_${body.decision}` });
    }
    if (path === '/api/mcp' && method === 'POST') {
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<string, unknown>;
      mcpSettingPosts.push(body);
      if (body.action === 'update_settings' && typeof body.require_apw_approval === 'boolean') {
        mcpStatusBase.require_apw_approval = body.require_apw_approval;
      }
      return jsonResponse({
        ...mcpStatusBase,
        recent_calls: liveMcpCalls,
        threads: liveMcpThreads,
        current_threads: { ...liveMcpCurrentThreads },
      });
    }
    if (path === '/api/mcp') {
      return jsonResponse({
        ...mcpStatusBase,
        recent_calls: liveMcpCalls,
        threads: liveMcpThreads,
        current_threads: { ...liveMcpCurrentThreads },
      });
    }
    if (path.startsWith('/api/mcp/threads/') && path.endsWith('/delete') && method === 'POST') {
      const id = decodeURIComponent(path.slice('/api/mcp/threads/'.length, -'/delete'.length));
      const removeThread = () => {
        liveMcpThreads = liveMcpThreads.filter((t) => t.id !== id);
        liveMcpCalls = liveMcpCalls.filter((c) => c.thread_id !== id);
        for (const [k, v] of Object.entries(liveMcpCurrentThreads)) {
          if (v === id) delete liveMcpCurrentThreads[k];
        }
      };
      const custom = onDeleteMcpThread?.(id);
      if (custom) {
        if (custom.status >= 200 && custom.status < 300) {
          removeThread();
        }
        return jsonResponse(custom.body, custom.status);
      }
      removeThread();
      return jsonResponse({ id, deleted: true });
    }
    if (path === '/api/mcp/thread') {
      const id = url.searchParams.get('id') || '';
      const thread = liveMcpThreads.find((t) => t.id === id) || liveMcpThreads[0];
      const calls = [...liveMcpCalls].filter((c) => !id || c.thread_id === id).reverse();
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

  return { sessionPosts, approvalDecisions, mcpSettingPosts };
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

  it('(h) confirms deleting selected MCP thread via hover trash button, calls API, removes row, and resets to empty chat', async () => {
    const deleteCalls: string[] = [];
    const thread: MCPThread = {
      id: 'mcpt_del_active',
      agent_id: 'ceo',
      agent_name: 'CEO Orchestrator',
      title: 'Inspect sidebar layout',
      started_at: '2026-12-14T08:00:00Z',
      last_at: '2026-12-14T08:05:00Z',
      call_count: 1,
    };
    const calls: MCPCallLog[] = [
      {
        id: 'call_del_1',
        timestamp: '2026-12-14T08:05:00Z',
        agent_id: 'ceo',
        agent_name: 'CEO Orchestrator',
        thread_id: 'mcpt_del_active',
        tool: 'read_file',
        kind: 'inspect',
        status: 'done',
        success: true,
        duration_ms: 8,
      },
    ];

    setupAppFetchMock({
      mcpThreads: [thread],
      mcpCalls: calls,
      mcpCurrentThreads: { ceo: 'mcpt_del_active' },
      onFetch: (path, method) => {
        if (path.endsWith('/delete') && method === 'POST') {
          deleteCalls.push(path);
        }
      },
    });

    render(<App />);

    const mcpRow = await screen.findByTestId('mcp-thread-item');
    fireEvent.click(mcpRow);
    await waitFor(() => {
      expect(screen.queryByTestId('workspace-empty-state')).not.toBeInTheDocument();
      expect(screen.getByTestId('mcp-thread-item')).toHaveAttribute('data-active', 'true');
    });

    fireEvent.click(within(mcpRow).getByTestId('delete-mcp-thread-btn'));
    const dialog = await screen.findByTestId('confirm-delete-mcp-thread');
    expect(dialog).toHaveTextContent('ลบแชทนี้? ข้อความและผลงานในแชทจะหายถาวร กู้คืนไม่ได้');

    fireEvent.click(within(dialog).getByRole('button', { name: 'ลบ' }));

    await waitFor(() => {
      expect(deleteCalls).toEqual(['/api/mcp/threads/mcpt_del_active/delete']);
      expect(screen.queryByTestId('confirm-delete-mcp-thread')).not.toBeInTheDocument();
      expect(screen.queryByTestId('mcp-thread-item')).not.toBeInTheDocument();
      expect(screen.getByTestId('workspace-empty-state')).toBeInTheDocument();
    });
  });

  it('(i) cancels MCP thread deletion without calling backend and preserves row', async () => {
    const deleteCalls: string[] = [];
    const thread: MCPThread = {
      id: 'mcpt_keep',
      agent_id: 'ceo',
      agent_name: 'CEO Orchestrator',
      title: 'Keep me',
      started_at: '2026-12-14T08:00:00Z',
      last_at: '2026-12-14T08:05:00Z',
      call_count: 1,
    };

    setupAppFetchMock({
      mcpThreads: [thread],
      onFetch: (path, method) => {
        if (path.includes('/api/mcp/threads/') && path.endsWith('/delete') && method === 'POST') {
          deleteCalls.push(path);
        }
      },
    });

    render(<App />);
    const mcpRow = await screen.findByTestId('mcp-thread-item');
    fireEvent.click(within(mcpRow).getByTestId('delete-mcp-thread-btn'));

    const dialog = await screen.findByTestId('confirm-delete-mcp-thread');
    fireEvent.click(within(dialog).getByRole('button', { name: 'ยกเลิก' }));

    await waitFor(() => {
      expect(screen.queryByTestId('confirm-delete-mcp-thread')).not.toBeInTheDocument();
    });
    expect(deleteCalls).toHaveLength(0);
    expect(screen.getByTestId('mcp-thread-item')).toHaveAttribute('data-mcp-thread-id', 'mcpt_keep');
  });

  it('(j) supports deleting active MCP thread from header menu and displays running-thread backend error', async () => {
    let failConflict = true;
    const thread: MCPThread = {
      id: 'mcpt_menu_del',
      agent_id: 'ceo',
      agent_name: 'CEO Orchestrator',
      title: 'Running MCP task',
      started_at: '2026-12-14T08:00:00Z',
      last_at: '2026-12-14T08:05:00Z',
      call_count: 1,
    };

    setupAppFetchMock({
      mcpThreads: [thread],
      mcpCurrentThreads: { ceo: 'mcpt_menu_del' },
      onDeleteMcpThread: () => {
        if (failConflict) {
          return {
            status: 409,
            body: {
              error: 'thread_running',
              message: 'cannot delete MCP thread while a call is running',
            },
          };
        }
      },
    });

    render(<App />);
    const mcpRow = await screen.findByTestId('mcp-thread-item');
    fireEvent.click(mcpRow);

    await waitFor(() => {
      expect(screen.getByTestId('workspace-more-menu')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('workspace-more-menu'));
    fireEvent.click(screen.getByTestId('mcp-thread-delete-menu-item'));

    const dialog = await screen.findByTestId('confirm-delete-mcp-thread');
    fireEvent.click(within(dialog).getByRole('button', { name: 'ลบ' }));

    await waitFor(() => {
      expect(screen.getByTestId('delete-mcp-thread-error')).toHaveTextContent(
        'cannot delete MCP thread while a call is running'
      );
    });
    // Row stays while error is displayed
    expect(screen.getByTestId('mcp-thread-item')).toBeInTheDocument();

    // Retry once running call settles -> succeeds and clears active view
    failConflict = false;
    fireEvent.click(within(dialog).getByRole('button', { name: 'ลบ' }));

    await waitFor(() => {
      expect(screen.queryByTestId('confirm-delete-mcp-thread')).not.toBeInTheDocument();
      expect(screen.queryByTestId('mcp-thread-item')).not.toBeInTheDocument();
      expect(screen.getByTestId('workspace-empty-state')).toBeInTheDocument();
    });
  });

  it('(k) sends agent_id on POST /api/run in chat-with-agent mode, labels the card with that agent, and keeps CEO label in team mode', async () => {
    const nvidiaAgent: AgentProfile = {
      id: 'nvidia-tester',
      name: 'ทดสอบ Nvidia',
      role: 'QA Specialist',
      tier: 'specialist',
      provider: 'nvidia-api',
      avatar: 'diamond',
      expression: 'sparkle',
      color: '#10B981',
    };
    const runPosts: Array<{
      request_id?: string;
      session_id?: string;
      agent_id?: string;
      instruction?: string;
      mode?: string;
    }> = [];

    setupAppFetchMock({
      agents: [LEAD_AGENT, nvidiaAgent],
      onRunPost: (body) => {
        runPosts.push(body);
        return undefined;
      },
    });

    render(<App />);

    // 1. Default team mode: sends no agent_id and labels the card CEO Orchestrator
    const composer = await screen.findByTestId('composer-input');
    fireEvent.change(composer, { target: { value: 'Plan team feature' } });
    fireEvent.click(screen.getByTestId('composer-send-btn'));

    await waitFor(() => {
      expect(runPosts).toHaveLength(1);
    });
    expect(runPosts[0].agent_id).toBeUndefined();

    const teamCard = await screen.findByTestId('task-card');
    expect(within(teamCard).getByText('CEO Orchestrator')).toBeInTheDocument();

    // 2. Switch to specialist agent via agent picker ("chat with agent") and send small talk
    fireEvent.click(screen.getByTestId('workspace-agent-picker'));
    let nvidiaOption: HTMLElement | undefined;
    await waitFor(() => {
      nvidiaOption = screen
        .getAllByTestId('workspace-agent-option')
        .find((el) => el.getAttribute('data-agent-id') === 'nvidia-tester');
      expect(nvidiaOption).toBeDefined();
    });
    fireEvent.click(nvidiaOption!);

    const directInput = screen.getByTestId('composer-input');
    fireEvent.change(directInput, { target: { value: 'ทดสอบ' } });
    fireEvent.click(screen.getByTestId('composer-send-btn'));

    await waitFor(() => {
      expect(runPosts).toHaveLength(2);
    });
    expect(runPosts[1].agent_id).toBe('nvidia-tester');

    await waitFor(() => {
      expect(screen.getByText('Direct reply from nvidia-tester')).toBeInTheDocument();
    });

    const mainPane = screen.getByRole('main');
    const replyBubble = within(mainPane).getByText('Direct reply from nvidia-tester');
    const specialistCard = replyBubble.closest('[data-testid="task-card"]') as HTMLElement;
    expect(specialistCard).not.toBeNull();
    expect(within(specialistCard).getByText('ทดสอบ Nvidia')).toBeInTheDocument();
    expect(within(specialistCard).queryByText('CEO Orchestrator')).toBeNull();
  });

  it('(l) handles missing shell gracefully and shows/updates top banner from apw:update events', async () => {
    setupAppFetchMock();
    const { unmount } = render(<App />);

    await screen.findByTestId('workspace-sidebar');
    expect(screen.queryByTestId('update-banner')).not.toBeInTheDocument();

    // Open Settings -> Machine tab shows update card as not supported when shell is absent
    fireEvent.click(screen.getByTestId('nav-rail-settings-btn'));
    fireEvent.click(await screen.findByTestId('settings-nav-machine'));
    expect(screen.getByTestId('settings-update-card')).toHaveTextContent(/ไม่รองรับ/);
    expect(screen.getByTestId('settings-update-check')).toBeDisabled();

    unmount();

    // Now stub Wails desktop shell bindings + event subscription
    let updateHandler: ((payload: unknown) => void) | null = null;
    const latest012 = {
      version: '0.1.2',
      tag: 'v0.1.2',
      html_url: 'https://github.com/apw-dev/apw-agent/releases/tag/v0.1.2',
      notes: '## Release 0.1.2\n- Ready',
      installer: {
        name: 'APW-Setup-0.1.2.exe',
        url: 'https://github.com/apw-dev/apw-agent/releases/download/v0.1.2/APW-Setup-0.1.2.exe',
        size: 123,
      },
    };
    const skipped012State: UpdateState = {
      supported: true,
      current_version: '0.1.1',
      auto_check: true,
      checking: false,
      available: true,
      skipped: true,
      latest: latest012,
      phase: 'idle',
    };
    let currentUpdateState: UpdateState = {
      supported: true,
      current_version: '0.1.1',
      auto_check: true,
      checking: false,
      available: false,
      skipped: false,
      phase: 'idle',
    };
    const getUpdateStateMock = vi.fn(async () => currentUpdateState);
    const openReleasePageMock = vi.fn().mockResolvedValue(undefined);
    const skipUpdateVersionMock = vi.fn(async (version: string) => {
      if (version === '0.1.2') {
        currentUpdateState = skipped012State;
      }
    });

    window.runtime = {
      EventsOn: vi.fn((eventName, cb) => {
        if (eventName === 'apw:update') {
          updateHandler = cb as (payload: unknown) => void;
        }
        return () => {
          if (eventName === 'apw:update') updateHandler = null;
        };
      }),
    };
    window.go = {
      main: {
        App: {
          ChooseWorkspace: vi.fn().mockResolvedValue(undefined),
          OpenWorkspace: vi.fn().mockResolvedValue(undefined),
          SetTheme: vi.fn().mockResolvedValue(undefined),
          GetUpdateState: getUpdateStateMock,
          OpenReleasePage: openReleasePageMock,
          SkipUpdateVersion: skipUpdateVersionMock,
        },
      },
    };

    try {
      setupAppFetchMock();
      render(<App />);
      await screen.findByTestId('workspace-sidebar');
      await waitFor(() => {
        expect(getUpdateStateMock).toHaveBeenCalledTimes(1);
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.queryByTestId('update-banner')).not.toBeInTheDocument();

      act(() => {
        updateHandler?.({
          supported: true,
          current_version: '0.1.1',
          auto_check: true,
          checking: false,
          available: true,
          skipped: false,
          latest: latest012,
          phase: 'idle',
        });
      });

      const banner = await screen.findByTestId('update-banner');
      expect(banner).toHaveTextContent('0.1.2');

      fireEvent.click(screen.getByTestId('update-banner-open'));
      expect(openReleasePageMock).toHaveBeenCalledTimes(1);

      const getStateCallsBeforeSkip = getUpdateStateMock.mock.calls.length;
      fireEvent.click(screen.getByTestId('update-banner-skip'));
      await waitFor(() => {
        expect(skipUpdateVersionMock).toHaveBeenCalledWith('0.1.2');
        expect(getUpdateStateMock.mock.calls.length).toBeGreaterThan(getStateCallsBeforeSkip);
        expect(screen.queryByTestId('update-banner')).not.toBeInTheDocument();
      });

      // Skipped event hides banner while Settings update card still shows 0.1.2 as available + (ข้ามไว้)
      act(() => {
        updateHandler?.(skipped012State);
      });

      expect(screen.queryByTestId('update-banner')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('nav-rail-settings-btn'));
      fireEvent.click(await screen.findByTestId('settings-nav-machine'));
      const settingsCard = screen.getByTestId('settings-update-card');
      expect(settingsCard).toHaveTextContent('0.1.2');
      expect(screen.getByTestId('settings-update-skipped')).toHaveTextContent('(ข้ามไว้)');

      // A newer unskipped version shows the banner again
      act(() => {
        updateHandler?.({
          supported: true,
          current_version: '0.1.1',
          auto_check: true,
          checking: false,
          available: true,
          skipped: false,
          latest: {
            version: '0.1.3',
            tag: 'v0.1.3',
            html_url: 'https://github.com/apw-dev/apw-agent/releases/tag/v0.1.3',
            notes: '## Release 0.1.3',
            installer: {
              name: 'APW-Setup-0.1.3.exe',
              url: 'https://github.com/apw-dev/apw-agent/releases/download/v0.1.3/APW-Setup-0.1.3.exe',
              size: 123,
            },
          },
          phase: 'idle',
        });
      });
      expect(await screen.findByTestId('update-banner')).toHaveTextContent('0.1.3');
    } finally {
      delete window.go;
      delete window.runtime;
    }
  });

  it('(m) handles Phase 2 update flow: progress, cancel, ready->install, running tasks confirm, failed+retry, and one-time toast ack', async () => {
    localStorage.setItem('apw_lang', 'en');
    let updateHandler: ((payload: unknown) => void) | null = null;
    const latest = {
      version: '0.1.2',
      tag: 'v0.1.2',
      html_url: 'https://github.com/apw-dev/apw-agent/releases/tag/v0.1.2',
      installer: {
        name: 'APW-Setup-0.1.2.exe',
        url: 'https://github.com/apw-dev/apw-agent/releases/download/v0.1.2/APW-Setup-0.1.2.exe',
        size: 1000,
      },
    };

    let currentState: UpdateState = {
      supported: true,
      current_version: '0.1.2',
      auto_check: true,
      checking: false,
      available: false,
      skipped: false,
      phase: 'idle',
      just_updated_to: '0.1.2',
    };

    const getUpdateStateMock = vi.fn(async () => currentState);
    const ackUpdatedNoticeMock = vi.fn(async () => {
      currentState = { ...currentState, just_updated_to: '' };
      updateHandler?.(currentState);
    });
    const downloadUpdateMock = vi.fn(async (): Promise<UpdateState> => {
      currentState = {
        supported: true,
        current_version: '0.1.1',
        auto_check: true,
        checking: false,
        available: true,
        skipped: false,
        latest,
        phase: 'downloading',
        downloaded_bytes: 0,
        total_bytes: 1000,
      };
      return currentState;
    });
    const cancelUpdateDownloadMock = vi.fn(async () => {
      currentState = {
        supported: true,
        current_version: '0.1.1',
        auto_check: true,
        checking: false,
        available: true,
        skipped: false,
        latest,
        phase: 'idle',
      };
    });
    const installUpdateMock = vi.fn(async (confirmRunning: boolean): Promise<UpdateState> => {
      if (!confirmRunning) {
        throw 'running_tasks:2';
      }
      currentState = {
        supported: true,
        current_version: '0.1.1',
        auto_check: true,
        checking: false,
        available: true,
        skipped: false,
        latest,
        phase: 'installing',
        downloaded_bytes: 1000,
        total_bytes: 1000,
      };
      return currentState;
    });

    window.runtime = {
      EventsOn: vi.fn((eventName, cb) => {
        if (eventName === 'apw:update') {
          updateHandler = cb as (payload: unknown) => void;
        }
        return () => {
          if (eventName === 'apw:update') updateHandler = null;
        };
      }),
    };
    window.go = {
      main: {
        App: {
          ChooseWorkspace: vi.fn().mockResolvedValue(undefined),
          OpenWorkspace: vi.fn().mockResolvedValue(undefined),
          SetTheme: vi.fn().mockResolvedValue(undefined),
          GetUpdateState: getUpdateStateMock,
          DownloadUpdate: downloadUpdateMock,
          CancelUpdateDownload: cancelUpdateDownloadMock,
          InstallUpdate: installUpdateMock,
          AckUpdatedNotice: ackUpdatedNoticeMock,
        },
      },
    };

    try {
      setupAppFetchMock();
      render(<App />);
      await screen.findByTestId('workspace-sidebar');

      // 1. One-time toast appears and calls AckUpdatedNotice once.
      const toast = await screen.findByTestId('updated-toast');
      expect(toast).toHaveTextContent('Updated to v0.1.2');
      await waitFor(() => {
        expect(ackUpdatedNoticeMock).toHaveBeenCalledTimes(1);
      });

      // 2. Emit available -> start download -> progress -> cancel.
      act(() => {
        currentState = {
          supported: true,
          current_version: '0.1.1',
          auto_check: true,
          checking: false,
          available: true,
          skipped: false,
          latest,
          phase: 'idle',
        };
        updateHandler?.(currentState);
      });

      fireEvent.click(await screen.findByTestId('update-banner-open'));
      await waitFor(() => {
        expect(downloadUpdateMock).toHaveBeenCalledTimes(1);
      });

      act(() => {
        currentState = {
          supported: true,
          current_version: '0.1.1',
          auto_check: true,
          checking: false,
          available: true,
          skipped: false,
          latest,
          phase: 'downloading',
          downloaded_bytes: 400,
          total_bytes: 1000,
        };
        updateHandler?.(currentState);
      });

      expect(screen.getByTestId('update-download-progress')).toHaveTextContent('40%');
      const stateCallsBeforeCancel = getUpdateStateMock.mock.calls.length;
      fireEvent.click(screen.getByTestId('update-download-cancel'));
      await waitFor(() => {
        expect(cancelUpdateDownloadMock).toHaveBeenCalledTimes(1);
        expect(getUpdateStateMock.mock.calls.length).toBeGreaterThan(stateCallsBeforeCancel);
      });

      // 3. Emit failed -> retry calls DownloadUpdate.
      act(() => {
        currentState = {
          supported: true,
          current_version: '0.1.1',
          auto_check: true,
          checking: false,
          available: true,
          skipped: false,
          latest,
          phase: 'failed',
          error: 'Download was damaged, try again',
        };
        updateHandler?.(currentState);
      });

      expect(screen.getByTestId('update-banner')).toHaveTextContent('Download was damaged, try again');
      fireEvent.click(screen.getByTestId('update-retry'));
      await waitFor(() => {
        expect(downloadUpdateMock).toHaveBeenCalledTimes(2);
      });

      // 4. Emit ready -> click install -> running tasks confirm dialog -> confirm calls InstallUpdate(true).
      act(() => {
        currentState = {
          supported: true,
          current_version: '0.1.1',
          auto_check: true,
          checking: false,
          available: true,
          skipped: false,
          latest,
          phase: 'ready',
          downloaded_bytes: 1000,
          total_bytes: 1000,
        };
        updateHandler?.(currentState);
      });

      fireEvent.click(await screen.findByTestId('update-install'));
      await waitFor(() => {
        expect(installUpdateMock).toHaveBeenCalledWith(false);
      });

      const confirmDialog = await screen.findByTestId('update-running-confirm');
      expect(confirmDialog).toHaveTextContent(
        '2 running tasks will stop and can be resumed later. Install now?'
      );

      fireEvent.click(screen.getByTestId('update-running-confirm-ok'));
      await waitFor(() => {
        expect(installUpdateMock).toHaveBeenCalledWith(true);
      });
    } finally {
      delete window.go;
      delete window.runtime;
    }
  });

  it('(n) auto-hides updated-toast after 8s while calling AckUpdatedNotice once and supports manual close', async () => {
    vi.useFakeTimers();
    localStorage.setItem('apw_lang', 'en');
    let updateHandler: ((payload: unknown) => void) | null = null;
    let currentState: UpdateState = {
      supported: true,
      current_version: '0.1.2',
      auto_check: true,
      checking: false,
      available: false,
      skipped: false,
      phase: 'idle',
      just_updated_to: '0.1.2',
    };

    const getUpdateStateMock = vi.fn(async () => currentState);
    const ackUpdatedNoticeMock = vi.fn(async () => {
      currentState = { ...currentState, just_updated_to: '' };
      updateHandler?.(currentState);
    });

    window.runtime = {
      EventsOn: vi.fn((eventName, cb) => {
        if (eventName === 'apw:update') {
          updateHandler = cb as (payload: unknown) => void;
        }
        return () => {
          if (eventName === 'apw:update') updateHandler = null;
        };
      }),
    };
    window.go = {
      main: {
        App: {
          ChooseWorkspace: vi.fn().mockResolvedValue(undefined),
          OpenWorkspace: vi.fn().mockResolvedValue(undefined),
          SetTheme: vi.fn().mockResolvedValue(undefined),
          GetUpdateState: getUpdateStateMock,
          AckUpdatedNotice: ackUpdatedNoticeMock,
        },
      },
    };

    try {
      setupAppFetchMock();
      render(<App />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(screen.getByTestId('updated-toast')).toHaveTextContent('Updated to v0.1.2');
      expect(ackUpdatedNoticeMock).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(7900);
        await Promise.resolve();
      });
      expect(screen.getByTestId('updated-toast')).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
        await Promise.resolve();
      });
      expect(screen.queryByTestId('updated-toast')).not.toBeInTheDocument();
      expect(ackUpdatedNoticeMock).toHaveBeenCalledTimes(1);

      // Manual close button still hides toast immediately before 8s elapses.
      cleanup();
      currentState = { ...currentState, just_updated_to: '0.1.3' };
      ackUpdatedNoticeMock.mockClear();
      render(<App />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(screen.getByTestId('updated-toast')).toHaveTextContent('Updated to v0.1.3');
      expect(ackUpdatedNoticeMock).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(screen.queryByTestId('updated-toast')).not.toBeInTheDocument();
    } finally {
      cleanup();
      vi.useRealTimers();
      delete window.go;
      delete window.runtime;
    }
  });

  it('(o) renders pending approval dock in chat, resolves agent_edits via API, and toggles Full allow via confirmation & one-click off', async () => {
    localStorage.setItem('apw_lang', 'en');
    const mock = setupAppFetchMock({
      initialApprovals: [
        {
          id: 'appr-app-1',
          task_id: 'mcp:builder',
          tool_name: 'MCP Write File',
          command: 'write src/App.tsx',
          target_path: 'src/App.tsx',
          description: 'Write src/App.tsx',
          status: 'pending',
          created_at: '2026-12-14T09:00:00Z',
        },
      ],
      initialRequireApwApproval: true,
      initialRequireAuth: false,
    });

    render(<App />);
    const card = await screen.findByTestId('approval-request-card');
    const dock = screen.getByTestId('chat-approval-dock');
    expect(within(dock).getByTestId('approval-request-card')).toBe(card);
    expect(within(card).getByTestId('approval-agent-name')).toHaveTextContent('Core Builder');

    fireEvent.click(within(card).getByTestId('approval-decide-agent-edits'));
    await waitFor(() => {
      expect(mock.approvalDecisions).toEqual([{ id: 'appr-app-1', decision: 'agent_edits' }]);
      expect(screen.queryByTestId('chat-pending-approvals')).toBeNull();
    });

    fireEvent.click(screen.getByTestId('full-allow-enable-btn'));
    const confirmDialog = screen.getByTestId('full-allow-confirm');
    expect(within(confirmDialog).getByTestId('full-allow-no-auth-warning')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('full-allow-confirm-submit'));
    await waitFor(() => {
      expect(mock.mcpSettingPosts).toContainEqual({
        action: 'update_settings',
        require_apw_approval: false,
      });
    });

    const offBadge = await screen.findByTestId('full-allow-active-badge');
    fireEvent.click(offBadge);
    await waitFor(() => {
      expect(mock.mcpSettingPosts).toContainEqual({
        action: 'update_settings',
        require_apw_approval: true,
      });
    });
  });
});
