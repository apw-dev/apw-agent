import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { AgentProfile, MCPCallLog } from '../lib/api';
import { McpGroupedTurnCard, type McpTurnGroup } from './RichAgentTraceCard';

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
