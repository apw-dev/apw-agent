import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AgentManagerView } from './AgentManagerView';
import type { AgentProfile } from '../lib/api';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const LEAD_AGENT: AgentProfile = {
  id: 'lead-1',
  name: 'Tech Director',
  role: 'Lead Coordinator',
  tier: 'ceo',
  is_lead: true,
  avatar: 'dolphin',
  expression: 'pill',
  color: '#5EB2F7',
};

const SPECIALIST_AGENT: AgentProfile = {
  id: 'builder',
  name: 'Core Builder',
  role: 'Go Engineer',
  tier: 'specialist',
  avatar: 'cube',
  expression: 'happy',
  color: '#38BDF8',
};

describe('AgentManagerView chat buttons', () => {
  it('renders agent-chat-btn on built-in CEO and every agent card with data-agent-id and fires onChatWithAgent', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ templates: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const onChatWithAgent = vi.fn();

    render(
      <AgentManagerView
        lang="th"
        agents={[LEAD_AGENT, SPECIALIST_AGENT]}
        leadAgentId="lead-1"
        providers={[]}
        onNewAgent={vi.fn()}
        onEditAgent={vi.fn()}
        onDuplicateAgent={vi.fn()}
        onSetLeadAgent={vi.fn()}
        onUseBuiltinCEO={vi.fn()}
        onDeleteAgent={vi.fn()}
        onUseTemplate={vi.fn()}
        onChatWithAgent={onChatWithAgent}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('agent-manager')).toBeInTheDocument();
    });

    const chatButtons = screen.getAllByTestId('agent-chat-btn');
    expect(chatButtons).toHaveLength(3);
    expect(chatButtons.map((btn) => btn.getAttribute('data-agent-id'))).toEqual([
      'ceo',
      'lead-1',
      'builder',
    ]);
    for (const btn of chatButtons) {
      expect(btn).toHaveTextContent('คุยกับ agent นี้');
    }

    fireEvent.click(chatButtons[2]);
    expect(onChatWithAgent).toHaveBeenCalledWith('builder');

    fireEvent.click(chatButtons[1]);
    expect(onChatWithAgent).toHaveBeenCalledWith('lead-1');

    fireEvent.click(chatButtons[0]);
    expect(onChatWithAgent).toHaveBeenCalledWith('ceo');
  });
});
