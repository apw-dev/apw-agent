import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { WorkspaceSidebar } from './WorkspaceSidebar';
import type { AgentProfile, MCPCallLog, MCPThread, SessionSummary, StatusPayload } from '../lib/api';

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

const AUDITOR_AGENT: AgentProfile = {
  id: 'auditor',
  name: 'Quality Auditor',
  role: 'Reviewer',
  tier: 'specialist',
  avatar: 'diamond',
  expression: 'sparkle',
  color: '#A855F7',
};

const STATUS: StatusPayload = {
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

describe('WorkspaceSidebar new-chat agent menu & history row who labels', () => {
  it('(d) lists lead first + agents in new-chat-agent-menu and starts a chat for the chosen agent', () => {
    const onNewChat = vi.fn();

    render(
      <WorkspaceSidebar
        lang="th"
        status={STATUS}
        projects={[]}
        leadAgent={LEAD_AGENT}
        agents={[LEAD_AGENT, BUILDER_AGENT, AUDITOR_AGENT]}
        sessions={[]}
        historySelection={null}
        activeSessionId=""
        onSelectSession={vi.fn()}
        onDeleteSession={vi.fn()}
        onNewChat={onNewChat}
        onSwitchWorkspace={vi.fn(async () => {})}
      />
    );

    // Main "+ แชทใหม่" keeps its original no-arg behavior
    fireEvent.click(screen.getByTestId('new-conversation-btn'));
    expect(onNewChat).toHaveBeenCalledTimes(1);
    expect(onNewChat).toHaveBeenCalledWith();

    // Open chevron menu
    fireEvent.click(screen.getByTestId('new-chat-agent-menu-btn'));
    const menu = screen.getByTestId('new-chat-agent-menu');
    expect(menu).toBeInTheDocument();

    const options = screen.getAllByTestId('new-chat-agent-option');
    expect(options).toHaveLength(3);
    expect(options[0]).toHaveAttribute('data-agent-id', 'ceo');
    expect(options[0]).toHaveTextContent('CEO + ทีม');
    expect(options[1]).toHaveAttribute('data-agent-id', 'builder');
    expect(options[1]).toHaveTextContent('Core Builder');
    expect(options[2]).toHaveAttribute('data-agent-id', 'auditor');
    expect(options[2]).toHaveTextContent('Quality Auditor');

    fireEvent.click(options[1]);
    expect(within(options[1]).getByRole('checkbox')).toBeChecked();
    expect(screen.getByTestId('new-chat-agent-menu')).toBeInTheDocument();

    fireEvent.click(within(menu).getByTestId('new-chat-create-btn'));
    expect(onNewChat).toHaveBeenLastCalledWith('builder');
    expect(screen.queryByTestId('new-chat-agent-menu')).toBeNull();
  });

  it('(e) renders history-row-who for group, direct (with name & id fallback), and MCP rows while preserving single active highlight', () => {
    const sessions: SessionSummary[] = [
      {
        id: 'sess-group',
        updated_at: new Date(Date.now() - 60_000).toISOString(),
        turn_count: 0,
        last_instruction: '',
        kind: 'group',
        agent: '',
      },
      {
        id: 'sess-direct-known',
        updated_at: new Date(Date.now() - 120_000).toISOString(),
        turn_count: 0,
        last_instruction: '',
        kind: 'direct',
        agent: 'builder',
      },
      {
        id: 'sess-direct-fallback',
        updated_at: new Date(Date.now() - 180_000).toISOString(),
        turn_count: 1,
        first_instruction: 'Legacy direct task',
        last_instruction: 'Legacy direct task',
        kind: 'direct',
        agent: 'unknown-specialist',
      },
    ];
    const mcpThreads: MCPThread[] = [
      {
        id: 'mcpt-named',
        agent_id: 'builder',
        agent_name: 'Core Builder',
        title: 'MCP named thread',
        started_at: new Date(Date.now() - 240_000).toISOString(),
        last_at: new Date(Date.now() - 240_000).toISOString(),
        call_count: 3,
      },
      {
        id: 'mcpt-ceo-id-only',
        agent_id: 'CEO',
        agent_name: '',
        title: 'MCP ceo empty name',
        started_at: new Date(Date.now() - 270_000).toISOString(),
        last_at: new Date(Date.now() - 270_000).toISOString(),
        call_count: 2,
      },
      {
        id: 'mcpt-id-only',
        agent_id: 'solo-agent',
        agent_name: '',
        title: 'MCP id fallback thread',
        started_at: new Date(Date.now() - 300_000).toISOString(),
        last_at: new Date(Date.now() - 300_000).toISOString(),
        call_count: 1,
      },
    ];

    render(
      <WorkspaceSidebar
        lang="th"
        status={STATUS}
        projects={[]}
        leadAgent={LEAD_AGENT}
        agents={[LEAD_AGENT, BUILDER_AGENT]}
        sessions={sessions}
        mcpThreads={mcpThreads}
        historySelection={{ kind: 'session', id: 'sess-direct-known' }}
        activeSessionId="sess-direct-known"
        onSelectSession={vi.fn()}
        onDeleteSession={vi.fn()}
        onNewChat={vi.fn()}
        onSwitchWorkspace={vi.fn(async () => {})}
        onSelectMcpThread={vi.fn()}
      />
    );

    const groupRow = screen
      .getAllByTestId('session-item')
      .find((el) => el.getAttribute('data-session-id') === 'sess-group')!;
    const directKnownRow = screen
      .getAllByTestId('session-item')
      .find((el) => el.getAttribute('data-session-id') === 'sess-direct-known')!;
    const directFallbackRow = screen
      .getAllByTestId('session-item')
      .find((el) => el.getAttribute('data-session-id') === 'sess-direct-fallback')!;
    const mcpNamedRow = screen
      .getAllByTestId('mcp-thread-item')
      .find((el) => el.getAttribute('data-mcp-thread-id') === 'mcpt-named')!;
    const mcpCeoIdOnlyRow = screen
      .getAllByTestId('mcp-thread-item')
      .find((el) => el.getAttribute('data-mcp-thread-id') === 'mcpt-ceo-id-only')!;
    const mcpIdOnlyRow = screen
      .getAllByTestId('mcp-thread-item')
      .find((el) => el.getAttribute('data-mcp-thread-id') === 'mcpt-id-only')!;

    expect(groupRow).toHaveTextContent('แชทใหม่');
    expect(groupRow.querySelector('[data-testid="history-row-who"]')).toHaveTextContent('CEO + ทีม');

    expect(directKnownRow).toHaveTextContent('แชทใหม่');
    expect(directKnownRow.querySelector('[data-testid="history-row-who"]')).toHaveTextContent('Core Builder');

    expect(directFallbackRow.querySelector('[data-testid="history-row-who"]')).toHaveTextContent('unknown-specialist');

    expect(mcpNamedRow.querySelector('[data-testid="history-row-who"]')).toHaveTextContent(/^Core Builder$/);
    expect(mcpNamedRow.querySelector('[data-testid="mcp-avatar-badge"]')).toBeInTheDocument();
    expect(mcpNamedRow.querySelector('[data-testid="mcp-row-tag"]')).toHaveTextContent(/^MCP$/);

    expect(mcpCeoIdOnlyRow.querySelector('[data-testid="history-row-who"]')).toHaveTextContent(/^CEO Orchestrator$/);
    expect(mcpCeoIdOnlyRow.querySelector('[data-testid="mcp-row-tag"]')).toHaveTextContent(/^MCP$/);

    expect(mcpIdOnlyRow.querySelector('[data-testid="history-row-who"]')).toHaveTextContent(/^solo-agent$/);
    expect(mcpIdOnlyRow.querySelector('[data-testid="mcp-row-tag"]')).toHaveTextContent(/^MCP$/);

    // Every history row has history-row-who
    expect(screen.getAllByTestId('history-row-who')).toHaveLength(6);

    // Single selection highlight preserved
    expect(directKnownRow).toHaveAttribute('data-active', 'true');
    expect(directKnownRow).toHaveAttribute('aria-current', 'true');
    expect(groupRow).not.toHaveAttribute('data-active');
    expect(mcpNamedRow).not.toHaveAttribute('data-active');
  });

  it('renders participant title and max-3 stacked avatars for 2+ participant MCP threads while keeping single-participant rows unchanged', () => {
    const uiAgent: AgentProfile = {
      id: 'ui',
      name: 'UI',
      role: 'Frontend Designer',
      tier: 'specialist',
      avatar: 'diamond',
      expression: 'happy',
      color: '#F48FB6',
    };
    const reviewerAgent: AgentProfile = {
      id: 'reviewer',
      name: 'Code Reviewer',
      role: 'QA',
      tier: 'specialist',
      avatar: 'blob',
      expression: 'sparkle',
      color: '#34D399',
    };

    const mcpThreads: MCPThread[] = [
      {
        id: 'mcpt-two',
        agent_id: 'ceo',
        agent_name: 'CEO Orchestrator',
        title: 'Polish button layout',
        started_at: new Date(Date.now() - 60_000).toISOString(),
        last_at: new Date(Date.now() - 60_000).toISOString(),
        call_count: 4,
        participants: ['ceo', 'ui'],
      },
      {
        id: 'mcpt-four',
        agent_id: 'ceo',
        agent_name: 'CEO Orchestrator',
        title: 'Full team audit',
        started_at: new Date(Date.now() - 120_000).toISOString(),
        last_at: new Date(Date.now() - 120_000).toISOString(),
        call_count: 9,
        participants: ['ceo', 'ui', 'builder', 'reviewer'],
      },
      {
        id: 'mcpt-solo',
        agent_id: 'ui',
        agent_name: 'UI',
        title: 'Direct UI chat',
        started_at: new Date(Date.now() - 180_000).toISOString(),
        last_at: new Date(Date.now() - 180_000).toISOString(),
        call_count: 1,
        participants: ['ui'],
      },
    ];

    const baseProps = {
      status: STATUS,
      projects: [],
      leadAgent: LEAD_AGENT,
      agents: [LEAD_AGENT, uiAgent, BUILDER_AGENT, reviewerAgent],
      sessions: [],
      mcpThreads,
      historySelection: null,
      activeSessionId: '',
      onSelectSession: vi.fn(),
      onDeleteSession: vi.fn(),
      onNewChat: vi.fn(),
      onSwitchWorkspace: vi.fn(async () => {}),
      onSelectMcpThread: vi.fn(),
    };

    const { rerender } = render(<WorkspaceSidebar {...baseProps} lang="th" />);

    const twoRow = screen
      .getAllByTestId('mcp-thread-item')
      .find((el) => el.getAttribute('data-mcp-thread-id') === 'mcpt-two')!;
    const fourRow = screen
      .getAllByTestId('mcp-thread-item')
      .find((el) => el.getAttribute('data-mcp-thread-id') === 'mcpt-four')!;
    const soloRow = screen
      .getAllByTestId('mcp-thread-item')
      .find((el) => el.getAttribute('data-mcp-thread-id') === 'mcpt-solo')!;

    expect(within(twoRow).getByTestId('history-row-who')).toHaveTextContent(/^CEO Orchestrator$/);
    expect(within(twoRow).getByTestId('history-row-who').className).toContain('truncate');
    expect(within(twoRow).getByTestId('mcp-row-team-chip')).toHaveTextContent(/^\+ UI$/);
    expect(within(twoRow).getByTestId('mcp-row-team-chip').className).toContain('shrink-0');
    const twoAvatars = within(twoRow).getByTestId('mcp-row-participants');
    expect(twoAvatars.querySelectorAll('svg')).toHaveLength(2);
    expect(within(twoRow).getByTestId('mcp-avatar-badge')).toBeInTheDocument();

    expect(within(fourRow).getByTestId('history-row-who')).toHaveTextContent(/^CEO Orchestrator$/);
    expect(within(fourRow).getByTestId('mcp-row-team-chip')).toHaveTextContent(/^\+3$/);
    expect(within(fourRow).getByTestId('mcp-row-team-chip').className).toContain('shrink-0');
    const fourAvatars = within(fourRow).getByTestId('mcp-row-participants');
    expect(fourAvatars.querySelectorAll('svg')).toHaveLength(3); // capped at max 3

    // Single-participant thread looks identical to before (no mcp-row-participants or team chip)
    expect(within(soloRow).getByTestId('history-row-who')).toHaveTextContent(/^UI$/);
    expect(within(soloRow).queryByTestId('mcp-row-team-chip')).toBeNull();
    expect(within(soloRow).queryByTestId('mcp-row-participants')).toBeNull();
    expect(within(soloRow).getByTestId('mcp-avatar-badge')).toBeInTheDocument();

    // Compact "+3" chip remains non-truncated across languages
    rerender(<WorkspaceSidebar {...baseProps} lang="en" />);
    const fourRowEn = screen
      .getAllByTestId('mcp-thread-item')
      .find((el) => el.getAttribute('data-mcp-thread-id') === 'mcpt-four')!;
    expect(within(fourRowEn).getByTestId('history-row-who')).toHaveTextContent(/^CEO Orchestrator$/);
    expect(within(fourRowEn).getByTestId('mcp-row-team-chip')).toHaveTextContent(/^\+3$/);
  });

  it('shows clean sidebar preview from finish summary or handoff and never leaks raw snake_case tool names', () => {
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

    const mcpThreads: MCPThread[] = [
      {
        id: 'mcpt-team-finish',
        agent_id: 'ceo',
        agent_name: 'CEO Orchestrator',
        title: 'list_team_agents',
        started_at: new Date(Date.now() - 30_000).toISOString(),
        last_at: new Date(Date.now() - 10_000).toISOString(),
        call_count: 6,
        participants: ['ceo', 'ui', 'auditor'],
      },
      {
        id: 'mcpt-team-handoff',
        agent_id: 'ceo',
        agent_name: 'CEO Orchestrator',
        title: 'list_team_agents',
        started_at: new Date(Date.now() - 90_000).toISOString(),
        last_at: new Date(Date.now() - 60_000).toISOString(),
        call_count: 3,
        participants: ['ceo', 'ui'],
      },
      {
        id: 'mcpt-roster-only',
        agent_id: 'ceo',
        agent_name: 'CEO Orchestrator',
        title: 'list_team_agents',
        started_at: new Date(Date.now() - 150_000).toISOString(),
        last_at: new Date(Date.now() - 150_000).toISOString(),
        call_count: 1,
        participants: ['ceo'],
      },
      {
        id: 'mcpt-fallback-raw',
        agent_id: 'ui',
        agent_name: 'UI',
        title: 'read_file',
        started_at: new Date(Date.now() - 210_000).toISOString(),
        last_at: new Date(Date.now() - 210_000).toISOString(),
        call_count: 1,
        participants: ['ui'],
      },
    ];

    const mcpCalls: MCPCallLog[] = [
      // Thread 1 (newest-first): list_team_agents -> handoff -> read_file -> handoff -> search_code -> finish_turn
      {
        id: 'c1-6',
        timestamp: '2026-12-14T03:05:00Z',
        agent_id: 'ceo',
        agent_name: 'CEO Orchestrator',
        thread_id: 'mcpt-team-finish',
        tool: 'finish_turn',
        kind: 'finish',
        status: 'done',
        success: true,
        duration_ms: 4,
        summary: '**ทำอะไร**\n- ปรับระยะห่างปุ่มและตรวจผ่านแล้ว\n\n**ตรวจแล้ว**\n- ผ่าน',
      },
      {
        id: 'c1-5',
        timestamp: '2026-12-14T03:04:00Z',
        agent_id: 'auditor',
        agent_name: 'Quality Auditor',
        delegated_by: 'ceo',
        thread_id: 'mcpt-team-finish',
        tool: 'search_code',
        kind: 'search',
        status: 'done',
        success: true,
        duration_ms: 8,
      },
      {
        id: 'c1-2',
        timestamp: '2026-12-14T03:01:00Z',
        agent_id: 'ui',
        agent_name: 'UI',
        delegated_by: 'ceo',
        thread_id: 'mcpt-team-finish',
        tool: 'delegate_as_agent',
        kind: 'agent',
        status: 'done',
        success: true,
        duration_ms: 3,
        args_preview: '{"agent_id":"ui","task":"Update button padding"}',
      },
      {
        id: 'c1-1',
        timestamp: '2026-12-14T03:00:00Z',
        agent_id: 'ceo',
        agent_name: 'CEO Orchestrator',
        thread_id: 'mcpt-team-finish',
        tool: 'list_team_agents',
        kind: 'inspect',
        status: 'done',
        success: true,
        duration_ms: 5,
      },
      // Thread 2: mid-flight handoff without finish_turn yet
      {
        id: 'c2-3',
        timestamp: '2026-12-14T02:02:00Z',
        agent_id: 'ui',
        agent_name: 'UI',
        delegated_by: 'ceo',
        thread_id: 'mcpt-team-handoff',
        tool: 'search_code',
        kind: 'search',
        status: 'done',
        success: true,
        duration_ms: 7,
      },
      {
        id: 'c2-2',
        timestamp: '2026-12-14T02:01:00Z',
        agent_id: 'ui',
        agent_name: 'UI',
        delegated_by: 'ceo',
        thread_id: 'mcpt-team-handoff',
        tool: 'delegate_as_agent',
        kind: 'agent',
        status: 'done',
        success: true,
        duration_ms: 2,
        args_preview: '{"agent_id":"ui","task":"Polish sidebar spacing"}',
      },
      {
        id: 'c2-1',
        timestamp: '2026-12-14T02:00:00Z',
        agent_id: 'ceo',
        agent_name: 'CEO Orchestrator',
        thread_id: 'mcpt-team-handoff',
        tool: 'list_team_agents',
        kind: 'inspect',
        status: 'done',
        success: true,
        duration_ms: 4,
      },
      // Thread 3: roster call only
      {
        id: 'c3-1',
        timestamp: '2026-12-14T01:00:00Z',
        agent_id: 'ceo',
        agent_name: 'CEO Orchestrator',
        thread_id: 'mcpt-roster-only',
        tool: 'list_team_agents',
        kind: 'inspect',
        status: 'done',
        success: true,
        duration_ms: 4,
      },
    ];

    const baseProps = {
      status: STATUS,
      projects: [],
      leadAgent: LEAD_AGENT,
      agents: [LEAD_AGENT, uiAgent, auditorAgent],
      sessions: [],
      mcpThreads,
      mcpCalls,
      historySelection: null,
      activeSessionId: '',
      onSelectSession: vi.fn(),
      onDeleteSession: vi.fn(),
      onNewChat: vi.fn(),
      onSwitchWorkspace: vi.fn(async () => {}),
      onSelectMcpThread: vi.fn(),
    };

    const { rerender } = render(<WorkspaceSidebar {...baseProps} lang="th" />);

    const findRow = (id: string) =>
      screen
        .getAllByTestId('mcp-thread-item')
        .find((el) => el.getAttribute('data-mcp-thread-id') === id)!;

    const finishRow = findRow('mcpt-team-finish');
    expect(within(finishRow).getByTestId('mcp-row-team-chip')).toHaveTextContent(/^\+2$/);
    expect(within(finishRow).getByTestId('mcp-row-preview')).toHaveTextContent('ปรับระยะห่างปุ่มและตรวจผ่านแล้ว');
    expect(finishRow.textContent).not.toContain('list_team_agents');
    expect(finishRow.textContent).not.toContain('search_code');

    const handoffRow = findRow('mcpt-team-handoff');
    expect(within(handoffRow).getByTestId('mcp-row-team-chip')).toHaveTextContent(/^\+ UI$/);
    expect(within(handoffRow).getByTestId('mcp-row-preview')).toHaveTextContent('Polish sidebar spacing');
    expect(handoffRow.textContent).not.toContain('list_team_agents');

    const rosterRow = findRow('mcpt-roster-only');
    expect(within(rosterRow).getByTestId('mcp-row-preview')).toHaveTextContent('ดูรายชื่อทีม APW');
    expect(rosterRow.textContent).not.toContain('list_team_agents');

    const fallbackRow = findRow('mcpt-fallback-raw');
    expect(within(fallbackRow).getByTestId('mcp-row-preview')).toHaveTextContent('อ่านไฟล์');
    expect(fallbackRow.textContent).not.toContain('read_file');

    rerender(<WorkspaceSidebar {...baseProps} lang="en" />);
    expect(within(findRow('mcpt-roster-only')).getByTestId('mcp-row-preview')).toHaveTextContent(
      'Inspect APW team roster'
    );
  });

  it('renders hover trash button on MCP rows and calls onDeleteMcpThread without selecting row', () => {
    const onSelectMcpThread = vi.fn();
    const onDeleteMcpThread = vi.fn();
    const mcpThreads: MCPThread[] = [
      {
        id: 'mcpt_del_1',
        agent_id: 'ceo',
        agent_name: 'CEO Orchestrator',
        title: 'Inspect sidebar',
        started_at: '2026-12-14T01:00:00Z',
        last_at: '2026-12-14T02:00:00Z',
        call_count: 1,
      },
    ];

    render(
      <WorkspaceSidebar
        lang="th"
        status={STATUS}
        projects={[]}
        leadAgent={LEAD_AGENT}
        agents={[LEAD_AGENT, BUILDER_AGENT]}
        sessions={[]}
        mcpThreads={mcpThreads}
        mcpCalls={[]}
        historySelection={null}
        activeSessionId=""
        onSelectSession={vi.fn()}
        onDeleteSession={vi.fn()}
        onNewChat={vi.fn()}
        onSwitchWorkspace={vi.fn(async () => {})}
        onSelectMcpThread={onSelectMcpThread}
        onDeleteMcpThread={onDeleteMcpThread}
      />
    );

    const mcpRow = screen.getByTestId('mcp-thread-item');
    const deleteBtn = within(mcpRow).getByTestId('delete-mcp-thread-btn');
    expect(deleteBtn).toHaveClass('hidden', 'group-hover:grid', 'focus:grid');

    fireEvent.click(deleteBtn);
    expect(onDeleteMcpThread).toHaveBeenCalledTimes(1);
    expect(onDeleteMcpThread).toHaveBeenCalledWith('mcpt_del_1');
    expect(onSelectMcpThread).not.toHaveBeenCalled();
  });
});
