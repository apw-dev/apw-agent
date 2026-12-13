import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { AgentWorkspaceView } from './components/AgentWorkspaceView';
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
    expect(within(header).getByText('CEO Orchestrator')).toBeInTheDocument();
    expect(within(header).getByLabelText('CEO')).toBeInTheDocument();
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

  it('shows compact relative times and tooltip metadata on sidebar rows and persists team collapse', () => {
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

    const renderSidebar = () =>
      render(
        <WorkspaceSidebar
          lang="en"
          section="workspace"
          status={makeStatus()}
          projects={[]}
          agents={[CEO_AGENT, UI_AGENT]}
          hiredAgents={[]}
          leadAgent={CEO_AGENT}
          sessions={sessions}
          activeSessionId=""
          activeAgentId="ceo"
          onSelectSection={vi.fn()}
          onSelectSession={vi.fn()}
          onDeleteSession={vi.fn()}
          onNewChat={vi.fn()}
          onStartTeamChat={vi.fn()}
          onSelectAgent={vi.fn()}
          onEditAgent={vi.fn()}
          onSaveEphemeralAgent={vi.fn().mockResolvedValue(undefined)}
          onSwitchWorkspace={vi.fn().mockResolvedValue(undefined)}
          onOpenSettings={vi.fn()}
          mcpRunning={true}
          mcpThreads={mcpThreads}
        />
      );

    renderSidebar();

    const sessionRow = screen.getByTestId('session-item');
    expect(sessionRow).toHaveAttribute('title', 'ceo · 4 turns');
    expect(within(sessionRow).getByText('3m')).toBeInTheDocument();
    expect(within(sessionRow).queryByText('ceo · 4 turns')).not.toBeInTheDocument();

    const mcpRow = screen.getByTestId('mcp-thread-item');
    expect(mcpRow).toHaveAttribute('title', 'UI Designer · 15 calls');
    expect(within(mcpRow).getByText('2h')).toBeInTheDocument();
    expect(within(mcpRow).queryByText('UI Designer · 15 calls')).not.toBeInTheDocument();

    expect(screen.getByTestId('sidebar-team-list')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('team-section-toggle'));
    expect(screen.queryByTestId('sidebar-team-list')).not.toBeInTheDocument();
    expect(localStorage.getItem('apw_sidebar_team_collapsed')).toBe('true');

    fireEvent.click(screen.getByTestId('threads-toggle'));
    expect(screen.queryByTestId('sidebar-threads-list')).not.toBeInTheDocument();

    cleanup();
    renderSidebar();
    expect(screen.queryByTestId('sidebar-team-list')).not.toBeInTheDocument();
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
});
