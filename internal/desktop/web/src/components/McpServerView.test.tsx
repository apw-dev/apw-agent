import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { McpServerView } from './McpServerView';
import type { ApprovalsPayload, MCPStatusPayload } from '../lib/api';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeMcpStatus(overrides: Partial<MCPStatusPayload> = {}): MCPStatusPayload {
  return {
    running: true,
    port: 18790,
    configured_port: 18790,
    local_base_url: 'http://127.0.0.1:18790',
    tunnel_running: false,
    cloudflared_installed: true,
    require_auth: true,
    token: 'apw_mcp_test_token',
    auto_start: false,
    agents: [],
    tools: [],
    recent_calls: [],
    ...overrides,
  };
}

function renderMcpView(lang: 'th' | 'en', mcp: MCPStatusPayload) {
  return render(
    <McpServerView
      lang={lang}
      mcp={mcp}
      approvals={{ pending: [], always_allowed: [] }}
      onAction={vi.fn(async () => ({ ok: true, message: '' }))}
      onDecideApproval={vi.fn(async () => {})}
      onRefresh={vi.fn(async () => {})}
      onOpenNewAgent={vi.fn()}
    />
  );
}

describe('McpServerView tunnel status and error presentation', () => {
  it('shows active mcp-tunnel-url only when tunnel_running is true', () => {
    renderMcpView(
      'th',
      makeMcpStatus({
        tunnel_running: true,
        tunnel_url: 'https://mcp.example.com',
        custom_public_url: 'https://mcp.example.com',
      })
    );

    const activeBox = screen.getByTestId('mcp-tunnel-url');
    expect(activeBox).toHaveTextContent('https://mcp.example.com');
    expect(activeBox).toHaveTextContent('HTTPS');
    expect(screen.queryByTestId('mcp-tunnel-url-idle')).toBeNull();
  });

  it('hides stale tunnel_url when tunnel_running is false and shows muted idle box only for configured permanent link', () => {
    const { rerender } = renderMcpView(
      'th',
      makeMcpStatus({
        tunnel_running: false,
        tunnel_url: 'https://stale-quick.trycloudflare.com',
        custom_public_url: '',
      })
    );

    expect(screen.queryByTestId('mcp-tunnel-url')).toBeNull();
    expect(screen.queryByTestId('mcp-tunnel-url-idle')).toBeNull();
    expect(screen.queryByText(/stale-quick\.trycloudflare\.com/)).toBeNull();

    // When a permanent link is configured while tunnel_running is false, render it muted with Not started label
    rerender(
      <McpServerView
        lang="th"
        mcp={makeMcpStatus({
          tunnel_running: false,
          tunnel_url: 'https://mcp.example.com',
          custom_public_url: 'https://mcp.example.com',
          tunnel_token_set: true,
        })}
        approvals={{ pending: [], always_allowed: [] }}
        onAction={vi.fn(async () => ({ ok: true, message: '' }))}
        onDecideApproval={vi.fn(async () => {})}
        onRefresh={vi.fn(async () => {})}
        onOpenNewAgent={vi.fn()}
      />
    );

    expect(screen.queryByTestId('mcp-tunnel-url')).toBeNull();
    const idleBoxTh = screen.getByTestId('mcp-tunnel-url-idle');
    expect(idleBoxTh).toHaveTextContent('https://mcp.example.com');
    expect(idleBoxTh).toHaveTextContent('ยังไม่ได้เปิด');
    expect(idleBoxTh.innerHTML).not.toContain('text-sky-');
    expect(idleBoxTh.innerHTML).not.toContain('bg-emerald-');

    rerender(
      <McpServerView
        lang="en"
        mcp={makeMcpStatus({
          tunnel_running: false,
          custom_public_url: 'https://mcp.example.com',
          tunnel_token_set: true,
        })}
        approvals={{ pending: [], always_allowed: [] }}
        onAction={vi.fn(async () => ({ ok: true, message: '' }))}
        onDecideApproval={vi.fn(async () => {})}
        onRefresh={vi.fn(async () => {})}
        onOpenNewAgent={vi.fn()}
      />
    );

    const idleBoxEn = screen.getByTestId('mcp-tunnel-url-idle');
    expect(idleBoxEn).toHaveTextContent('https://mcp.example.com');
    expect(idleBoxEn).toHaveTextContent('Not started');
  });

  it('translates known tunnel_error_code values and falls back to cleaned redacted tunnel_error', () => {
    const { rerender } = renderMcpView(
      'th',
      makeMcpStatus({
        tunnel_running: false,
        tunnel_error_code: 'max_connections',
        tunnel_error: 'control stream error: tunnel already reached the maximum number of connections in this metal',
      })
    );

    expect(screen.getByTestId('mcp-tunnel-error')).toHaveTextContent(
      'ลิงก์นี้มีการเชื่อมต่อครบโควตาแล้ว อาจมี cloudflared ค้างอยู่ ลองปิดแล้วเปิดลิงก์ใหม่'
    );

    rerender(
      <McpServerView
        lang="en"
        mcp={makeMcpStatus({
          tunnel_running: false,
          tunnel_error_code: 'max_connections',
          tunnel_error: 'control stream error: tunnel already reached the maximum number of connections in this metal',
        })}
        approvals={{ pending: [], always_allowed: [] }}
        onAction={vi.fn(async () => ({ ok: true, message: '' }))}
        onDecideApproval={vi.fn(async () => {})}
        onRefresh={vi.fn(async () => {})}
        onOpenNewAgent={vi.fn()}
      />
    );
    expect(screen.getByTestId('mcp-tunnel-error')).toHaveTextContent(
      'This link already has the maximum number of connections. An old cloudflared may still be running. Stop and start the link again.'
    );

    rerender(
      <McpServerView
        lang="th"
        mcp={makeMcpStatus({
          tunnel_running: false,
          tunnel_error_code: 'invalid_token',
          tunnel_error: 'Provided Tunnel token is not valid',
        })}
        approvals={{ pending: [], always_allowed: [] }}
        onAction={vi.fn(async () => ({ ok: true, message: '' }))}
        onDecideApproval={vi.fn(async () => {})}
        onRefresh={vi.fn(async () => {})}
        onOpenNewAgent={vi.fn()}
      />
    );
    expect(screen.getByTestId('mcp-tunnel-error')).toHaveTextContent(
      'โทเค็นลิงก์ถาวรไม่ถูกต้อง ตรวจโทเค็นในหน้าตั้งค่า MCP'
    );

    rerender(
      <McpServerView
        lang="th"
        mcp={makeMcpStatus({
          tunnel_running: false,
          tunnel_error: 'Failed to dial edge with quic (token eyJhbGciOiJIUzI1NiJ9.eyJ0IjoxfQ.abc)',
        })}
        approvals={{ pending: [], always_allowed: [] }}
        onAction={vi.fn(async () => ({ ok: true, message: '' }))}
        onDecideApproval={vi.fn(async () => {})}
        onRefresh={vi.fn(async () => {})}
        onOpenNewAgent={vi.fn()}
      />
    );
    const fallbackErr = screen.getByTestId('mcp-tunnel-error');
    expect(fallbackErr).toHaveTextContent('Failed to dial edge with quic (token [REDACTED])');
    expect(fallbackErr.textContent).not.toContain('eyJ');
  });
});

describe('McpServerView security controls, token expiry, and lockout indicator', () => {
  function openAdvancedSettings() {
    fireEvent.click(screen.getByRole('button', { name: /Advanced Settings|ตั้งค่าขั้นสูง/i }));
  }

  it('toggles run_command_enabled via update_settings and displays safe helper text', async () => {
    const onAction = vi.fn(async () => ({ ok: true, message: '' }));
    const { rerender } = render(
      <McpServerView
        lang="en"
        mcp={makeMcpStatus({ run_command_enabled: false })}
        approvals={{ pending: [], always_allowed: [] }}
        onAction={onAction}
        onDecideApproval={vi.fn(async () => {})}
        onRefresh={vi.fn(async () => {})}
        onOpenNewAgent={vi.fn()}
      />
    );

    openAdvancedSettings();
    const toggle = screen.getByTestId('mcp-run-command-toggle') as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect(
      screen.getByText('Off is safer: AI can read and edit files but cannot run commands')
    ).toBeInTheDocument();

    fireEvent.click(toggle);
    await waitFor(() => {
      expect(onAction).toHaveBeenCalledWith({
        action: 'update_settings',
        run_command_enabled: true,
      });
    });

    rerender(
      <McpServerView
        lang="th"
        mcp={makeMcpStatus({ run_command_enabled: true })}
        approvals={{ pending: [], always_allowed: [] }}
        onAction={onAction}
        onDecideApproval={vi.fn(async () => {})}
        onRefresh={vi.fn(async () => {})}
        onOpenNewAgent={vi.fn()}
      />
    );
    expect((screen.getByTestId('mcp-run-command-toggle') as HTMLInputElement).checked).toBe(true);
    expect(
      screen.getByText('ปิดไว้ปลอดภัยกว่า AI จะอ่านและแก้ไฟล์ได้ แต่รันคำสั่งไม่ได้')
    ).toBeInTheDocument();
  });

  it('shows recommended approval helper text in EN and TH', () => {
    const { rerender } = renderMcpView('en', makeMcpStatus({ require_apw_approval: true }));
    openAdvancedSettings();
    expect(
      screen.getByText(
        'Recommended: confirm every write and command in APW. Turn off only if you approve in Gemini.'
      )
    ).toBeInTheDocument();

    rerender(
      <McpServerView
        lang="th"
        mcp={makeMcpStatus({ require_apw_approval: true })}
        approvals={{ pending: [], always_allowed: [] }}
        onAction={vi.fn(async () => ({ ok: true, message: '' }))}
        onDecideApproval={vi.fn(async () => {})}
        onRefresh={vi.fn(async () => {})}
        onOpenNewAgent={vi.fn()}
      />
    );
    expect(
      screen.getByText(
        'แนะนำให้เปิด: ยืนยันทุกการแก้ไขและทุกคำสั่งใน APW ปิดเฉพาะเมื่อคุณยืนยันใน Gemini เองแล้ว'
      )
    ).toBeInTheDocument();
  });

  it('updates token TTL, calls renew_token, and shows expiry date or expired badge', async () => {
    const onAction = vi.fn(async () => ({ ok: true, message: '' }));
    const { rerender } = render(
      <McpServerView
        lang="en"
        mcp={makeMcpStatus({
          token_ttl_hours: 168,
          token_expires_at: '2026-12-21T12:00:00Z',
          token_expired: false,
        })}
        approvals={{ pending: [], always_allowed: [] }}
        onAction={onAction}
        onDecideApproval={vi.fn(async () => {})}
        onRefresh={vi.fn(async () => {})}
        onOpenNewAgent={vi.fn()}
      />
    );

    openAdvancedSettings();
    const ttlSelect = screen.getByTestId('mcp-token-ttl') as HTMLSelectElement;
    expect(ttlSelect.value).toBe('168');
    expect(screen.getByTestId('mcp-token-expiry')).toHaveTextContent(/Expires\s+21 Dec 2026/);

    fireEvent.change(ttlSelect, { target: { value: '24' } });
    await waitFor(() => {
      expect(onAction).toHaveBeenCalledWith({
        action: 'update_settings',
        token_ttl_hours: 24,
      });
    });

    fireEvent.click(screen.getByTestId('mcp-token-renew'));
    await waitFor(() => {
      expect(onAction).toHaveBeenCalledWith({ action: 'renew_token' });
    });

    // Expired badge shown when token_expired is true
    rerender(
      <McpServerView
        lang="en"
        mcp={makeMcpStatus({
          token_ttl_hours: 168,
          token_expires_at: '2026-12-10T12:00:00Z',
          token_expired: true,
        })}
        approvals={{ pending: [], always_allowed: [] }}
        onAction={onAction}
        onDecideApproval={vi.fn(async () => {})}
        onRefresh={vi.fn(async () => {})}
        onOpenNewAgent={vi.fn()}
      />
    );
    expect(screen.getByTestId('mcp-token-expiry')).toHaveTextContent('Expired');

    rerender(
      <McpServerView
        lang="th"
        mcp={makeMcpStatus({
          token_ttl_hours: 168,
          token_expires_at: '2026-12-10T12:00:00Z',
          token_expired: true,
        })}
        approvals={{ pending: [], always_allowed: [] }}
        onAction={onAction}
        onDecideApproval={vi.fn(async () => {})}
        onRefresh={vi.fn(async () => {})}
        onOpenNewAgent={vi.fn()}
      />
    );
    expect(screen.getByTestId('mcp-token-expiry')).toHaveTextContent('หมดอายุแล้ว');

    // Never-expiring state
    rerender(
      <McpServerView
        lang="en"
        mcp={makeMcpStatus({
          token_ttl_hours: 0,
          token_expires_at: '',
          token_expired: false,
        })}
        approvals={{ pending: [], always_allowed: [] }}
        onAction={onAction}
        onDecideApproval={vi.fn(async () => {})}
        onRefresh={vi.fn(async () => {})}
        onOpenNewAgent={vi.fn()}
      />
    );
    expect(screen.getByTestId('mcp-token-expiry')).toHaveTextContent('Never expires');
  });

  it('shows mcp-locked-clients only when locked_clients > 0', () => {
    const { rerender } = renderMcpView('en', makeMcpStatus({ locked_clients: 0 }));
    expect(screen.queryByTestId('mcp-locked-clients')).toBeNull();

    rerender(
      <McpServerView
        lang="en"
        mcp={makeMcpStatus({ locked_clients: 2 })}
        approvals={{ pending: [], always_allowed: [] }}
        onAction={vi.fn(async () => ({ ok: true, message: '' }))}
        onDecideApproval={vi.fn(async () => {})}
        onRefresh={vi.fn(async () => {})}
        onOpenNewAgent={vi.fn()}
      />
    );
    expect(screen.getByTestId('mcp-locked-clients')).toHaveTextContent('2 clients temporarily blocked');

    rerender(
      <McpServerView
        lang="th"
        mcp={makeMcpStatus({ locked_clients: 2 })}
        approvals={{ pending: [], always_allowed: [] }}
        onAction={vi.fn(async () => ({ ok: true, message: '' }))}
        onDecideApproval={vi.fn(async () => {})}
        onRefresh={vi.fn(async () => {})}
        onOpenNewAgent={vi.fn()}
      />
    );
    expect(screen.getByTestId('mcp-locked-clients')).toHaveTextContent('บล็อกชั่วคราว 2 เครื่อง');
  });

  it('uses shared oldest-first approval cards with agent_edits scope restricted to MCP file edits', async () => {
    const onDecideApproval = vi.fn(async () => {});
    const approvals: ApprovalsPayload = {
      pending: [
        {
          id: 'appr-newer-cmd',
          task_id: 'mcp:builder',
          tool_name: 'MCP Run Command',
          command: 'npm test',
          target_path: 'repo',
          description: 'Run tests',
          status: 'pending',
          created_at: '2026-12-14T10:02:00Z',
        },
        {
          id: 'appr-older-write',
          task_id: 'mcp:builder',
          tool_name: 'MCP Write File',
          command: 'write src/app.ts',
          target_path: 'src/app.ts',
          description: 'Write src/app.ts',
          status: 'pending',
          created_at: '2026-12-14T10:01:00Z',
        },
      ],
      always_allowed: [],
    };

    render(
      <McpServerView
        lang="en"
        mcp={makeMcpStatus()}
        approvals={approvals}
        agents={[{ id: 'builder', name: 'Core Builder', role: 'Dev' }]}
        onAction={vi.fn(async () => ({ ok: true, message: '' }))}
        onDecideApproval={onDecideApproval}
        onRefresh={vi.fn(async () => {})}
        onOpenNewAgent={vi.fn()}
      />
    );

    const cards = screen.getAllByTestId('approval-request-card');
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveAttribute('data-approval-id', 'appr-older-write');
    expect(cards[1]).toHaveAttribute('data-approval-id', 'appr-newer-cmd');

    expect(within(cards[0]).getByTestId('approval-agent-name')).toHaveTextContent('Core Builder');
    expect(within(cards[0]).getByTestId('approval-decide-agent-edits')).toBeInTheDocument();
    expect(within(cards[0]).queryByTestId('approval-decide-always')).toBeNull();

    expect(within(cards[1]).queryByTestId('approval-decide-agent-edits')).toBeNull();
    expect(within(cards[1]).getByTestId('approval-decide-always')).toBeInTheDocument();

    fireEvent.click(within(cards[0]).getByTestId('approval-decide-agent-edits'));
    await waitFor(() => {
      expect(onDecideApproval).toHaveBeenCalledWith('appr-older-write', 'agent_edits');
    });
  });
});
