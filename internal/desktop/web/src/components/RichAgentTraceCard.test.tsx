import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { AgentProfile, MCPCallLog } from '../lib/api';
import {
  McpGroupedTurnCard,
  McpHandoffBubble,
  deriveMcpThreadPreview,
  deriveMcpThreadTitle,
  extractFinishPreviewLine,
  groupMcpCallsIntoTurns,
  isRawSnakeCaseToolName,
  orderMcpCallsChronologically,
  type McpTurnGroup,
} from './RichAgentTraceCard';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const BUILDER_AGENT: AgentProfile = {
  id: 'builder',
  name: 'Core Builder',
  role: 'Go Engineer',
  tier: 'specialist',
  avatar: 'cube',
  expression: 'happy',
  color: '#38BDF8',
};

function makeGroup(calls: MCPCallLog[]): McpTurnGroup {
  return {
    id: calls[0]?.id || 'turn-1',
    agentId: 'builder',
    agentName: 'Core Builder',
    startedAt: calls[0]?.timestamp || '2026-12-14T00:00:00Z',
    endedAt: calls[calls.length - 1]?.timestamp || '2026-12-14T00:01:00Z',
    calls,
  };
}

describe('McpGroupedTurnCard finish summary label and verification evidence', () => {
  it('maps client_name to friendly labels in Thai and English with agent fallback', () => {
    const cases: Array<{ clientName?: string; lang: 'th' | 'en'; expected: string }> = [
      { clientName: 'Gemini CLI', lang: 'th', expected: 'สรุปจาก Gemini' },
      { clientName: 'Gemini CLI', lang: 'en', expected: 'Summary from Gemini' },
      { clientName: 'claude-code', lang: 'th', expected: 'สรุปจาก Claude' },
      { clientName: 'my-tool', lang: 'th', expected: 'สรุปจาก my-tool' },
      { clientName: '', lang: 'th', expected: 'สรุปจาก Core Builder' },
      { clientName: undefined, lang: 'en', expected: 'Summary from Core Builder' },
    ];

    for (const tc of cases) {
      const finishCall: MCPCallLog = {
        id: 'call-finish',
        timestamp: '2026-12-14T00:01:00Z',
        agent_id: 'builder',
        agent_name: 'Core Builder',
        client_name: tc.clientName,
        tool: 'finish_turn',
        kind: 'finish',
        status: 'done',
        success: true,
        duration_ms: 5,
        output: 'Task summary body',
      };

      render(
        <McpGroupedTurnCard
          lang={tc.lang}
          group={makeGroup([finishCall])}
          agent={BUILDER_AGENT}
          allAgents={[BUILDER_AGENT]}
        />
      );

      expect(screen.getByTestId('mcp-finish-client-label')).toHaveTextContent(tc.expected);
      cleanup();
    }
  });

  it('shows unverified badge when no build or test evidence exists in the turn', () => {
    const readCall: MCPCallLog = {
      id: 'call-read',
      timestamp: '2026-12-14T00:00:10Z',
      agent_id: 'builder',
      agent_name: 'Core Builder',
      client_name: 'claude-code',
      tool: 'read_file',
      kind: 'read',
      status: 'done',
      success: true,
      duration_ms: 8,
      file_path: 'src/App.tsx',
    };
    const finishCall: MCPCallLog = {
      id: 'call-finish',
      timestamp: '2026-12-14T00:00:20Z',
      agent_id: 'builder',
      agent_name: 'Core Builder',
      client_name: 'claude-code',
      tool: 'finish_turn',
      kind: 'finish',
      status: 'done',
      success: true,
      duration_ms: 5,
      output: 'Checked App.tsx',
    };

    const { rerender } = render(
      <McpGroupedTurnCard
        lang="th"
        group={makeGroup([readCall, finishCall])}
        agent={BUILDER_AGENT}
        allAgents={[BUILDER_AGENT]}
      />
    );

    expect(screen.getByTestId('mcp-finish-client-label')).toHaveTextContent('สรุปจาก Claude');
    expect(screen.getByTestId('finish-unverified-badge')).toHaveTextContent('รายงานของ agent · APW ยังไม่ได้ตรวจ');
    expect(screen.queryByTestId('finish-evidence-badge')).toBeNull();
    expect(screen.queryByTestId('finish-evidence-failed')).toBeNull();

    rerender(
      <McpGroupedTurnCard
        lang="en"
        group={makeGroup([readCall, finishCall])}
        agent={BUILDER_AGENT}
        allAgents={[BUILDER_AGENT]}
      />
    );
    expect(screen.getByTestId('finish-unverified-badge')).toHaveTextContent('Agent report · not checked by APW');
  });

  it('shows evidence badge for successful npm run build and clicking it expands and reveals that trace row', () => {
    const hadScroll = Object.prototype.hasOwnProperty.call(Element.prototype, 'scrollIntoView');
    const prevScroll = Element.prototype.scrollIntoView;
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    try {
      const buildCall: MCPCallLog = {
        id: 'call-build-ok',
        timestamp: '2026-12-14T00:00:10Z',
        agent_id: 'builder',
        agent_name: 'Core Builder',
        client_name: 'Gemini CLI',
        tool: 'run_command',
        kind: 'command',
        status: 'done',
        success: true,
        duration_ms: 1250,
        prompt_text: 'Run `npm run build`',
        args_preview: '{\n  "command": "npm run build"\n}',
        output: 'vite build succeeded: dist/assets/app.js',
        language: 'bash',
      };
      const finishCall: MCPCallLog = {
        id: 'call-finish',
        timestamp: '2026-12-14T00:00:20Z',
        agent_id: 'builder',
        agent_name: 'Core Builder',
        client_name: 'Gemini CLI',
        tool: 'finish_turn',
        kind: 'finish',
        status: 'done',
        success: true,
        duration_ms: 5,
        output: 'Built cleanly.',
      };

      render(
        <McpGroupedTurnCard
          lang="th"
          group={makeGroup([buildCall, finishCall])}
          agent={BUILDER_AGENT}
          allAgents={[BUILDER_AGENT]}
        />
      );

      expect(screen.getByTestId('mcp-finish-client-label')).toHaveTextContent('สรุปจาก Gemini');
      expect(screen.queryByTestId('finish-unverified-badge')).toBeNull();
      expect(screen.queryByTestId('finish-evidence-failed')).toBeNull();

      const badge = screen.getByTestId('finish-evidence-badge');
      expect(badge).toHaveTextContent('✓ มีหลักฐาน: npm run build');

      // Collapsed by default before clicking evidence badge
      expect(screen.getByTestId('mcp-turn-summary-toggle')).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByText(/vite build succeeded: dist\/assets\/app\.js/)).toBeNull();

      fireEvent.click(badge);

      expect(screen.getByTestId('mcp-turn-summary-toggle')).toHaveAttribute('aria-expanded', 'true');
      const traceRow = screen.getByTestId('mcp-trace-row');
      expect(traceRow).toHaveAttribute('data-call-id', 'call-build-ok');
      expect(traceRow).toHaveTextContent('Ran npm run build');
      expect(traceRow.querySelector('code')).toHaveTextContent('npm run build');
      expect(traceRow.textContent).not.toContain('`');
      expect(traceRow).toHaveTextContent('vite build succeeded: dist/assets/app.js');
      expect(scrollSpy).toHaveBeenCalledTimes(1);
    } finally {
      if (hadScroll) {
        Element.prototype.scrollIntoView = prevScroll;
      } else {
        Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
      }
    }
  });

  it('shows failed badge when the matching build call failed in this round', () => {
    const failedBuild: MCPCallLog = {
      id: 'call-build-fail',
      timestamp: '2026-12-14T00:00:10Z',
      agent_id: 'builder',
      agent_name: 'Core Builder',
      client_name: 'Cursor',
      tool: 'run_command',
      kind: 'command',
      status: 'error',
      success: false,
      duration_ms: 820,
      prompt_text: 'Run `npm run build`',
      args_preview: '{"command":"npm run build"}',
      output: 'command failed (exit status 1):\nTS2304: Cannot find name',
      language: 'bash',
    };
    const finishCall: MCPCallLog = {
      id: 'call-finish-fail',
      timestamp: '2026-12-14T00:00:20Z',
      agent_id: 'builder',
      agent_name: 'Core Builder',
      client_name: 'Cursor',
      tool: 'finish_turn',
      kind: 'finish',
      status: 'done',
      success: false,
      duration_ms: 5,
      output: 'Build failed.',
    };

    const { rerender } = render(
      <McpGroupedTurnCard
        lang="th"
        group={makeGroup([failedBuild, finishCall])}
        agent={BUILDER_AGENT}
        allAgents={[BUILDER_AGENT]}
      />
    );

    expect(screen.getByTestId('mcp-finish-client-label')).toHaveTextContent('สรุปจาก Cursor');
    expect(screen.getByTestId('finish-evidence-failed')).toHaveTextContent('✗ npm run build ล้มเหลวในรอบนี้');
    expect(screen.queryByTestId('finish-unverified-badge')).toBeNull();
    expect(screen.queryByTestId('finish-evidence-badge')).toBeNull();

    rerender(
      <McpGroupedTurnCard
        lang="en"
        group={makeGroup([failedBuild, finishCall])}
        agent={BUILDER_AGENT}
        allAgents={[BUILDER_AGENT]}
      />
    );
    expect(screen.getByTestId('finish-evidence-failed')).toHaveTextContent('✗ npm run build failed in this round');
  });
});

describe('MCP team room handoff bubble, acting-as label, grouping, and structured summary', () => {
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

  const UI_AGENT: AgentProfile = {
    id: 'ui',
    name: 'UI',
    role: 'Frontend Designer',
    tier: 'specialist',
    avatar: 'diamond',
    expression: 'happy',
    color: '#A855F7',
  };

  it('renders compact mcp-handoff-bubble with lead avatar, arrow title, and task text', () => {
    const handoffCall: MCPCallLog = {
      id: 'call-handoff-1',
      timestamp: '2026-12-14T01:00:00Z',
      agent_id: 'ui',
      agent_name: 'UI',
      delegated_by: 'ceo',
      delegated_by_name: 'CEO Orchestrator',
      tool: 'delegate_as_agent',
      kind: 'agent',
      status: 'done',
      success: true,
      duration_ms: 4,
      prompt_text: '[CEO Orchestrator → UI] Polish team room spacing',
      args_preview: JSON.stringify({ agent_id: 'ui', task: 'Polish team room spacing' }),
    };

    render(
      <McpHandoffBubble
        lang="th"
        call={handoffCall}
        allAgents={[LEAD_AGENT, UI_AGENT]}
        leadAgent={LEAD_AGENT}
      />
    );

    const bubble = screen.getByTestId('mcp-handoff-bubble');
    expect(bubble).toHaveTextContent('CEO Orchestrator → UI');
    expect(bubble).toHaveTextContent('Polish team room spacing');
    expect(bubble.querySelector('[aria-label^="CEO Orchestrator"]')).toBeInTheDocument();
  });

  it('renders teammate avatar/name and honest acting-as label for delegated calls with client_name and lead fallback', () => {
    const delegatedWithClient: MCPCallLog = {
      id: 'call-ui-1',
      timestamp: '2026-12-14T01:01:00Z',
      agent_id: 'ui',
      agent_name: 'UI',
      delegated_by: 'ceo',
      delegated_by_name: 'CEO Orchestrator',
      client_name: 'Gemini CLI',
      tool: 'read_file',
      kind: 'read',
      status: 'done',
      success: true,
      duration_ms: 8,
      file_path: 'src/App.tsx',
    };

    const uiGroup: McpTurnGroup = {
      id: 'call-ui-1',
      agentId: 'ui',
      agentName: 'UI',
      delegatedBy: 'ceo',
      delegatedByName: 'CEO Orchestrator',
      startedAt: '2026-12-14T01:01:00Z',
      endedAt: '2026-12-14T01:01:00Z',
      calls: [delegatedWithClient],
    };

    const { rerender } = render(
      <McpGroupedTurnCard
        lang="th"
        group={uiGroup}
        agent={UI_AGENT}
        allAgents={[LEAD_AGENT, UI_AGENT]}
        leadAgent={LEAD_AGENT}
      />
    );

    const card = screen.getByTestId('mcp-grouped-turn');
    expect(card.querySelector('[aria-label^="UI "]')).toBeInTheDocument();
    expect(screen.getByTestId('mcp-acting-as-label')).toHaveTextContent('Gemini ทำในบท UI');

    rerender(
      <McpGroupedTurnCard
        lang="en"
        group={uiGroup}
        agent={UI_AGENT}
        allAgents={[LEAD_AGENT, UI_AGENT]}
        leadAgent={LEAD_AGENT}
      />
    );
    expect(screen.getByTestId('mcp-acting-as-label')).toHaveTextContent('Gemini acting as UI');

    const withoutClient: MCPCallLog = { ...delegatedWithClient, client_name: '' };
    rerender(
      <McpGroupedTurnCard
        lang="th"
        group={{ ...uiGroup, calls: [withoutClient] }}
        agent={UI_AGENT}
        allAgents={[LEAD_AGENT, UI_AGENT]}
        leadAgent={LEAD_AGENT}
      />
    );
    expect(screen.getByTestId('mcp-acting-as-label')).toHaveTextContent('CEO Orchestrator ทำในบท UI');

    // Non-delegated calls do not render mcp-acting-as-label
    const directCall: MCPCallLog = { ...delegatedWithClient, delegated_by: '', delegated_by_name: '' };
    rerender(
      <McpGroupedTurnCard
        lang="th"
        group={{
          id: 'call-direct',
          agentId: 'ui',
          agentName: 'UI',
          startedAt: '2026-12-14T01:01:00Z',
          endedAt: '2026-12-14T01:01:00Z',
          calls: [directCall],
        }}
        agent={UI_AGENT}
        allAgents={[LEAD_AGENT, UI_AGENT]}
        leadAgent={LEAD_AGENT}
      />
    );
    expect(screen.queryByTestId('mcp-acting-as-label')).toBeNull();
  });

  it('keeps handoff separate and groups consecutive delegated calls by the same acting agent', () => {
    const calls: MCPCallLog[] = [
      {
        id: 'c1',
        timestamp: '2026-12-14T01:00:00Z',
        agent_id: 'ceo',
        agent_name: 'CEO Orchestrator',
        tool: 'list_team_agents',
        status: 'done',
        success: true,
        duration_ms: 5,
      },
      {
        id: 'c2',
        timestamp: '2026-12-14T01:00:10Z',
        agent_id: 'ui',
        agent_name: 'UI',
        delegated_by: 'ceo',
        delegated_by_name: 'CEO Orchestrator',
        tool: 'delegate_as_agent',
        kind: 'agent',
        status: 'done',
        success: true,
        duration_ms: 2,
      },
      {
        id: 'c3',
        timestamp: '2026-12-14T01:00:20Z',
        agent_id: 'ui',
        agent_name: 'UI',
        delegated_by: 'ceo',
        delegated_by_name: 'CEO Orchestrator',
        tool: 'read_file',
        status: 'done',
        success: true,
        duration_ms: 10,
      },
      {
        id: 'c4',
        timestamp: '2026-12-14T01:00:30Z',
        agent_id: 'ui',
        agent_name: 'UI',
        delegated_by: 'ceo',
        delegated_by_name: 'CEO Orchestrator',
        tool: 'patch_file',
        status: 'done',
        success: true,
        duration_ms: 14,
      },
      {
        id: 'c5',
        timestamp: '2026-12-14T01:00:40Z',
        agent_id: 'ceo',
        agent_name: 'CEO Orchestrator',
        tool: 'finish_turn',
        kind: 'finish',
        status: 'done',
        success: true,
        duration_ms: 3,
        output: '**ทำอะไร**\n- แก้ปุ่ม\n\n**ตรวจแล้ว**\n- `npm test` ผ่าน\n\n**ยังเหลือ**\n- ไม่มี',
      },
    ];

    const groups = groupMcpCallsIntoTurns(calls);
    expect(groups).toHaveLength(4);
    expect(groups[0].agentId).toBe('ceo');
    expect(groups[1].isHandoff).toBe(true);
    expect(groups[2].agentId).toBe('ui');
    expect(groups[2].delegatedBy).toBe('ceo');
    expect(groups[2].calls).toHaveLength(2);
    expect(groups[3].agentId).toBe('ceo');
  });

  it('renders structured bullet lists and bold sections cleanly inside finish summary card', () => {
    const finishCall: MCPCallLog = {
      id: 'c-finish-structured',
      timestamp: '2026-12-14T01:05:00Z',
      agent_id: 'ceo',
      agent_name: 'CEO Orchestrator',
      client_name: 'Gemini CLI',
      tool: 'finish_turn',
      kind: 'finish',
      status: 'done',
      success: true,
      duration_ms: 5,
      output: [
        '**ทำอะไร**',
        '- ปรับ team room ให้รวมแชทเป็นห้องเดียว',
        '- เพิ่มป้าย acting-as',
        '',
        '**ตรวจแล้ว**',
        '- `go test ./internal/mcpserver/...` ผ่าน',
        '',
        '**ยังเหลือ**',
        '- ไม่มี',
      ].join('\n'),
    };

    render(
      <McpGroupedTurnCard
        lang="th"
        group={{
          id: 'c-finish-structured',
          agentId: 'ceo',
          agentName: 'CEO Orchestrator',
          startedAt: '2026-12-14T01:05:00Z',
          endedAt: '2026-12-14T01:05:00Z',
          calls: [finishCall],
        }}
        agent={LEAD_AGENT}
        allAgents={[LEAD_AGENT, UI_AGENT]}
        leadAgent={LEAD_AGENT}
      />
    );

    const summary = screen.getByTestId('mcp-finish-summary');
    expect(summary.querySelectorAll('strong')).toHaveLength(3);
    const lists = summary.querySelectorAll('ul');
    expect(lists).toHaveLength(3);
    expect(lists[0].className).toContain('space-y-1');
    expect(summary).toHaveTextContent('ปรับ team room ให้รวมแชทเป็นห้องเดียว');
  });

  it('derives clean thread title and preview without leaking raw snake_case tool names or section headings', () => {
    expect(
      extractFinishPreviewLine('**ทำอะไร**\n- ปรับ `mcp_server` ให้รองรับ **ทีม**\n\n**ตรวจแล้ว**\n- ผ่าน')
    ).toBe('ปรับ mcp_server ให้รองรับ ทีม');
    expect(extractFinishPreviewLine('**What was done:**\n- Fix sidebar team chip\n\n**Verified**\n- ok')).toBe(
      'Fix sidebar team chip'
    );
    expect(extractFinishPreviewLine('What was done: Quick fix')).toBe('Quick fix');

    const newestFirstCalls: MCPCallLog[] = [
      {
        id: 'c6-finish',
        timestamp: '2026-12-14T01:05:00Z',
        agent_id: 'ceo',
        agent_name: 'CEO Orchestrator',
        thread_id: 'mcpt-1',
        tool: 'finish_turn',
        kind: 'finish',
        status: 'done',
        success: true,
        duration_ms: 4,
        output: '**What was done**\n- Polished `WorkspaceSidebar` team badge\n\n**Verified**\n- Vitest clean',
      },
      {
        id: 'c5-search',
        timestamp: '2026-12-14T01:04:00Z',
        agent_id: 'auditor',
        agent_name: 'Quality Auditor',
        delegated_by: 'ceo',
        thread_id: 'mcpt-1',
        tool: 'search_code',
        kind: 'search',
        status: 'done',
        success: true,
        duration_ms: 9,
      },
      {
        id: 'c4-handoff2',
        timestamp: '2026-12-14T01:03:00Z',
        agent_id: 'auditor',
        agent_name: 'Quality Auditor',
        delegated_by: 'ceo',
        thread_id: 'mcpt-1',
        tool: 'delegate_as_agent',
        kind: 'agent',
        status: 'done',
        success: true,
        duration_ms: 3,
        args_preview: '{"agent_id":"auditor","task":"Verify tests"}',
      },
      {
        id: 'c3-read',
        timestamp: '2026-12-14T01:02:00Z',
        agent_id: 'ui',
        agent_name: 'UI',
        delegated_by: 'ceo',
        thread_id: 'mcpt-1',
        tool: 'read_file',
        kind: 'read',
        status: 'done',
        success: true,
        duration_ms: 7,
        file_path: 'src/components/WorkspaceSidebar.tsx',
      },
      {
        id: 'c2-handoff1',
        timestamp: '2026-12-14T01:01:00Z',
        agent_id: 'ui',
        agent_name: 'UI',
        delegated_by: 'ceo',
        thread_id: 'mcpt-1',
        tool: 'delegate_as_agent',
        kind: 'agent',
        status: 'done',
        success: true,
        duration_ms: 3,
        args_preview: '{"agent_id":"ui","task":"Update button padding"}',
      },
      {
        id: 'c1-roster',
        timestamp: '2026-12-14T01:00:00Z',
        agent_id: 'ceo',
        agent_name: 'CEO Orchestrator',
        thread_id: 'mcpt-1',
        tool: 'list_team_agents',
        prompt_text: 'list_team_agents',
        kind: 'inspect',
        status: 'done',
        success: true,
        duration_ms: 5,
      },
    ];

    const chronological = orderMcpCallsChronologically(newestFirstCalls);
    expect(chronological[0].id).toBe('c1-roster');
    expect(chronological[chronological.length - 1].id).toBe('c6-finish');

    // Even if backend still sends raw title="list_team_agents", title uses first handoff and preview uses finish summary
    const staleThread = { title: 'list_team_agents' };
    const title = deriveMcpThreadTitle(chronological, staleThread, 'en');
    const preview = deriveMcpThreadPreview(chronological, staleThread, 'en');
    expect(title).toBe('Update button padding');
    expect(preview).toBe('Polished WorkspaceSidebar team badge');
    expect(isRawSnakeCaseToolName(title)).toBe(false);
    expect(isRawSnakeCaseToolName(preview)).toBe(false);

    // Before finish_turn arrives, preview falls back to latest handoff task instead of raw search_code
    const inFlightChronological = chronological.slice(0, -1);
    expect(deriveMcpThreadPreview(inFlightChronological, staleThread, 'en')).toBe('Verify tests');

    // Single list_team_agents call produces a humanized label, never raw snake_case
    const rosterOnly = [chronological[0]];
    const rosterTitleTh = deriveMcpThreadTitle(rosterOnly, staleThread, 'th');
    const rosterPreviewEn = deriveMcpThreadPreview(rosterOnly, staleThread, 'en');
    expect(rosterTitleTh).toBe('ดูรายชื่อทีม APW');
    expect(rosterPreviewEn).toBe('Inspect APW team roster');
    expect(isRawSnakeCaseToolName(rosterTitleTh)).toBe(false);
    expect(isRawSnakeCaseToolName(rosterPreviewEn)).toBe(false);
  });
});

describe('McpGroupedTurnCard running shimmer status', () => {
  it('applies apw-shimmer-text only to running live status and running trace verb, not finished states', () => {
    const runningCall: MCPCallLog = {
      id: 'call-run-1',
      timestamp: '2026-12-14T02:00:00Z',
      agent_id: 'builder',
      agent_name: 'Core Builder',
      tool: 'read_file',
      kind: 'read',
      status: 'running',
      success: true,
      duration_ms: 0,
      file_path: 'src/App.tsx',
    };

    const { rerender } = render(
      <McpGroupedTurnCard
        lang="en"
        group={makeGroup([runningCall])}
        agent={BUILDER_AGENT}
        allAgents={[BUILDER_AGENT]}
      />
    );

    const liveStatus = screen.getByTestId('mcp-live-status');
    const liveLabel = liveStatus.querySelector('.apw-shimmer-text');
    expect(liveLabel).not.toBeNull();
    expect(liveLabel).toHaveTextContent('Running');

    const runningRow = screen.getByTestId('mcp-trace-row');
    expect(runningRow).toHaveTextContent('Running read_file("src/App.tsx")');
    const runningVerb = runningRow.querySelector('.apw-shimmer-text');
    expect(runningVerb).not.toBeNull();
    expect(runningVerb).toHaveTextContent('Running');

    rerender(
      <McpGroupedTurnCard
        lang="th"
        group={makeGroup([runningCall])}
        agent={BUILDER_AGENT}
        allAgents={[BUILDER_AGENT]}
      />
    );
    expect(screen.getByTestId('mcp-live-status').querySelector('.apw-shimmer-text')).toHaveTextContent('กำลังทำงาน');

    const doneCall: MCPCallLog = {
      ...runningCall,
      id: 'call-done-1',
      status: 'done',
      duration_ms: 15,
    };
    const finishCall: MCPCallLog = {
      id: 'call-finish-1',
      timestamp: '2026-12-14T02:00:05Z',
      agent_id: 'builder',
      agent_name: 'Core Builder',
      tool: 'finish_turn',
      kind: 'finish',
      status: 'done',
      success: true,
      duration_ms: 5,
      output: 'Done inspecting App.tsx',
    };

    rerender(
      <McpGroupedTurnCard
        lang="en"
        group={makeGroup([doneCall, finishCall])}
        agent={BUILDER_AGENT}
        allAgents={[BUILDER_AGENT]}
      />
    );

    expect(screen.queryByTestId('mcp-live-status')).toBeNull();
    const doneStatus = screen.getByTestId('mcp-turn-status');
    expect(doneStatus).not.toHaveClass('apw-shimmer-text');
    expect(doneStatus.querySelector('.apw-shimmer-text')).toBeNull();

    const finishedToggle = screen.getByTestId('mcp-turn-summary-toggle');
    if (finishedToggle.getAttribute('aria-expanded') === 'false') {
      fireEvent.click(finishedToggle);
    }
    const finishedRow = screen.getByTestId('mcp-trace-row');
    expect(finishedRow).toHaveTextContent('Ran read_file("src/App.tsx")');
    expect(finishedRow.querySelector('.apw-shimmer-text')).toBeNull();
  });

  it('displays explicit agent name from group agentId instead of CEO Orchestrator, while keeping CEO label for team tasks', () => {
    const leadAgent: AgentProfile = {
      id: 'ceo',
      name: 'CEO Orchestrator',
      role: 'Lead Coordinator',
      tier: 'ceo',
      is_lead: true,
      avatar: 'dolphin',
      expression: 'pill',
      color: '#5EB2F7',
    };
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

    const specialistCall: MCPCallLog = {
      id: 'call-nv-1',
      timestamp: '2026-12-14T03:00:00Z',
      agent_id: 'nvidia-tester',
      agent_name: 'ทดสอบ Nvidia',
      tool: 'finish_turn',
      kind: 'finish',
      status: 'done',
      success: true,
      duration_ms: 5,
      output: 'สวัสดีครับ',
    };

    const { rerender } = render(
      <McpGroupedTurnCard
        lang="th"
        group={{
          id: 'turn-nv',
          agentId: 'nvidia-tester',
          agentName: 'ทดสอบ Nvidia',
          startedAt: '2026-12-14T03:00:00Z',
          endedAt: '2026-12-14T03:00:05Z',
          calls: [specialistCall],
        }}
        agent={leadAgent}
        allAgents={[leadAgent, nvidiaAgent]}
        leadAgent={leadAgent}
      />
    );

    expect(screen.getByText('ทดสอบ Nvidia')).toBeInTheDocument();
    expect(screen.queryByText('CEO Orchestrator')).toBeNull();

    const teamCall: MCPCallLog = {
      id: 'call-ceo-1',
      timestamp: '2026-12-14T03:05:00Z',
      agent_id: '',
      agent_name: '',
      tool: 'finish_turn',
      kind: 'finish',
      status: 'done',
      success: true,
      duration_ms: 5,
      output: 'Team plan completed',
    };

    rerender(
      <McpGroupedTurnCard
        lang="th"
        group={{
          id: 'turn-ceo',
          agentId: '',
          agentName: '',
          startedAt: '2026-12-14T03:05:00Z',
          endedAt: '2026-12-14T03:05:05Z',
          calls: [teamCall],
        }}
        agent={leadAgent}
        allAgents={[leadAgent, nvidiaAgent]}
        leadAgent={leadAgent}
      />
    );

    expect(screen.getByText('CEO Orchestrator')).toBeInTheDocument();
  });

  it('shows steady amber waiting status without shimmer when waitingForApproval is true', () => {
    const blockedWriteCall: MCPCallLog = {
      id: 'call-blocked-write',
      timestamp: new Date(Date.now() - 2000).toISOString(),
      agent_id: 'builder',
      agent_name: 'Core Builder',
      tool: 'write_file',
      kind: 'write',
      status: 'running',
      success: true,
      duration_ms: 0,
      file_path: 'src/index.ts',
    };

    const { rerender } = render(
      <McpGroupedTurnCard
        lang="en"
        group={{
          id: 'turn-wait-1',
          agentId: 'builder',
          agentName: 'Core Builder',
          startedAt: blockedWriteCall.timestamp,
          endedAt: blockedWriteCall.timestamp,
          calls: [blockedWriteCall],
        }}
        agent={BUILDER_AGENT}
        allAgents={[BUILDER_AGENT]}
        isLatest
        waitingForApproval
      />
    );

    const liveStatusEn = screen.getByTestId('mcp-live-status');
    expect(liveStatusEn).toHaveTextContent('Waiting for your approval');
    expect(liveStatusEn.className).toContain('amber');
    expect(liveStatusEn.querySelector('.apw-shimmer-text')).toBeNull();

    const blockedRow = screen.getByTestId('mcp-trace-row');
    expect(blockedRow.querySelector('.apw-shimmer-text')).toBeNull();

    rerender(
      <McpGroupedTurnCard
        lang="th"
        group={{
          id: 'turn-wait-1',
          agentId: 'builder',
          agentName: 'Core Builder',
          startedAt: blockedWriteCall.timestamp,
          endedAt: blockedWriteCall.timestamp,
          calls: [blockedWriteCall],
        }}
        agent={BUILDER_AGENT}
        allAgents={[BUILDER_AGENT]}
        isLatest
        waitingForApproval
      />
    );

    const liveStatusTh = screen.getByTestId('mcp-live-status');
    expect(liveStatusTh).toHaveTextContent('รอคุณอนุมัติ');
    expect(liveStatusTh.querySelector('.apw-shimmer-text')).toBeNull();
  });

  it('shimmers thinking text without shimmering elapsed seconds counter and does not remount across 1s ticks', () => {
    vi.useFakeTimers();
    try {
      const baseNow = new Date('2026-12-14T04:00:00Z').getTime();
      vi.setSystemTime(baseNow + 2000);

      const doneReadCall: MCPCallLog = {
        id: 'call-read-think',
        timestamp: '2026-12-14T04:00:00Z',
        agent_id: 'builder',
        agent_name: 'Core Builder',
        tool: 'read_file',
        kind: 'read',
        status: 'done',
        success: true,
        duration_ms: 20,
        file_path: 'src/index.ts',
      };

      render(
        <McpGroupedTurnCard
          lang="th"
          group={{
            id: 'turn-think-1',
            agentId: 'builder',
            agentName: 'Core Builder',
            startedAt: '2026-12-14T04:00:00Z',
            endedAt: '2026-12-14T04:00:00Z',
            calls: [doneReadCall],
          }}
          agent={BUILDER_AGENT}
          allAgents={[BUILDER_AGENT]}
          isLatest
        />
      );

      const liveStatus = screen.getByTestId('mcp-live-status');
      const initialShimmerEl = liveStatus.querySelector('.apw-shimmer-text') as HTMLElement;
      expect(initialShimmerEl).not.toBeNull();
      expect(initialShimmerEl).toHaveTextContent('กำลังคิด');
      expect(initialShimmerEl.textContent).not.toContain('s');
      expect(within(liveStatus).getByText('2s')).not.toHaveClass('apw-shimmer-text');

      const thoughtRow = screen.getByTestId('mcp-thought-row');
      expect(thoughtRow.querySelector('.apw-shimmer-text')).toHaveTextContent('กำลังคิดและวิเคราะห์ผลลัพธ์');

      act(() => {
        vi.advanceTimersByTime(1000);
      });

      const afterTickShimmerEl = screen.getByTestId('mcp-live-status').querySelector('.apw-shimmer-text');
      expect(afterTickShimmerEl).toBe(initialShimmerEl);
      expect(screen.getByTestId('mcp-live-status')).toHaveTextContent('กำลังคิด 3s');
    } finally {
      vi.useRealTimers();
    }
  });
});
