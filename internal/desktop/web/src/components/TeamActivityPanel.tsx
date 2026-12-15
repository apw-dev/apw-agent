import * as React from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, ChevronRight, Loader2, UserPlus, Users } from 'lucide-react';
import { cn } from '../framework/primitives';
import { RUNNING_TASK_STATUSES } from '../lib/agentActivity';
import type { AgentProfile, TaskEvent } from '../lib/api';
import type { LangMode } from '../types/workspace';
import { AgentAvatar, profileToAvatarConfig } from './AgentAvatar';

export const TEAM_ACTIVITY_STAGES = new Set([
  'agent_hired',
  'agent_consult_start',
  'agent_message',
  'worker_start',
  'worker_done',
  'verifying',
  'verified',
]);

type ActivityBadgeKind = 'hire' | 'consult' | 'worker' | 'verify';
type ActivityRowStatus = 'running' | 'done' | 'failed';

interface DerivedTeamRow {
  key: string;
  agent: AgentProfile;
  isLead: boolean;
  isEphemeral: boolean;
  hiredEvent: boolean;
  badge: ActivityBadgeKind;
  status: ActivityRowStatus;
  message: string;
  firstOrder: number;
}

function clipText(raw: string, maxLen = 110): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 3)}...`;
}

export function TeamActivityPanel({
  lang,
  jobId = '',
  jobStatus = '',
  jobPassed,
  isRunning,
  events,
  agents,
  hiredAgents = [],
  leadAgent,
  onSaveEphemeralAgent,
}: {
  lang: LangMode;
  jobId?: string;
  jobStatus?: string;
  jobPassed?: boolean;
  isRunning?: boolean;
  events: TaskEvent[];
  agents: AgentProfile[];
  hiredAgents?: AgentProfile[];
  leadAgent: AgentProfile;
  onSaveEphemeralAgent?: (ag: AgentProfile) => Promise<void> | void;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);

  const normalizedJobStatus = (jobStatus || '').trim().toLowerCase();
  const effectiveRunning =
    isRunning !== undefined
      ? isRunning
      : Boolean(normalizedJobStatus && RUNNING_TASK_STATUSES.includes(normalizedJobStatus));

  const [expanded, setExpanded] = React.useState(effectiveRunning);
  const [savingIds, setSavingIds] = React.useState<Record<string, boolean>>({});
  const prevStateRef = React.useRef({ jobId, running: effectiveRunning });

  React.useEffect(() => {
    const prev = prevStateRef.current;
    if (prev.jobId !== jobId || prev.running !== effectiveRunning) {
      prevStateRef.current = { jobId, running: effectiveRunning };
      setExpanded(effectiveRunning);
    }
  }, [jobId, effectiveRunning]);

  const { hasTeamEvents, hiredCount, consultedCount, workersCount, rows } = React.useMemo(() => {
    const teamEvents = [...events]
      .filter((ev) => TEAM_ACTIVITY_STAGES.has(ev.stage))
      .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));

    if (teamEvents.length === 0) {
      return {
        hasTeamEvents: false,
        hiredCount: 0,
        consultedCount: 0,
        workersCount: 0,
        rows: [] as DerivedTeamRow[],
      };
    }

    const knownTeam: AgentProfile[] = [leadAgent, ...agents, ...hiredAgents];
    const rowMap = new Map<string, DerivedTeamRow>();
    const hiredIds = new Set<string>();
    let consulted = 0;
    let workerStarts = 0;
    let workerDones = 0;
    let orderSeq = 0;

    const findExistingKeyByName = (nameLower: string): string | undefined => {
      for (const [k, r] of rowMap.entries()) {
        if (r.agent.name.trim().toLowerCase() === nameLower) {
          return k;
        }
      }
      return undefined;
    };

    const resolveTarget = (ev: TaskEvent): { key: string; profile: AgentProfile; isLead: boolean } => {
      const hiredProfile = ev.data?.hired_agent as AgentProfile | undefined;
      const rawId = typeof ev.data?.agent_id === 'string' ? ev.data.agent_id.trim() : '';
      const rawActor = typeof ev.data?.actor === 'string' ? ev.data.actor.trim() : '';
      const candidateId = rawId || (hiredProfile?.id || '').trim();
      const candidateName = rawActor || (hiredProfile?.name || '').trim();

      const matched =
        (candidateId
          ? knownTeam.find((a) => a.id.trim().toLowerCase() === candidateId.toLowerCase())
          : undefined) ||
        (candidateName
          ? knownTeam.find((a) => a.name.trim().toLowerCase() === candidateName.toLowerCase())
          : undefined);

      if (matched) {
        const isLead = matched.id.trim().toLowerCase() === leadAgent.id.trim().toLowerCase();
        return {
          key: matched.id.trim().toLowerCase(),
          profile: matched,
          isLead,
        };
      }

      if (candidateId) {
        const key = candidateId.toLowerCase();
        const existing = rowMap.get(key);
        if (existing) {
          return { key, profile: existing.agent, isLead: existing.isLead };
        }
        return {
          key,
          profile: hiredProfile
            ? {
                ...hiredProfile,
                id: hiredProfile.id || candidateId,
                name: hiredProfile.name || candidateName || candidateId,
                ephemeral: true,
              }
            : {
                id: candidateId,
                name: candidateName || candidateId,
                tier: 'specialist',
                ephemeral: ev.stage === 'agent_hired',
              },
          isLead: false,
        };
      }

      if (candidateName) {
        const nameLower = candidateName.toLowerCase();
        const existingKey = findExistingKeyByName(nameLower);
        if (existingKey) {
          const existing = rowMap.get(existingKey)!;
          return { key: existingKey, profile: existing.agent, isLead: existing.isLead };
        }
        const key = `actor:${nameLower}`;
        return {
          key,
          profile: hiredProfile
            ? {
                ...hiredProfile,
                id: hiredProfile.id || key,
                name: hiredProfile.name || candidateName,
                ephemeral: true,
              }
            : {
                id: key,
                name: candidateName,
                tier: 'specialist',
                ephemeral: ev.stage === 'agent_hired',
              },
          isLead: false,
        };
      }

      return {
        key: leadAgent.id.trim().toLowerCase(),
        profile: leadAgent,
        isLead: true,
      };
    };

    for (const ev of teamEvents) {
      if (ev.stage === 'agent_hired') {
        const h = ev.data?.hired_agent as AgentProfile | undefined;
        const hKey = String(h?.id || ev.data?.agent_id || ev.data?.actor || ev.seq).trim().toLowerCase();
        hiredIds.add(hKey);
      } else if (ev.stage === 'agent_consult_start') {
        consulted += 1;
      } else if (ev.stage === 'worker_start') {
        workerStarts += 1;
      } else if (ev.stage === 'worker_done') {
        workerDones += 1;
      }

      const { key, profile, isLead } = resolveTarget(ev);
      const prev = rowMap.get(key);
      const message = clipText(ev.message || (typeof ev.data?.focus === 'string' ? ev.data.focus : '') || ev.stage);

      let badge: ActivityBadgeKind = prev?.badge || 'consult';
      let status: ActivityRowStatus = prev?.status || 'done';
      let hiredEvent = prev?.hiredEvent || false;

      switch (ev.stage) {
        case 'agent_hired':
          badge = 'hire';
          status = 'done';
          hiredEvent = true;
          break;
        case 'agent_consult_start':
          badge = 'consult';
          status = 'running';
          break;
        case 'worker_start':
          badge = 'worker';
          status = 'running';
          break;
        case 'worker_done': {
          badge = 'worker';
          const workerFailed =
            ev.data?.passed === false || /\[WORKER\s*·\s*failed\]/i.test(ev.message || '');
          status = workerFailed ? 'failed' : 'done';
          break;
        }
        case 'verifying':
          badge = 'verify';
          status = 'running';
          break;
        case 'verified': {
          badge = 'verify';
          const verifyFailed =
            ev.data?.passed === false || jobPassed === false || normalizedJobStatus === 'failed';
          status = verifyFailed ? 'failed' : 'done';
          break;
        }
        case 'agent_message':
          badge = prev?.badge === 'worker' || prev?.badge === 'verify' ? prev.badge : 'consult';
          status = 'done';
          break;
      }

      rowMap.set(key, {
        key,
        agent: ev.stage === 'agent_hired' && ev.data?.hired_agent ? { ...(ev.data.hired_agent as AgentProfile), ephemeral: true } : profile,
        isLead,
        isEphemeral: false,
        hiredEvent,
        badge,
        status,
        message,
        firstOrder: prev ? prev.firstOrder : orderSeq++,
      });
    }

    const settledFail =
      normalizedJobStatus === 'failed' ||
      normalizedJobStatus === 'error' ||
      normalizedJobStatus === 'cancelled' ||
      normalizedJobStatus === 'canceled';

    const permanentIds = new Set(agents.map((a) => a.id.trim().toLowerCase()));
    const hiredIdSet = new Set(hiredAgents.map((a) => a.id.trim().toLowerCase()));

    const finalized = Array.from(rowMap.values()).map((row) => {
      const agIdLower = row.agent.id.trim().toLowerCase();
      const inPermanent = permanentIds.has(agIdLower);
      const isEphemeral =
        !row.isLead &&
        !inPermanent &&
        (Boolean(row.agent.ephemeral) || row.hiredEvent || hiredIdSet.has(agIdLower));
      const finalStatus: ActivityRowStatus =
        !effectiveRunning && row.status === 'running' ? (settledFail ? 'failed' : 'done') : row.status;
      return {
        ...row,
        isEphemeral,
        status: finalStatus,
      };
    });

    finalized.sort((a, b) => {
      const groupA = a.isLead ? 0 : a.isEphemeral ? 2 : 1;
      const groupB = b.isLead ? 0 : b.isEphemeral ? 2 : 1;
      if (groupA !== groupB) return groupA - groupB;
      return a.firstOrder - b.firstOrder;
    });

    return {
      hasTeamEvents: true,
      hiredCount: hiredIds.size,
      consultedCount: consulted,
      workersCount: Math.max(workerStarts, workerDones),
      rows: finalized,
    };
  }, [events, agents, hiredAgents, leadAgent, jobPassed, normalizedJobStatus, effectiveRunning]);

  if (!hasTeamEvents) {
    return null;
  }

  const badgeCls = 'bg-zinc-200/70 text-zinc-700 dark:bg-zinc-800/60 dark:text-zinc-400';
  const badgeMeta: Record<ActivityBadgeKind, { label: string; cls: string }> = {
    hire: {
      label: tr('Auto-hired', 'จ้างชั่วคราว'),
      cls: badgeCls,
    },
    consult: {
      label: tr('Consulted', 'ปรึกษา'),
      cls: badgeCls,
    },
    worker: {
      label: tr('Worker', 'ทำงานย่อย'),
      cls: badgeCls,
    },
    verify: {
      label: tr('Verify', 'ตรวจ'),
      cls: badgeCls,
    },
  };

  const handleSaveEphemeral = async (ag: AgentProfile) => {
    if (!onSaveEphemeralAgent || savingIds[ag.id]) return;
    setSavingIds((prev) => ({ ...prev, [ag.id]: true }));
    try {
      await onSaveEphemeralAgent(ag);
    } finally {
      setSavingIds((prev) => ({ ...prev, [ag.id]: false }));
    }
  };

  return (
    <div data-testid="team-activity-panel">
      <button
        type="button"
        data-testid="team-activity-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-[12px] transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-800/60"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Users className="size-3.5 shrink-0 text-zinc-500 dark:text-zinc-400" />
          <span className="truncate font-medium text-zinc-800 dark:text-zinc-200">
            {tr('Team activity', 'ทีมทำอะไรอยู่')}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
          <span data-testid="team-activity-counts">
            {tr(
              `hired ${hiredCount} · consulted ${consultedCount} · workers ${workersCount}`,
              `จ้าง ${hiredCount} · ปรึกษา ${consultedCount} · ทำงานย่อย ${workersCount}`
            )}
          </span>
          {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </div>
      </button>

      {expanded && (
        <div
          data-testid="team-activity-rows"
          className="mt-1 ml-2 divide-y divide-zinc-200/70 border-l border-zinc-200 pl-3 dark:divide-zinc-800/70 dark:border-zinc-800"
        >
          {rows.map((row) => {
            const b = badgeMeta[row.badge];
            return (
              <div
                key={row.key}
                data-testid="team-activity-row"
                className="flex items-center justify-between gap-2.5 py-1.5 text-[12px]"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <AgentAvatar avatar={profileToAvatarConfig(row.agent)} size="xs" />
                  <span className="shrink-0 font-medium text-zinc-900 dark:text-zinc-100">
                    {row.agent.name}
                  </span>
                  <span
                    data-testid="team-activity-badge"
                    className={cn('shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium', b.cls)}
                  >
                    {b.label}
                  </span>
                  <span
                    data-testid="team-activity-status"
                    data-status={row.status}
                    className="inline-flex shrink-0 items-center"
                  >
                    {row.status === 'running' ? (
                      <Loader2
                        className="size-3.5 animate-spin text-sky-400"
                        aria-label={tr('Running', 'กำลังทำงาน')}
                      />
                    ) : row.status === 'failed' ? (
                      <AlertCircle
                        className="size-3.5 text-rose-400"
                        aria-label={tr('Failed', 'ไม่ผ่าน')}
                      />
                    ) : (
                      <CheckCircle2
                        className="size-3.5 text-emerald-500 dark:text-emerald-400"
                        aria-label={tr('Done', 'เสร็จสิ้น')}
                      />
                    )}
                  </span>
                  <span className="min-w-0 truncate text-zinc-500 dark:text-zinc-400">
                    {row.status === 'running' ? (
                      <span className="apw-shimmer-text">{row.message || tr('Working...', 'กำลังทำงาน...')}</span>
                    ) : (
                      row.message
                    )}
                  </span>
                </div>

                {row.isEphemeral && onSaveEphemeralAgent && (
                  <button
                    type="button"
                    data-testid="team-activity-save-agent"
                    disabled={Boolean(savingIds[row.agent.id])}
                    onClick={() => void handleSaveEphemeral(row.agent)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-600 hover:bg-sky-500/25 disabled:opacity-50 dark:text-sky-300"
                  >
                    <UserPlus className="size-3" />
                    <span>{tr('Save', 'บันทึก')}</span>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
