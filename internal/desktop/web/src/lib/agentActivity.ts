import { isPreviewStatus, isReadyStatus, type SessionSummary, type TaskJob } from './api';
import type { LangMode } from '../types/workspace';

export type AgentActivity = 'working' | 'idle' | 'awaiting' | 'error';

export const RUNNING_TASK_STATUSES: readonly string[] = [
  'queued',
  'analyzing',
  'planning',
  'patching',
  'verifying',
  'applying',
  'running',
  'in_progress',
];

const ERROR_TASK_STATUSES: readonly string[] = [
  'failed',
  'error',
  'cancelled',
  'canceled',
  'interrupted',
];

export function jobStatusToActivity(status?: string): AgentActivity {
  const normalized = (status || '').trim().toLowerCase();
  if (!normalized) return 'idle';
  if (RUNNING_TASK_STATUSES.includes(normalized)) return 'working';
  if (isReadyStatus(normalized) || isPreviewStatus(normalized)) return 'awaiting';
  if (ERROR_TASK_STATUSES.includes(normalized)) return 'error';
  return 'idle';
}

function parseTimestamp(value?: string): number {
  if (!value) return -1;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? -1 : ms;
}

function getJobOrderKeys(job: TaskJob): [number, number] {
  const updated = parseTimestamp(job.updated_at);
  const created = parseTimestamp(job.created_at);
  return [updated >= 0 ? updated : created, created];
}

export function deriveAgentActivity(
  agentId: string,
  jobs: TaskJob[],
  sessions: SessionSummary[],
  defaultLeadId = 'ceo'
): AgentActivity {
  const targetId = (agentId || '').trim().toLowerCase();
  if (!targetId || jobs.length === 0) return 'idle';

  const fallbackAgent = (defaultLeadId || 'ceo').trim().toLowerCase();
  const sessionAgentById = new Map<string, string>();
  for (const sess of sessions) {
    if (!sess.id) continue;
    // Sessions without an explicit agent count toward the lead/default agent (matching WorkspaceSidebar).
    const owner = (sess.agent || '').trim().toLowerCase() || fallbackAgent;
    sessionAgentById.set(sess.id, owner);
  }

  const agentJobs: TaskJob[] = [];
  for (const job of jobs) {
    const explicit = (job.agent_id || job.report?.agent_id || '').trim().toLowerCase();
    if (explicit) {
      if (explicit === targetId) {
        agentJobs.push(job);
      }
      continue;
    }
    if (!job.session_id) continue;
    if (sessionAgentById.get(job.session_id) === targetId) {
      agentJobs.push(job);
    }
  }

  if (agentJobs.length === 0) return 'idle';

  // An older failure or awaiting task must not hide an active run.
  for (const job of agentJobs) {
    if (jobStatusToActivity(job.status) === 'working') {
      return 'working';
    }
  }

  let latest = agentJobs[0];
  let [latestPrimary, latestCreated] = getJobOrderKeys(latest);

  for (let i = 1; i < agentJobs.length; i += 1) {
    const candidate = agentJobs[i];
    const [candPrimary, candCreated] = getJobOrderKeys(candidate);
    if (
      candPrimary > latestPrimary ||
      (candPrimary === latestPrimary && candCreated > latestCreated)
    ) {
      latest = candidate;
      latestPrimary = candPrimary;
      latestCreated = candCreated;
    }
  }

  return jobStatusToActivity(latest.status);
}

export function formatAgentActivityLabel(activity: AgentActivity, lang: LangMode = 'en'): string {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  switch (activity) {
    case 'working':
      return tr('Working', 'กำลังทำงาน');
    case 'awaiting':
      return tr('Waiting for approval', 'รออนุมัติ');
    case 'error':
      return tr('Error', 'มีข้อผิดพลาด');
    case 'idle':
    default:
      return tr('Idle', 'ว่าง');
  }
}
