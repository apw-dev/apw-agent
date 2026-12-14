import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { McpServerView } from './McpServerView';
import type { MCPStatusPayload } from '../lib/api';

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
