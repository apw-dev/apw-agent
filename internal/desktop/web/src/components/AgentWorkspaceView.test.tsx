import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AgentWorkspaceView } from './AgentWorkspaceView';
import type {
  AgentProfile,
  ApprovalsPayload,
  MCPCallLog,
  MCPStatusPayload,
  MCPThread,
  StatusPayload,
  TaskJob,
  TurnView,
} from '../lib/api';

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

  it('renders delegated work inside caller MCP thread as a team room with handoff bubbles and teammate turns', () => {
    const uiAgent: AgentProfile = {
      id: 'ui',
      name: 'UI',
      role: 'Frontend Designer',
      tier: 'specialist',
      avatar: 'diamond',
      expression: 'happy',
      color: '#A855F7',
    };
    const auditorAgent: AgentProfile = {
      id: 'auditor',
      name: 'Quality Auditor',
      role: 'Reviewer',
      tier: 'specialist',
      avatar: 'blob',
      expression: 'sparkle',
      color: '#34D399',
    };

    const teamThread: MCPThread = {
      id: 'mcpt_ceo_team',
      agent_id: 'ceo',
      agent_name: 'CEO Orchestrator',
      title: 'Team room task',
      started_at: '2026-12-14T01:00:00Z',
      last_at: '2026-12-14T01:05:00Z',
      call_count: 6,
      participants: ['ceo', 'ui', 'auditor'],
    };

    // Newest-first as returned in StatusSnapshot.RecentCalls
    const mcpCalls: MCPCallLog[] = [
      {
        id: 'call_6_finish',
        timestamp: '2026-12-14T01:05:00Z',
        agent_id: 'ceo',
        agent_name: 'CEO Orchestrator',
        client_name: 'Gemini CLI',
        thread_id: 'mcpt_ceo_team',
        tool: 'finish_turn',
        kind: 'finish',
        status: 'done',
        success: true,
        duration_ms: 4,
        output: '**ทำอะไร**\n- ปรับแต่งปุ่มและตรวจผ่านแล้ว\n\n**ตรวจแล้ว**\n- `npm test` ผ่าน\n\n**ยังเหลือ**\n- ไม่มี',
      },
      {
        id: 'call_5_auditor_cmd',
        timestamp: '2026-12-14T01:04:00Z',
        agent_id: 'auditor',
        agent_name: 'Quality Auditor',
        delegated_by: 'ceo',
        delegated_by_name: 'CEO Orchestrator',
        client_name: 'Gemini CLI',
        thread_id: 'mcpt_ceo_team',
        tool: 'run_command',
        kind: 'command',
        status: 'done',
        success: true,
        duration_ms: 120,
        prompt_text: 'Run `npm test`',
        args_preview: '{"command":"npm test"}',
      },
      {
        id: 'call_4_ui_patch',
        timestamp: '2026-12-14T01:03:00Z',
        agent_id: 'ui',
        agent_name: 'UI',
        delegated_by: 'ceo',
        delegated_by_name: 'CEO Orchestrator',
        client_name: 'Gemini CLI',
        thread_id: 'mcpt_ceo_team',
        tool: 'patch_file',
        kind: 'patch',
        status: 'done',
        success: true,
        duration_ms: 15,
        file_path: 'src/Button.tsx',
        lines_added: 2,
        lines_removed: 1,
      },
      {
        id: 'call_3_ui_read',
        timestamp: '2026-12-14T01:02:00Z',
        agent_id: 'ui',
        agent_name: 'UI',
        delegated_by: 'ceo',
        delegated_by_name: 'CEO Orchestrator',
        client_name: 'Gemini CLI',
        thread_id: 'mcpt_ceo_team',
        tool: 'read_file',
        kind: 'read',
        status: 'done',
        success: true,
        duration_ms: 8,
        file_path: 'src/Button.tsx',
      },
      {
        id: 'call_2_handoff',
        timestamp: '2026-12-14T01:01:00Z',
        agent_id: 'ui',
        agent_name: 'UI',
        delegated_by: 'ceo',
        delegated_by_name: 'CEO Orchestrator',
        client_name: 'Gemini CLI',
        thread_id: 'mcpt_ceo_team',
        tool: 'delegate_as_agent',
        kind: 'agent',
        status: 'done',
        success: true,
        duration_ms: 3,
        prompt_text: '[CEO Orchestrator → UI] Update button padding',
        args_preview: '{"agent_id":"ui","task":"Update button padding"}',
      },
      {
        id: 'call_1_roster',
        timestamp: '2026-12-14T01:00:00Z',
        agent_id: 'ceo',
        agent_name: 'CEO Orchestrator',
        client_name: 'Gemini CLI',
        thread_id: 'mcpt_ceo_team',
        tool: 'list_team_agents',
        kind: 'inspect',
        status: 'done',
        success: true,
        duration_ms: 5,
      },
    ];

    const baseProps = makeBaseProps();
    const { rerender } = render(
      <AgentWorkspaceView
        {...baseProps}
        agents={[LEAD_AGENT, uiAgent, auditorAgent]}
        activeSession={null}
        activeAgent={LEAD_AGENT}
        turns={[]}
        historySelection={{ kind: 'mcp', id: 'mcpt_ceo_team' }}
        selectedMcpThreadId="mcpt_ceo_team"
        mcpCalls={mcpCalls}
        mcpThreads={[teamThread]}
        mcpCurrentThreads={{ ceo: 'mcpt_ceo_team' }}
      />
    );

    const handoff = screen.getByTestId('mcp-handoff-bubble');
    expect(handoff).toHaveTextContent('CEO Orchestrator → UI');
    expect(handoff).toHaveTextContent('Update button padding');

    const turnCards = screen.getAllByTestId('mcp-grouped-turn');
    expect(turnCards).toHaveLength(4); // CEO roster, UI (2 grouped calls), Auditor, CEO finish

    // Turn 0: CEO Orchestrator (no acting-as label)
    expect(turnCards[0]).toHaveTextContent('CEO Orchestrator');
    expect(within(turnCards[0]).queryByTestId('mcp-acting-as-label')).toBeNull();

    // Turn 1: UI with teammate avatar/name, grouped 2 calls, and acting-as label
    expect(turnCards[1].querySelector('[aria-label^="UI "]')).toBeInTheDocument();
    expect(within(turnCards[1]).getByTestId('mcp-acting-as-label')).toHaveTextContent('Gemini ทำในบท UI');
    expect(within(turnCards[1]).getByTestId('mcp-turn-summary-toggle')).toHaveTextContent('ใช้ 2 คำสั่ง');

    // Turn 2: Quality Auditor with acting-as label
    expect(turnCards[2].querySelector('[aria-label^="Quality Auditor"]')).toBeInTheDocument();
    expect(within(turnCards[2]).getByTestId('mcp-acting-as-label')).toHaveTextContent('Gemini ทำในบท Quality Auditor');

    // Turn 3: CEO finish summary
    expect(turnCards[3]).toHaveTextContent('CEO Orchestrator');
    expect(within(turnCards[3]).queryByTestId('mcp-acting-as-label')).toBeNull();
    expect(within(turnCards[3]).getByTestId('mcp-finish-summary')).toHaveTextContent('ปรับแต่งปุ่มและตรวจผ่านแล้ว');

    // Opening a teammate's own direct MCP thread stays unchanged (no handoff/acting-as)
    const directUiThread: MCPThread = {
      id: 'mcpt_ui_direct',
      agent_id: 'ui',
      agent_name: 'UI',
      title: 'Direct UI work',
      started_at: '2026-12-14T02:00:00Z',
      last_at: '2026-12-14T02:01:00Z',
      call_count: 1,
      participants: ['ui'],
    };
    const directUiCalls: MCPCallLog[] = [
      {
        id: 'call_ui_direct_1',
        timestamp: '2026-12-14T02:00:00Z',
        agent_id: 'ui',
        agent_name: 'UI',
        thread_id: 'mcpt_ui_direct',
        tool: 'read_file',
        kind: 'read',
        status: 'done',
        success: true,
        duration_ms: 6,
        file_path: 'src/Button.tsx',
      },
    ];
    rerender(
      <AgentWorkspaceView
        {...baseProps}
        agents={[LEAD_AGENT, uiAgent, auditorAgent]}
        activeSession={null}
        activeAgent={uiAgent}
        turns={[]}
        historySelection={{ kind: 'mcp', id: 'mcpt_ui_direct' }}
        selectedMcpThreadId="mcpt_ui_direct"
        mcpCalls={directUiCalls}
        mcpThreads={[directUiThread]}
        mcpCurrentThreads={{ ui: 'mcpt_ui_direct' }}
      />
    );
    expect(screen.queryByTestId('mcp-handoff-bubble')).toBeNull();
    expect(screen.queryByTestId('mcp-acting-as-label')).toBeNull();
    expect(screen.getByTestId('mcp-grouped-turn')).toHaveTextContent('UI');
  });

  it('derives clean MCP timeline divider title from first handoff or humanized label instead of raw list_team_agents', () => {
    const uiAgent: AgentProfile = {
      id: 'ui',
      name: 'UI',
      role: 'Frontend Designer',
      tier: 'specialist',
      avatar: 'diamond',
      expression: 'happy',
      color: '#A855F7',
    };

    const rawTeamThread: MCPThread = {
      id: 'mcpt_raw_roster',
      agent_id: 'ceo',
      agent_name: 'CEO Orchestrator',
      title: 'list_team_agents',
      started_at: '2026-12-14T04:00:00Z',
      last_at: '2026-12-14T04:02:00Z',
      call_count: 3,
      participants: ['ceo', 'ui'],
    };

    const teamCalls: MCPCallLog[] = [
      {
        id: 'c_read',
        timestamp: '2026-12-14T04:02:00Z',
        agent_id: 'ui',
        agent_name: 'UI',
        delegated_by: 'ceo',
        delegated_by_name: 'CEO Orchestrator',
        thread_id: 'mcpt_raw_roster',
        tool: 'read_file',
        kind: 'read',
        status: 'done',
        success: true,
        duration_ms: 6,
        file_path: 'src/Button.tsx',
      },
      {
        id: 'c_handoff',
        timestamp: '2026-12-14T04:01:00Z',
        agent_id: 'ui',
        agent_name: 'UI',
        delegated_by: 'ceo',
        delegated_by_name: 'CEO Orchestrator',
        thread_id: 'mcpt_raw_roster',
        tool: 'delegate_as_agent',
        kind: 'agent',
        status: 'done',
        success: true,
        duration_ms: 2,
        args_preview: '{"agent_id":"ui","task":"Update button padding"}',
      },
      {
        id: 'c_roster',
        timestamp: '2026-12-14T04:00:00Z',
        agent_id: 'ceo',
        agent_name: 'CEO Orchestrator',
        thread_id: 'mcpt_raw_roster',
        tool: 'list_team_agents',
        kind: 'inspect',
        status: 'done',
        success: true,
        duration_ms: 4,
      },
    ];

    const baseProps = makeBaseProps();
    const { rerender } = render(
      <AgentWorkspaceView
        {...baseProps}
        lang="th"
        agents={[LEAD_AGENT, uiAgent]}
        activeSession={null}
        activeAgent={LEAD_AGENT}
        turns={[]}
        historySelection={{ kind: 'mcp', id: 'mcpt_raw_roster' }}
        selectedMcpThreadId="mcpt_raw_roster"
        mcpCalls={teamCalls}
        mcpThreads={[rawTeamThread]}
        mcpCurrentThreads={{ ceo: 'mcpt_raw_roster' }}
      />
    );

    const marker = screen.getByTestId('timeline-marker');
    expect(marker).toHaveTextContent('MCP · Update button padding');
    expect(marker).not.toHaveTextContent('list_team_agents');

    // Thread with only a roster call falls back to a humanized label instead of raw list_team_agents
    const rosterOnlyThread: MCPThread = {
      id: 'mcpt_roster_only',
      agent_id: 'ceo',
      agent_name: 'CEO Orchestrator',
      title: 'list_team_agents',
      started_at: '2026-12-14T05:00:00Z',
      last_at: '2026-12-14T05:00:00Z',
      call_count: 1,
      participants: ['ceo'],
    };
    const rosterOnlyCalls: MCPCallLog[] = [
      {
        id: 'c_only_roster',
        timestamp: '2026-12-14T05:00:00Z',
        agent_id: 'ceo',
        agent_name: 'CEO Orchestrator',
        thread_id: 'mcpt_roster_only',
        tool: 'list_team_agents',
        kind: 'inspect',
        status: 'done',
        success: true,
        duration_ms: 3,
      },
    ];

    rerender(
      <AgentWorkspaceView
        {...baseProps}
        lang="th"
        agents={[LEAD_AGENT, uiAgent]}
        activeSession={null}
        activeAgent={LEAD_AGENT}
        turns={[]}
        historySelection={{ kind: 'mcp', id: 'mcpt_roster_only' }}
        selectedMcpThreadId="mcpt_roster_only"
        mcpCalls={rosterOnlyCalls}
        mcpThreads={[rosterOnlyThread]}
        mcpCurrentThreads={{ ceo: 'mcpt_roster_only' }}
      />
    );

    const rosterMarker = screen.getByTestId('timeline-marker');
    expect(rosterMarker).toHaveTextContent('MCP · ดูรายชื่อทีม APW');
    expect(rosterMarker).not.toHaveTextContent('list_team_agents');
  });

  it('shows "ลบแชทนี้" inside header more menu in MCP thread view and omits it in chat session view', () => {
    const onDeleteMcpThread = vi.fn();
    const mcpThread: MCPThread = {
      id: 'mcpt_menu_1',
      agent_id: 'ceo',
      agent_name: 'CEO Orchestrator',
      title: 'Inspect workspace',
      started_at: '2026-12-14T05:00:00Z',
      last_at: '2026-12-14T05:01:00Z',
      call_count: 1,
      participants: ['ceo'],
    };

    const baseProps = makeBaseProps();
    const { rerender } = render(
      <AgentWorkspaceView
        {...baseProps}
        lang="th"
        agents={[LEAD_AGENT, BUILDER_AGENT]}
        activeSession={null}
        activeAgent={LEAD_AGENT}
        turns={[]}
        historySelection={{ kind: 'mcp', id: 'mcpt_menu_1' }}
        selectedMcpThreadId="mcpt_menu_1"
        mcpCalls={[]}
        mcpThreads={[mcpThread]}
        mcpCurrentThreads={{ ceo: 'mcpt_menu_1' }}
        onDeleteMcpThread={onDeleteMcpThread}
      />
    );

    fireEvent.click(screen.getByTestId('workspace-more-menu'));
    const deleteMenuItem = screen.getByTestId('mcp-thread-delete-menu-item');
    expect(deleteMenuItem).toHaveTextContent('ลบแชทนี้');

    fireEvent.click(deleteMenuItem);
    expect(onDeleteMcpThread).toHaveBeenCalledTimes(1);
    expect(onDeleteMcpThread).toHaveBeenCalledWith('mcpt_menu_1');

    // In regular chat session view, mcp-thread-delete-menu-item must not appear
    rerender(
      <AgentWorkspaceView
        {...baseProps}
        lang="th"
        agents={[LEAD_AGENT, BUILDER_AGENT]}
        historySelection={{ kind: 'session', id: 'sess-1' }}
        mcpThreads={[mcpThread]}
        onDeleteMcpThread={onDeleteMcpThread}
      />
    );
    fireEvent.click(screen.getByTestId('workspace-more-menu'));
    expect(screen.queryByTestId('mcp-thread-delete-menu-item')).not.toBeInTheDocument();
  });
});

describe('AgentWorkspaceView running shimmer indicator', () => {
  it('applies apw-shimmer-text only to running task status and not finished or failed states', () => {
    const runningJob: TaskJob = {
      id: 'job-running',
      session_id: 'sess-1',
      instruction: 'Check build',
      mode: 'execute',
      status: 'analyzing',
    };
    const failedJob: TaskJob = {
      id: 'job-failed',
      session_id: 'sess-1',
      instruction: 'Fix broken build',
      mode: 'execute',
      status: 'failed',
    };
    const turns: TurnView[] = [
      {
        index: 0,
        task_id: 'job-applied',
        timestamp: '2026-12-14T01:00:00Z',
        instruction: 'Refactor helper',
        success: true,
        applied: true,
        summary: 'Applied helper change',
      },
      {
        index: 1,
        task_id: 'job-failed',
        timestamp: '2026-12-14T01:01:00Z',
        instruction: 'Fix broken build',
        success: false,
        applied: false,
        summary: 'Build error',
      },
      {
        index: 2,
        task_id: 'job-running',
        timestamp: '2026-12-14T01:02:00Z',
        instruction: 'Check build',
        success: false,
        applied: false,
        summary: '',
      },
    ];

    const baseProps = makeBaseProps();
    const { container, rerender } = render(
      <AgentWorkspaceView
        {...baseProps}
        lang="th"
        turns={turns}
        job={runningJob}
        jobs={[runningJob, failedJob]}
      />
    );

    const runningCard = container.querySelector('[data-task-id="job-running"]') as HTMLElement;
    const appliedCard = container.querySelector('[data-task-id="job-applied"]') as HTMLElement;
    const failedCard = container.querySelector('[data-task-id="job-failed"]') as HTMLElement;

    const runningStatus = within(runningCard).getByTestId('task-status');
    const appliedStatus = within(appliedCard).getByTestId('task-status');
    const failedStatus = within(failedCard).getByTestId('task-status');

    expect(runningStatus).toHaveTextContent('กำลังทำงาน...');
    expect(runningStatus).toHaveClass('apw-shimmer-text');

    expect(appliedStatus).toHaveTextContent('Applied');
    expect(appliedStatus).not.toHaveClass('apw-shimmer-text');

    expect(failedStatus).toHaveTextContent('ล้มเหลว');
    expect(failedStatus).not.toHaveClass('apw-shimmer-text');

    rerender(
      <AgentWorkspaceView
        {...baseProps}
        lang="en"
        turns={turns}
        job={runningJob}
        jobs={[runningJob, failedJob]}
      />
    );

    const enRunningStatus = within(
      container.querySelector('[data-task-id="job-running"]') as HTMLElement
    ).getByTestId('task-status');
    expect(enRunningStatus).toHaveTextContent('Running...');
    expect(enRunningStatus).toHaveClass('apw-shimmer-text');
  });

  it('shows Waiting for your approval without shimmer on paused job and excludes queued jobs from shimmer', () => {
    const waitingJob: TaskJob = {
      id: 'job-wait',
      session_id: 'sess-1',
      instruction: 'Apply edits',
      mode: 'execute',
      status: 'running',
    };
    const queuedJob: TaskJob = {
      id: 'job-queued',
      session_id: 'sess-1',
      instruction: 'Next task',
      mode: 'execute',
      status: 'queued',
    };
    const turns: TurnView[] = [
      {
        index: 0,
        task_id: 'job-wait',
        timestamp: '2026-12-14T01:00:00Z',
        instruction: 'Apply edits',
        success: false,
        applied: false,
        summary: '',
      },
      {
        index: 1,
        task_id: 'job-queued',
        timestamp: '2026-12-14T01:01:00Z',
        instruction: 'Next task',
        success: false,
        applied: false,
        summary: 'Queued behind running task',
      },
    ];
    const approvals: ApprovalsPayload = {
      pending: [
        {
          id: 'appr-task-wait',
          task_id: 'job-wait',
          tool_name: 'Apply',
          command: 'apply job-wait',
          description: 'Apply changes',
          status: 'pending',
          created_at: '2026-12-14T01:00:30Z',
        },
      ],
      always_allowed: [],
    };

    const { container, rerender } = render(
      <AgentWorkspaceView
        {...makeBaseProps()}
        lang="th"
        turns={turns}
        job={waitingJob}
        jobs={[waitingJob, queuedJob]}
        approvals={approvals}
        onDecideApproval={vi.fn(async () => {})}
      />
    );

    const waitStatusTh = within(container.querySelector('[data-task-id="job-wait"]') as HTMLElement).getByTestId('task-status');
    expect(waitStatusTh).toHaveTextContent('รอคุณอนุมัติ');
    expect(waitStatusTh).not.toHaveClass('apw-shimmer-text');

    const queuedStatus = within(container.querySelector('[data-task-id="job-queued"]') as HTMLElement).getByTestId('task-status');
    expect(queuedStatus).not.toHaveClass('apw-shimmer-text');

    rerender(
      <AgentWorkspaceView
        {...makeBaseProps()}
        lang="en"
        turns={turns}
        job={waitingJob}
        jobs={[waitingJob, queuedJob]}
        approvals={approvals}
        onDecideApproval={vi.fn(async () => {})}
      />
    );
    const waitStatusEn = within(container.querySelector('[data-task-id="job-wait"]') as HTMLElement).getByTestId('task-status');
    expect(waitStatusEn).toHaveTextContent('Waiting for your approval');
    expect(waitStatusEn).not.toHaveClass('apw-shimmer-text');
  });
});

function makeWorkspaceMcpStatus(overrides: Partial<MCPStatusPayload> = {}): MCPStatusPayload {
  return {
    running: true,
    port: 18790,
    configured_port: 18790,
    tunnel_running: false,
    cloudflared_installed: true,
    require_auth: true,
    require_apw_approval: true,
    run_command_enabled: false,
    token: 'tok',
    auto_start: false,
    agents: [],
    tools: [],
    recent_calls: [],
    ...overrides,
  };
}

describe('AgentWorkspaceView in-chat approvals and Full allow', () => {
  it('renders oldest pending approval above composer without stealing focus and scopes agent_edits strictly to MCP file edits', async () => {
    const onDecideApproval = vi.fn(async () => {});
    const pendingOlderWrite = {
      id: 'appr-1',
      task_id: 'mcp:builder',
      tool_name: 'MCP Patch File',
      command: 'patch src/main.ts',
      target_path: 'src/main.ts',
      description: 'Patch main file',
      status: 'pending',
      created_at: '2026-12-14T10:00:00Z',
    };
    const pendingNewerCmd = {
      id: 'appr-2',
      task_id: 'mcp:builder',
      tool_name: 'MCP Run Command',
      command: 'go test ./...',
      target_path: 'D:/repo',
      description: 'Run go test',
      status: 'pending',
      created_at: '2026-12-14T10:05:00Z',
    };

    const { rerender } = render(
      <AgentWorkspaceView
        {...makeBaseProps()}
        lang="en"
        activeSession={null}
        approvals={{ pending: [], always_allowed: [] }}
        mcpStatus={makeWorkspaceMcpStatus()}
        onDecideApproval={onDecideApproval}
        onMcpAction={vi.fn(async () => ({ ok: true, message: '' }))}
      />
    );

    const composerInput = screen.getByTestId('composer-input') as HTMLTextAreaElement;
    composerInput.focus();
    fireEvent.change(composerInput, { target: { value: 'drafting text' } });
    expect(document.activeElement).toBe(composerInput);

    // Arrival of pending requests (in unsorted array order) keeps focus on composer and shows oldest first.
    rerender(
      <AgentWorkspaceView
        {...makeBaseProps()}
        lang="en"
        activeSession={null}
        approvals={{ pending: [pendingNewerCmd, pendingOlderWrite], always_allowed: [] }}
        mcpStatus={makeWorkspaceMcpStatus()}
        onDecideApproval={onDecideApproval}
        onMcpAction={vi.fn(async () => ({ ok: true, message: '' }))}
      />
    );

    expect(document.activeElement).toBe(composerInput);
    const dock = screen.getByTestId('chat-approval-dock');
    expect(within(dock).getByTestId('chat-pending-approval-count')).toHaveTextContent('Waiting for your approval (2)');
    const card = within(dock).getByTestId('approval-request-card');
    expect(card).toHaveAttribute('data-approval-id', 'appr-1');
    expect(within(card).getByTestId('approval-agent-name')).toHaveTextContent('Core Builder');
    expect(within(card).getByTestId('approval-tool-name')).toHaveTextContent('MCP Patch File');
    expect(within(card).getByTestId('approval-target')).toHaveTextContent('src/main.ts');
    expect(within(card).getByTestId('approval-decide-agent-edits')).toBeInTheDocument();
    expect(within(card).queryByTestId('approval-decide-always')).toBeNull();

    fireEvent.click(within(card).getByTestId('approval-decide-agent-edits'));
    await waitFor(() => {
      expect(onDecideApproval).toHaveBeenCalledWith('appr-1', 'agent_edits');
    });

    // When only MCP Run Command remains, agent_edits button is NOT rendered; Always button is shown instead.
    rerender(
      <AgentWorkspaceView
        {...makeBaseProps()}
        lang="en"
        activeSession={null}
        approvals={{ pending: [pendingNewerCmd], always_allowed: [] }}
        mcpStatus={makeWorkspaceMcpStatus()}
        onDecideApproval={onDecideApproval}
        onMcpAction={vi.fn(async () => ({ ok: true, message: '' }))}
      />
    );
    const cmdCard = within(screen.getByTestId('chat-approval-dock')).getByTestId('approval-request-card');
    expect(cmdCard).toHaveAttribute('data-approval-id', 'appr-2');
    expect(within(cmdCard).queryByTestId('approval-decide-agent-edits')).toBeNull();
    expect(within(cmdCard).getByTestId('approval-decide-always')).toBeInTheDocument();
  });

  it('requires explicit confirmation to enable Full allow (covering run_command_enabled false/true and no-auth warning) and disables in 1 click', async () => {
    const onMcpAction = vi.fn(async () => ({ ok: true, message: '' }));

    const { rerender } = render(
      <AgentWorkspaceView
        {...makeBaseProps()}
        lang="en"
        mcpStatus={makeWorkspaceMcpStatus({
          require_apw_approval: true,
          require_auth: false,
          run_command_enabled: false,
          tunnel_running: true,
        })}
        onMcpAction={onMcpAction}
      />
    );

    fireEvent.click(screen.getByTestId('full-allow-enable-btn'));
    expect(onMcpAction).not.toHaveBeenCalled();

    const dialogOff = screen.getByTestId('full-allow-confirm');
    expect(dialogOff).toHaveTextContent('edit files and execute tasks without asking');
    expect(dialogOff).toHaveTextContent('run_command is currently OFF and stays off');
    expect(within(dialogOff).getByTestId('full-allow-no-auth-warning')).toHaveTextContent('Anyone with the URL');

    // When run_command_enabled is true, confirmation warns explicitly that shell commands ALSO run without asking.
    rerender(
      <AgentWorkspaceView
        {...makeBaseProps()}
        lang="en"
        mcpStatus={makeWorkspaceMcpStatus({
          require_apw_approval: true,
          require_auth: true,
          run_command_enabled: true,
          tunnel_running: false,
        })}
        onMcpAction={onMcpAction}
      />
    );
    const dialogOn = screen.getByTestId('full-allow-confirm');
    expect(dialogOn).toHaveTextContent('edit files and execute tasks without asking');
    expect(dialogOn).toHaveTextContent('Warning: run_command is enabled, so shell commands will ALSO run without asking');
    expect(within(dialogOn).queryByTestId('full-allow-no-auth-warning')).toBeNull();

    // Thai confirmation warning when run_command_enabled is true
    rerender(
      <AgentWorkspaceView
        {...makeBaseProps()}
        lang="th"
        mcpStatus={makeWorkspaceMcpStatus({
          require_apw_approval: true,
          require_auth: true,
          run_command_enabled: true,
        })}
        onMcpAction={onMcpAction}
      />
    );
    expect(screen.getByTestId('full-allow-confirm')).toHaveTextContent('Execute Task');
    expect(screen.getByTestId('full-allow-confirm')).toHaveTextContent('คำสั่ง shell จะถูกรันโดยไม่ถาม');

    // Switch back to EN and test cancel + submit
    rerender(
      <AgentWorkspaceView
        {...makeBaseProps()}
        lang="en"
        mcpStatus={makeWorkspaceMcpStatus({
          require_apw_approval: true,
          require_auth: false,
          run_command_enabled: false,
        })}
        onMcpAction={onMcpAction}
      />
    );

    fireEvent.click(screen.getByTestId('full-allow-confirm-cancel'));
    expect(screen.queryByTestId('full-allow-confirm')).toBeNull();
    expect(onMcpAction).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('full-allow-enable-btn'));
    fireEvent.click(screen.getByTestId('full-allow-confirm-submit'));
    await waitFor(() => {
      expect(onMcpAction).toHaveBeenCalledWith({
        action: 'update_settings',
        require_apw_approval: false,
      });
    });

    // When active, badge does not claim only edits are auto-approved, and 1 click turns Full allow back off with zero confirmation.
    onMcpAction.mockClear();
    rerender(
      <AgentWorkspaceView
        {...makeBaseProps()}
        lang="en"
        mcpStatus={makeWorkspaceMcpStatus({ require_apw_approval: false })}
        onMcpAction={onMcpAction}
      />
    );
    const activeBadge = screen.getByTestId('full-allow-active-badge');
    expect(activeBadge).not.toHaveTextContent(/edits auto-approved/i);
    expect(activeBadge).toHaveTextContent('APW approval skipped');
    fireEvent.click(activeBadge);
    expect(screen.queryByTestId('full-allow-confirm')).toBeNull();
    await waitFor(() => {
      expect(onMcpAction).toHaveBeenCalledWith({
        action: 'update_settings',
        require_apw_approval: true,
      });
    });
  });
});
