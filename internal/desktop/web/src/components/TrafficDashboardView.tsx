import * as React from 'react';
import {
  Activity,
  ArrowDownUp,
  BarChart3,
  Clock,
  Coins,
  Cpu,
  RefreshCw,
  Sparkles,
  Zap,
} from 'lucide-react';
import { Button, cn } from '../framework/primitives';
import type { MCPStatusPayload, TaskEvent, TaskJob } from '../lib/api';
import type { LangMode } from '../types/workspace';

function formatNumber(n: number): string {
  return new Intl.NumberFormat('en-US').format(Math.max(0, Math.round(n)));
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface CustomRates {
  inputPer1M: number;
  outputPer1M: number;
  thbPerUsd: number;
}

const DEFAULT_RATES: CustomRates = { inputPer1M: 1.0, outputPer1M: 3.0, thbPerUsd: 34 };

function loadSavedRates(): CustomRates {
  try {
    const raw = window.localStorage.getItem('apw_token_rates');
    if (!raw) return DEFAULT_RATES;
    const parsed = JSON.parse(raw);
    return {
      inputPer1M: Number.isFinite(Number(parsed?.inputPer1M)) ? Math.max(0, Number(parsed.inputPer1M)) : DEFAULT_RATES.inputPer1M,
      outputPer1M: Number.isFinite(Number(parsed?.outputPer1M)) ? Math.max(0, Number(parsed.outputPer1M)) : DEFAULT_RATES.outputPer1M,
      thbPerUsd: Number.isFinite(Number(parsed?.thbPerUsd)) ? Math.max(0, Number(parsed.thbPerUsd)) : DEFAULT_RATES.thbPerUsd,
    };
  } catch {
    return DEFAULT_RATES;
  }
}

export function TrafficDashboardView({
  lang,
  mcp,
  events,
  jobs,
  onRefresh,
}: {
  lang: LangMode;
  mcp: MCPStatusPayload | null;
  events: TaskEvent[];
  jobs: TaskJob[];
  onRefresh: () => Promise<void>;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const [rates, setRates] = React.useState<CustomRates>(loadSavedRates);
  const [showRateEditor, setShowRateEditor] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);

  const updateRates = (patch: Partial<CustomRates>) => {
    setRates((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem('apw_token_rates', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  // Aggregate MCP live traffic & estimated tokens
  const mcpCalls = mcp?.recent_calls || [];
  const traffic = mcp?.traffic;

  const mcpStats = React.useMemo(() => {
    if (traffic) return traffic;
    let totalInBytes = 0;
    let totalOutBytes = 0;
    let totalInTok = 0;
    let totalOutTok = 0;
    let succeeded = 0;
    let failed = 0;
    let active = 0;
    let totalMs = 0;
    let doneCount = 0;
    for (const c of mcpCalls) {
      if (c.status === 'running') active++;
      else if (c.success) succeeded++;
      else failed++;
      if (c.status !== 'running') {
        totalMs += c.duration_ms || 0;
        doneCount++;
      }
      const inB = c.input_bytes ?? ((c.args_preview?.length || 0) + (c.prompt_text?.length || 0));
      const outB = c.output_bytes ?? ((c.output?.length || 0) + (c.summary?.length || 0));
      totalInBytes += inB;
      totalOutBytes += outB;
      totalInTok += c.est_input_tokens ?? Math.ceil(inB / 4);
      totalOutTok += c.est_output_tokens ?? Math.ceil(outB / 4);
    }
    return {
      total_calls: mcpCalls.length,
      succeeded_calls: succeeded,
      failed_calls: failed,
      active_calls: active,
      active_sessions: 0,
      total_input_bytes: totalInBytes,
      total_output_bytes: totalOutBytes,
      est_input_tokens: totalInTok,
      est_output_tokens: totalOutTok,
      est_total_tokens: totalInTok + totalOutTok,
      avg_latency_ms: doneCount > 0 ? Math.round(totalMs / doneCount) : 0,
      by_agent: [],
      by_tool: [],
    };
  }, [traffic, mcpCalls]);

  // Aggregate direct LLM API traces from active session events
  const apiStats = React.useMemo(() => {
    let inputTokens = 0;
    let outputTokens = 0;
    let cacheReadTokens = 0;
    let calls = 0;
    for (const ev of events) {
      const trace = ev.data?.trace;
      if (!trace || trace.status === 'running') continue;
      calls++;
      inputTokens += trace.input_tokens || Math.ceil((trace.prompt_bytes || 0) / 4);
      outputTokens += trace.output_tokens || Math.ceil((trace.response_bytes || 0) / 4);
      cacheReadTokens += trace.cache_read_tokens || 0;
    }
    const cachePct = inputTokens > 0 ? Math.min(100, Math.round((cacheReadTokens / inputTokens) * 100)) : 0;
    return { calls, inputTokens, outputTokens, cacheReadTokens, cachePct };
  }, [events]);

  const combinedInputTokens = mcpStats.est_input_tokens + apiStats.inputTokens;
  const combinedOutputTokens = mcpStats.est_output_tokens + apiStats.outputTokens;
  const combinedTotalTokens = combinedInputTokens + combinedOutputTokens;

  const estCostUSD =
    (combinedInputTokens / 1_000_000) * rates.inputPer1M +
    (combinedOutputTokens / 1_000_000) * rates.outputPer1M;
  const estCostTHB = estCostUSD * rates.thbPerUsd;

  const successRate =
    mcpStats.total_calls > 0
      ? Math.round((mcpStats.succeeded_calls / Math.max(1, mcpStats.total_calls - mcpStats.active_calls)) * 100)
      : 100;

  // Last 20 MCP calls in chronological order for the Token Traffic Bar Chart
  const chartCalls = React.useMemo(() => {
    return [...mcpCalls].reverse().slice(-20).map((c) => {
      const inTok = c.est_input_tokens ?? Math.ceil((c.input_bytes ?? (c.args_preview?.length || 0)) / 4);
      const outTok = c.est_output_tokens ?? Math.ceil((c.output_bytes ?? (c.output?.length || 0)) / 4);
      return {
        id: c.id,
        tool: c.tool,
        agent: c.agent_name || c.agent_id || 'CEO',
        tokens: inTok + outTok,
        inTok,
        outTok,
        ms: c.duration_ms || 0,
        success: c.success,
        running: c.status === 'running',
        time: c.timestamp ? new Date(c.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '',
      };
    });
  }, [mcpCalls]);

  const maxChartTokens = Math.max(100, ...chartCalls.map((c) => c.tokens));
  const maxAgentTokens = Math.max(1, ...(mcpStats.by_agent || []).map((a) => a.est_tokens));
  const maxToolTokens = Math.max(1, ...(mcpStats.by_tool || []).map((t) => t.est_tokens));

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-zinc-50/60 p-4 sm:p-6 dark:bg-[#0b0b0e]">
      <div className="mx-auto w-full max-w-6xl space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <div className="grid size-9 place-items-center rounded-xl bg-sky-500/15 text-sky-400">
                <BarChart3 className="size-5" />
              </div>
              <div>
                <h1 className="text-lg font-semibold text-zinc-900 dark:text-white">
                  {tr('Traffic & Token Calculator', 'แดชบอร์ดทราฟฟิก & คำนวณ Token')}
                </h1>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {tr(
                    'Real-time MCP requests, estimated tokens (~4 chars/token), latency, and API cost comparison.',
                    'ติดตามปริมาณคำสั่งสด โทเคนโดยประมาณ (~4 ตัวอักษร/โทเคน) ความเร็วตอบสนอง และเทียบค่า API ที่ประหยัดได้'
                  )}
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium',
                mcpStats.active_calls > 0
                  ? 'border-sky-500/30 bg-sky-500/10 text-sky-500 dark:text-sky-300'
                  : mcp?.running
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                    : 'border-zinc-300 bg-zinc-100 text-zinc-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400'
              )}
            >
              <span
                className={cn(
                  'size-2 rounded-full',
                  mcpStats.active_calls > 0
                    ? 'animate-ping bg-sky-400'
                    : mcp?.running
                      ? 'bg-emerald-400'
                      : 'bg-zinc-400'
                )}
              />
              {mcpStats.active_calls > 0
                ? tr(`${mcpStats.active_calls} Active`, `กำลังวิ่ง ${mcpStats.active_calls} คำสั่ง`)
                : mcp?.running
                  ? tr('Live Stream Ready', 'สตรีมข้อมูลสดพร้อม')
                  : tr('MCP Offline', 'MCP ปิดอยู่')}
            </span>
            <Button variant="secondary" size="sm" onClick={() => void handleRefresh()} disabled={refreshing}>
              <RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} />
              <span>{tr('Refresh', 'รีเฟรช')}</span>
            </Button>
          </div>
        </div>

        {/* 4 KPI Cards */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="traffic-kpi-grid">
          <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#111218]">
            <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
              <span>{tr('Estimated Total Tokens', 'โทเคนรวมโดยประมาณ')}</span>
              <Sparkles className="size-4 text-sky-400" />
            </div>
            <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-zinc-900 dark:text-white">
              ~{formatNumber(combinedTotalTokens)}
            </p>
            <p className="mt-1 font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
              In {formatNumber(combinedInputTokens)} · Out {formatNumber(combinedOutputTokens)}
            </p>
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#111218]">
            <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
              <span>{tr('Total Requests', 'จำนวนคำสั่งทั้งหมด')}</span>
              <Activity className="size-4 text-emerald-400" />
            </div>
            <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-zinc-900 dark:text-white">
              {formatNumber(mcpStats.total_calls + apiStats.calls)}
            </p>
            <p className="mt-1 text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
              <span className="text-emerald-500 dark:text-emerald-400">{successRate}% OK</span>
              {' · '}
              {mcpStats.failed_calls > 0 ? (
                <span className="text-rose-400">{mcpStats.failed_calls} err</span>
              ) : (
                <span>0 err</span>
              )}
              {' · '}
              {jobs.length} {tr('tasks', 'งาน')}
            </p>
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#111218]">
            <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
              <span>{tr('Avg Latency & Transfer', 'ความเร็วเฉลี่ย & ข้อมูล')}</span>
              <Clock className="size-4 text-purple-400" />
            </div>
            <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-zinc-900 dark:text-white">
              {mcpStats.avg_latency_ms}ms
            </p>
            <p className="mt-1 font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
              <ArrowDownUp className="mr-1 inline size-3" />
              {formatBytes(mcpStats.total_input_bytes + mcpStats.total_output_bytes)}
            </p>
          </div>

          <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.06] p-4 dark:bg-emerald-500/[0.07]">
            <div className="flex items-center justify-between text-xs text-emerald-700 dark:text-emerald-300">
              <span>{tr('Equiv. API Cost Saved', 'เทียบค่า API (ประหยัดได้)')}</span>
              <Coins className="size-4 text-emerald-400" />
            </div>
            <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
              ${estCostUSD.toFixed(4)}
            </p>
            <p className="mt-1 text-[11px] tabular-nums text-emerald-700/80 dark:text-emerald-300/80">
              ≈ ฿{estCostTHB.toFixed(2)} (${rates.inputPer1M} / ${rates.outputPer1M} per 1M)
            </p>
          </div>
        </div>

        {/* Custom Token Rate Calculator (collapsible, no hardcoded vendor presets) */}
        <div className="rounded-2xl border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-[#111218]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-200">
              <Zap className="size-4 text-amber-400" />
              <span>
                {tr(
                  `Custom API Rate: $${rates.inputPer1M}/1M In · $${rates.outputPer1M}/1M Out · ฿${rates.thbPerUsd}/$`,
                  `เรทคำนวณที่ตั้งไว้: Input $${rates.inputPer1M}/1M · Output $${rates.outputPer1M}/1M · ฿${rates.thbPerUsd}/$`
                )}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowRateEditor((v) => !v)}
              className="rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              {showRateEditor ? tr('Hide rate settings', 'ซ่อนช่องตั้งเรท') : tr('Edit custom rate', 'ตั้งเรทราคาเอง')}
            </button>
          </div>

          {showRateEditor && (
            <div className="mt-3 grid gap-3 border-t border-zinc-200 pt-3 sm:grid-cols-3 dark:border-zinc-800">
              <label className="space-y-1 text-xs">
                <span className="text-zinc-500 dark:text-zinc-400">{tr('Input ($ / 1M tokens)', 'Input ($ ต่อ 1M โทเคน)')}</span>
                <input
                  type="number"
                  step="0.05"
                  min="0"
                  value={rates.inputPer1M}
                  onChange={(e) => updateRates({ inputPer1M: Math.max(0, Number(e.target.value) || 0) })}
                  className="h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 font-mono text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-zinc-500 dark:text-zinc-400">{tr('Output ($ / 1M tokens)', 'Output ($ ต่อ 1M โทเคน)')}</span>
                <input
                  type="number"
                  step="0.05"
                  min="0"
                  value={rates.outputPer1M}
                  onChange={(e) => updateRates({ outputPer1M: Math.max(0, Number(e.target.value) || 0) })}
                  className="h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 font-mono text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-zinc-500 dark:text-zinc-400">{tr('Exchange rate (THB / USD)', 'อัตราแลกเปลี่ยน (บาท / $)')}</span>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={rates.thbPerUsd}
                  onChange={(e) => updateRates({ thbPerUsd: Math.max(0, Number(e.target.value) || 0) })}
                  className="h-9 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 font-mono text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </label>
            </div>
          )}
        </div>

        {/* Live Token Traffic Chart */}
        <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#111218]">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                {tr('Recent Token Traffic per Call', 'กราฟปริมาณ Token ของแต่ละคำสั่งล่าสุด')}
              </h2>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {tr('Hover any bar to inspect tool, agent, latency, and token count.', 'ชี้เมาส์ที่แท่งกราฟเพื่อดูชื่อเครื่องมือ, Agent, เวลา และจำนวนโทเคน')}
              </p>
            </div>
            {apiStats.cacheReadTokens > 0 && (
              <span className="rounded-full bg-purple-500/15 px-2.5 py-1 font-mono text-[11px] font-medium tabular-nums text-purple-400">
                Cache Hit {apiStats.cachePct}% ({formatNumber(apiStats.cacheReadTokens)} tok)
              </span>
            )}
          </div>

          {chartCalls.length === 0 ? (
            <div className="flex h-36 items-center justify-center rounded-xl border border-dashed border-zinc-200 text-xs text-zinc-500 dark:border-zinc-800">
              {tr('No traffic recorded yet — send a prompt via Gemini MCP or APW Chat to see live metrics.', 'ยังไม่มีข้อมูลทราฟฟิก — ลองสั่งงานผ่าน Gemini หรือหน้าแชทเพื่อดูกราฟสด')}
            </div>
          ) : (
            <div className="flex h-40 items-end gap-1.5 rounded-xl bg-zinc-50/80 px-3 pt-4 pb-2 dark:bg-[#0c0d12]">
              {chartCalls.map((item) => {
                const pct = Math.max(8, Math.round((item.tokens / maxChartTokens) * 100));
                return (
                  <div
                    key={item.id}
                    title={`${item.time} · ${item.agent} · ${item.tool}\nTokens: ~${formatNumber(item.tokens)} (In ${item.inTok} / Out ${item.outTok})\nLatency: ${item.ms}ms`}
                    className="group relative flex h-full flex-1 flex-col items-center justify-end gap-1"
                  >
                    <div
                      style={{ height: `${pct}%` }}
                      className={cn(
                        'w-full min-w-[8px] rounded-t-md transition-all duration-300',
                        item.running
                          ? 'animate-pulse bg-sky-400'
                          : item.success
                            ? 'bg-blue-500/80 group-hover:bg-sky-400'
                            : 'bg-rose-500/80 group-hover:bg-rose-400'
                      )}
                    />
                    <span className="w-full truncate text-center font-mono text-[9px] text-zinc-400">
                      {item.tool.replace('_file', '').replace('batch_read_files', 'batch').slice(0, 6)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 2-Column Breakdown: By Agent & By Tool */}
        <div className="grid gap-4 lg:grid-cols-2">
          {/* By Agent */}
          <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#111218]">
            <div className="mb-3 flex items-center gap-2">
              <Cpu className="size-4 text-sky-400" />
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                {tr('Usage by Agent', 'สัดส่วนการใช้ Token แยกตาม Agent')}
              </h2>
            </div>
            {(mcpStats.by_agent || []).length === 0 ? (
              <p className="text-xs text-zinc-500">{tr('No agent traffic yet.', 'ยังไม่มีข้อมูลการใช้งานของ Agent')}</p>
            ) : (
              <div className="space-y-2.5">
                {mcpStats.by_agent.map((ag) => {
                  const widthPct = Math.max(4, Math.round((ag.est_tokens / maxAgentTokens) * 100));
                  return (
                    <div key={ag.agent_id} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-medium text-zinc-800 dark:text-zinc-200">
                          {ag.agent_name}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                          ~{formatNumber(ag.est_tokens)} tok · {ag.calls} {tr('calls', 'ครั้ง')} · {ag.avg_latency_ms}ms
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                        <div className="h-full rounded-full bg-sky-500" style={{ width: `${widthPct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* By Tool */}
          <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#111218]">
            <div className="mb-3 flex items-center gap-2">
              <Activity className="size-4 text-purple-400" />
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                {tr('Usage by Tool', 'สัดส่วนการใช้ Token แยกตามเครื่องมือ')}
              </h2>
            </div>
            {(mcpStats.by_tool || []).length === 0 ? (
              <p className="text-xs text-zinc-500">{tr('No tool traffic yet.', 'ยังไม่มีข้อมูลการใช้เครื่องมือ')}</p>
            ) : (
              <div className="space-y-2.5">
                {mcpStats.by_tool.slice(0, 8).map((tool) => {
                  const widthPct = Math.max(4, Math.round((tool.est_tokens / maxToolTokens) * 100));
                  return (
                    <div key={tool.tool} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-mono text-[12px] text-zinc-800 dark:text-zinc-200">
                          {tool.tool}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                          ~{formatNumber(tool.est_tokens)} tok · {tool.calls}x · {tool.avg_latency_ms}ms
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                        <div className="h-full rounded-full bg-purple-500" style={{ width: `${widthPct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
