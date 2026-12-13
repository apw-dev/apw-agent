import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { WorkspaceSidebar } from './WorkspaceSidebar';
import type { AgentProfile, MCPThread, SessionSummary, StatusPayload } from '../lib/api';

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
});
