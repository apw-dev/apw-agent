import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { AgentWorkspaceView } from './components/AgentWorkspaceView';
import { NavRail } from './components/NavRail';
import { McpGroupedTurnCard, groupMcpCallsIntoTurns } from './components/RichAgentTraceCard';
import { WorkspaceSidebar } from './components/WorkspaceSidebar';
import type {
  AgentProfile,
  ApprovalsPayload,
  MCPCallLog,
  MCPThread,
  SessionSummary,
  StatusPayload,
} from './lib/api';

function makeStatus(overrides: Partial<StatusPayload> = {}): StatusPayload {
  return {
    brain1_name: 'ceo',
    brain1_state: 'ready',
    brain1_latency_ms: 10,
    brain2_name: 'worker',
    brain2_state: 'ready',
    daemon_running: true,
    daemon_pid: 1234,
    skills_loaded: 0,
    workspace: 'D:/workspace/demo',
    stack: 'react',
    trusted: true,
    sandbox_mode: 'worktree',
    instructions_loaded: false,
    instructions_path: '',
    instructions_lines: 0,
    instructions_size: 0,
    ...overrides,
  };
}

const CEO_AGENT: AgentProfile = {
  id: 'ceo',
  name: 'CEO Orchestrator',
  role: 'Lead Coordinator',
  tier: 'ceo',
  is_lead: true,
  can_auto_hire: true,
};

const UI_AGENT: AgentProfile = {
  id: 'ui',
  name: 'UI Designer',
  role: 'Frontend Specialist',
  tier: 'specialist',
};

describe('UI declutter controls & persistence', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('keeps workspace-header minimal and houses secondary controls inside workspace-more-menu', () => {
    const onOpenSection = vi.fn();
    const onChangeRunMode = vi.fn();
    const onTrustWorkspace = vi.fn().mockResolvedValue(undefined);

    render(
      <AgentWorkspaceView
        lang="en"
        status={makeStatus({ trusted: false })}
        activeSession={null}
        turns={[]}
        job={null}
        events={[]}
        agents={[CEO_AGENT, UI_AGENT]}
        hiredAgents={[]}
        leadAgent={CEO_AGENT}
        activeAgent={CEO_AGENT}
        runMode="execute"
        isTeamMode={false}
        onChangeRunMode={onChangeRunMode}
        onToggleTeamMode={vi.fn()}
        onSelectAgent={vi.fn()}
        onSendMessage={vi.fn().mockResolvedValue(undefined)}
        onCancelJob={vi.fn().mockResolvedValue(undefined)}
        onApplyJob={vi.fn().mockResolvedValue(undefined)}
        onTrustWorkspace={onTrustWorkspace}
        onSaveEphemeralAgent={vi.fn().mockResolvedValue(undefined)}
        onOpenFile={vi.fn()}
        onOpenSection={onOpenSection}
        onOpenInspector={vi.fn()}
      />
    );

    const header = screen.getByTestId('workspace-header');
    expect(within(header).getByTestId('workspace-agent-picker')).toBeInTheDocument();
    expect(within(header).getByText('CEO Orchestrator')).toBeInTheDocument();
    expect(within(header).getByLabelText('CEO')).toBeInTheDocument();
    expect(screen.queryByTestId('workspace-agent-picker-menu')).not.toBeInTheDocument();
    expect(within(header).queryByTestId('run-mode-select')).not.toBeInTheDocument();
    expect(within(header).queryByRole('menuitem', { name: /Visual Pod/ })).not.toBeInTheDocument();
    expect(within(header).queryByRole('menuitem', { name: /Graph/ })).not.toBeInTheDocument();
    expect(screen.queryByTestId('workspace-more-popover')).not.toBeInTheDocument();

    const moreBtn = screen.getByTestId('workspace-more-menu');
    fireEvent.click(moreBtn);

    const popover = screen.getByTestId('workspace-more-popover');
    const modeSelect = within(popover).getByTestId('run-mode-select');
    fireEvent.change(modeSelect, { target: { value: 'preview' } });
    expect(onChangeRunMode).toHaveBeenCalledWith('preview');

    fireEvent.click(within(popover).getByRole('menuitem', { name: 'Visual Pod' }));
    expect(onOpenSection).toHaveBeenCalledWith('visual');
    expect(screen.queryByTestId('workspace-more-popover')).not.toBeInTheDocument();

    fireEvent.click(moreBtn);
    fireEvent.click(within(screen.getByTestId('workspace-more-popover')).getByRole('menuitem', { name: 'Graph' }));
    expect(onOpenSection).toHaveBeenCalledWith('graph');

    fireEvent.click(moreBtn);
    fireEvent.click(within(screen.getByTestId('workspace-more-popover')).getByRole('menuitem', { name: /Trust Repo/ }));
    expect(onTrustWorkspace).toHaveBeenCalled();

    fireEvent.click(moreBtn);
    expect(screen.getByTestId('workspace-more-popover')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('workspace-more-popover')).not.toBeInTheDocument();
  });

  it('shows compact relative times and tooltip metadata on sidebar rows without team list or workspace nav button', () => {
    const now = Date.now();
    const sessions: SessionSummary[] = [
      {
        id: 'sess_recent',
        updated_at: new Date(now - 3 * 60_000).toISOString(),
        turn_count: 4,
        first_instruction: 'Clean sidebar list rows',
        last_instruction: 'Clean sidebar list rows',
        kind: 'direct',
        agent: 'ceo',
      },
    ];
    const mcpThreads: MCPThread[] = [
      {
        id: 'mcpt_old',
        agent_id: 'ui',
        agent_name: 'UI Designer',
        title: 'Inspect diff card',
        started_at: new Date(now - 3 * 3_600_000).toISOString(),
        last_at: new Date(now - 2 * 3_600_000).toISOString(),
        call_count: 15,
      },
    ];

    render(
      <WorkspaceSidebar
        lang="en"
        status={makeStatus()}
        projects={[]}
        leadAgent={CEO_AGENT}
        sessions={sessions}
        activeSessionId=""
        onSelectSession={vi.fn()}
        onDeleteSession={vi.fn()}
        onNewChat={vi.fn()}
        onSwitchWorkspace={vi.fn().mockResolvedValue(undefined)}
        mcpThreads={mcpThreads}
      />
    );

    const sessionRow = screen.getByTestId('session-item');
    expect(sessionRow).toHaveAttribute('title', 'ceo · 4 turns');
    expect(within(sessionRow).getByText('3m')).toBeInTheDocument();
    expect(within(sessionRow).queryByText('ceo · 4 turns')).not.toBeInTheDocument();

    const mcpRow = screen.getByTestId('mcp-thread-item');
    expect(mcpRow).toHaveAttribute('title', 'UI Designer · 15 calls');
    expect(within(mcpRow).getByText('2h')).toBeInTheDocument();
    expect(within(mcpRow).queryByText('UI Designer · 15 calls')).not.toBeInTheDocument();

    expect(screen.queryByTestId('sidebar-workspace-nav-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sidebar-team-section')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sidebar-team-list')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sidebar-agent-row')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sidebar-new-agent-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sidebar-worktrees-row')).not.toBeInTheDocument();

    expect(screen.queryByTestId('threads-toggle')).not.toBeInTheDocument();
    expect(screen.getByTestId('sidebar-threads-list')).toBeInTheDocument();
  });

  it('lists lead first in workspace-agent-picker, switches agent, saves ephemeral agent, opens manager/new-agent, and supports keyboard/escape/outside close', async () => {
    const hiredAgent: AgentProfile = {
      id: 'sql-opt',
      name: 'SQL Optimizer',
      role: 'Query tuning',
      tier: 'specialist',
      ephemeral: true,
    };
    const onSelectAgent = vi.fn();
    const onSaveEphemeralAgent = vi.fn().mockResolvedValue(undefined);
    const onOpenSection = vi.fn();

    render(
      <AgentWorkspaceView
        lang="th"
        status={makeStatus()}
        activeSession={null}
        turns={[]}
        job={null}
        events={[]}
        agents={[UI_AGENT, CEO_AGENT]}
        hiredAgents={[hiredAgent]}
        leadAgent={CEO_AGENT}
        activeAgent={CEO_AGENT}
        runMode="execute"
        isTeamMode={false}
        onChangeRunMode={vi.fn()}
        onToggleTeamMode={vi.fn()}
        onSelectAgent={onSelectAgent}
        onSendMessage={vi.fn().mockResolvedValue(undefined)}
        onCancelJob={vi.fn().mockResolvedValue(undefined)}
        onApplyJob={vi.fn().mockResolvedValue(undefined)}
        onTrustWorkspace={vi.fn().mockResolvedValue(undefined)}
        onSaveEphemeralAgent={onSaveEphemeralAgent}
        onOpenFile={vi.fn()}
        onOpenSection={onOpenSection}
        onOpenInspector={vi.fn()}
      />
    );

    const pickerBtn = screen.getByTestId('workspace-agent-picker');
    expect(pickerBtn).toHaveAttribute('aria-haspopup', 'listbox');
    expect(pickerBtn).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(pickerBtn);
    expect(pickerBtn).toHaveAttribute('aria-expanded', 'true');

    const menu = screen.getByTestId('workspace-agent-picker-menu');
    const listbox = within(menu).getByRole('listbox');
    const options = within(listbox).getAllByRole('option');
    expect(options).toHaveLength(3);
    expect(options[0]).toHaveAttribute('data-agent-id', 'ceo');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(within(options[0]).getByTestId('workspace-agent-lead-crown')).toBeInTheDocument();
    expect(options[1]).toHaveAttribute('data-agent-id', 'ui');
    expect(options[1]).toHaveAttribute('aria-selected', 'false');
    expect(options[2]).toHaveAttribute('data-agent-id', 'sql-opt');
    expect(within(options[2]).getByText('ชั่วคราว')).toBeInTheDocument();

    // Save ephemeral agent action does not select agent or close menu
    fireEvent.click(within(menu).getByTestId('workspace-agent-save-btn'));
    await waitFor(() => {
      expect(onSaveEphemeralAgent).toHaveBeenCalledWith(hiredAgent);
    });
    expect(onSelectAgent).not.toHaveBeenCalled();
    expect(screen.getByTestId('workspace-agent-picker-menu')).toBeInTheDocument();

    // Selecting an agent calls onSelectAgent and closes popover
    fireEvent.click(options[1]);
    expect(onSelectAgent).toHaveBeenCalledWith(UI_AGENT);
    expect(screen.queryByTestId('workspace-agent-picker-menu')).not.toBeInTheDocument();

    // Keyboard open, navigate options, and Escape closes
    fireEvent.keyDown(pickerBtn, { key: 'ArrowDown' });
    const reopenedMenu = screen.getByTestId('workspace-agent-picker-menu');
    const reopenedOptions = within(reopenedMenu).getAllByRole('option');
    fireEvent.keyDown(pickerBtn, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(reopenedOptions[0]);
    fireEvent.keyDown(reopenedOptions[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(reopenedOptions[1]);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('workspace-agent-picker-menu')).not.toBeInTheDocument();

    // Outside click closes popover
    fireEvent.click(pickerBtn);
    expect(screen.getByTestId('workspace-agent-picker-menu')).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId('workspace-agent-picker-menu')).not.toBeInTheDocument();

    // Footer actions: Manage Agents & + New Agent
    fireEvent.click(pickerBtn);
    fireEvent.click(within(screen.getByTestId('workspace-agent-picker-menu')).getByText('จัดการ Agent…'));
    expect(onOpenSection).toHaveBeenCalledWith('agents');
    expect(screen.queryByTestId('workspace-agent-picker-menu')).not.toBeInTheDocument();

    fireEvent.click(pickerBtn);
    fireEvent.click(within(screen.getByTestId('workspace-agent-picker-menu')).getByText('+ สร้าง Agent'));
    expect(onOpenSection).toHaveBeenCalledWith('new-agent');
    expect(screen.queryByTestId('workspace-agent-picker-menu')).not.toBeInTheDocument();
  });

  it('collapses finished McpGroupedTurnCard trace rows by default while keeping live turns expanded', () => {
    const finishedCalls: MCPCallLog[] = [
      {
        id: 'call_1',
        timestamp: '2026-04-01T10:00:00Z',
        agent_id: 'ui',
        agent_name: 'UI Designer',
        tool: 'read_file',
        kind: 'read',
        status: 'done',
        success: true,
        duration_ms: 120,
        file_path: 'src/App.tsx',
        output: 'const x = 1;',
      },
      {
        id: 'call_2',
        timestamp: '2026-04-01T10:00:05Z',
        agent_id: 'ui',
        agent_name: 'UI Designer',
        tool: 'patch_file',
        kind: 'patch',
        status: 'done',
        success: true,
        duration_ms: 230,
        file_path: 'src/App.tsx',
        lines_added: 5,
        lines_removed: 2,
      },
    ];
    const finishedGroup = groupMcpCallsIntoTurns(finishedCalls)[0];

    render(
      <McpGroupedTurnCard
        lang="en"
        group={finishedGroup}
        agent={UI_AGENT}
        allAgents={[UI_AGENT]}
      />
    );

    const summaryToggle = screen.getByTestId('mcp-turn-summary-toggle');
    expect(summaryToggle).toHaveTextContent('Used 2 calls · 350ms');
    expect(summaryToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Ran read_file("src/App.tsx")')).not.toBeInTheDocument();

    fireEvent.click(summaryToggle);
    expect(summaryToggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Ran read_file("src/App.tsx")')).toBeInTheDocument();

    cleanup();

    const liveCalls: MCPCallLog[] = [
      {
        id: 'call_live',
        timestamp: new Date().toISOString(),
        agent_id: 'ui',
        agent_name: 'UI Designer',
        tool: 'run_command',
        kind: 'command',
        status: 'running',
        success: true,
        duration_ms: 0,
        prompt_text: 'npm test',
      },
    ];
    const liveGroup = groupMcpCallsIntoTurns(liveCalls)[0];

    render(
      <McpGroupedTurnCard
        lang="en"
        group={liveGroup}
        agent={UI_AGENT}
        allAgents={[UI_AGENT]}
        isLatest={true}
      />
    );

    expect(screen.queryByTestId('mcp-turn-summary-toggle')).not.toBeInTheDocument();
    expect(screen.getByTestId('mcp-live-footer')).toBeInTheDocument();
    expect(screen.getByTestId('mcp-live-status')).toBeInTheDocument();
  });

  it('mounts ReviewPanel closed by default, auto-opens on pending approval, and persists toggle preference', async () => {
    let currentApprovals: ApprovalsPayload = { pending: [], always_allowed: [] };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      let body: unknown = {};
      if (url.includes('/api/status')) {
        body = makeStatus();
      } else if (url.includes('/api/models')) {
        body = { architect: 'gpt', reflex: 'gpt', approval: 'ask', sandbox_mode: 'worktree', providers: [] };
      } else if (url.includes('/api/agents')) {
        body = { agents: [CEO_AGENT], lead_agent_id: 'ceo' };
      } else if (url.includes('/api/sessions')) {
        body = [];
      } else if (url.includes('/api/files')) {
        body = { files: [] };
      } else if (url.includes('/api/terminal')) {
        body = { sessions: [], scripts: [] };
      } else if (url.includes('/api/mcp')) {
        body = {
          running: false,
          port: 0,
          configured_port: 7337,
          tunnel_running: false,
          cloudflared_installed: false,
          require_auth: false,
          token: '',
          auto_start: false,
          agents: [],
          tools: [],
          recent_calls: [],
        };
      } else if (url.includes('/api/approvals')) {
        body = currentApprovals;
      } else if (url.includes('/v1/tasks')) {
        body = { tasks: [] };
      }
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('composer-input')).toBeInTheDocument();
    });

    expect(screen.queryByTestId('review-panel')).not.toBeInTheDocument();

    const toggleBtn = screen.getByTestId('inspector-toggle-btn');
    fireEvent.click(toggleBtn);
    await waitFor(() => {
      expect(screen.getByTestId('review-panel')).toBeInTheDocument();
    });
    expect(localStorage.getItem('apw_inspector_open')).toBe('true');

    fireEvent.click(toggleBtn);
    await waitFor(() => {
      expect(screen.queryByTestId('review-panel')).not.toBeInTheDocument();
    });
    expect(localStorage.getItem('apw_inspector_open')).toBe('false');

    cleanup();
    localStorage.clear();
    currentApprovals = {
      pending: [
        {
          id: 'apr_1',
          tool_name: 'run_command',
          command: 'npm test',
          description: 'Run test suite',
          status: 'pending',
          created_at: '2026-04-06T12:00:00Z',
        },
      ],
      always_allowed: [],
    };

    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('review-panel')).toBeInTheDocument();
      expect(screen.getByTestId('approval-card')).toBeInTheDocument();
    });
  });

  it('nav-rail renders the section buttons and switches sections', () => {
    const onSelectSection = vi.fn();
    const onOpenSettings = vi.fn();
    const { rerender } = render(
      <NavRail
        lang="th"
        section="workspace"
        status={makeStatus({ daemon_running: true })}
        mcpRunning={true}
        jobs={[
          {
            id: 'job-active-1',
            instruction: 'Build rail',
            mode: 'execute',
            status: 'patching',
          },
        ]}
        onSelectSection={onSelectSection}
        onNewChat={vi.fn()}
        onOpenSettings={onOpenSettings}
      />
    );

    const rail = screen.getByTestId('nav-rail');
    expect(rail).toBeInTheDocument();
    expect(within(rail).getByTestId('nav-rail-chats-btn')).toHaveAttribute('aria-pressed', 'true');
    expect(within(rail).getByTestId('sidebar-manage-agents-btn')).toHaveAttribute('title', 'จัดการ Agent');
    expect(within(rail).getByTestId('sidebar-mcp-nav-btn')).toBeInTheDocument();
    expect(within(rail).getByTestId('sidebar-mcp-status-dot')).toHaveClass('bg-emerald-400');
    expect(within(rail).getByTestId('nav-rail-graph-btn')).toHaveAttribute('title', 'กราฟิก');
    expect(within(rail).getByTestId('sidebar-traffic-nav-btn')).toHaveAttribute('title', 'ทราฟฟิก & Token');
    expect(within(rail).getByTestId('worktrees-active-badge')).toHaveTextContent('1');
    expect(within(rail).getByTestId('nav-rail-settings-btn')).toHaveAttribute('title', 'ตั้งค่า');
    expect(within(rail).getByTestId('nav-rail-connection-dot')).toHaveAttribute('title', 'apwd ready');

    fireEvent.click(within(rail).getByTestId('sidebar-manage-agents-btn'));
    expect(onSelectSection).toHaveBeenCalledWith('agents');

    fireEvent.click(within(rail).getByTestId('sidebar-mcp-nav-btn'));
    expect(onSelectSection).toHaveBeenCalledWith('mcp');

    fireEvent.click(within(rail).getByTestId('nav-rail-graph-btn'));
    expect(onSelectSection).toHaveBeenCalledWith('graph');

    fireEvent.click(within(rail).getByTestId('sidebar-traffic-nav-btn'));
    expect(onSelectSection).toHaveBeenCalledWith('traffic');

    fireEvent.click(within(rail).getByTestId('nav-rail-chats-btn'));
    expect(onSelectSection).toHaveBeenCalledWith('workspace');

    fireEvent.click(within(rail).getByTestId('nav-rail-settings-btn'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    rerender(
      <NavRail
        lang="en"
        section="graph"
        status={makeStatus({ daemon_running: false })}
        mcpRunning={false}
        jobs={[]}
        onSelectSection={onSelectSection}
        onNewChat={vi.fn()}
        onOpenSettings={onOpenSettings}
      />
    );
    expect(within(rail).getByTestId('nav-rail-graph-btn')).toHaveAttribute('aria-pressed', 'true');
    expect(within(rail).getByTestId('nav-rail-chats-btn')).toHaveAttribute('aria-pressed', 'false');
    expect(within(rail).queryByTestId('sidebar-worktrees-row')).not.toBeInTheDocument();
    expect(within(rail).getByTestId('nav-rail-connection-dot')).toHaveAttribute('title', 'connecting');
  });

  it('chat rows show avatar + who + preview and plain + starts default chat immediately', () => {
    const now = Date.now();
    const onNewChat = vi.fn();
    const sessions: SessionSummary[] = [
      {
        id: 'sess_team',
        updated_at: new Date(now - 2 * 60_000).toISOString(),
        turn_count: 1,
        first_instruction: 'First instruction',
        last_instruction: 'Latest instruction preview',
        kind: 'group',
      },
      {
        id: 'sess_empty_direct',
        updated_at: new Date(now - 5 * 60_000).toISOString(),
        turn_count: 0,
        last_instruction: '',
        kind: 'direct',
        agent: 'ui',
      },
    ];
    const mcpThreads: MCPThread[] = [
      {
        id: 'mcpt_1',
        agent_id: 'ui',
        agent_name: 'UI Designer',
        title: 'Inspect tokens',
        started_at: new Date(now - 10 * 60_000).toISOString(),
        last_at: new Date(now - 8 * 60_000).toISOString(),
        call_count: 3,
      },
    ];

    render(
      <WorkspaceSidebar
        lang="th"
        status={makeStatus()}
        projects={[]}
        leadAgent={CEO_AGENT}
        agents={[CEO_AGENT, UI_AGENT]}
        sessions={sessions}
        historySelection={{ kind: 'session', id: 'sess_team' }}
        activeSessionId="sess_team"
        onSelectSession={vi.fn()}
        onDeleteSession={vi.fn()}
        onNewChat={onNewChat}
        onSwitchWorkspace={vi.fn().mockResolvedValue(undefined)}
        mcpThreads={mcpThreads}
      />
    );

    const sessionRows = screen.getAllByTestId('session-item');
    expect(sessionRows).toHaveLength(2);
    expect(sessionRows[0].querySelector('svg')).toBeTruthy();
    expect(within(sessionRows[0]).getByTestId('history-row-who')).toHaveTextContent('CEO + ทีม');
    expect(within(sessionRows[0]).getByText('Latest instruction preview')).toBeInTheDocument();

    expect(sessionRows[1].querySelector('svg')).toBeTruthy();
    expect(within(sessionRows[1]).getByTestId('history-row-who')).toHaveTextContent('UI Designer');
    expect(within(sessionRows[1]).getByText('แชทใหม่')).toBeInTheDocument();

    const mcpRow = screen.getByTestId('mcp-thread-item');
    expect(mcpRow.querySelector('svg')).toBeTruthy();
    expect(within(mcpRow).getByTestId('mcp-avatar-badge')).toBeInTheDocument();
    expect(within(mcpRow).getByTestId('history-row-who')).toHaveTextContent(/^UI Designer$/);
    expect(within(mcpRow).getByTestId('history-row-who')).not.toHaveTextContent('MCP ·');
    expect(within(mcpRow).getByTestId('mcp-row-tag')).toHaveTextContent(/^MCP$/);
    expect(within(mcpRow).getByText('Inspect tokens')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('new-conversation-btn'));
    expect(onNewChat).toHaveBeenCalledTimes(1);
    expect(onNewChat).toHaveBeenCalledWith();
  });

  it('new chat dialog: select one non-lead agent -> direct chat; select lead -> team chat; name input is passed if supported', async () => {
    const onNewChat = vi.fn();
    const builderAgent: AgentProfile = {
      id: 'builder',
      name: 'Core Builder',
      role: 'Backend Engineer',
      tier: 'specialist',
    };

    render(
      <WorkspaceSidebar
        lang="en"
        status={makeStatus()}
        projects={[]}
        leadAgent={CEO_AGENT}
        agents={[CEO_AGENT, UI_AGENT, builderAgent]}
        sessions={[]}
        activeSessionId=""
        onSelectSession={vi.fn()}
        onDeleteSession={vi.fn()}
        onNewChat={onNewChat}
        onSwitchWorkspace={vi.fn().mockResolvedValue(undefined)}
      />
    );

    // 1. Select one non-lead agent + custom chat name -> passes agentId + name
    fireEvent.click(screen.getByTestId('new-chat-agent-menu-btn'));
    const dialog = screen.getByTestId('new-chat-agent-menu');
    expect(dialog).toBeInTheDocument();

    fireEvent.change(within(dialog).getByTestId('new-chat-name-input'), {
      target: { value: 'UI Layout Review' },
    });
    fireEvent.change(within(dialog).getByTestId('new-chat-agent-search'), {
      target: { value: 'Designer' },
    });
    const filteredOptions = within(dialog).getAllByTestId('new-chat-agent-option');
    expect(filteredOptions).toHaveLength(1);
    expect(filteredOptions[0]).toHaveAttribute('data-agent-id', 'ui');

    fireEvent.click(filteredOptions[0]);
    expect(within(filteredOptions[0]).getByRole('checkbox')).toBeChecked();
    fireEvent.click(within(dialog).getByTestId('new-chat-create-btn'));
    expect(screen.queryByTestId('new-chat-agent-menu')).not.toBeInTheDocument();
    expect(onNewChat).toHaveBeenLastCalledWith('ui', 'UI Layout Review');

    // 2. Select lead agent -> team chat
    fireEvent.click(screen.getByTestId('new-chat-agent-menu-btn'));
    const dialog2 = screen.getByTestId('new-chat-agent-menu');
    const ceoOpt = within(dialog2)
      .getAllByTestId('new-chat-agent-option')
      .find((el) => el.getAttribute('data-agent-id') === 'ceo');
    expect(ceoOpt).toBeTruthy();
    fireEvent.click(ceoOpt!);
    fireEvent.click(within(dialog2).getByTestId('new-chat-create-btn'));
    expect(onNewChat).toHaveBeenLastCalledWith('ceo');

    // 3. Select 2+ non-lead agents -> falls back to team chat with lead
    fireEvent.click(screen.getByTestId('new-chat-agent-menu-btn'));
    const dialog3 = screen.getByTestId('new-chat-agent-menu');
    const uiOpt3 = within(dialog3)
      .getAllByTestId('new-chat-agent-option')
      .find((el) => el.getAttribute('data-agent-id') === 'ui');
    const builderOpt3 = within(dialog3)
      .getAllByTestId('new-chat-agent-option')
      .find((el) => el.getAttribute('data-agent-id') === 'builder');
    fireEvent.click(uiOpt3!);
    fireEvent.click(builderOpt3!);
    fireEvent.click(within(dialog3).getByTestId('new-chat-create-btn'));
    expect(onNewChat).toHaveBeenLastCalledWith('ceo');

    cleanup();

    // 4. End-to-end App wiring: verify POST /api/sessions payloads & mode switching
    const sessionPosts: Array<Record<string, unknown>> = [];
    let sessionSeq = 0;
    let storedSessions: SessionSummary[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      const method = (init?.method || 'GET').toUpperCase();
      if (url.includes('/api/status')) {
        return new Response(JSON.stringify(makeStatus()), { status: 200 });
      }
      if (url.includes('/api/models')) {
        return new Response(JSON.stringify({ architect: 'gpt', reflex: 'gpt', approval: 'ask', sandbox_mode: 'worktree', providers: [] }), { status: 200 });
      }
      if (url.includes('/api/agents')) {
        return new Response(JSON.stringify({ agents: [CEO_AGENT, UI_AGENT], lead_agent_id: 'ceo' }), { status: 200 });
      }
      if (url.endsWith('/api/sessions') && method === 'POST') {
        const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        sessionPosts.push(body);
        sessionSeq += 1;
        const id = `conv-dialog-${sessionSeq}`;
        const kind = body.kind === 'group' ? 'group' : 'direct';
        storedSessions = [
          {
            id,
            updated_at: new Date().toISOString(),
            turn_count: 0,
            last_instruction: '',
            kind,
            agent: kind === 'group' ? '' : String(body.agent || 'ui'),
          },
          ...storedSessions,
        ];
        return new Response(JSON.stringify({ id }), { status: 200 });
      }
      if (url.endsWith('/api/sessions')) {
        return new Response(JSON.stringify(storedSessions), { status: 200 });
      }
      if (url.includes('/api/sessions/')) {
        return new Response(JSON.stringify({ id: 'conv-dialog-1', turns: [] }), { status: 200 });
      }
      if (url.includes('/api/files')) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (url.includes('/api/terminal')) {
        return new Response(JSON.stringify({ sessions: [], scripts: [] }), { status: 200 });
      }
      if (url.includes('/api/mcp')) {
        return new Response(JSON.stringify({ running: false, port: 0, configured_port: 7337, tunnel_running: false, cloudflared_installed: false, require_auth: false, token: '', auto_start: false, agents: [], tools: [], recent_calls: [] }), { status: 200 });
      }
      if (url.includes('/api/approvals')) {
        return new Response(JSON.stringify({ pending: [], always_allowed: [] }), { status: 200 });
      }
      if (url.includes('/v1/tasks')) {
        return new Response(JSON.stringify({ tasks: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId('new-chat-agent-menu-btn')).toBeInTheDocument();
    });

    // Direct chat with UI Designer + custom name
    fireEvent.click(screen.getByTestId('new-chat-agent-menu-btn'));
    const appDialog1 = screen.getByTestId('new-chat-agent-menu');
    fireEvent.change(within(appDialog1).getByTestId('new-chat-name-input'), {
      target: { value: 'Direct UI Polish' },
    });
    const appUiOpt = within(appDialog1)
      .getAllByTestId('new-chat-agent-option')
      .find((el) => el.getAttribute('data-agent-id') === 'ui');
    fireEvent.click(appUiOpt!);
    fireEvent.click(within(appDialog1).getByTestId('new-chat-create-btn'));

    await waitFor(() => {
      expect(sessionPosts).toHaveLength(1);
      expect(screen.getByTestId('workspace-agent-picker')).toHaveTextContent('UI Designer');
    });
    expect(sessionPosts[0]).toEqual({
      kind: 'direct',
      agent: 'ui',
      reuse_empty: false,
      title: 'Direct UI Polish',
    });
    expect(screen.getByText('Direct UI Polish')).toBeInTheDocument();

    // Lead selected -> team chat
    fireEvent.click(screen.getByTestId('new-chat-agent-menu-btn'));
    const appDialog2 = screen.getByTestId('new-chat-agent-menu');
    const appCeoOpt = within(appDialog2)
      .getAllByTestId('new-chat-agent-option')
      .find((el) => el.getAttribute('data-agent-id') === 'ceo');
    fireEvent.click(appCeoOpt!);
    fireEvent.click(within(appDialog2).getByTestId('new-chat-create-btn'));

    await waitFor(() => {
      expect(sessionPosts).toHaveLength(2);
      expect(screen.getByTestId('workspace-agent-picker')).toHaveTextContent('CEO Orchestrator + Agent Team');
    });
    expect(sessionPosts[1]).toEqual({
      kind: 'group',
      agent: 'ceo',
      reuse_empty: true,
    });
  });
});
