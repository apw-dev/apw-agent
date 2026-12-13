import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AgentWorkspaceView } from './AgentWorkspaceView';
import type { AgentProfile, MCPCallLog, MCPThread, StatusPayload } from '../lib/api';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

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

const BASE_STATUS: StatusPayload = {
  version: '0.2.0',
  brain1_name: 'Reflex',
  brain1_state: 'Available',
  brain1_latency_ms: 10,
  brain2_name: 'Architect',
  brain2_state: 'Standby',
  daemon_running: true,
  daemon_pid: 100,
  skills_loaded: 0,
  workspace: 'D:/repo',
  stack: 'TypeScript',
  trusted: true,
  sandbox_mode: 'off',
  instructions_loaded: false,
  instructions_path: '',
  instructions_lines: 0,
  instructions_size: 0,
};

function makeBaseProps() {
  return {
    lang: 'th' as const,
    status: BASE_STATUS,
    activeSession: {
      id: 'sess-1',
      updated_at: '2026-12-13T10:00:00Z',
      turn_count: 0,
      last_instruction: '',
      kind: 'direct' as const,
      agent: 'builder',
    },
    sessions: [],
    turns: [],
    job: null,
    jobs: [],
    events: [],
    agents: [LEAD_AGENT, BUILDER_AGENT],
    hiredAgents: [],
    leadAgent: LEAD_AGENT,
    activeAgent: BUILDER_AGENT,
    runMode: 'execute' as const,
    isTeamMode: false,
    onChangeRunMode: vi.fn(),
    onToggleTeamMode: vi.fn(),
    onSelectAgent: vi.fn(),
    onSendMessage: vi.fn(async () => {}),
    onCancelJob: vi.fn(async () => {}),
    onApplyJob: vi.fn(async () => {}),
    onTrustWorkspace: vi.fn(async () => {}),
    onSaveEphemeralAgent: vi.fn(async () => {}),
    onOpenFile: vi.fn(),
    onOpenSection: vi.fn(),
    onOpenInspector: vi.fn(),
  };
}

describe('AgentWorkspaceView chat clarity', () => {
  it('(a) renders no MCP turn cards in a session view even when MCP calls exist for the same agent, while MCP thread view still renders them', () => {
    const mcpThread: MCPThread = {
      id: 'mcpt_builder_1',
      agent_id: 'builder',
      agent_name: 'Core Builder',
      title: 'Inspect workspace',
      started_at: '2026-12-13T09:00:00Z',
      last_at: '2026-12-13T09:05:00Z',
      call_count: 2,
    };
    const mcpCalls: MCPCallLog[] = [
      {
        id: 'call_finish',
        timestamp: '2026-12-13T09:05:00Z',
        agent_id: 'builder',
        agent_name: 'Core Builder',
        thread_id: 'mcpt_builder_1',
        tool: 'finish_turn',
        kind: 'finish',
        status: 'done',
        success: true,
        duration_ms: 15,
        output: 'สรุปจากงาน MCP เดิมของ Core Builder',
        files: ['src/App.tsx'],
      },
      {
        id: 'call_read',
        timestamp: '2026-12-13T09:04:00Z',
        agent_id: 'builder',
        agent_name: 'Core Builder',
        thread_id: 'mcpt_builder_1',
        tool: 'read_file',
        kind: 'read',
        status: 'done',
        success: true,
        duration_ms: 8,
        file_path: 'src/App.tsx',
      },
    ];

    const baseProps = makeBaseProps();
    const { rerender } = render(
      <AgentWorkspaceView
        {...baseProps}
        historySelection={{ kind: 'session', id: 'sess-1' }}
        mcpCalls={mcpCalls}
        mcpThreads={[mcpThread]}
        mcpCurrentThreads={{ builder: 'mcpt_builder_1' }}
      />
    );

    // Brand-new empty session shows only the empty state, no MCP turns and no stream filter pills
    expect(screen.getByTestId('workspace-empty-state')).toBeInTheDocument();
    expect(screen.queryByTestId('mcp-grouped-turn')).toBeNull();
    expect(screen.queryByTestId('mcp-finish-summary')).toBeNull();
    expect(screen.queryByTestId('mcp-chat-history-stream')).toBeNull();
    expect(screen.queryByTestId('stream-filter-all')).toBeNull();
    expect(screen.queryByTestId('stream-filter-chat')).toBeNull();
    expect(screen.queryByTestId('stream-filter-mcp')).toBeNull();
    expect(screen.queryByText(/สรุปจากงาน MCP เดิมของ Core Builder/)).toBeNull();

    // Even when the session has its own turns, MCP turns never bleed into it
    rerender(
      <AgentWorkspaceView
        {...baseProps}
        historySelection={{ kind: 'session', id: 'sess-1' }}
        turns={[
          {
            index: 1,
            task_id: 'task-1',
            timestamp: '2026-12-13T10:02:00Z',
            instruction: 'Build session feature',
            success: true,
            applied: false,
            summary: 'Session turn summary only',
          },
        ]}
        mcpCalls={mcpCalls}
        mcpThreads={[mcpThread]}
        mcpCurrentThreads={{ builder: 'mcpt_builder_1' }}
      />
    );
    expect(screen.getByTestId('conversation-turn')).toHaveTextContent('Session turn summary only');
    expect(screen.queryByTestId('mcp-grouped-turn')).toBeNull();
    expect(screen.queryByText(/สรุปจากงาน MCP เดิมของ Core Builder/)).toBeNull();

    // Viewing the MCP thread renders the MCP turns, finish_turn summary card, and controls
    rerender(
      <AgentWorkspaceView
        {...baseProps}
        activeSession={null}
        turns={[]}
        historySelection={{ kind: 'mcp', id: 'mcpt_builder_1' }}
        selectedMcpThreadId="mcpt_builder_1"
        mcpCalls={mcpCalls}
        mcpThreads={[mcpThread]}
        mcpCurrentThreads={{ builder: 'mcpt_builder_1' }}
      />
    );
    expect(screen.getByTestId('mcp-chat-history-stream')).toBeInTheDocument();
    expect(screen.getByTestId('mcp-grouped-turn')).toBeInTheDocument();
    expect(screen.getByTestId('mcp-finish-summary')).toHaveTextContent('สรุปจากงาน MCP เดิมของ Core Builder');
    expect(screen.getByTestId('new-mcp-chat-btn')).toBeInTheDocument();
  });

  it('preserves "maybe done" / end-round controls in MCP thread view', () => {
    const idleTimestamp = new Date(Date.now() - 75_000).toISOString();
    const mcpThread: MCPThread = {
      id: 'mcpt_idle_1',
      agent_id: 'ceo',
      agent_name: 'CEO Orchestrator',
      title: 'Waiting round',
      started_at: idleTimestamp,
      last_at: idleTimestamp,
      call_count: 1,
    };
    const mcpCalls: MCPCallLog[] = [
      {
        id: 'call_idle_1',
        timestamp: idleTimestamp,
        agent_id: 'ceo',
        agent_name: 'CEO Orchestrator',
        thread_id: 'mcpt_idle_1',
        tool: 'read_file',
        kind: 'read',
        status: 'done',
        success: true,
        duration_ms: 12,
        file_path: 'README.md',
      },
    ];

    render(
      <AgentWorkspaceView
        {...makeBaseProps()}
        activeSession={null}
        activeAgent={LEAD_AGENT}
        historySelection={{ kind: 'mcp', id: 'mcpt_idle_1' }}
        selectedMcpThreadId="mcpt_idle_1"
        mcpCalls={mcpCalls}
        mcpThreads={[mcpThread]}
        mcpCurrentThreads={{ ceo: 'mcpt_idle_1' }}
      />
    );

    expect(screen.getByTestId('mcp-maybe-done-bar')).toBeInTheDocument();
    const endRoundBtn = screen.getByTestId('mcp-end-round-btn');
    fireEvent.click(endRoundBtn);
    expect(screen.queryByTestId('mcp-maybe-done-bar')).toBeNull();
  });

  it('(b) shows mcp-live-banner only when an MCP call is live in a session view and selects that MCP thread on Open click', () => {
    const liveThread: MCPThread = {
      id: 'mcpt_live_1',
      agent_id: 'ceo',
      agent_name: 'CEO Orchestrator',
      title: 'Live Gemini analysis',
      started_at: '2026-12-13T10:00:00Z',
      last_at: '2026-12-13T10:01:00Z',
      call_count: 1,
    };
    const doneCall: MCPCallLog = {
      id: 'call_done',
      timestamp: '2026-12-13T09:50:00Z',
      agent_id: 'ceo',
      agent_name: 'CEO Orchestrator',
      thread_id: 'mcpt_live_1',
      tool: 'read_file',
      status: 'done',
      success: true,
      duration_ms: 5,
    };
    const runningCall: MCPCallLog = {
      id: 'call_running',
      timestamp: new Date().toISOString(),
      agent_id: 'ceo',
      agent_name: 'CEO Orchestrator',
      thread_id: 'mcpt_live_1',
      tool: 'search_code',
      status: 'running',
      success: true,
      duration_ms: 0,
    };

    const onSelectMcpThread = vi.fn();
    const baseProps = makeBaseProps();
    const { rerender } = render(
      <AgentWorkspaceView
        {...baseProps}
        historySelection={{ kind: 'session', id: 'sess-1' }}
        mcpCalls={[doneCall]}
        mcpThreads={[liveThread]}
        onSelectMcpThread={onSelectMcpThread}
      />
    );

    expect(screen.queryByTestId('mcp-live-banner')).toBeNull();

    rerender(
      <AgentWorkspaceView
        {...baseProps}
        historySelection={{ kind: 'session', id: 'sess-1' }}
        mcpCalls={[runningCall]}
        mcpThreads={[liveThread]}
        onSelectMcpThread={onSelectMcpThread}
      />
    );

    const banner = screen.getByTestId('mcp-live-banner');
    expect(banner).toBeInTheDocument();
    expect(banner).toHaveTextContent('Gemini กำลังทำงานผ่าน MCP');
    const openBtn = screen.getByTestId('mcp-live-open-btn');
    expect(openBtn).toHaveTextContent('เปิดดู');

    fireEvent.click(openBtn);
    expect(onSelectMcpThread).toHaveBeenCalledTimes(1);
    expect(onSelectMcpThread).toHaveBeenCalledWith(liveThread);
  });

  it('scopes build evidence strictly to the same MCP turn and maps client labels per turn', () => {
    const mcpThread: MCPThread = {
      id: 'mcpt_multi_1',
      agent_id: 'builder',
      agent_name: 'Core Builder',
      title: 'Two MCP rounds',
      started_at: '2026-12-13T09:00:00Z',
      last_at: '2026-12-13T09:03:00Z',
      call_count: 4,
    };

    // RecentCalls are newest-first, reversed chronologically inside AgentWorkspaceView.
    const mcpCalls: MCPCallLog[] = [
      {
        id: 't2_finish',
        timestamp: '2026-12-13T09:03:00Z',
        agent_id: 'builder',
        agent_name: 'Core Builder',
        client_name: 'claude-code',
        thread_id: 'mcpt_multi_1',
        tool: 'finish_turn',
        kind: 'finish',
        status: 'done',
        success: true,
        duration_ms: 5,
        output: 'Round 2 read-only report',
      },
      {
        id: 't2_read',
        timestamp: '2026-12-13T09:02:00Z',
        agent_id: 'builder',
        agent_name: 'Core Builder',
        client_name: 'claude-code',
        thread_id: 'mcpt_multi_1',
        tool: 'read_file',
        kind: 'read',
        status: 'done',
        success: true,
        duration_ms: 8,
        file_path: 'src/App.tsx',
      },
      {
        id: 't1_finish',
        timestamp: '2026-12-13T09:01:00Z',
        agent_id: 'builder',
        agent_name: 'Core Builder',
        client_name: 'Gemini CLI',
        thread_id: 'mcpt_multi_1',
        tool: 'finish_turn',
        kind: 'finish',
        status: 'done',
        success: true,
        duration_ms: 5,
        output: 'Round 1 build report',
      },
      {
        id: 't1_build',
        timestamp: '2026-12-13T09:00:00Z',
        agent_id: 'builder',
        agent_name: 'Core Builder',
        client_name: 'Gemini CLI',
        thread_id: 'mcpt_multi_1',
        tool: 'run_command',
        kind: 'command',
        status: 'done',
        success: true,
        duration_ms: 900,
        prompt_text: 'Run `npm run build`',
        args_preview: '{"command":"npm run build"}',
        output: 'build passed',
      },
    ];

    render(
      <AgentWorkspaceView
        {...makeBaseProps()}
        activeSession={null}
        turns={[]}
        historySelection={{ kind: 'mcp', id: 'mcpt_multi_1' }}
        selectedMcpThreadId="mcpt_multi_1"
        mcpCalls={mcpCalls}
        mcpThreads={[mcpThread]}
        mcpCurrentThreads={{ builder: 'mcpt_multi_1' }}
      />
    );

    const turnCards = screen.getAllByTestId('mcp-grouped-turn');
    expect(turnCards).toHaveLength(2);

    const turn1 = turnCards[0];
    expect(within(turn1).getByTestId('mcp-finish-client-label')).toHaveTextContent('สรุปจาก Gemini');
    const evidenceBadge = within(turn1).getByTestId('finish-evidence-badge');
    expect(evidenceBadge).toHaveTextContent('✓ มีหลักฐาน: npm run build');
    expect(within(turn1).queryByTestId('finish-unverified-badge')).toBeNull();

    // Evidence from Turn 1 does not carry over into Turn 2
    const turn2 = turnCards[1];
    expect(within(turn2).getByTestId('mcp-finish-client-label')).toHaveTextContent('สรุปจาก Claude');
    expect(within(turn2).getByTestId('finish-unverified-badge')).toHaveTextContent('รายงานของ agent · APW ยังไม่ได้ตรวจ');
    expect(within(turn2).queryByTestId('finish-evidence-badge')).toBeNull();

    fireEvent.click(evidenceBadge);
    expect(within(turn1).getByTestId('mcp-turn-summary-toggle')).toHaveAttribute('aria-expanded', 'true');
    expect(within(turn1).getByTestId('mcp-trace-row')).toHaveTextContent('Ran npm run build');
  });
});
