import * as React from 'react';
import {
  AlertTriangle,
  ArrowDownUp,
  ArrowLeftRight,
  Brain,
  CheckCircle2,
  Clock,
  FileCode2,
  ListChecks,
  Loader2,
  ShieldAlert,
  Terminal,
  UserPlus,
  Wrench,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { cn } from '../framework/primitives';
import { isReadyStatus, type TaskEvent, type TaskJob } from '../lib/api';
import type { LangMode } from '../types/workspace';

type FlowNodeKind = 'prompt' | 'reasoning' | 'hire' | 'worker' | 'tool' | 'sandbox' | 'confirmation' | 'output';

interface FlowNode {
  id: string;
  kind: FlowNodeKind;
  title: string;
  subtitle: string;
  meta: string;
  status: 'completed' | 'running' | 'awaiting_approval' | 'error';
  x: number;
  y: number;
  detail: string;
}

const NODE_META: Record<FlowNodeKind, { label: string; icon: React.ComponentType<{ className?: string }>; badgeClass: string }> = {
  prompt: { label: 'USER TASK', icon: FileCode2, badgeClass: 'bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200' },
  reasoning: { label: 'CEO LEAD', icon: Brain, badgeClass: 'bg-zinc-200/80 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300' },
  hire: { label: 'AUTO-HIRE', icon: UserPlus, badgeClass: 'bg-zinc-200/80 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300' },
  worker: { label: 'SPECIALIST', icon: ListChecks, badgeClass: 'bg-sky-500/15 text-sky-600 dark:text-sky-400' },
  tool: { label: 'EDIT / TOOL', icon: Wrench, badgeClass: 'bg-zinc-200/80 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300' },
  sandbox: { label: 'VERIFY', icon: Terminal, badgeClass: 'bg-zinc-200/80 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300' },
  confirmation: { label: 'APPROVAL / APPLY', icon: ShieldAlert, badgeClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-400' },
  output: { label: 'DIFF READY', icon: FileCode2, badgeClass: 'bg-zinc-200/80 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300' },
};

export function WorkflowGraphView({
  lang,
  job,
  events,
  onOpenFile,
}: {
  lang: LangMode;
  job: TaskJob | null;
  events: TaskEvent[];
  onOpenFile?: (path: string) => void;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const [orientation, setOrientation] = React.useState<'horizontal' | 'vertical'>('horizontal');
  const [zoom, setZoom] = React.useState(0.92);
  const [selectedNodeId, setSelectedNodeId] = React.useState<string | null>(null);

  const { nodes, edges, width, height, nodeW, nodeH } = React.useMemo(() => {
    const nW = orientation === 'horizontal' ? 248 : 290;
    const nH = orientation === 'horizontal' ? 96 : 88;
    const gapX = orientation === 'horizontal' ? 58 : 40;
    const gapY = orientation === 'horizontal' ? 36 : 48;
    const pad = 40;

    type Draft = Omit<FlowNode, 'x' | 'y'>;
    const drafts: Draft[] = [];

    if (!job) {
      drafts.push(
        { id: 'n1', kind: 'prompt', title: tr('No task running yet', 'ยังไม่มีงานที่กำลังรัน'), subtitle: tr('Submit a task to the CEO Lead', 'ส่งงานให้หัวหน้าทีม CEO เพื่อเริ่มแผนภาพ Workflow จริง'), meta: 'idle', status: 'completed', detail: 'Type an instruction in the Workspace tab.' },
        { id: 'n2', kind: 'reasoning', title: 'CEO Orchestrator', subtitle: tr('Plan · Consult · Auto-Hire · Verify', 'วางแผน · ปรึกษาทีม · จ้างเพิ่มอัตโนมัติ · ตรวจสอบ'), meta: 'ready', status: 'completed', detail: 'Coordinator Loop' }
      );
    } else {
      drafts.push({
        id: 'task-prompt',
        kind: 'prompt',
        title: job.instruction,
        subtitle: `Mode: ${job.mode}`,
        meta: job.status,
        status: 'completed',
        detail: job.instruction,
      });

      const relevant = events.filter((ev) =>
        ['orchestrator_focus', 'agent_hired', 'agent_consult_start', 'agent_message', 'worker_start', 'worker_done', 'step_done', 'verifying', 'verified'].includes(ev.stage)
      );
      const sliced = relevant.slice(0, 12);
      sliced.forEach((ev, idx) => {
        let kind: FlowNodeKind = 'reasoning';
        if (ev.stage === 'agent_hired') kind = 'hire';
        else if (ev.stage === 'worker_start' || ev.stage === 'worker_done' || ev.stage === 'agent_consult_start' || ev.stage === 'agent_message') kind = 'worker';
        else if (ev.stage === 'step_done') kind = 'tool';
        else if (ev.stage === 'verifying' || ev.stage === 'verified') kind = 'sandbox';
        drafts.push({
          id: `ev-${ev.seq}-${idx}`,
          kind,
          title: ev.data?.actor ? `${ev.data.actor}` : ev.stage,
          subtitle: ev.message || ev.data?.focus || ev.stage,
          meta: ev.data?.trace?.model || `#${ev.seq}`,
          status: ev.stage === 'verified' ? (ev.data?.passed === false ? 'error' : 'completed') : 'completed',
          detail: ev.data?.trace?.response || ev.message || '',
        });
      });

      if (job.report?.modified_files?.length) {
        drafts.push({
          id: 'task-output',
          kind: 'output',
          title: `${job.report.modified_files.length} file(s) changed`,
          subtitle: job.report.modified_files.join(', '),
          meta: job.report?.applied ? 'applied' : job.status,
          status: job.status === 'failed' ? 'error' : isReadyStatus(job.status) ? 'awaiting_approval' : 'completed',
          detail: job.report.summary || job.report.diff || '',
        });
      }
    }

    const laidOut: FlowNode[] = drafts.map((d, idx) => ({
      ...d,
      x: orientation === 'horizontal' ? pad + idx * (nW + gapX) : pad,
      y: orientation === 'horizontal' ? pad + (idx % 2 === 1 && drafts.length > 3 ? 28 : 0) : pad + idx * (nH + gapY),
    }));

    const outEdges = laidOut.slice(0, -1).map((fromNode, idx) => ({
      id: `edge-${idx}`,
      from: fromNode,
      to: laidOut[idx + 1],
    }));

    const totalW = orientation === 'horizontal' ? pad * 2 + laidOut.length * (nW + gapX) : pad * 2 + nW + 80;
    const totalH = orientation === 'horizontal' ? pad * 2 + nH + 80 : pad * 2 + laidOut.length * (nH + gapY);

    return { nodes: laidOut, edges: outEdges, width: totalW, height: totalH, nodeW: nW, nodeH: nH };
  }, [job, events, orientation, lang]);

  const selectedNode = nodes.find((n) => n.id === selectedNodeId) || null;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-zinc-50 dark:bg-[#0b0b0e]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 bg-white px-4 py-2 dark:border-zinc-800 dark:bg-[#0d0d10]">
        <div className="flex items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-200">
          <span>{tr('Live Execution Graph', 'แผนภาพขั้นตอนงานจริง')}</span>
          <span className="font-mono tabular-nums text-zinc-400">({nodes.length} nodes)</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setOrientation((o) => (o === 'horizontal' ? 'vertical' : 'horizontal'))}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 text-[11px] font-medium dark:border-zinc-800 dark:bg-zinc-900"
          >
            {orientation === 'horizontal' ? <ArrowLeftRight className="size-3.5" /> : <ArrowDownUp className="size-3.5" />}
            <span>{orientation === 'horizontal' ? 'Horizontal' : 'Vertical'}</span>
          </button>
          <button type="button" onClick={() => setZoom((z) => Math.max(0.5, z - 0.1))} className="grid size-7 place-items-center rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
            <ZoomOut className="size-3.5" />
          </button>
          <span className="w-10 text-center font-mono text-[11px] tabular-nums text-zinc-500">{Math.round(zoom * 100)}%</span>
          <button type="button" onClick={() => setZoom((z) => Math.min(1.4, z + 0.1))} className="grid size-7 place-items-center rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
            <ZoomIn className="size-3.5" />
          </button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 overflow-auto preview-dot-grid p-4">
        <div style={{ width: width * zoom, height: height * zoom }} className="relative shrink-0">
          <div style={{ width, height, transform: `scale(${zoom})`, transformOrigin: 'top left' }} className="relative">
            <svg width={width} height={height} className="pointer-events-none absolute inset-0">
              {edges.map((e) => {
                const x1 = orientation === 'horizontal' ? e.from.x + nodeW : e.from.x + nodeW / 2;
                const y1 = orientation === 'horizontal' ? e.from.y + nodeH / 2 : e.from.y + nodeH;
                const x2 = orientation === 'horizontal' ? e.to.x : e.to.x + nodeW / 2;
                const y2 = orientation === 'horizontal' ? e.to.y + nodeH / 2 : e.to.y;
                const cx = (x1 + x2) / 2;
                const cy = (y1 + y2) / 2;
                const d =
                  orientation === 'horizontal'
                    ? `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`
                    : `M ${x1} ${y1} C ${x1} ${cy}, ${x2} ${cy}, ${x2} ${y2}`;
                return <path key={e.id} d={d} fill="none" stroke="rgba(99, 132, 255, 0.45)" strokeWidth="2" />;
              })}
            </svg>

            {nodes.map((node) => {
              const meta = NODE_META[node.kind];
              const Icon = meta.icon;
              const active = selectedNodeId === node.id;
              return (
                <button
                  key={node.id}
                  type="button"
                  onClick={() => setSelectedNodeId(active ? null : node.id)}
                  style={{ left: node.x, top: node.y, width: nodeW, height: nodeH }}
                  className={cn(
                    'absolute flex flex-col justify-between rounded-2xl border p-3 text-left transition-all',
                    active
                      ? 'border-blue-500 bg-white shadow-lg ring-2 ring-blue-500/30 dark:bg-[#15161c]'
                      : 'border-zinc-200 bg-white/95 hover:border-zinc-400 dark:border-zinc-800 dark:bg-[#111217]/95 dark:hover:border-zinc-700'
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={cn('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold', meta.badgeClass)}>
                      <Icon className="size-3" />
                      <span>{meta.label}</span>
                    </span>
                    {node.status === 'running' ? (
                      <Loader2 className="size-3.5 animate-spin text-sky-400" />
                    ) : node.status === 'error' ? (
                      <AlertTriangle className="size-3.5 text-rose-400" />
                    ) : node.status === 'awaiting_approval' ? (
                      <Clock className="size-3.5 text-amber-400" />
                    ) : (
                      <CheckCircle2 className="size-3.5 text-emerald-400" />
                    )}
                  </div>
                  <p className="truncate text-xs font-semibold text-zinc-900 dark:text-white">{node.title}</p>
                  <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">{node.subtitle}</p>
                </button>
              );
            })}
          </div>
        </div>

        {selectedNode && (
          <div className="fixed right-6 bottom-6 z-40 w-[min(380px,90vw)] rounded-2xl border border-zinc-200 bg-white p-4 shadow-2xl dark:border-zinc-800 dark:bg-[#13141a]">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-xs font-semibold text-blue-400">{NODE_META[selectedNode.kind].label}</span>
              <button type="button" onClick={() => setSelectedNodeId(null)} className="rounded-md p-1 text-zinc-400 hover:bg-zinc-800">
                <X className="size-4" />
              </button>
            </div>
            <h4 className="text-sm font-semibold text-zinc-900 dark:text-white">{selectedNode.title}</h4>
            <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded-xl bg-zinc-950 p-2.5 font-mono text-[11.5px] text-zinc-300">
              {selectedNode.detail || selectedNode.subtitle}
            </pre>
            {selectedNode.kind === 'output' && job?.report?.modified_files?.[0] && onOpenFile && (
              <button
                type="button"
                onClick={() => onOpenFile(job.report!.modified_files![0])}
                className="mt-2 text-xs font-medium text-blue-400 hover:underline"
              >
                {tr('Inspect changed file →', 'เปิดดูไฟล์ที่แก้ไข →')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
