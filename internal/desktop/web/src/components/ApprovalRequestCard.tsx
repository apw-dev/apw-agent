import * as React from 'react';
import { AlertTriangle, Check, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { Button, cn } from '../framework/primitives';
import type { AgentProfile, ApprovalDecision, ApprovalsPayload, MCPStatusPayload, ToolApprovalRequest } from '../lib/api';
import { resolveAgentProfileById } from '../lib/agentIdentity';
import type { LangMode } from '../types/workspace';

const FALLBACK_LEAD_AGENT: AgentProfile = {
  id: 'ceo',
  name: 'CEO Orchestrator',
  is_lead: true,
  tier: 'ceo',
};

export function extractMcpAgentIdFromTaskId(taskId?: string): string {
  const trimmed = (taskId || '').trim();
  if (!trimmed.toLowerCase().startsWith('mcp:')) return '';
  return trimmed.slice(4).trim();
}

export function isMcpFileEditApproval(req: ToolApprovalRequest): boolean {
  if (!extractMcpAgentIdFromTaskId(req.task_id)) return false;
  const tool = (req.tool_name || '').trim().toLowerCase();
  return tool === 'mcp write file' || tool === 'mcp patch file';
}

export function sortApprovalsOldestFirst(pending: ToolApprovalRequest[]): ToolApprovalRequest[] {
  if (pending.length <= 1) return pending;
  return pending
    .map((item, idx) => ({ item, idx, ts: Date.parse(item.created_at || '') }))
    .sort((a, b) => {
      const aValid = !Number.isNaN(a.ts);
      const bValid = !Number.isNaN(b.ts);
      if (aValid && bValid && a.ts !== b.ts) return a.ts - b.ts;
      return a.idx - b.idx;
    })
    .map((entry) => entry.item);
}

export function hasPendingApprovalForMcpAgent({
  approvals,
  agentId,
  leadAgentId,
}: {
  approvals?: ApprovalsPayload | null;
  agentId?: string;
  leadAgentId?: string;
}): boolean {
  const pending = approvals?.pending || [];
  const targetId = (agentId || '').trim().toLowerCase();
  if (!targetId || pending.length === 0) return false;
  const normalizedLead = (leadAgentId || '').trim().toLowerCase();
  const isTargetLead = targetId === 'ceo' || (Boolean(normalizedLead) && targetId === normalizedLead);

  return pending.some((req) => {
    const reqAgentId = extractMcpAgentIdFromTaskId(req.task_id).toLowerCase();
    if (!reqAgentId) return false;
    if (reqAgentId === targetId) return true;
    if (isTargetLead && (reqAgentId === 'ceo' || (Boolean(normalizedLead) && reqAgentId === normalizedLead))) {
      return true;
    }
    return false;
  });
}

export function hasPendingApprovalForTask({
  approvals,
  taskId,
}: {
  approvals?: ApprovalsPayload | null;
  taskId?: string;
}): boolean {
  const cleanTaskId = (taskId || '').trim();
  if (!cleanTaskId) return false;
  return (approvals?.pending || []).some((req) => (req.task_id || '').trim() === cleanTaskId);
}

export function resolveApprovalAgentLabel({
  request,
  agents = [],
  leadAgent = FALLBACK_LEAD_AGENT,
  lang,
}: {
  request: ToolApprovalRequest;
  agents?: AgentProfile[];
  leadAgent?: AgentProfile;
  lang: LangMode;
}): string {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const mcpAgentId = extractMcpAgentIdFromTaskId(request.task_id);
  if (mcpAgentId) {
    return resolveAgentProfileById({
      agentId: mcpAgentId,
      agents,
      leadAgent,
    }).displayName;
  }
  if ((request.tool_name || '').trim().toLowerCase() === 'apply') {
    return tr('Workspace Apply', 'นำการแก้ไขเข้าสู่เวิร์กสเปซ');
  }
  return (request.task_id || '').trim() || tr('APW Desktop', 'APW Desktop');
}

export function resolveApprovalTarget(request: ToolApprovalRequest): string {
  const tool = (request.tool_name || '').trim().toLowerCase();
  if (tool === 'mcp write file' || tool === 'mcp patch file') {
    return (request.target_path || request.command || request.description || '').trim();
  }
  return (request.command || request.target_path || request.description || '').trim();
}

export function ApprovalRequestCard({
  lang,
  request,
  agents = [],
  leadAgent = FALLBACK_LEAD_AGENT,
  pendingCount = 1,
  queuePosition = 1,
  onDecide,
  className,
}: {
  lang: LangMode;
  request: ToolApprovalRequest;
  agents?: AgentProfile[];
  leadAgent?: AgentProfile;
  pendingCount?: number;
  queuePosition?: number;
  onDecide: (id: string, decision: ApprovalDecision) => Promise<void> | void;
  className?: string;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const [submitting, setSubmitting] = React.useState<ApprovalDecision | null>(null);
  const [decideError, setDecideError] = React.useState('');

  const agentLabel = resolveApprovalAgentLabel({ request, agents, leadAgent, lang });
  const targetText = resolveApprovalTarget(request);
  const supportsAgentEdits = isMcpFileEditApproval(request);

  const handleDecision = async (decision: ApprovalDecision) => {
    if (submitting) return;
    setSubmitting(decision);
    setDecideError('');
    try {
      await onDecide(request.id, decision);
    } catch (err: any) {
      setDecideError(err?.message || tr('Failed to send decision', 'ส่งคำสั่งอนุมัติไม่สำเร็จ'));
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <div
      role="region"
      aria-label={tr(
        `Approval request from ${agentLabel} for ${request.tool_name}`,
        `คำขออนุมัติจาก ${agentLabel} สำหรับ ${request.tool_name}`
      )}
      data-testid="approval-request-card"
      data-approval-id={request.id}
      className={cn(
        'rounded-xl border border-amber-500/35 bg-amber-50/90 p-3 text-zinc-900 shadow-sm dark:border-amber-500/30 dark:bg-[#1a1610] dark:text-zinc-100',
        className
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
            <ShieldAlert className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <span data-testid="approval-agent-name" className="font-semibold text-zinc-900 dark:text-zinc-100">
              {agentLabel}
            </span>
            <span
              data-testid="approval-tool-name"
              className="rounded-md bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-amber-800 dark:text-amber-300"
            >
              {request.tool_name}
            </span>
            {pendingCount > 1 && (
              <span
                data-testid="approval-queue-position"
                className="rounded-full border border-amber-500/30 bg-white/70 px-2 py-0.5 text-[10.5px] font-medium text-amber-800 dark:bg-black/30 dark:text-amber-300"
              >
                {tr(
                  `${queuePosition} of ${pendingCount} · Oldest first`,
                  `${queuePosition} จาก ${pendingCount} · เก่าสุดก่อน`
                )}
              </span>
            )}
          </div>

          {request.description && request.description !== targetText && (
            <p className="text-[11.5px] text-zinc-600 dark:text-zinc-300">{request.description}</p>
          )}

          {targetText && (
            <pre
              data-testid="approval-target"
              className="max-h-24 overflow-x-auto rounded-lg border border-amber-500/20 bg-white/80 px-2.5 py-1.5 font-mono text-[11px] text-zinc-800 dark:border-white/[0.08] dark:bg-zinc-950/80 dark:text-amber-200"
            >
              {targetText}
            </pre>
          )}
        </div>
      </div>

      {decideError && (
        <p className="mt-1.5 text-[11px] text-rose-600 dark:text-rose-400" role="alert">
          {decideError}
        </p>
      )}

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          size="sm"
          variant="accent"
          data-testid="approval-decide-once"
          disabled={submitting !== null}
          onClick={() => void handleDecision('once')}
        >
          {tr('Allow Once', 'อนุญาตครั้งนี้')}
        </Button>

        {supportsAgentEdits ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            data-testid="approval-decide-agent-edits"
            disabled={submitting !== null}
            title={tr(
              'Allow file writes and patches by this agent for this session (commands still ask)',
              'อนุญาตเฉพาะการเขียน/แก้ไขไฟล์ของเอเจนต์นี้ในเซสชันนี้ (คำสั่งอื่นยังถามเหมือนเดิม)'
            )}
            onClick={() => void handleDecision('agent_edits')}
          >
            {tr('Allow edits for this agent', 'อนุญาตแก้ไฟล์ของเอเจนต์นี้')}
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            data-testid="approval-decide-always"
            disabled={submitting !== null}
            onClick={() => void handleDecision('always')}
          >
            {tr('Always', 'อนุญาตเสมอ')}
          </Button>
        )}

        <Button
          type="button"
          size="sm"
          variant="danger"
          data-testid="approval-decide-deny"
          disabled={submitting !== null}
          onClick={() => void handleDecision('deny')}
        >
          {tr('Deny', 'ปฏิเสธ')}
        </Button>
      </div>
    </div>
  );
}

export function ChatApprovalDock({
  lang,
  approvals,
  mcpStatus,
  agents = [],
  leadAgent = FALLBACK_LEAD_AGENT,
  onDecideApproval,
  onMcpAction,
}: {
  lang: LangMode;
  approvals?: ApprovalsPayload | null;
  mcpStatus?: MCPStatusPayload | null;
  agents?: AgentProfile[];
  leadAgent?: AgentProfile;
  onDecideApproval?: (id: string, decision: ApprovalDecision) => Promise<void>;
  onMcpAction?: (payload: Record<string, unknown>) => Promise<{ ok: boolean; message: string }>;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [toggleBusy, setToggleBusy] = React.useState(false);
  const [toggleError, setToggleError] = React.useState('');

  const orderedPending = React.useMemo(
    () => sortApprovalsOldestFirst(approvals?.pending || []),
    [approvals?.pending]
  );

  const isFullAllowOn = mcpStatus?.require_apw_approval === false;

  React.useEffect(() => {
    if (isFullAllowOn) {
      setConfirmOpen(false);
    }
  }, [isFullAllowOn]);

  const hasControls = Boolean(mcpStatus && onMcpAction);
  if (orderedPending.length === 0 && !hasControls) {
    return null;
  }

  const updateFullAllow = async (requireApproval: boolean) => {
    if (!onMcpAction || toggleBusy) return;
    setToggleBusy(true);
    setToggleError('');
    try {
      const res = await onMcpAction({
        action: 'update_settings',
        require_apw_approval: requireApproval,
      });
      if (!res.ok) {
        setToggleError(res.message || tr('Failed to update setting', 'อัปเดตการตั้งค่าไม่สำเร็จ'));
      } else {
        setConfirmOpen(false);
      }
    } catch (err: any) {
      setToggleError(err?.message || tr('Failed to update setting', 'อัปเดตการตั้งค่าไม่สำเร็จ'));
    } finally {
      setToggleBusy(false);
    }
  };

  return (
    <div data-testid="chat-approval-dock" className="mb-2 space-y-2">
      {orderedPending.length > 0 && onDecideApproval && (
        <div className="space-y-1.5" data-testid="chat-pending-approvals">
          <div className="flex items-center justify-between px-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
            <span data-testid="chat-pending-approval-count">
              {tr(
                `Waiting for your approval (${orderedPending.length})`,
                `รอคุณอนุมัติ (${orderedPending.length} รายการ)`
              )}
            </span>
            {orderedPending.length > 1 && (
              <span className="text-[10.5px] text-zinc-500 dark:text-zinc-400">
                {tr(
                  `Showing oldest first · +${orderedPending.length - 1} more queued`,
                  `แสดงรายการเก่าสุดก่อน · รออีก ${orderedPending.length - 1} รายการ`
                )}
              </span>
            )}
          </div>
          <ApprovalRequestCard
            lang={lang}
            request={orderedPending[0]}
            agents={agents}
            leadAgent={leadAgent}
            pendingCount={orderedPending.length}
            queuePosition={1}
            onDecide={onDecideApproval}
          />
        </div>
      )}

      {hasControls && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            {isFullAllowOn ? (
              <button
                type="button"
                data-testid="full-allow-active-badge"
                disabled={toggleBusy}
                onClick={() => void updateFullAllow(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-800 transition-colors hover:bg-amber-500/25 disabled:opacity-50 dark:text-amber-300"
              >
                <span className="size-1.5 rounded-full bg-amber-500 dark:bg-amber-400" aria-hidden="true" />
                <span>
                  {tr(
                    'Full allow ON (APW approval skipped) · Click to turn off',
                    'Full allow เปิดอยู่ (ข้ามการขอยืนยันใน APW) · คลิกเพื่อปิดทันที'
                  )}
                </span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="full-allow-enable-btn"
                  disabled={toggleBusy}
                  onClick={() => setConfirmOpen((v) => !v)}
                  aria-expanded={confirmOpen}
                  className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[11px] font-medium text-zinc-600 transition-colors hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-900 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:text-zinc-100"
                >
                  <ShieldCheck className="size-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  <span>{tr('Full allow: Off', 'Full allow: ปิด')}</span>
                </button>
              </div>
            )}
          </div>

          {toggleError && (
            <p className="px-1 text-[11px] text-rose-600 dark:text-rose-400" role="alert">
              {toggleError}
            </p>
          )}

          {confirmOpen && !isFullAllowOn && (
            <div
              role="dialog"
              aria-label={tr('Confirm Full allow mode', 'ยืนยันการเปิดโหมด Full allow')}
              data-testid="full-allow-confirm"
              className="rounded-xl border border-amber-500/40 bg-amber-50/95 p-3 text-[11.5px] text-zinc-800 shadow-sm dark:border-amber-500/35 dark:bg-[#191510] dark:text-zinc-200"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                  <span>
                    {tr(
                      'Enable Full allow for MCP actions?',
                      'เปิด Full allow สำหรับคำสั่งผ่าน MCP หรือไม่?'
                    )}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmOpen(false)}
                  aria-label={tr('Close confirmation', 'ปิดหน้าต่างยืนยัน')}
                  className="rounded p-0.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                >
                  <X className="size-3.5" />
                </button>
              </div>

              <ul className="mt-2 list-disc space-y-1 pl-4 text-zinc-700 dark:text-zinc-300">
                <li>
                  {tr(
                    'MCP clients can edit files and execute tasks without asking for approval in APW Desktop.',
                    'MCP client จะสามารถแก้ไขไฟล์และรันงาน (Execute Task) ได้ทันทีโดยไม่ต้องขออนุมัติใน APW Desktop'
                  )}
                </li>
                <li>
                  {mcpStatus?.run_command_enabled ? (
                    <span className="font-semibold text-amber-800 dark:text-amber-300">
                      {tr(
                        'Warning: run_command is enabled, so shell commands will ALSO run without asking in APW.',
                        'คำเตือน: เปิดสิทธิ์ run_command ไว้ ดังนั้นคำสั่ง shell จะถูกรันโดยไม่ถามใน APW ด้วยเช่นกัน'
                      )}
                    </span>
                  ) : (
                    tr(
                      'run_command is currently OFF and stays off unless enabled separately.',
                      'ขณะนี้ run_command ปิดอยู่ และจะยังคงปิดอยู่เว้นแต่คุณจะเปิดใช้งานแยกต่างหาก'
                    )
                  )}
                </li>
              </ul>

              {mcpStatus?.require_auth === false && (
                <p
                  data-testid="full-allow-no-auth-warning"
                  className="mt-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 font-medium text-rose-700 dark:text-rose-300"
                >
                  {tr(
                    'Danger: Auth is OFF. Anyone with the URL can edit files without asking while the online link is open.',
                    'คำเตือนสำคัญ: ปิด Auth อยู่ ใครก็ตามที่มีลิงก์ URL สามารถสั่งแก้ไขไฟล์ได้โดยไม่ถาม ตราบใดที่ลิงก์ออนไลน์เปิดอยู่'
                  )}
                </p>
              )}

              <div className="mt-2.5 flex items-center justify-end gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  data-testid="full-allow-confirm-cancel"
                  disabled={toggleBusy}
                  onClick={() => setConfirmOpen(false)}
                >
                  {tr('Cancel', 'ยกเลิก')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="danger"
                  data-testid="full-allow-confirm-submit"
                  disabled={toggleBusy}
                  onClick={() => void updateFullAllow(false)}
                >
                  <Check className="size-3" aria-hidden="true" />
                  <span>{tr('Enable Full allow', 'ยืนยันเปิด Full allow')}</span>
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
