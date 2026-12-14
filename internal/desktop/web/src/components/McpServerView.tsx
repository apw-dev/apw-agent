import * as React from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  MessageSquare,
  PlugZap,
  Power,
  RefreshCw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Wrench,
} from 'lucide-react';
import { Button, cn } from '../framework/primitives';
import type { ApprovalsPayload, MCPAgentEndpoint, MCPStatusPayload } from '../lib/api';
import { formatClock, formatLocalDate } from '../lib/time';
import type { LangMode } from '../types/workspace';

const JWT_TOKEN_RE = /\beyJ(?:[A-Za-z0-9_+/=-]+(?:\.[A-Za-z0-9_+/=-]+)+|[A-Za-z0-9_+/=-]{8,})/g;

function redactTunnelSecrets(text: string): string {
  return text.replace(JWT_TOKEN_RE, '[REDACTED]');
}

function formatTunnelError(
  code: string | undefined,
  rawError: string | undefined,
  tr: (en: string, th: string) => string
): string {
  if (code === 'max_connections') {
    return tr(
      'This link already has the maximum number of connections. An old cloudflared may still be running. Stop and start the link again.',
      'ลิงก์นี้มีการเชื่อมต่อครบโควตาแล้ว อาจมี cloudflared ค้างอยู่ ลองปิดแล้วเปิดลิงก์ใหม่'
    );
  }
  if (code === 'invalid_token') {
    return tr(
      'Invalid permanent link token. Check your token in MCP settings.',
      'โทเค็นลิงก์ถาวรไม่ถูกต้อง ตรวจโทเค็นในหน้าตั้งค่า MCP'
    );
  }
  return redactTunnelSecrets((rawError || '').trim());
}

async function copyClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      return true;
    } catch {
      return false;
    }
  }
}

export function McpServerView({
  lang,
  mcp,
  approvals,
  highlightAgentId,
  onAction,
  onDecideApproval,
  onRefresh,
  onOpenNewAgent,
  onOpenAgentChat,
  onOpenURL,
}: {
  lang: LangMode;
  mcp: MCPStatusPayload | null;
  approvals: ApprovalsPayload | null;
  highlightAgentId?: string;
  onAction: (payload: Record<string, unknown>) => Promise<{ ok: boolean; message: string }>;
  onDecideApproval: (id: string, decision: 'once' | 'always' | 'deny') => Promise<void>;
  onRefresh: () => Promise<void>;
  onOpenNewAgent: () => void;
  onOpenAgentChat?: (agentId?: string) => void;
  onOpenURL?: (url: string) => void;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const [busy, setBusy] = React.useState(false);
  const [tunnelBusy, setTunnelBusy] = React.useState(false);
  const [statusMsg, setStatusMsg] = React.useState('');
  const [errMsg, setErrMsg] = React.useState('');
  const [copiedKey, setCopiedKey] = React.useState('');
  const [showToken, setShowToken] = React.useState(false);
  const [showAdvanced, setShowAdvanced] = React.useState(false);
  const [showTools, setShowTools] = React.useState(false);
  const [customURL, setCustomURL] = React.useState(mcp?.custom_public_url || '');
  const [tunnelTokenInput, setTunnelTokenInput] = React.useState('');
  const [portInput, setPortInput] = React.useState(String(mcp?.configured_port || 18790));

  React.useEffect(() => {
    if (mcp) {
      setCustomURL(mcp.custom_public_url || '');
      setPortInput(String(mcp.configured_port || 18790));
    }
  }, [mcp?.custom_public_url, mcp?.configured_port]);

  const markCopied = (key: string, label: string) => {
    setCopiedKey(key);
    setStatusMsg(label);
    window.setTimeout(() => {
      setCopiedKey((cur) => (cur === key ? '' : cur));
    }, 1800);
  };

  const runAction = async (payload: Record<string, unknown>, okLabel?: string, isTunnel = false) => {
    setErrMsg('');
    if (isTunnel) setTunnelBusy(true);
    else setBusy(true);
    const res = await onAction(payload);
    if (!res.ok && isTunnel) {
      try {
        await onRefresh();
      } catch {
        // ignore refresh failure after tunnel action error
      }
    }
    if (isTunnel) setTunnelBusy(false);
    else setBusy(false);
    if (!res.ok) {
      setErrMsg(isTunnel ? redactTunnelSecrets(res.message) : res.message);
    } else if (okLabel) {
      setStatusMsg(okLabel);
    }
  };

  const handleCopy = async (key: string, value: string, label: string) => {
    if (!value) return;
    if (await copyClipboard(value)) {
      markCopied(key, label);
    }
  };

  const plugURLWithToken = (ag: MCPAgentEndpoint): string => {
    const base = ag.plug_url || '';
    if (!base) return '';
    if (!mcp?.require_auth || !mcp?.token) return base;
    const sep = base.includes('?') ? '&' : '?';
    return `${base}${sep}token=${encodeURIComponent(mcp.token)}`;
  };

  const pendingApprovals = approvals?.pending || [];
  const agents = mcp?.agents || [];
  const permanentURL = (mcp?.custom_public_url || '').trim();
  const activeTunnelURL = mcp?.tunnel_running ? (mcp?.tunnel_url || '').trim() : '';
  const rawTunnelError = (mcp?.tunnel_error || '').trim();
  const tunnelErrorText =
    rawTunnelError || mcp?.tunnel_error_code
      ? formatTunnelError(mcp?.tunnel_error_code, rawTunnelError, tr)
      : '';
  const showActionErr = Boolean(
    errMsg && (!tunnelErrorText || errMsg.trim() !== redactTunnelSecrets(rawTunnelError))
  );

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8" data-testid="mcp-server-view">
      <div className="mx-auto max-w-5xl space-y-6">
        {/* Header & Primary Controls */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="grid size-9 place-items-center rounded-xl bg-sky-500/12 text-sky-500 dark:text-sky-400">
                <PlugZap className="size-5" />
              </div>
              <div>
                <h1 className="text-[16px] font-semibold text-zinc-950 dark:text-white">
                  {tr('Connect AI Team to Gemini', 'เชื่อมต่อทีม AI กับ Gemini')}
                </h1>
                <p className="text-[12px] text-zinc-500 dark:text-zinc-400">
                  {tr(
                    'Turn on the link below, copy the CEO Orchestrator URL, and paste it in Gemini Connectors — 3 simple steps.',
                    'เปิดลิงก์ด้านล่าง คัดลอกลิงก์ของ CEO Orchestrator แล้วนำไปวางใน Gemini Connectors แค่ 3 ขั้นตอนก็สั่งงานทั้งทีมได้เลย'
                  )}
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="ghost" onClick={() => void onRefresh()} disabled={busy}>
              <RefreshCw className={cn('size-3.5', busy && 'animate-spin')} />
              <span>{tr('Refresh', 'รีเฟรช')}</span>
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                const url = 'https://gemini.google.com/customize/connectors';
                if (onOpenURL) onOpenURL(url);
                else window.open(url, '_blank', 'noopener,noreferrer');
              }}
            >
              <ExternalLink className="size-3.5 text-sky-400" />
              <span>{tr('Gemini Connectors', 'ตั้งค่า Gemini Connectors')}</span>
            </Button>
            <Button size="sm" variant="secondary" onClick={onOpenNewAgent}>
              <span>{tr('+ New Agent', '+ สร้าง Agent ใหม่')}</span>
            </Button>
            {mcp?.running ? (
              <Button
                size="sm"
                variant="danger"
                disabled={busy}
                onClick={() => void runAction({ action: 'stop' }, tr('Connection stopped.', 'ปิดระบบเชื่อมต่อแล้ว'))}
              >
                <Power className="size-3.5" />
                <span>{tr('Turn Off', 'ปิดระบบ')}</span>
              </Button>
            ) : (
              <Button
                size="sm"
                variant="primary"
                disabled={busy}
                onClick={() => void runAction({ action: 'start' }, tr('Connection started.', 'เปิดระบบเชื่อมต่อแล้ว'))}
              >
                <Power className="size-3.5" />
                <span>{tr('Turn On', 'เปิดระบบ')}</span>
              </Button>
            )}
          </div>
        </div>

        {/* Friendly 3-Step Quick Start Banner */}
        <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#111115]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium',
                  mcp?.running
                    ? 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800/60 dark:text-zinc-300'
                    : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800/60 dark:text-zinc-400'
                )}
              >
                <span
                  className={cn(
                    'size-2 rounded-full',
                    mcp?.tunnel_running ? 'bg-emerald-400 animate-pulse' : mcp?.running ? 'bg-sky-400' : 'bg-zinc-400'
                  )}
                />
                {mcp?.tunnel_running
                  ? tr('Online Ready (HTTPS)', 'พร้อมใช้งานออนไลน์')
                  : mcp?.running
                    ? tr('Ready Locally', 'เปิดเฉพาะในเครื่อง')
                    : tr('Offline', 'ยังไม่เปิดเชื่อมต่อ')}
              </span>
              <span className="text-zinc-600 dark:text-zinc-300">
                {tr(
                  '1. Start Online Link  →  2. Copy CEO URL below  →  3. Paste in Gemini Connectors',
                  '1. กดเปิดลิงก์ออนไลน์  →  2. คัดลอกลิงก์ CEO ด้านล่าง  →  3. วางใน Gemini Connectors'
                )}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {mcp?.tunnel_running ? (
                <Button
                  size="sm"
                  variant="danger"
                  disabled={tunnelBusy}
                  onClick={() => void runAction({ action: 'stop_tunnel' }, tr('Online link stopped.', 'ปิดลิงก์ออนไลน์แล้ว'), true)}
                >
                  <Globe className="size-3.5" />
                  <span>{tr('Stop Online Link', 'ปิดลิงก์ออนไลน์')}</span>
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="accent"
                  disabled={tunnelBusy || !mcp?.cloudflared_installed}
                  onClick={() =>
                    void runAction(
                      { action: 'start_tunnel' },
                      tr('Online link ready! Copy CEO URL below.', 'เปิดลิงก์ออนไลน์สำเร็จ! คัดลอกลิงก์ด้านล่างไปวางใน Gemini ได้เลย'),
                      true
                    )
                  }
                >
                  <Globe className={cn('size-3.5', tunnelBusy && 'animate-spin')} />
                  <span>
                    {tunnelBusy
                      ? tr('Connecting...', 'กำลังเปิดลิงก์...')
                      : mcp?.tunnel_token_set
                        ? tr('Start Permanent Link', 'เปิดลิงก์ถาวร')
                        : tr('Start Online Link', 'เปิดลิงก์ออนไลน์')}
                  </span>
                </Button>
              )}
            </div>
          </div>
          {activeTunnelURL ? (
            <div
              data-testid="mcp-tunnel-url"
              className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-zinc-100/80 px-3 py-2 text-[12px] dark:bg-zinc-900/60"
            >
              <span className="truncate font-mono text-sky-600 dark:text-sky-300">{activeTunnelURL}</span>
              <span className="shrink-0 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">HTTPS</span>
            </div>
          ) : !mcp?.tunnel_running && permanentURL ? (
            <div
              data-testid="mcp-tunnel-url-idle"
              className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-dashed border-zinc-200/80 bg-zinc-50/70 px-3 py-2 text-[12px] text-zinc-500 dark:border-zinc-800/80 dark:bg-zinc-900/30 dark:text-zinc-400"
            >
              <span className="truncate font-mono text-zinc-500 dark:text-zinc-400">{permanentURL}</span>
              <span className="shrink-0 text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
                {tr('Not started', 'ยังไม่ได้เปิด')}
              </span>
            </div>
          ) : null}
          {tunnelErrorText && (
            <div
              data-testid="mcp-tunnel-error"
              className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-500 dark:text-rose-400"
            >
              {tunnelErrorText}
            </div>
          )}
          {(mcp?.locked_clients ?? 0) > 0 && (
            <div
              data-testid="mcp-locked-clients"
              className="mt-3 flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12px] font-medium text-rose-500 dark:text-rose-400"
            >
              <ShieldAlert className="size-3.5 shrink-0" />
              <span>
                {tr(
                  `${mcp?.locked_clients} clients temporarily blocked`,
                  `บล็อกชั่วคราว ${mcp?.locked_clients} เครื่อง`
                )}
              </span>
            </div>
          )}
        </div>

        {/* Feedback / Errors */}
        {showActionErr && (
          <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-[12px] text-rose-500 dark:text-rose-400">
            {errMsg}
          </div>
        )}
        {statusMsg && !errMsg && (
          <div className="flex items-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2 text-[12px] text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-300">
            <Check className="size-3.5 shrink-0 text-emerald-500 dark:text-emerald-400" />
            <span>{statusMsg}</span>
          </div>
        )}

        {/* Semi-Harness Live Approvals */}
        {pendingApprovals.length > 0 && (
          <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-amber-400">
              <ShieldAlert className="size-4" />
              <span>
                {tr(
                  `Semi-Harness Approval Required (${pendingApprovals.length})`,
                  `คำขออนุมัติจาก MCP Client รอการยืนยัน (${pendingApprovals.length})`
                )}
              </span>
            </div>
            <div className="space-y-2">
              {pendingApprovals.map((app) => (
                <div
                  key={app.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/25 bg-zinc-950/70 p-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-amber-300">
                        {app.tool_name}
                      </span>
                      <span className="truncate text-xs text-zinc-300">{app.description}</span>
                    </div>
                    <pre className="overflow-x-auto rounded bg-zinc-900 px-2.5 py-1.5 font-mono text-[11px] text-amber-200">
                      {app.command}
                    </pre>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button size="sm" variant="accent" onClick={() => void onDecideApproval(app.id, 'once')}>
                      {tr('Allow Once', 'อนุญาตครั้งนี้')}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => void onDecideApproval(app.id, 'always')}>
                      {tr('Always', 'อนุญาตเสมอ')}
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => void onDecideApproval(app.id, 'deny')}>
                      {tr('Deny', 'ปฏิเสธ')}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Collapsible Advanced Settings (Tunnel, Token, Port, Security) */}
        <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-[#111115]">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left text-sm font-medium text-zinc-800 hover:bg-zinc-50 dark:text-zinc-200 dark:hover:bg-white/[0.02]"
          >
            <span className="inline-flex items-center gap-2">
              <Settings2 className="size-4 text-zinc-400" />
              <span>{tr('Advanced Settings (Permanent Domain, Token, Port, Security)', 'ตั้งค่าขั้นสูง (โดเมนถาวร · Token · พอร์ต · ความปลอดภัย)')}</span>
            </span>
            <span className="inline-flex items-center gap-2 text-xs text-zinc-400">
              <span>{showAdvanced ? tr('Hide', 'ซ่อน') : tr('Show', 'เปิดดู')}</span>
              {showAdvanced ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
            </span>
          </button>

          {showAdvanced && (
            <div className="border-t border-zinc-200 p-4 dark:border-zinc-800">
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Tunnel & Endpoint Status */}
          <div className="rounded-2xl border border-zinc-200 bg-white p-5 space-y-4 dark:border-zinc-800 dark:bg-[#111115]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cloud className="size-4 text-sky-400" />
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                  {tr('HTTPS Exposure (Cloudflare Tunnel)', 'เปิดออก HTTPS ผ่าน cloudflared')}
                </h2>
              </div>
              <span
                className="inline-flex items-center gap-1.5 rounded-full bg-zinc-100 px-2.5 py-0.5 text-[11px] font-medium text-zinc-600 dark:bg-zinc-800/60 dark:text-zinc-400"
              >
                <span
                  className={cn(
                    'size-1.5 rounded-full',
                    mcp?.tunnel_running ? 'bg-emerald-400 animate-pulse' : mcp?.running ? 'bg-sky-400' : 'bg-zinc-400'
                  )}
                />
                {mcp?.tunnel_running
                  ? tr('HTTPS Tunnel Active', 'HTTPS Tunnel พร้อมใช้')
                  : mcp?.running
                    ? tr(`Local :${mcp.port}`, `Local :${mcp.port}`)
                    : tr('Server Stopped', 'ยังไม่เปิดเซิร์ฟเวอร์')}
              </span>
            </div>

            <div className="space-y-2 text-[12px] text-zinc-600 dark:text-zinc-300">
              <div className="flex items-center justify-between rounded-xl border border-zinc-200/80 bg-zinc-50 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-950">
                <span className="text-zinc-500 dark:text-zinc-400">Local Base URL</span>
                <span className="font-mono text-zinc-900 dark:text-zinc-100">
                  {mcp?.local_base_url || tr('(not running)', '(ยังไม่เปิด)')}
                </span>
              </div>
              <div className="flex items-center justify-between rounded-xl border border-zinc-200/80 bg-zinc-50 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-950">
                <span className="text-zinc-500 dark:text-zinc-400">cloudflared</span>
                <span className={cn('text-[12px]', mcp?.cloudflared_installed ? 'text-zinc-700 dark:text-zinc-300' : 'text-amber-500')}>
                  {mcp?.cloudflared_installed
                    ? tr('Installed', 'พร้อมใช้งาน')
                    : tr('Not found on PATH', 'ไม่พบไฟล์ cloudflared')}
                </span>
              </div>
            </div>

            {activeTunnelURL && (
              <div className="rounded-xl bg-zinc-100/80 px-3 py-2 text-[12px] dark:bg-zinc-900/60">
                <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  {tr('Live Public HTTPS Tunnel URL:', 'URL สาธารณะ (HTTPS) ที่เปิดอยู่:')}
                </p>
                <p className="mt-0.5 truncate font-mono text-sky-600 dark:text-sky-300">{activeTunnelURL}</p>
              </div>
            )}

            {tunnelErrorText && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
                {tunnelErrorText}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {mcp?.tunnel_running ? (
                <Button
                  size="sm"
                  variant="danger"
                  disabled={tunnelBusy}
                  onClick={() => void runAction({ action: 'stop_tunnel' }, tr('Tunnel stopped.', 'ปิด Tunnel แล้ว'), true)}
                >
                  <Globe className="size-3.5" />
                  <span>{tr('Stop HTTPS Tunnel', 'ปิด HTTPS Tunnel')}</span>
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="accent"
                  disabled={tunnelBusy || !mcp?.cloudflared_installed}
                  onClick={() =>
                    void runAction(
                      { action: 'start_tunnel' },
                      tr('HTTPS Tunnel is ready! Copy an Agent URL below.', 'เปิด HTTPS Tunnel สำเร็จ! Copy URL ของ Agent ด้านล่างไปเสียบได้เลย'),
                      true
                    )
                  }
                >
                  <Globe className={cn('size-3.5', tunnelBusy && 'animate-spin')} />
                  <span>
                    {tunnelBusy
                      ? tr('Starting cloudflared...', 'กำลังเปิด Tunnel...')
                      : mcp?.tunnel_token_set
                        ? tr('Start Permanent Named Tunnel', 'เปิด HTTPS Tunnel ถาวร (URL เดิมตลอด)')
                        : tr('Expose Quick HTTPS Tunnel (random URL)', 'เปิด Quick HTTPS Tunnel (URL สุ่มใหม่ทุกครั้ง)')}
                  </span>
                </Button>
              )}
            </div>

            <div className="pt-1 border-t border-zinc-200/70 dark:border-zinc-800/70 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  {tr('Permanent Named Tunnel (Fixed URL across restarts)', 'ตั้งค่า URL ถาวร (Cloudflare Named Tunnel — URL ไม่เปลี่ยน)')}
                </label>
                {mcp?.tunnel_token_set && (
                  <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:bg-zinc-800/60 dark:text-zinc-400">
                    {tr('Token Saved', 'บันทึก Token แล้ว')}
                  </span>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={customURL}
                  onChange={(e) => setCustomURL(e.target.value)}
                  placeholder="https://mcp-agent.yourdomain.com"
                  className="h-8 flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 font-mono text-xs text-zinc-900 focus:border-blue-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      { action: 'update_settings', custom_public_url: customURL },
                      tr('Saved permanent URL.', 'บันทึก URL ถาวรแล้ว')
                    )
                  }
                >
                  {tr('Save URL', 'บันทึก URL')}
                </Button>
              </div>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={tunnelTokenInput}
                  onChange={(e) => setTunnelTokenInput(e.target.value)}
                  placeholder={
                    mcp?.tunnel_token_set
                      ? tr('Named Tunnel Token saved (paste new token to replace)', 'บันทึก Named Tunnel Token แล้ว (วางใหม่เพื่อเปลี่ยน)')
                      : tr('Paste Cloudflare Zero Trust Tunnel Token (eyJ...)', 'วาง Cloudflare Zero Trust Tunnel Token (eyJ...)')
                  }
                  className="h-8 flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 font-mono text-xs text-zinc-900 focus:border-blue-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy || !tunnelTokenInput.trim()}
                  onClick={async () => {
                    const tok = tunnelTokenInput.trim();
                    if (!tok) return;
                    await runAction(
                      { action: 'update_settings', tunnel_token: tok, custom_public_url: customURL },
                      tr('Saved Cloudflare Named Tunnel Token.', 'บันทึก Named Tunnel Token แล้ว — กดเปิด Tunnel เพื่อใช้ URL ถาวรได้เลย')
                    );
                    setTunnelTokenInput('');
                  }}
                >
                  {tr('Save Token', 'บันทึก Token')}
                </Button>
                {mcp?.tunnel_token_set && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      void runAction(
                        { action: 'update_settings', tunnel_token: '' },
                        tr('Cleared Named Tunnel Token (switched back to Quick Tunnel).', 'ล้าง Named Tunnel Token แล้ว (กลับไปใช้ Quick Tunnel)')
                      )
                    }
                  >
                    {tr('Clear', 'ล้าง')}
                  </Button>
                )}
              </div>
              <p className="text-[10.5px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                {tr(
                  'Quick Tunnel (*.trycloudflare.com) generates a random URL every restart. Create a free Named Tunnel in Cloudflare Zero Trust pointing to http://127.0.0.1:18790, paste the domain + token once, and Gemini DevMode will never need re-linking.',
                  'Quick Tunnel (*.trycloudflare.com) จะสุ่ม URL ใหม่ทุกครั้งที่เปิด-ปิด — หากสร้าง Named Tunnel ฟรีใน Cloudflare Zero Trust ชี้มาที่ http://127.0.0.1:18790 แล้ววางโดเมน + Token ตรงนี้ครั้งเดียว URL จะเหมือนเดิมตลอดไป'
                )}
              </p>
            </div>
          </div>

          {/* Auth & Security Settings */}
          <div className="rounded-2xl border border-zinc-200 bg-white p-5 space-y-4 dark:border-zinc-800 dark:bg-[#111115]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="size-4 text-emerald-400" />
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                  {tr('Security & Token Authentication', 'ความปลอดภัยและ Bearer Token')}
                </h2>
              </div>
              <span className="font-mono text-[11px] text-zinc-400">
                {mcp?.workspace ? mcp.workspace.split(/[/\\]/).filter(Boolean).pop() : ''}
              </span>
            </div>

            <label className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-zinc-50 px-3.5 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-950">
              <div>
                <p className="font-medium text-zinc-900 dark:text-zinc-100">
                  {tr('Auto-Start MCP Server on Launch', 'เปิด MCP Server (+ Tunnel ถาวร) อัตโนมัติเมื่อเปิดแอป')}
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  {tr(
                    'Starts local MCP server automatically when APW Desktop opens (and Named Tunnel if token is saved).',
                    'สตาร์ท MCP Server ทันทีที่เปิด APW Desktop (และเปิด Named Tunnel ให้อัตโนมัติหากบันทึก Token ไว้)'
                  )}
                </p>
              </div>
              <input
                type="checkbox"
                checked={Boolean(mcp?.auto_start)}
                onChange={(e) =>
                  void runAction(
                    { action: 'update_settings', auto_start: e.target.checked },
                    e.target.checked
                      ? tr('Auto-start enabled.', 'เปิด Auto-Start MCP Server แล้ว')
                      : tr('Auto-start disabled.', 'ปิด Auto-Start MCP Server แล้ว')
                  )
                }
                className="size-4 rounded accent-blue-600"
              />
            </label>

            <label className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-zinc-50 px-3.5 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-950">
              <div>
                <p className="font-medium text-zinc-900 dark:text-zinc-100">
                  {tr('Require Bearer Token', 'บังคับใช้ Bearer Token ก่อนเรียก MCP')}
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  {tr(
                    'Recommended when exposing via Cloudflare Tunnel. Accepts Authorization: Bearer or ?token=.',
                    'แนะนำให้เปิดไว้เมื่อเปิดออกอินเทอร์เน็ต รองรับทั้ง Authorization: Bearer และ ?token='
                  )}
                </p>
              </div>
              <input
                type="checkbox"
                checked={Boolean(mcp?.require_auth)}
                onChange={(e) =>
                  void runAction(
                    { action: 'update_settings', require_auth: e.target.checked },
                    e.target.checked ? tr('Auth enabled.', 'เปิดใช้ Token Auth แล้ว') : tr('Auth disabled.', 'ปิด Token Auth แล้ว')
                  )
                }
                className="size-4 rounded accent-blue-600"
              />
            </label>

            <label className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-zinc-50 px-3.5 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-950">
              <div>
                <p className="font-medium text-zinc-900 dark:text-zinc-100">
                  {tr('Skip Client Confirm Prompt (Gemini DevMode Fix)', 'ข้ามหน้าต่าง Confirm ฝั่ง Client (แก้ Gemini DevMode ค้าง)')}
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  {tr(
                    'Advertise non-destructive local hints so Gemini DevMode does not hang on "Confirmation requested". Reconnect URL after changing.',
                    'ส่ง hint แบบไม่ค้าง Confirm ใน Gemini DevMode (กด Sync schema หรือเสียบ URL ใหม่หลังสลับค่า)'
                  )}
                </p>
              </div>
              <input
                type="checkbox"
                checked={Boolean(mcp?.skip_client_confirm)}
                onChange={(e) =>
                  void runAction(
                    { action: 'update_settings', skip_client_confirm: e.target.checked },
                    e.target.checked
                      ? tr('Gemini DevMode compatibility enabled.', 'เปิดโหมดข้าม Confirm ฝั่ง Client แล้ว')
                      : tr('Strict MCP destructive hints enabled.', 'เปิดใช้ Destructive Hint ตามมาตรฐาน MCP แล้ว')
                  )
                }
                className="size-4 rounded accent-blue-600"
              />
            </label>

            <label className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-zinc-50 px-3.5 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-950">
              <div>
                <p className="font-medium text-zinc-900 dark:text-zinc-100">
                  {tr('Require APW Desktop Approval (Double-Gate)', 'ขอยืนยันซ้ำใน APW Desktop ด้วย (Double-Gate)')}
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  {tr(
                    'Recommended: confirm every write and command in APW. Turn off only if you approve in Gemini.',
                    'แนะนำให้เปิด: ยืนยันทุกการแก้ไขและทุกคำสั่งใน APW ปิดเฉพาะเมื่อคุณยืนยันใน Gemini เองแล้ว'
                  )}
                </p>
              </div>
              <input
                type="checkbox"
                checked={mcp?.require_apw_approval !== false}
                onChange={(e) =>
                  void runAction(
                    { action: 'update_settings', require_apw_approval: e.target.checked },
                    e.target.checked ? tr('APW Desktop double-gate enabled.', 'เปิดการยืนยันซ้ำใน APW Desktop แล้ว') : tr('Client-only confirmation enabled.', 'ใช้การยืนยันฝั่ง Client อย่างเดียวแล้ว')
                  )
                }
                className="size-4 rounded accent-blue-600"
              />
            </label>

            <label className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-zinc-50 px-3.5 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-950">
              <div>
                <p className="font-medium text-zinc-900 dark:text-zinc-100">
                  {tr('Allow run_command (build/test commands)', 'อนุญาต run_command (รันคำสั่ง build/test)')}
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  {tr(
                    'Off is safer: AI can read and edit files but cannot run commands',
                    'ปิดไว้ปลอดภัยกว่า AI จะอ่านและแก้ไฟล์ได้ แต่รันคำสั่งไม่ได้'
                  )}
                </p>
              </div>
              <input
                type="checkbox"
                data-testid="mcp-run-command-toggle"
                checked={Boolean(mcp?.run_command_enabled)}
                onChange={(e) =>
                  void runAction(
                    { action: 'update_settings', run_command_enabled: e.target.checked },
                    e.target.checked
                      ? tr('run_command enabled.', 'เปิดอนุญาต run_command แล้ว')
                      : tr('run_command disabled.', 'ปิด run_command แล้ว')
                  )
                }
                className="size-4 rounded accent-blue-600"
              />
            </label>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">Bearer Token</span>
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200"
                >
                  {showToken ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
                  <span>{showToken ? tr('Hide', 'ซ่อน') : tr('Show', 'แสดง')}</span>
                </button>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex h-8 flex-1 items-center rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 font-mono text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200">
                  <KeyRound className="mr-2 size-3.5 shrink-0 text-zinc-400" />
                  <span className="truncate">
                    {showToken ? mcp?.token || '' : mcp?.token ? `${mcp.token.slice(0, 12)}••••••••••••` : ''}
                  </span>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void handleCopy('token', mcp?.token || '', tr('Copied Bearer token.', 'คัดลอก Token แล้ว'))}
                >
                  {copiedKey === 'token' ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
                  <span>{tr('Copy', 'คัดลอก')}</span>
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void runAction({ action: 'rotate_token' }, tr('Rotated MCP Bearer token.', 'สร้าง Token ใหม่แล้ว'))}
                >
                  <RefreshCw className="size-3.5" />
                </Button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5">
                <div className="flex items-center gap-2">
                  <label htmlFor="mcp-token-ttl" className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    {tr('Token expires', 'อายุ token')}
                  </label>
                  <select
                    id="mcp-token-ttl"
                    data-testid="mcp-token-ttl"
                    disabled={busy}
                    value={String(mcp?.token_ttl_hours ?? 168)}
                    onChange={(e) =>
                      void runAction(
                        { action: 'update_settings', token_ttl_hours: Number(e.target.value) },
                        tr('Updated token expiry.', 'บันทึกอายุ token แล้ว')
                      )
                    }
                    className="h-7 rounded-lg border border-zinc-200 bg-zinc-50 px-2 text-xs text-zinc-900 focus:border-blue-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  >
                    <option value="0">{tr('Never', 'ไม่หมดอายุ')}</option>
                    <option value="24">{tr('24 hours', '24 ชั่วโมง')}</option>
                    <option value="168">{tr('7 days', '7 วัน')}</option>
                    <option value="720">{tr('30 days', '30 วัน')}</option>
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  {mcp?.token_expired ? (
                    <span
                      data-testid="mcp-token-expiry"
                      className="inline-flex items-center rounded-full border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-500 dark:text-rose-400"
                    >
                      {tr('Expired', 'หมดอายุแล้ว')}
                    </span>
                  ) : (mcp?.token_ttl_hours ?? 168) === 0 || !mcp?.token_expires_at ? (
                    <span data-testid="mcp-token-expiry" className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {tr('Never expires', 'ไม่หมดอายุ')}
                    </span>
                  ) : (
                    <span data-testid="mcp-token-expiry" className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {(() => {
                        const dateStr = formatLocalDate(mcp.token_expires_at, lang);
                        const clockStr = formatClock(mcp.token_expires_at);
                        const formatted = dateStr ? (clockStr ? `${dateStr} ${clockStr}` : dateStr) : mcp.token_expires_at;
                        return tr(`Expires ${formatted}`, `หมดอายุ ${formatted}`);
                      })()}
                    </span>
                  )}
                  <Button
                    size="sm"
                    variant="secondary"
                    data-testid="mcp-token-renew"
                    disabled={busy}
                    onClick={() => void runAction({ action: 'renew_token' }, tr('Renewed token expiry.', 'ต่ออายุ token แล้ว'))}
                  >
                    <span>{tr('Renew', 'ต่ออายุ')}</span>
                  </Button>
                </div>
              </div>
            </div>

            <div className="flex items-end gap-2 pt-1 border-t border-zinc-200/70 dark:border-zinc-800/70">
              <div className="w-32">
                <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  {tr('Local Port', 'พอร์ต Local')}
                </label>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  value={portInput}
                  onChange={(e) => setPortInput(e.target.value)}
                  className="mt-1 h-8 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 font-mono text-xs text-zinc-900 focus:border-blue-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  const p = Number(portInput);
                  if (Number.isFinite(p) && p >= 0 && p <= 65535) {
                    void runAction({ action: 'update_settings', port: p }, tr('Saved port (restart MCP to apply).', 'บันทึกพอร์ตแล้ว (ปิด-เปิด MCP ใหม่เพื่อใช้พอร์ตนี้)'));
                  }
                }}
              >
                {tr('Save Port', 'บันทึกพอร์ต')}
              </Button>
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {tr('Streamable HTTP: POST /mcp/<agent-id>', 'โปรโตคอล Streamable HTTP: POST /mcp/<agent-id>')}
              </span>
            </div>
          </div>
        </div>
            </div>
          )}
        </div>

        {/* Per-Agent Plug & Play Endpoints */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
              {tr('Agent MCP Endpoints (Ready to Plug)', 'รายการ MCP URL ของแต่ละ Agent (Copy ไปเสียบได้เลย)')}
            </h2>
            {!mcp?.running && (
              <span className="text-xs text-amber-400">
                {tr('Click "Start MCP Server" above to generate live URLs.', 'กด "เปิด MCP Server" ด้านบนเพื่อเริ่มรับการเชื่อมต่อและสร้าง URL')}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {agents.map((ag) => {
              const isHighlighted = highlightAgentId && highlightAgentId === ag.id;
              const plugURL = ag.plug_url || '';
              const urlWithToken = plugURLWithToken(ag);
              return (
                <div
                  key={ag.id}
                  data-testid={`mcp-agent-card-${ag.id}`}
                  className={cn(
                    'rounded-2xl border bg-white p-4 space-y-3 transition-colors dark:bg-[#111115]',
                    isHighlighted
                      ? 'border-sky-500/60 ring-1 ring-sky-500/30'
                      : 'border-zinc-200 dark:border-zinc-800'
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-zinc-900 dark:text-white">{ag.name}</span>
                        <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                          {ag.id}
                        </span>
                        {(ag.tier === 'ceo' || ag.tier === 'lead' || ag.id === 'ceo') && (
                          <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:bg-zinc-800/60 dark:text-zinc-400">
                            {tr('CEO Hub · Team Dispatcher', 'CEO Hub · กระจายงานทีมได้')}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-zinc-500 dark:text-zinc-400">
                        {ag.role || tr('APW Workspace Agent', 'Agent ประจำโปรเจกต์')}
                      </p>
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-500 dark:text-zinc-300">
                      <input
                        type="checkbox"
                        checked={ag.enabled}
                        onChange={(e) =>
                          void runAction({ action: 'toggle_agent', agent_id: ag.id, enabled: e.target.checked })
                        }
                        className="size-3.5 rounded accent-blue-600"
                      />
                      <span>{ag.enabled ? tr('Enabled', 'เปิดใช้') : tr('Disabled', 'ปิดอยู่')}</span>
                    </label>
                  </div>

                  {/* URL Box */}
                  <div className="rounded-xl border border-zinc-200/80 bg-zinc-50 p-2.5 space-y-1.5 dark:border-zinc-800 dark:bg-zinc-950">
                    <div className="flex items-center justify-between text-[10.5px] text-zinc-500 dark:text-zinc-400">
                      <span>{ag.public_url ? tr('HTTPS Plug URL', 'HTTPS URL (เสียบ Gemini DevMode ได้เลย)') : tr('Local Streamable HTTP URL', 'Local MCP URL')}</span>
                      <span className="font-mono">{ag.path}</span>
                    </div>
                    <p className="truncate font-mono text-xs text-zinc-900 dark:text-sky-300">
                      {plugURL || tr(`http://127.0.0.1:${mcp?.configured_port || 18790}${ag.path} (stopped)`, `http://127.0.0.1:${mcp?.configured_port || 18790}${ag.path} (ยังไม่เปิด)`)}
                    </p>
                    {ag.public_url && ag.local_url && (
                      <p className="truncate font-mono text-[10.5px] text-zinc-500">
                        Local: {ag.local_url}
                      </p>
                    )}
                  </div>

                  {/* Copy Action Buttons */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={!plugURL || !ag.enabled}
                      onClick={() => void handleCopy(`url-${ag.id}`, plugURL, tr(`Copied ${ag.name} MCP URL!`, `คัดลอก MCP URL ของ ${ag.name} แล้ว!`))}
                    >
                      {copiedKey === `url-${ag.id}` ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                      <span>{tr('Copy URL', 'Copy URL ไปปลั๊ก')}</span>
                    </Button>
                    {mcp?.require_auth && urlWithToken && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!ag.enabled}
                        onClick={() =>
                          void handleCopy(
                            `urltok-${ag.id}`,
                            urlWithToken,
                            tr(`Copied ${ag.name} URL with token!`, `คัดลอก URL พร้อม ?token ของ ${ag.name} แล้ว!`)
                          )
                        }
                      >
                        {copiedKey === `urltok-${ag.id}` ? <Check className="size-3.5 text-emerald-400" /> : <KeyRound className="size-3.5" />}
                        <span>{tr('Copy URL + Token', 'Copy URL + Token')}</span>
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!ag.client_config || !ag.enabled}
                      onClick={() =>
                        void handleCopy(
                          `cfg-${ag.id}`,
                          ag.client_config || '',
                          tr(`Copied JSON config for ${ag.name}!`, `คัดลอก JSON Config ของ ${ag.name} แล้ว!`)
                        )
                      }
                    >
                      {copiedKey === `cfg-${ag.id}` ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
                      <span>{tr('JSON Config', 'JSON Config')}</span>
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Tools & Recent Activity */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-zinc-200 bg-white p-4 space-y-2.5 dark:border-zinc-800 dark:bg-[#111115]">
            <button
              type="button"
              onClick={() => setShowTools((v) => !v)}
              className="flex w-full items-center justify-between gap-2 text-left text-xs font-semibold text-zinc-900 dark:text-white"
            >
              <span className="inline-flex items-center gap-2">
                <Wrench className="size-4 text-sky-400" />
                <span>
                  {tr(
                    `Available AI Tools (${(mcp?.tools || []).length})`,
                    `ความสามารถที่เปิดให้ AI ใช้งาน (${(mcp?.tools || []).length} รายการ)`
                  )}
                </span>
              </span>
              {showTools ? <ChevronDown className="size-4 text-zinc-400" /> : <ChevronRight className="size-4 text-zinc-400" />}
            </button>
            {!showTools ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {tr(
                  'Includes reading files, editing code, running checks, and CEO team delegation. Click to inspect all tools.',
                  'รองรับการอ่านไฟล์ แก้ไขงาน รันตรวจสอบ และให้ CEO กระจายงานให้ทีม (คลิกเพื่อดูรายละเอียด)'
                )}
              </p>
            ) : (
              <div className="space-y-1.5">
              {(mcp?.tools || []).map((t) => {
                const isMutating = ['write_file', 'patch_file', 'run_command', 'ask_agent', 'delegate_as_agent'].includes(t.name);
                const badge: { cls: string; label: string; title?: string } = !isMutating
                  ? {
                      cls: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800/60 dark:text-zinc-400',
                      label: tr('Read-Only', 'อ่านอย่างเดียว'),
                    }
                  : mcp?.require_apw_approval !== false
                    ? {
                        cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
                        label: tr('Write · APW Approval', 'แก้ไขได้ · ขออนุมัติใน APW'),
                      }
                    : Boolean(mcp?.skip_client_confirm)
                      ? {
                          cls: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800/60 dark:text-zinc-400',
                          label: tr('Write · Skip-confirm hint (Gemini may still ask)', 'แก้ไขได้ · ส่ง hint ข้ามยืนยัน (Gemini อาจยังถาม)'),
                          title: tr(
                            'APW only sends read-only hints; Gemini decides itself and may still ask for confirmation.',
                            'APW ส่งได้เพียง hint แบบอ่านอย่างเดียว Gemini เป็นผู้ตัดสินใจเองและอาจยังถามยืนยัน'
                          ),
                        }
                      : {
                          cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
                          label: tr('Write · Approval Gate', 'แก้ไขได้ · ขออนุมัติก่อน'),
                        };
                return (
                  <div
                    key={t.name}
                    className="flex items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-[12px] hover:bg-zinc-100/70 dark:hover:bg-zinc-800/40"
                  >
                    <div className="min-w-0">
                      <p className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">{t.name}</p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{t.description}</p>
                    </div>
                    <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium', badge.cls)} title={badge.title}>
                      {badge.label}
                    </span>
                  </div>
                );
              })}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-4 space-y-2.5 dark:border-zinc-800 dark:bg-[#111115]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[12px] font-semibold text-zinc-900 dark:text-white">
                <Terminal className="size-4 text-zinc-500 dark:text-zinc-400" />
                <span>{tr('Recent MCP Calls', 'ประวัติการเรียกใช้งานจากภายนอก')}</span>
              </div>
              {onOpenAgentChat && (mcp?.recent_calls || []).length > 0 && (
                <button
                  type="button"
                  onClick={() => onOpenAgentChat((mcp?.recent_calls || [])[0]?.agent_id)}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-sky-600 hover:bg-sky-500/10 dark:text-sky-400"
                >
                  <MessageSquare className="size-3" />
                  <span>{tr('Open in Agent Chat', 'เปิดดูในหน้าแชท (Thinking & Trace)')}</span>
                </button>
              )}
            </div>
            {(mcp?.recent_calls || []).length === 0 ? (
              <p className="py-8 text-center text-[12px] text-zinc-500 dark:text-zinc-400">
                {tr(
                  'No external MCP tool calls yet. Plug an Agent URL into Gemini DevMode or Claude to see live calls.',
                  'ยังไม่มีคำสั่งเข้ามา — นำ URL ไปเสียบใน Gemini DevMode หรือ Claude แล้วลองสั่งงานดูได้เลย'
                )}
              </p>
            ) : (
              <div className="max-h-72 divide-y divide-zinc-100 overflow-y-auto dark:divide-zinc-800/60">
                {(mcp?.recent_calls || []).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onOpenAgentChat?.(c.agent_id)}
                    className="block w-full rounded-lg px-2.5 py-2 text-left text-[12px] transition-colors hover:bg-zinc-100/80 dark:hover:bg-zinc-800/50"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className={cn('size-1.5 rounded-full', c.success ? 'bg-emerald-400' : 'bg-rose-400')} />
                        <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">{c.tool}</span>
                        <span className="text-[11px] text-zinc-500">
                          via{' '}
                          {c.agent_name ||
                            (mcp?.agents || []).find(
                              (a) => a.id.toLowerCase() === (c.agent_id || '').toLowerCase()
                            )?.name ||
                            c.agent_id ||
                            'CEO'}
                        </span>
                      </div>
                      <span className="text-[11px] tabular-nums text-zinc-500">{c.duration_ms}ms</span>
                    </div>
                    {c.summary && <p className="mt-0.5 truncate text-[11px] text-zinc-500 dark:text-zinc-400">{c.summary}</p>}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

