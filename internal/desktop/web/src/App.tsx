import * as React from 'react';
import { PanelLeft, PanelRight, Search, X } from 'lucide-react';
import { Button, ResizeHandle } from './framework/primitives';
import { resolveAgentProfileById } from './lib/agentIdentity';
import {
  apiFetch,
  clearLeadAgent,
  deleteMcpThread,
  discardTask,
  getAPI,
  isCancelledStatus,
  isReadyStatus,
  newMcpThread,
  postAPI,
  type AgentProfile,
  type AgentsPayload,
  type ApiResult,
  type ApprovalDecision,
  type ApprovalsPayload,
  type FilePayload,
  type MCPStatusPayload,
  type MCPThread,
  type ModelsPayload,
  type ProvidersPayload,
  type SessionSummary,
  type StatusPayload,
  type TaskEvent,
  type TaskJob,
  type TaskReport,
  type TerminalStatePayload,
  type TurnView,
} from './lib/api';

interface SessionDetailView {
  id: string;
  turns?: TurnView[];
}
import {
  ackUpdatedNotice,
  cancelUpdateDownload,
  checkForUpdate,
  downloadUpdate,
  getNativeShellState,
  getUpdateState,
  hasDownloadUpdateSupport,
  inDesktopShell,
  installUpdate,
  openExternalURL,
  openReleasePage,
  openWorkspaceDir,
  setUpdateAutoCheck,
  skipUpdateVersion,
  subscribeNativeEvent,
  subscribeUpdateState,
  type ProjectFolderView,
  type UpdateState,
} from './lib/shell';
import type { HistorySelection, LangMode, RunMode, ThemeMode, WorkspaceSection } from './types/workspace';
import { AgentManagerView } from './components/AgentManagerView';
import { AgentWorkspaceView } from './components/AgentWorkspaceView';
import { McpServerView } from './components/McpServerView';
import { NavRail } from './components/NavRail';
import { NewAgentView, type SaveAgentPayload } from './components/NewAgentView';
import { ReviewPanel, type SelectedFileState } from './components/ReviewPanel';
import {
  SettingsView,
  resolveSettingsSection,
  type SettingsSectionId,
  type SettingsTabId,
} from './components/SettingsView';
import { TrafficDashboardView } from './components/TrafficDashboardView';
import { UpdateBanner, WhatsNewModal } from './components/UpdateBanner';
import { VisualAgentConversationView } from './components/VisualAgentConversationView';
import { WorkflowGraphView } from './components/WorkflowGraphView';
import { WorkspaceSidebar } from './components/WorkspaceSidebar';

const DEFAULT_CEO_AGENT: AgentProfile = {
  id: 'ceo',
  name: 'CEO Orchestrator',
  role: 'Lead Coordinator, Auto-Hirer & Verifier',
  tier: 'ceo',
  is_lead: true,
  can_auto_hire: true,
  avatar: 'dolphin',
  expression: 'pill',
  color: '#5EB2F7',
};

const RUNNING_TASK_STATUSES = new Set([
  'queued',
  'analyzing',
  'planning',
  'patching',
  'verifying',
  'applying',
]);

function sameStringArray(a?: string[], b?: string[]): boolean {
  if (a === b) return true;
  if (!a || !b) return !a?.length && !b?.length;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sameChecklist(
  a?: TaskReport['checklist'],
  b?: TaskReport['checklist']
): boolean {
  if (a === b) return true;
  if (!a || !b) return !a?.length && !b?.length;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].id !== b[i].id || a[i].status !== b[i].status || a[i].title !== b[i].title) {
      return false;
    }
  }
  return true;
}

function mergeTaskReport(prev?: TaskReport, next?: TaskReport): TaskReport | undefined {
  if (!prev) return next;
  if (!next) return prev;
  const diff = next.diff || prev.diff;
  const modified_files = next.modified_files?.length
    ? sameStringArray(prev.modified_files, next.modified_files)
      ? prev.modified_files
      : next.modified_files
    : prev.modified_files;
  const summary = next.summary || prev.summary;
  const reflex_attempts = next.reflex_attempts?.length ? next.reflex_attempts : prev.reflex_attempts;
  const plan = next.plan || prev.plan;
  const checklist = next.checklist?.length
    ? sameChecklist(prev.checklist, next.checklist)
      ? prev.checklist
      : next.checklist
    : prev.checklist;
  const run_commands = next.run_commands?.length ? next.run_commands : prev.run_commands;
  const steps = next.steps?.length ? next.steps : prev.steps;
  const subagents = next.subagents?.length ? next.subagents : prev.subagents;
  const acceptance = next.acceptance?.length ? next.acceptance : prev.acceptance;
  const baseline = next.baseline || prev.baseline;
  const worktree_path = next.worktree_path || prev.worktree_path;
  const agent_id = next.agent_id || prev.agent_id;
  const agent_name = next.agent_name || prev.agent_name;
  return {
    ...prev,
    ...next,
    agent_id,
    agent_name,
    diff,
    modified_files,
    summary,
    reflex_attempts,
    plan,
    checklist,
    run_commands,
    steps,
    subagents,
    acceptance,
    baseline,
    worktree_path,
  };
}

function isNewerTimestamp(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return false;
  return ta > tb;
}

function mergeTaskJob(prev: TaskJob, next: TaskJob): TaskJob {
  if (prev.id !== next.id) return next;
  if (isNewerTimestamp(prev.updated_at, next.updated_at)) {
    return {
      ...next,
      ...prev,
      report: mergeTaskReport(next.report, prev.report),
    };
  }
  return {
    ...prev,
    ...next,
    report: mergeTaskReport(prev.report, next.report),
  };
}

function isJobUnchanged(a: TaskJob | null, b: TaskJob | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (
    a.id !== b.id ||
    a.status !== b.status ||
    a.updated_at !== b.updated_at ||
    a.error !== b.error ||
    a.session_id !== b.session_id ||
    a.agent_id !== b.agent_id ||
    a.instruction !== b.instruction
  ) {
    return false;
  }
  const ar = a.report;
  const br = b.report;
  if (ar === br) return true;
  return (
    (ar?.agent_id || '') === (br?.agent_id || '') &&
    (ar?.agent_name || '') === (br?.agent_name || '') &&
    (ar?.diff || '') === (br?.diff || '') &&
    Boolean(ar?.applied) === Boolean(br?.applied) &&
    Boolean(ar?.passed) === Boolean(br?.passed) &&
    (ar?.summary || '') === (br?.summary || '') &&
    (ar?.worktree_path || '') === (br?.worktree_path || '') &&
    sameStringArray(ar?.modified_files, br?.modified_files) &&
    (ar?.reflex_attempts?.length ?? 0) === (br?.reflex_attempts?.length ?? 0) &&
    sameChecklist(ar?.checklist, br?.checklist) &&
    (ar?.run_commands?.length ?? 0) === (br?.run_commands?.length ?? 0) &&
    (ar?.steps?.length ?? 0) === (br?.steps?.length ?? 0) &&
    (ar?.subagents?.length ?? 0) === (br?.subagents?.length ?? 0) &&
    (ar?.acceptance?.length ?? 0) === (br?.acceptance?.length ?? 0)
  );
}

function mergeJobList(prev: TaskJob[], incoming: TaskJob[]): TaskJob[] {
  const prevById = new Map(prev.map((j) => [j.id, j]));
  const merged = incoming.map((j) => {
    const existing = prevById.get(j.id);
    if (!existing) return j;
    const combined = mergeTaskJob(existing, j);
    return isJobUnchanged(existing, combined) ? existing : combined;
  });
  if (merged.length === prev.length && merged.every((j, i) => j === prev[i])) {
    return prev;
  }
  return merged;
}

function upsertJobInList(prev: TaskJob[], incoming: TaskJob): TaskJob[] {
  const idx = prev.findIndex((item) => item.id === incoming.id);
  if (idx === -1) return [incoming, ...prev];
  const merged = mergeTaskJob(prev[idx], incoming);
  if (isJobUnchanged(prev[idx], merged)) return prev;
  const next = [...prev];
  next[idx] = merged;
  return next;
}

function areEventsUnchanged(prev: TaskEvent[], next: TaskEvent[]): boolean {
  if (prev === next) return true;
  if (prev.length !== next.length) return false;
  if (prev.length === 0) return true;
  const lastPrev = prev[prev.length - 1];
  const lastNext = next[next.length - 1];
  return lastPrev?.seq === lastNext?.seq && lastPrev?.message === lastNext?.message;
}

function extractFilePaths(raw: Array<string | { path?: string }> | undefined): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => (typeof entry === 'string' ? entry : entry?.path || ''))
    .filter((p): p is string => Boolean(p));
}

function getReviewableDiffKey(job: TaskJob | null | undefined): string {
  if (!job) return '';
  const hasDiff =
    Boolean(job.report?.diff?.trim()) ||
    (job.report?.modified_files?.length ?? 0) > 0;
  if (!hasDiff || job.report?.applied || isCancelledStatus(job.status)) return '';
  return `${job.id}:${job.report?.diff?.length || 0}:${job.report?.modified_files?.length || 0}`;
}

function isLeadAgentEntry(
  agentId: string,
  agentsList: AgentProfile[],
  leadId: string
): boolean {
  const rawAgent = (agentId || '').trim();
  const lowerAgent = rawAgent.toLowerCase();
  if (!rawAgent) return true;
  const fallbackLeadId = (leadId || 'ceo').toLowerCase();
  if (lowerAgent === fallbackLeadId || lowerAgent === 'ceo') return true;
  const matched = agentsList.find((a) => a.id.toLowerCase() === lowerAgent);
  return Boolean(matched && (matched.is_lead || matched.tier === 'ceo' || matched.tier === 'lead'));
}

function resolveSessionModeAndAgent(
  session: SessionSummary | null | undefined,
  agentsList: AgentProfile[],
  leadId: string
): { isTeamMode: boolean; agentId: string } {
  const fallbackLeadId = leadId || 'ceo';
  if (!session) {
    return { isTeamMode: true, agentId: fallbackLeadId };
  }
  const rawAgent = (session.agent || '').trim();
  const lowerAgent = rawAgent.toLowerCase();
  const matched = rawAgent
    ? agentsList.find((a) => a.id.toLowerCase() === lowerAgent)
    : undefined;
  const isLeadAgent = isLeadAgentEntry(rawAgent, agentsList, fallbackLeadId);

  if (session.kind === 'group' || isLeadAgent) {
    return { isTeamMode: true, agentId: fallbackLeadId };
  }
  return { isTeamMode: false, agentId: matched?.id || rawAgent };
}

function findAgentMcpThreadId(
  mcpStatus: MCPStatusPayload | null | undefined,
  agentId: string
): string {
  const trimmed = (agentId || '').trim();
  if (!trimmed || !mcpStatus) return '';
  const lower = trimmed.toLowerCase();
  const curMap = mcpStatus.current_threads || {};
  if (curMap[trimmed]) return curMap[trimmed];
  for (const [k, v] of Object.entries(curMap)) {
    if (k.toLowerCase() === lower && v) return v;
  }
  return (mcpStatus.threads || []).find((t) => t.agent_id.toLowerCase() === lower)?.id || '';
}

export default function App() {
  const [lang, setLang] = React.useState<LangMode>(() => {
    try { return (localStorage.getItem('apw_lang') as LangMode) || 'th'; } catch { return 'th'; }
  });
  const [theme, setTheme] = React.useState<ThemeMode>(() => {
    try { return (localStorage.getItem('apw_theme') as ThemeMode) || 'dark'; } catch { return 'dark'; }
  });
  const [uiScale, setUiScale] = React.useState<'sm' | 'md' | 'lg'>(() => {
    try {
      const saved = localStorage.getItem('apw_ui_scale');
      return saved === 'sm' || saved === 'lg' ? saved : 'md';
    } catch {
      return 'md';
    }
  });
  const [section, setSection] = React.useState<WorkspaceSection>('workspace');
  const [sidebarOpen, setSidebarOpen] = React.useState(true);
  const [inspectorOpen, setInspectorOpen] = React.useState<boolean>(() => {
    try {
      return localStorage.getItem('apw_inspector_open') === 'true';
    } catch {
      return false;
    }
  });
  const [sidebarWidth, setSidebarWidth] = React.useState(312);
  const [inspectorWidth, setInspectorWidth] = React.useState(400);
  const [sessionNames, setSessionNames] = React.useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem('apw_session_names');
      return raw ? (JSON.parse(raw) as Record<string, string>) : {};
    } catch {
      return {};
    }
  });

  const [status, setStatus] = React.useState<StatusPayload | null>(null);
  const [models, setModels] = React.useState<ModelsPayload | null>(null);
  const [providers, setProviders] = React.useState<ProvidersPayload | null>(null);
  const [agents, setAgents] = React.useState<AgentProfile[]>([]);
  const [leadAgentId, setLeadAgentId] = React.useState<string>('');
  const [projects, setProjects] = React.useState<ProjectFolderView[]>([]);

  const [sessions, setSessions] = React.useState<SessionSummary[]>([]);
  const [historySelection, setHistorySelection] = React.useState<HistorySelection>(null);
  const activeSessionId = historySelection?.kind === 'session' ? historySelection.id : '';
  const activeMcpThreadId = historySelection?.kind === 'mcp' ? historySelection.id : '';
  const [activeSessionDetail, setActiveSessionDetail] = React.useState<SessionDetailView | null>(null);
  const [activeAgentId, setActiveAgentId] = React.useState<string>('ceo');
  const [isTeamMode, setIsTeamMode] = React.useState(true);
  const [runMode, setRunMode] = React.useState<RunMode>('execute');

  const [activeJob, setActiveJob] = React.useState<TaskJob | null>(null);
  const [allJobs, setAllJobs] = React.useState<TaskJob[]>([]);
  const [events, setEvents] = React.useState<TaskEvent[]>([]);
  const [approvals, setApprovals] = React.useState<ApprovalsPayload | null>(null);
  const [terminalState, setTerminalState] = React.useState<TerminalStatePayload | null>(null);
  const [terminalBusy, setTerminalBusy] = React.useState(false);
  const [repoFiles, setRepoFiles] = React.useState<string[]>([]);
  const [selectedFileState, setSelectedFileState] = React.useState<SelectedFileState>({
    path: '',
    content: '',
    loading: false,
    binary: false,
    truncated: false,
    error: '',
  });
  const [fileOpenSeq, setFileOpenSeq] = React.useState(0);
  const fileLoadSeqRef = React.useRef(0);
  const [mcpStatus, setMcpStatus] = React.useState<MCPStatusPayload | null>(null);
  const [selectedMcpThreads, setSelectedMcpThreads] = React.useState<Record<string, string>>({});
  const [mcpFocusSeq, setMcpFocusSeq] = React.useState(0);
  const [highlightMcpAgentId, setHighlightMcpAgentId] = React.useState('');
  const [updateState, setUpdateState] = React.useState<UpdateState | null>(null);
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = React.useState('');
  const [whatsNewOpen, setWhatsNewOpen] = React.useState(false);
  const [runningConfirmCount, setRunningConfirmCount] = React.useState<number | null>(null);
  const [installingConfirmed, setInstallingConfirmed] = React.useState(false);
  const [updatedToastVersion, setUpdatedToastVersion] = React.useState('');
  const ackedUpdatedVersionRef = React.useRef('');
  const autoStartedTasksRef = React.useRef<Set<string>>(new Set());
  const lastMcpJsonRef = React.useRef<string>('');
  const applyingJobRef = React.useRef<string | null>(null);
  const applyPollTimersRef = React.useRef<{ timeout: number | null; interval: number | null }>({
    timeout: null,
    interval: null,
  });
  const unmountedRef = React.useRef(false);
  const approvalsSeqRef = React.useRef(0);
  const historySelectionRef = React.useRef<HistorySelection>(historySelection);
  const activeSessionIdRef = React.useRef(activeSessionId);
  const activeSessionDetailRef = React.useRef<SessionDetailView | null>(activeSessionDetail);
  const agentsRef = React.useRef<AgentProfile[]>(agents);
  const leadAgentIdRef = React.useRef<string>(leadAgentId);
  const allJobsRef = React.useRef<TaskJob[]>(allJobs);
  const activeJobRef = React.useRef<TaskJob | null>(activeJob);
  const activeJobIdRef = React.useRef<string>(activeJob?.id || '');
  const lastBoundSessionRef = React.useRef('');
  const [applyingJobId, setApplyingJobId] = React.useState<string | null>(null);
  const [discardingJobId, setDiscardingJobId] = React.useState<string | null>(null);
  const [applyError, setApplyError] = React.useState<string>('');
  const [streamFilter, setStreamFilter] = React.useState<'all' | 'chat' | 'mcp'>('all');
  const [highlightedTaskId, setHighlightedTaskId] = React.useState<string>('');
  const highlightTimerRef = React.useRef<number | null>(null);
  const dismissedDiffKeyRef = React.useRef('');
  const dismissedApprovalKeyRef = React.useRef('');

  const currentPendingApprovalKey = React.useMemo(
    () => (approvals?.pending || []).map((a) => a.id).sort().join(','),
    [approvals?.pending]
  );

  const currentDiffKey = React.useMemo(() => getReviewableDiffKey(activeJob), [activeJob]);

  const currentDiffKeyRef = React.useRef(currentDiffKey);
  const currentPendingApprovalKeyRef = React.useRef(currentPendingApprovalKey);

  React.useEffect(() => {
    currentDiffKeyRef.current = currentDiffKey;
  }, [currentDiffKey]);

  React.useEffect(() => {
    currentPendingApprovalKeyRef.current = currentPendingApprovalKey;
  }, [currentPendingApprovalKey]);

  const setInspectorPreference = React.useCallback((next: boolean) => {
    setInspectorOpen(next);
    try {
      localStorage.setItem('apw_inspector_open', next ? 'true' : 'false');
    } catch {}
    if (!next) {
      if (currentDiffKeyRef.current) dismissedDiffKeyRef.current = currentDiffKeyRef.current;
      if (currentPendingApprovalKeyRef.current) {
        dismissedApprovalKeyRef.current = currentPendingApprovalKeyRef.current;
      }
    }
  }, []);

  const toggleInspector = React.useCallback(() => {
    setInspectorOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('apw_inspector_open', next ? 'true' : 'false');
      } catch {}
      if (!next) {
        if (currentDiffKeyRef.current) dismissedDiffKeyRef.current = currentDiffKeyRef.current;
        if (currentPendingApprovalKeyRef.current) {
          dismissedApprovalKeyRef.current = currentPendingApprovalKeyRef.current;
        }
      }
      return next;
    });
  }, []);

  React.useEffect(() => {
    if (!currentPendingApprovalKey) {
      dismissedApprovalKeyRef.current = '';
      return;
    }
    if (currentPendingApprovalKey !== dismissedApprovalKeyRef.current) {
      setInspectorOpen(true);
    }
  }, [currentPendingApprovalKey]);

  const maybeAutoOpenInspectorForDiffKey = React.useCallback((diffKey: string) => {
    if (!diffKey) return;
    let savedPref: string | null = null;
    try {
      savedPref = localStorage.getItem('apw_inspector_open');
    } catch {}
    if (savedPref !== 'false' && diffKey !== dismissedDiffKeyRef.current) {
      setInspectorOpen(true);
    }
  }, []);

  const applyActiveJobUpdate = React.useCallback(
    (computeNext: (prev: TaskJob | null) => TaskJob | null) => {
      const prev = activeJobRef.current;
      const next = computeNext(prev);
      if (next === prev) return;
      activeJobRef.current = next;
      activeJobIdRef.current = next?.id || '';
      setActiveJob(next);
      maybeAutoOpenInspectorForDiffKey(getReviewableDiffKey(next));
    },
    [maybeAutoOpenInspectorForDiffKey]
  );

  React.useEffect(() => {
    maybeAutoOpenInspectorForDiffKey(currentDiffKey);
  }, [currentDiffKey, maybeAutoOpenInspectorForDiffKey]);

  const updateHistorySelection = React.useCallback((next: HistorySelection) => {
    historySelectionRef.current = next;
    activeSessionIdRef.current = next?.kind === 'session' ? next.id : '';
    setHistorySelection(next);
  }, []);

  const applyMcpStatus = React.useCallback((next: MCPStatusPayload | null | undefined) => {
    if (!next || unmountedRef.current) return;
    try {
      const serialized = JSON.stringify(next);
      if (serialized === lastMcpJsonRef.current) return;
      lastMcpJsonRef.current = serialized;
    } catch {
      // ignore serialization failure and still update state
    }
    setMcpStatus(next);
  }, []);

  React.useEffect(() => {
    historySelectionRef.current = historySelection;
    activeSessionIdRef.current = historySelection?.kind === 'session' ? historySelection.id : '';
  }, [historySelection]);

  React.useEffect(() => {
    agentsRef.current = agents;
  }, [agents]);

  React.useEffect(() => {
    leadAgentIdRef.current = leadAgentId;
  }, [leadAgentId]);

  React.useEffect(() => {
    activeSessionDetailRef.current = activeSessionDetail;
  }, [activeSessionDetail]);

  React.useEffect(() => {
    allJobsRef.current = allJobs;
  }, [allJobs]);

  React.useEffect(() => {
    activeJobRef.current = activeJob;
    activeJobIdRef.current = activeJob?.id || '';
  }, [activeJob]);

  const fetchLatestApprovals = React.useCallback(async () => {
    const seq = ++approvalsSeqRef.current;
    const appRes = await getAPI<ApprovalsPayload>('/api/approvals');
    if (!unmountedRef.current && appRes.ok && appRes.data && seq === approvalsSeqRef.current) {
      const incoming = appRes.data;
      setApprovals((prev) => {
        if (
          prev &&
          prev.pending.length === 0 &&
          incoming.pending.length === 0 &&
          sameStringArray(prev.always_allowed, incoming.always_allowed)
        ) {
          return prev;
        }
        return incoming;
      });
      if (incoming.pending.length > 0) {
        const pendingKey = incoming.pending.map((a) => a.id).sort().join(',');
        if (pendingKey !== dismissedApprovalKeyRef.current) {
          setInspectorOpen(true);
        }
      }
      return incoming;
    }
    return null;
  }, []);

  const clearApplyPollTimers = React.useCallback(() => {
    if (applyPollTimersRef.current.timeout !== null) {
      window.clearTimeout(applyPollTimersRef.current.timeout);
      applyPollTimersRef.current.timeout = null;
    }
    if (applyPollTimersRef.current.interval !== null) {
      window.clearInterval(applyPollTimersRef.current.interval);
      applyPollTimersRef.current.interval = null;
    }
  }, []);

  React.useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      clearApplyPollTimers();
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
    };
  }, [clearApplyPollTimers]);

  const [settingsTab, setSettingsTab] = React.useState<SettingsSectionId>('general');
  const sectionRef = React.useRef<WorkspaceSection>(section);
  const prevSectionRef = React.useRef<WorkspaceSection>('workspace');
  const [pendingDeleteMcpThreadId, setPendingDeleteMcpThreadId] = React.useState<string | null>(null);
  const [deletingMcpThread, setDeletingMcpThread] = React.useState(false);
  const [deleteMcpThreadError, setDeleteMcpThreadError] = React.useState('');
  const [editingAgent, setEditingAgent] = React.useState<AgentProfile | null>(null);
  const [agentDraft, setAgentDraft] = React.useState<Partial<AgentProfile> | null>(null);
  const [returnSection, setReturnSection] = React.useState<'workspace' | 'agents'>('workspace');

  // Command Search Modal (/api/search?q=)
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [searchMatches, setSearchMatches] = React.useState<Array<{ file: string; line?: number; text: string }>>([]);

  const pendingDeleteMcpThreadIdRef = React.useRef<string | null>(pendingDeleteMcpThreadId);
  const deletingMcpThreadRef = React.useRef(deletingMcpThread);
  const searchOpenRef = React.useRef(searchOpen);
  const runningConfirmCountRef = React.useRef<number | null>(runningConfirmCount);
  const installingConfirmedRef = React.useRef(installingConfirmed);

  React.useEffect(() => {
    sectionRef.current = section;
    if (section !== 'settings') {
      prevSectionRef.current = section;
    }
  }, [section]);

  React.useEffect(() => {
    pendingDeleteMcpThreadIdRef.current = pendingDeleteMcpThreadId;
    deletingMcpThreadRef.current = deletingMcpThread;
    searchOpenRef.current = searchOpen;
    runningConfirmCountRef.current = runningConfirmCount;
    installingConfirmedRef.current = installingConfirmed;
  }, [pendingDeleteMcpThreadId, deletingMcpThread, searchOpen, runningConfirmCount, installingConfirmed]);

  const openSettings = React.useCallback((tab?: SettingsTabId) => {
    if (sectionRef.current !== 'settings') {
      prevSectionRef.current = sectionRef.current;
    }
    if (tab !== undefined) {
      setSettingsTab(resolveSettingsSection(tab));
    }
    sectionRef.current = 'settings';
    setSection('settings');
    void getAPI<ProvidersPayload>('/api/providers').then((r) => {
      if (!unmountedRef.current && r.ok && r.data) setProviders(r.data);
    });
  }, []);

  const closeSettings = React.useCallback(() => {
    const target = prevSectionRef.current === 'settings' ? 'workspace' : prevSectionRef.current;
    sectionRef.current = target;
    setSection(target);
  }, []);

  const requestDeleteMcpThread = React.useCallback((id: string) => {
    const trimmed = id.trim();
    if (!trimmed) return;
    setDeleteMcpThreadError('');
    setDeletingMcpThread(false);
    setPendingDeleteMcpThreadId(trimmed);
  }, []);

  React.useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    try { localStorage.setItem('apw_theme', theme); } catch {}
  }, [theme]);

  React.useEffect(() => {
    try { localStorage.setItem('apw_lang', lang); } catch {}
  }, [lang]);

  React.useEffect(() => {
    document.documentElement.setAttribute('data-ui-scale', uiScale);
    try { localStorage.setItem('apw_ui_scale', uiScale); } catch {}
  }, [uiScale]);

  const refreshTerminal = React.useCallback(async () => {
    const res = await getAPI<TerminalStatePayload>('/api/terminal');
    if (res.ok && res.data) {
      setTerminalState(res.data);
    }
  }, []);

  const handleStartTerminal = React.useCallback(
    async (req: { command: string; dir?: string; port?: number; source?: string }) => {
      setTerminalBusy(true);
      try {
        await postAPI('/api/terminal/run', { ...req, mode: 'integrated' });
        await refreshTerminal();
      } finally {
        setTerminalBusy(false);
      }
    },
    [refreshTerminal]
  );

  const handleStopTerminal = React.useCallback(
    async (id: string) => {
      setTerminalBusy(true);
      try {
        await postAPI('/api/terminal/stop', { id, clear: false });
        await refreshTerminal();
      } finally {
        setTerminalBusy(false);
      }
    },
    [refreshTerminal]
  );

  const loadAll = React.useCallback(async () => {
    const [st, md, ag, ss, filesRes, termRes, mcpRes, shell] = await Promise.all([
      getAPI<StatusPayload>('/api/status'),
      getAPI<ModelsPayload>('/api/models'),
      getAPI<AgentsPayload>('/api/agents'),
      getAPI<SessionSummary[] | { sessions?: SessionSummary[] }>('/api/sessions'),
      getAPI<{ files?: Array<string | { path?: string }> }>('/api/files'),
      getAPI<TerminalStatePayload>('/api/terminal'),
      getAPI<MCPStatusPayload>('/api/mcp'),
      getNativeShellState(),
      fetchLatestApprovals(),
    ]);
    if (st.ok && st.data) setStatus(st.data);
    if (md.ok && md.data) setModels(md.data);
    let loadedAgents = agentsRef.current;
    let loadedLeadId = leadAgentIdRef.current;
    if (ag.ok && ag.data) {
      loadedAgents = ag.data.agents || [];
      loadedLeadId = ag.data.lead_agent_id || '';
      agentsRef.current = loadedAgents;
      leadAgentIdRef.current = loadedLeadId;
      setAgents(loadedAgents);
      setLeadAgentId(loadedLeadId);
    }
    const effectiveLeadId =
      loadedLeadId ||
      loadedAgents.find((a) => a.is_lead || a.tier === 'ceo' || a.tier === 'lead')?.id ||
      DEFAULT_CEO_AGENT.id;

    let targetSessionId = activeSessionIdRef.current;
    if (ss.ok && ss.data) {
      const list = Array.isArray(ss.data) ? ss.data : (ss.data.sessions || []);
      setSessions(list);
      if (!historySelectionRef.current && list.length > 0) {
        targetSessionId = list[0].id;
        updateHistorySelection({ kind: 'session', id: targetSessionId });
        const nextMode = resolveSessionModeAndAgent(list[0], loadedAgents, effectiveLeadId);
        setIsTeamMode(nextMode.isTeamMode);
        setActiveAgentId(nextMode.agentId);
      }
    }
    if (filesRes.ok && filesRes.data?.files) {
      setRepoFiles(extractFilePaths(filesRes.data.files));
    }
    if (termRes.ok && termRes.data) setTerminalState(termRes.data);
    if (mcpRes.ok && mcpRes.data) applyMcpStatus(mcpRes.data);
    if (shell?.projects) setProjects(shell.projects);

    // Load latest task list so switching sessions always binds the matching job/diff/events
    const jobsRes = await getAPI<{ tasks?: TaskJob[] } | TaskJob[]>('/v1/tasks');
    if (jobsRes.ok && jobsRes.data) {
      const list = Array.isArray(jobsRes.data) ? jobsRes.data : (jobsRes.data.tasks || []);
      setAllJobs((prev) => mergeJobList(prev, list));
      if (list.length > 0) {
        const resolvedSessionId = activeSessionIdRef.current || targetSessionId;
        applyActiveJobUpdate((prev) => {
          if (prev) {
            const found = list.find((j) => j.id === prev.id);
            if (!found) return prev;
            const merged = mergeTaskJob(prev, found);
            return isJobUnchanged(prev, merged) ? prev : merged;
          }
          if (resolvedSessionId) {
            const detail = activeSessionDetailRef.current;
            const turnTaskIds = new Set(
              ((detail?.id === resolvedSessionId ? detail.turns : undefined) || [])
                .map((t) => t.task_id)
                .filter(Boolean) as string[]
            );
            return (
              list.find((j) => j.session_id === resolvedSessionId) ||
              list.find((j) => turnTaskIds.has(j.id)) ||
              null
            );
          }
          if (historySelectionRef.current?.kind === 'mcp') {
            return prev;
          }
          return list[0];
        });
      }
    }
  }, [applyActiveJobUpdate, fetchLatestApprovals, updateHistorySelection]);

  React.useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // The page is not reloaded when the user switches project folder, so everything that
  // belongs to the old project (selected chat, session list, jobs, events) must be dropped
  // and loaded again from the new one.
  const workspaceRef = React.useRef('');
  const handleWorkspaceChanged = React.useCallback(
    (nextWorkspace: string | undefined | null) => {
      const next = (nextWorkspace || '').trim();
      if (!next) return;
      const prev = workspaceRef.current;
      workspaceRef.current = next;
      const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
      if (!prev || norm(prev) === norm(next)) {
        return;
      }
      updateHistorySelection(null);
      activeSessionDetailRef.current = null;
      setActiveSessionDetail(null);
      applyActiveJobUpdate(() => null);
      allJobsRef.current = [];
      setAllJobs([]);
      setEvents([]);
      setSessions([]);
      setRepoFiles([]);
      void loadAll();
    },
    [applyActiveJobUpdate, loadAll, updateHistorySelection]
  );

  React.useEffect(() => {
    handleWorkspaceChanged(status?.workspace);
  }, [status?.workspace, handleWorkspaceChanged]);

  React.useEffect(() => {
    const unsub = subscribeNativeEvent<string>('apw:workspace', (dir) => {
      handleWorkspaceChanged(dir);
    });
    return () => {
      unsub?.();
    };
  }, [handleWorkspaceChanged]);

  const daemonRunning = Boolean(status?.daemon_running);

  // Poll /api/status cheaply so the NavRail connection indicator turns green once apwd is ready.
  React.useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    const intervalMs = daemonRunning ? 30_000 : 5_000;
    const pollStatus = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const res = await getAPI<StatusPayload>('/api/status');
        if (cancelled || unmountedRef.current || !res.ok || !res.data) return;
        const next = res.data;
        setStatus((prev) => {
          if (prev) {
            try {
              if (JSON.stringify(prev) === JSON.stringify(next)) {
                return prev;
              }
            } catch {
              // ignore serialization comparison failure and update state
            }
          }
          return next;
        });
      } finally {
        inFlight = false;
      }
    };
    const timer = window.setInterval(() => {
      void pollStatus();
    }, intervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [daemonRunning]);

  // Poll active job + events + approvals when task is active
  React.useEffect(() => {
    if (!activeJob?.id) {
      setEvents((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    let cancelled = false;
    const jobId = activeJob.id;
    const poll = async () => {
      const [jRes, evRes] = await Promise.all([
        getAPI<TaskJob>(`/v1/tasks/${jobId}`),
        getAPI<{ events?: TaskEvent[] } | TaskEvent[]>(`/v1/tasks/${jobId}/events`),
        fetchLatestApprovals(),
      ]);
      if (cancelled) return;
      if (jRes.ok && jRes.data) {
        const incoming = jRes.data;
        applyActiveJobUpdate((prev) => {
          if (prev && prev.id !== jobId) return prev;
          const merged = prev ? mergeTaskJob(prev, incoming) : incoming;
          return isJobUnchanged(prev, merged) ? prev : merged;
        });
        setAllJobs((prev) => upsertJobInList(prev, incoming));
      }
      if (evRes.ok && evRes.data) {
        const nextEvents = Array.isArray(evRes.data) ? evRes.data : (evRes.data.events || []);
        setEvents((prev) => (areEventsUnchanged(prev, nextEvents) ? prev : nextEvents));
      }
    };
    void poll();
    const isRunning = RUNNING_TASK_STATUSES.has(activeJob.status);
    if (!isRunning) {
      // Refresh session list + turns once task settles so turn_count, t.success, and t.summary stay in sync
      void getAPI<SessionSummary[] | { sessions?: SessionSummary[] }>('/api/sessions').then((ss) => {
        if (!cancelled && ss.ok && ss.data) {
          setSessions(Array.isArray(ss.data) ? ss.data : (ss.data.sessions || []));
        }
      });
      return () => {
        cancelled = true;
      };
    }
    const timer = window.setInterval(() => void poll(), 900);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeJob?.id, activeJob?.status, fetchLatestApprovals]);

  React.useEffect(() => {
    if (!activeSessionId) {
      lastBoundSessionRef.current = '';
      activeSessionDetailRef.current = null;
      setActiveSessionDetail(null);
      return;
    }
    const sessionChanged = lastBoundSessionRef.current !== activeSessionId;
    let cancelled = false;
    void (async () => {
      const res = await getAPI<SessionDetailView>(`/api/sessions/${encodeURIComponent(activeSessionId)}`);
      if (cancelled || !res.ok || !res.data) return;
      lastBoundSessionRef.current = activeSessionId;
      activeSessionDetailRef.current = res.data;
      setActiveSessionDetail(res.data);
      if (!sessionChanged) return;

      const turns = res.data.turns || [];
      const turnTaskIds = new Set(turns.map((t) => t.task_id).filter(Boolean) as string[]);
      const jobsSnapshot = allJobsRef.current;
      const matched =
        jobsSnapshot.find((j) => j.session_id === activeSessionId) ||
        jobsSnapshot.find((j) => turnTaskIds.has(j.id)) ||
        null;
      applyActiveJobUpdate((prev) => {
        if (prev && (prev.session_id === activeSessionId || turnTaskIds.has(prev.id))) {
          return prev;
        }
        return matched;
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [activeSessionId, activeJob?.id, activeJob?.status, applyActiveJobUpdate]);

  React.useEffect(() => {
    const hasRunning = Boolean(terminalState?.sessions?.some((s) => s.status === 'running'));
    if (!hasRunning) return;
    const timer = window.setInterval(() => {
      void refreshTerminal();
    }, 1800);
    return () => window.clearInterval(timer);
  }, [terminalState?.sessions, refreshTerminal]);

  const anyJobRunning = React.useMemo(
    () => allJobs.some((j) => RUNNING_TASK_STATUSES.has(j.status)),
    [allJobs]
  );

  // Poll parallel worktree tasks list whenever any background worktree job is running
  React.useEffect(() => {
    if (!anyJobRunning) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      void getAPI<{ tasks?: TaskJob[] } | TaskJob[]>('/v1/tasks').then((res) => {
        if (cancelled || !res.ok || !res.data) return;
        const list = Array.isArray(res.data) ? res.data : (res.data.tasks || []);
        setAllJobs((prev) => mergeJobList(prev, list));
      });
      if (!mcpStatus?.running) {
        void fetchLatestApprovals();
      }
    }, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [anyJobRunning, mcpStatus?.running, fetchLatestApprovals]);

  React.useEffect(() => {
    const unsub = subscribeNativeEvent<MCPStatusPayload>('apw:mcp', (payload) => {
      applyMcpStatus(payload);
      if (payload?.running) {
        void fetchLatestApprovals();
      }
    });
    return () => {
      unsub?.();
    };
  }, [applyMcpStatus, fetchLatestApprovals]);

  React.useEffect(() => {
    let cancelled = false;
    void getUpdateState().then((st) => {
      if (!cancelled && !unmountedRef.current && st) {
        setUpdateState(st);
      }
    });
    const unsub = subscribeUpdateState((next) => {
      if (!cancelled && !unmountedRef.current) {
        setUpdateState(next);
      }
    });
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, []);

  React.useEffect(() => {
    if (whatsNewOpen && !updateState?.latest) {
      setWhatsNewOpen(false);
    }
  }, [whatsNewOpen, updateState?.latest]);

  const handleCheckForUpdate = React.useCallback(async () => {
    const next = await checkForUpdate();
    if (!unmountedRef.current && next) {
      setUpdateState(next);
    }
  }, []);

  const handleSetUpdateAutoCheck = React.useCallback(async (on: boolean) => {
    await setUpdateAutoCheck(on);
    const next = await getUpdateState();
    if (!unmountedRef.current && next) {
      setUpdateState(next);
    }
  }, []);

  const handleSkipUpdateVersion = React.useCallback(async (ver: string) => {
    await skipUpdateVersion(ver);
    const next = await getUpdateState();
    if (!unmountedRef.current && next) {
      setUpdateState(next);
    }
  }, []);

  const handleOpenReleasePage = React.useCallback(async () => {
    await openReleasePage();
  }, []);

  const handleDownloadUpdate = React.useCallback(async () => {
    if (hasDownloadUpdateSupport()) {
      const next = await downloadUpdate();
      if (!unmountedRef.current && next) {
        setUpdateState(next);
      }
      return;
    }
    await openReleasePage();
  }, []);

  const handleCancelUpdateDownload = React.useCallback(async () => {
    await cancelUpdateDownload();
    const next = await getUpdateState();
    if (!unmountedRef.current && next) {
      setUpdateState(next);
    }
  }, []);

  const handleInstallUpdate = React.useCallback(async (confirmRunning = false) => {
    if (confirmRunning) {
      setInstallingConfirmed(true);
    }
    try {
      const res = await installUpdate(confirmRunning);
      if (unmountedRef.current) return;
      if (res.state) {
        setUpdateState(res.state);
      }
      if (!res.ok && res.runningCount && res.runningCount > 0 && !confirmRunning) {
        setRunningConfirmCount(res.runningCount);
        return;
      }
      if (res.ok) {
        setRunningConfirmCount(null);
        return;
      }
      if (confirmRunning) {
        setRunningConfirmCount(null);
      }
      const refreshed = await getUpdateState();
      if (!unmountedRef.current && refreshed) {
        setUpdateState(refreshed);
      } else if (res.error) {
        setUpdateState((prev) =>
          prev ? { ...prev, phase: 'failed', error: res.error, error_code: undefined } : prev
        );
      }
    } finally {
      if (!unmountedRef.current && confirmRunning) {
        setInstallingConfirmed(false);
      }
    }
  }, []);

  React.useEffect(() => {
    const raw = (updateState?.just_updated_to || '').trim();
    if (!raw || ackedUpdatedVersionRef.current === raw) {
      return;
    }
    ackedUpdatedVersionRef.current = raw;
    const normalized = /^v/i.test(raw) ? raw : `v${raw}`;
    setUpdatedToastVersion(normalized);
    void ackUpdatedNotice();
  }, [updateState?.just_updated_to]);

  React.useEffect(() => {
    if (!updatedToastVersion) {
      return;
    }
    const timer = window.setTimeout(() => {
      setUpdatedToastVersion('');
    }, 8000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [updatedToastVersion]);

  React.useEffect(() => {
    if (!mcpStatus?.running) return;
    let cancelled = false;
    let controller: AbortController | null = null;
    let reconnectTimer: number | null = null;
    let sseStreaming = false;
    // Wails AssetServer buffers responses without http.Flusher, so /api/mcp/stream returns 500 there.
    let sseUnsupported = inDesktopShell();

    const connectSSE = async () => {
      if (cancelled || sseUnsupported) return;
      controller = new AbortController();
      try {
        const res = await apiFetch('/api/mcp/stream', {
          headers: { Accept: 'text/event-stream' },
          signal: controller.signal,
        });
        if (res.status === 500 || res.status === 501) {
          sseUnsupported = true;
          return;
        }
        if (!res.ok || !res.body) {
          throw new Error(`SSE HTTP ${res.status}`);
        }
        sseStreaming = true;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';
          for (const frame of frames) {
            const dataLines = frame
              .split('\n')
              .filter((line) => line.startsWith('data:'))
              .map((line) => line.slice(5).trim());
            if (!dataLines.length) continue;
            const rawFrame = dataLines.join('\n');
            if (rawFrame === lastMcpJsonRef.current) continue;
            try {
              const parsed = JSON.parse(rawFrame) as MCPStatusPayload;
              if (!cancelled && parsed) {
                applyMcpStatus(parsed);
                if (parsed.running) {
                  void fetchLatestApprovals();
                }
              }
            } catch {
              // ignore malformed keepalive/partial frame
            }
          }
        }
      } catch {
        // stream closed or test env without ReadableStream — fall back silently
      } finally {
        sseStreaming = false;
      }
      if (!cancelled && !sseUnsupported) {
        reconnectTimer = window.setTimeout(() => void connectSSE(), 2000);
      }
    };

    void connectSSE();

    // Lightweight approvals & MCP fallback sync (handles Wails desktop shell and SSE gaps)
    const pollSync = async () => {
      if (cancelled) return;
      if (sseStreaming) {
        await fetchLatestApprovals();
        return;
      }
      const [, mcpRes] = await Promise.all([
        fetchLatestApprovals(),
        getAPI<MCPStatusPayload>('/api/mcp'),
      ]);
      if (!cancelled && mcpRes.ok && mcpRes.data) {
        applyMcpStatus(mcpRes.data);
      }
    };
    const timer = window.setInterval(() => void pollSync(), 2000);

    return () => {
      cancelled = true;
      controller?.abort();
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      window.clearInterval(timer);
    };
  }, [mcpStatus?.running, fetchLatestApprovals, applyMcpStatus]);

  React.useEffect(() => {
    if (!activeJob?.id || !status?.trusted) return;
    if (!isReadyStatus(activeJob.status) && activeJob.status !== 'succeeded') return;
    const cmds = activeJob.report?.run_commands || [];
    const autoCmd = cmds.find((c) => c.auto_start);
    if (!autoCmd || autoStartedTasksRef.current.has(activeJob.id)) return;
    autoStartedTasksRef.current.add(activeJob.id);
    void handleStartTerminal({
      command: autoCmd.command,
      dir: autoCmd.dir,
      port: autoCmd.port,
      source: 'run_command',
    });
  }, [activeJob?.id, activeJob?.status, activeJob?.report?.run_commands, status?.trusted, handleStartTerminal]);

  // Global keyboard shortcuts & Wails WebView guards (contracts verified by ui_test.go)
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F5' || e.key === 'F12') {
        e.preventDefault();
        return;
      }
      if (e.key === 'Escape') {
        if (runningConfirmCountRef.current !== null) {
          if (!installingConfirmedRef.current) {
            e.preventDefault();
            setRunningConfirmCount(null);
          }
          return;
        }
        if (pendingDeleteMcpThreadIdRef.current) {
          if (!deletingMcpThreadRef.current) {
            e.preventDefault();
            setPendingDeleteMcpThreadId(null);
            setDeleteMcpThreadError('');
          }
          return;
        }
        if (searchOpenRef.current) {
          e.preventDefault();
          setSearchOpen(false);
          return;
        }
      }
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.code === 'KeyO') {
        e.preventDefault();
        void (async () => { await loadAll(); })();
      } else if (e.code === 'KeyR') {
        e.preventDefault();
        void loadAll();
      } else if (e.key === ',') {
        e.preventDefault();
        if (sectionRef.current === 'settings') {
          closeSettings();
        } else {
          openSettings();
        }
      } else if (e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if (e.key.toLowerCase() === 'i') {
        e.preventDefault();
        toggleInspector();
      } else if (e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    const preventDrag = (e: DragEvent) => { e.preventDefault(); };
    window.addEventListener('dragover', preventDrag);
    window.addEventListener('drop', preventDrag);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('dragover', preventDrag);
      window.removeEventListener('drop', preventDrag);
    };
  }, [closeSettings, loadAll, openSettings, toggleInspector]);

  // Compute effective Lead CEO Agent and Ephemeral Auto-Hired Agents from live report/events
  const leadAgent = React.useMemo<AgentProfile>(() => {
    if (leadAgentId) {
      const m = agents.find((a) => a.id === leadAgentId);
      if (m) return m;
    }
    const foundLead = agents.find((a) => a.is_lead || a.tier === 'ceo' || a.tier === 'lead');
    return foundLead || DEFAULT_CEO_AGENT;
  }, [agents, leadAgentId]);

  const hiredAgents = React.useMemo<AgentProfile[]>(() => {
    const map = new Map<string, AgentProfile>();
    for (const h of (activeJob?.report as { hired_agents?: AgentProfile[] } | undefined)?.hired_agents || []) {
      map.set(h.id, { ...h, ephemeral: !agents.some((a) => a.id === h.id) });
    }
    for (const ev of events) {
      const h = ev.data?.hired_agent as AgentProfile | undefined;
      if (ev.stage === 'agent_hired' && h?.id) {
        map.set(h.id, { ...h, ephemeral: !agents.some((a) => a.id === h.id) });
      }
    }
    return Array.from(map.values()).filter((h) => h.ephemeral);
  }, [activeJob, events, agents]);

  const activeAgent = React.useMemo<AgentProfile>(() => {
    const trimmed = activeAgentId.trim();
    const lower = trimmed.toLowerCase();
    const teamPool = [...agents, ...hiredAgents];
    const fromTeam = lower ? teamPool.find((a) => a.id.toLowerCase() === lower) : undefined;
    if (fromTeam) {
      return {
        ...fromTeam,
        name: fromTeam.name || (isLeadAgentEntry(fromTeam.id, agents, leadAgent.id) ? leadAgent.name : fromTeam.id),
      };
    }
    if (!lower || lower === leadAgent.id.toLowerCase() || lower === 'ceo') {
      return leadAgent;
    }
    const mcpProfiles: AgentProfile[] = (mcpStatus?.agents || []).map((a) => ({
      id: a.id,
      name: a.name || a.id,
      role: a.role,
      tier: a.tier,
      color: a.color,
      avatar: a.avatar,
    }));
    const fromThread = (mcpStatus?.threads || []).find((t) => t.agent_id.toLowerCase() === lower);
    const resolved = resolveAgentProfileById({
      agentId: trimmed,
      explicitName: fromThread?.agent_name,
      agents: mcpProfiles,
      leadAgent,
    });
    return {
      ...resolved.profile,
      id: resolved.profile.id || trimmed,
      name: resolved.displayName || trimmed,
    };
  }, [agents, hiredAgents, activeAgentId, leadAgent, mcpStatus?.agents, mcpStatus?.threads]);

  const selectedMcpThreadId = React.useMemo(() => {
    if (historySelection?.kind !== 'mcp') return '';
    if (historySelection.id) return historySelection.id;
    const direct = selectedMcpThreads[activeAgent.id];
    if (direct) return direct;
    const lower = activeAgent.id.toLowerCase();
    for (const [k, v] of Object.entries(selectedMcpThreads)) {
      if (k.toLowerCase() === lower && v) return v;
    }
    return '';
  }, [historySelection, selectedMcpThreads, activeAgent.id]);

  const activeSession = React.useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || null,
    [sessions, activeSessionId]
  );

  const handleCloseFile = React.useCallback(() => {
    fileLoadSeqRef.current += 1;
    setSelectedFileState({
      path: '',
      content: '',
      loading: false,
      binary: false,
      truncated: false,
      error: '',
    });
  }, []);

  const handleOpenFile = React.useCallback(async (path: string) => {
    const seq = ++fileLoadSeqRef.current;
    setInspectorPreference(true);
    setFileOpenSeq((n) => n + 1);
    setSelectedFileState({
      path,
      content: '',
      loading: true,
      binary: false,
      truncated: false,
      error: '',
    });
    const res = await getAPI<FilePayload>(`/api/file?path=${encodeURIComponent(path)}`);
    if (unmountedRef.current || seq !== fileLoadSeqRef.current) {
      return;
    }
    if (!res.ok || !res.data) {
      setSelectedFileState({
        path,
        content: '',
        loading: false,
        binary: false,
        truncated: false,
        error: res.message || res.error || `HTTP ${res.status}`,
      });
      return;
    }
    setSelectedFileState({
      path: res.data.path || path,
      content: res.data.binary ? '' : res.data.content || '',
      source: res.data.source,
      loading: false,
      binary: Boolean(res.data.binary),
      truncated: Boolean(res.data.truncated),
      error: '',
    });
  }, [setInspectorPreference]);

  const handleRunSearch = async (q: string) => {
    setSearchQuery(q);
    if (!q.trim()) { setSearchMatches([]); return; }
    const res = await getAPI<{
      files?: string[];
      symbols?: Array<{ name?: string; kind?: string; file?: string; start_line?: number }>;
      matches?: Array<{ file: string; line?: number; text: string }>;
    }>(`/api/search?q=${encodeURIComponent(q.trim())}`);
    if (res.ok && res.data) {
      if (Array.isArray(res.data.matches)) {
        setSearchMatches(res.data.matches);
        return;
      }
      const next: Array<{ file: string; line?: number; text: string }> = [];
      for (const f of res.data.files || []) {
        next.push({ file: f, text: 'file' });
      }
      for (const sym of res.data.symbols || []) {
        if (sym.file) {
          next.push({
            file: sym.file,
            line: sym.start_line,
            text: `${sym.kind || 'symbol'} ${sym.name || ''}`.trim(),
          });
        }
      }
      setSearchMatches(next);
    }
  };

  const handleNewChat = async (agentId?: string, chatName?: string) => {
    setApplyError('');
    setSection('workspace');
    const trimmedId = (agentId || '').trim();
    const trimmedName = (chatName || '').trim();
    const wasViewingMcp = historySelectionRef.current?.kind === 'mcp';

    let nextTeamMode: boolean;
    let nextAgentId: string;

    if (trimmedId) {
      const matched = agents.find((a) => a.id.toLowerCase() === trimmedId.toLowerCase());
      const isLeadTarget = isLeadAgentEntry(trimmedId, agents, leadAgent.id);
      nextTeamMode = isLeadTarget;
      nextAgentId = isLeadTarget ? leadAgent.id : matched?.id || trimmedId;
    } else {
      nextTeamMode = wasViewingMcp ? true : isTeamMode;
      nextAgentId = nextTeamMode ? leadAgent.id : activeAgentId || leadAgent.id;
    }

    const res = await postAPI<{ id: string }>('/api/sessions', {
      kind: nextTeamMode ? 'group' : 'direct',
      agent: nextAgentId,
      reuse_empty: !trimmedName,
      ...(trimmedName ? { title: trimmedName } : {}),
    });
    if (res.ok && res.data?.id) {
      const newSessionId = res.data.id;
      if (trimmedName) {
        setSessionNames((prev) => {
          const next = { ...prev, [newSessionId]: trimmedName };
          try {
            localStorage.setItem('apw_session_names', JSON.stringify(next));
          } catch {}
          return next;
        });
      }
      setIsTeamMode(nextTeamMode);
      setActiveAgentId(nextAgentId);
      setSelectedMcpThreads({});
      setStreamFilter('all');
      if (newSessionId !== activeSessionIdRef.current) {
        activeSessionDetailRef.current = null;
        setActiveSessionDetail(null);
        lastBoundSessionRef.current = '';
      }
      updateHistorySelection({ kind: 'session', id: newSessionId });
      applyActiveJobUpdate(() => null);
      setEvents([]);
      const optimisticSession: SessionSummary = {
        id: newSessionId,
        ...(trimmedName ? { title: trimmedName } : {}),
        updated_at: new Date().toISOString(),
        turn_count: 0,
        last_instruction: '',
        kind: nextTeamMode ? 'group' : 'direct',
        agent: nextTeamMode ? '' : nextAgentId,
      };
      setSessions((prev) => (prev.some((s) => s.id === newSessionId) ? prev : [optimisticSession, ...prev]));
      await loadAll();
      setSessions((prev) => {
        const idx = prev.findIndex((s) => s.id === newSessionId);
        if (idx === -1) return [optimisticSession, ...prev];
        const existing = prev[idx];
        if (!existing.kind && !existing.agent) {
          const next = [...prev];
          next[idx] = {
            ...existing,
            ...(trimmedName ? { title: trimmedName } : {}),
            kind: optimisticSession.kind,
            agent: optimisticSession.agent,
          };
          return next;
        }
        return prev;
      });
    }
  };

  const handleSelectMcpThread = React.useCallback(
    (thread: MCPThread) => {
      const agentId = thread.agent_id || leadAgent.id;
      setActiveAgentId(agentId);
      setIsTeamMode(false);
      setSelectedMcpThreads(thread.id ? { [agentId]: thread.id } : {});
      updateHistorySelection({ kind: 'mcp', id: thread.id });
      setStreamFilter('mcp');
      setMcpFocusSeq((n) => n + 1);
      setSection('workspace');
    },
    [leadAgent.id, updateHistorySelection]
  );

  const handleConfirmDeleteMcpThread = async () => {
    const id = pendingDeleteMcpThreadId;
    if (!id || deletingMcpThread) return;
    setDeletingMcpThread(true);
    setDeleteMcpThreadError('');
    try {
      const res = await deleteMcpThread(id);
      if (unmountedRef.current) return;
      if (!res.ok) {
        setDeleteMcpThreadError(
          res.message ||
            res.error ||
            (lang === 'th' ? 'ลบแชทไม่สำเร็จ' : `Failed to delete chat (${res.status})`)
        );
        return;
      }
      lastMcpJsonRef.current = '';
      setMcpStatus((prev) => {
        if (!prev) return prev;
        const nextThreads = (prev.threads || []).filter((t) => t.id !== id);
        const nextCalls = (prev.recent_calls || []).filter((c) => c.thread_id !== id);
        const nextCurrent: Record<string, string> = {};
        for (const [k, v] of Object.entries(prev.current_threads || {})) {
          if (v !== id) nextCurrent[k] = v;
        }
        return {
          ...prev,
          threads: nextThreads,
          recent_calls: nextCalls,
          current_threads: nextCurrent,
        };
      });
      setSelectedMcpThreads((prev) => {
        let changed = false;
        const next: Record<string, string> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (v === id) {
            changed = true;
          } else {
            next[k] = v;
          }
        }
        return changed ? next : prev;
      });
      if (historySelectionRef.current?.kind === 'mcp' && historySelectionRef.current.id === id) {
        updateHistorySelection(null);
        activeSessionDetailRef.current = null;
        setActiveSessionDetail(null);
        lastBoundSessionRef.current = '';
        applyActiveJobUpdate(() => null);
        setEvents([]);
        setStreamFilter('all');
        setIsTeamMode(true);
        setActiveAgentId(leadAgent.id);
      }
      setPendingDeleteMcpThreadId(null);
      const refreshed = await getAPI<MCPStatusPayload>('/api/mcp');
      if (!unmountedRef.current && refreshed.ok && refreshed.data && 'running' in refreshed.data) {
        applyMcpStatus(refreshed.data);
      }
    } finally {
      if (!unmountedRef.current) {
        setDeletingMcpThread(false);
      }
    }
  };

  const handleSendMessage = async (text: string) => {
    // Steer running job live if active
    if (activeJob && ['queued', 'analyzing', 'planning', 'patching', 'verifying'].includes(activeJob.status)) {
      await postAPI(`/v1/tasks/${activeJob.id}/steer`, { instruction: text });
      return;
    }
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }
    setHighlightedTaskId('');

    const explicitAgentId =
      !isTeamMode && activeAgent?.id && !isLeadAgentEntry(activeAgent.id, agents, leadAgent.id)
        ? activeAgent.id
        : '';

    let sessId = activeSessionId;
    if (!sessId) {
      const created = await postAPI<{ id: string }>('/api/sessions', {
        kind: isTeamMode ? 'group' : 'direct',
        agent: activeAgent.id,
      });
      if (created.ok && created.data?.id) {
        sessId = created.data.id;
        setSelectedMcpThreads({});
        activeSessionDetailRef.current = null;
        setActiveSessionDetail(null);
        lastBoundSessionRef.current = '';
        updateHistorySelection({ kind: 'session', id: sessId });
        const optimisticSession: SessionSummary = {
          id: sessId,
          updated_at: new Date().toISOString(),
          turn_count: 1,
          first_instruction: text,
          last_instruction: text,
          kind: isTeamMode ? 'group' : 'direct',
          agent: isTeamMode ? '' : explicitAgentId || activeAgent.id,
        };
        setSessions((prev) => (prev.some((s) => s.id === sessId) ? prev : [optimisticSession, ...prev]));
      }
    }
    setStreamFilter((f) => (f === 'mcp' ? 'all' : f));

    const reqId = `req-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const runRes = await postAPI<TaskJob>('/api/run', {
      request_id: reqId,
      session_id: sessId,
      ...(explicitAgentId ? { agent_id: explicitAgentId } : {}),
      instruction: text,
      mode: runMode,
    });
    if (runRes.ok && runRes.data) {
      setEvents([]);
      const launchedJob = runRes.data;
      applyActiveJobUpdate(() => launchedJob);
      await loadAll();
    }
  };

  const handleApplyJob = React.useCallback(
    async (id: string) => {
      if (!id || applyingJobRef.current) return;
      applyingJobRef.current = id;
      setApplyingJobId(id);
      setApplyError('');

      let settled = false;
      const pollApprovals = async () => {
        if (settled || unmountedRef.current) return;
        const data = await fetchLatestApprovals();
        if (!settled && !unmountedRef.current && (data?.pending?.length || 0) > 0) {
          setInspectorOpen(true);
        }
      };

      clearApplyPollTimers();
      applyPollTimersRef.current.timeout = window.setTimeout(() => void pollApprovals(), 120);
      applyPollTimersRef.current.interval = window.setInterval(() => void pollApprovals(), 750);

      try {
        const res = await postAPI<TaskJob>(`/api/tasks/${encodeURIComponent(id)}/apply`, {});
        if (unmountedRef.current) return;
        if (!res.ok) {
          setApplyError(res.message || res.error || `Failed to apply task (${res.status})`);
        } else if (res.data) {
          const appliedJob = res.data;
          applyActiveJobUpdate((prev) => (prev ? mergeTaskJob(prev, appliedJob) : appliedJob));
        }
        await loadAll();
      } finally {
        settled = true;
        clearApplyPollTimers();
        applyingJobRef.current = null;
        if (!unmountedRef.current) {
          setApplyingJobId(null);
        }
      }
    },
    [applyActiveJobUpdate, clearApplyPollTimers, fetchLatestApprovals, loadAll]
  );

  const handleDiscardJob = React.useCallback(
    async (id: string): Promise<ApiResult<TaskJob>> => {
      if (!id) {
        return { ok: false, status: 400, error: 'invalid_task', message: 'Task id required' };
      }
      setDiscardingJobId(id);
      setApplyError('');
      try {
        const res = await discardTask(id);
        if (unmountedRef.current) return res;
        if (!res.ok) {
          setApplyError(res.message || res.error || `Failed to discard task (${res.status})`);
        } else if (res.data) {
          const discardedJob = res.data;
          const wasActive = activeJobIdRef.current === id;
          setAllJobs((prev) =>
            prev.map((j) => (j.id === id ? mergeTaskJob(j, discardedJob) : j))
          );
          applyActiveJobUpdate((prev) => {
            if (!prev || prev.id !== id) return prev;
            const merged = mergeTaskJob(prev, discardedJob);
            return isJobUnchanged(prev, merged) ? prev : merged;
          });
          if (wasActive) {
            setInspectorOpen(false);
          }
        }
        await loadAll();
        return res;
      } finally {
        if (!unmountedRef.current) {
          setDiscardingJobId(null);
        }
      }
    },
    [applyActiveJobUpdate, loadAll]
  );

  const handleSaveAgent = async (payload: SaveAgentPayload, openMCPAfter = false): Promise<{ ok: boolean; message: string }> => {
    const res = await postAPI<AgentsPayload & { agent?: AgentProfile }>('/api/agents', { action: 'save', ...payload });
    if (!res.ok) return { ok: false, message: res.message };
    setAgents(res.data?.agents || []);
    setLeadAgentId(res.data?.lead_agent_id || '');
    setEditingAgent(null);
    setAgentDraft(null);
    if (openMCPAfter) {
      const savedId = res.data?.agent?.id || payload.id || '';
      if (savedId) setHighlightMcpAgentId(savedId);
      if (!mcpStatus?.running) {
        const started = await postAPI<MCPStatusPayload>('/api/mcp', { action: 'start' });
        if (started.ok && started.data) setMcpStatus(started.data);
      } else {
        const refreshed = await getAPI<MCPStatusPayload>('/api/mcp');
        if (refreshed.ok && refreshed.data) setMcpStatus(refreshed.data);
      }
      setSection('mcp');
    } else {
      setSection(returnSection);
    }
    return { ok: true, message: '' };
  };

  const handleDeleteAgent = async (id: string): Promise<{ ok: boolean; message: string }> => {
    const res = await postAPI<AgentsPayload>('/api/agents', { action: 'delete', id });
    if (!res.ok) {
      return { ok: false, message: res.message || 'Failed to delete agent' };
    }
    const nextLeadId = res.data?.lead_agent_id || '';
    await syncLeadAgentState(res, '');
    if (!res.data) {
      setAgents((prev) => prev.filter((a) => a.id !== id));
    }
    if (activeAgentId === id) {
      setActiveAgentId(nextLeadId || 'ceo');
    }
    if (editingAgent?.id === id) {
      setEditingAgent(null);
      setAgentDraft(null);
    }
    if (section === 'new-agent') {
      setSection(returnSection);
    }
    return { ok: true, message: '' };
  };

  const handleMCPAction = async (payload: Record<string, unknown>): Promise<{ ok: boolean; message: string }> => {
    const res = await postAPI<MCPStatusPayload>('/api/mcp', payload);
    if (!res.ok) return { ok: false, message: res.message };
    if (res.data) setMcpStatus(res.data);
    return { ok: true, message: '' };
  };

  const handleDecideApproval = React.useCallback(
    async (id: string, decision: ApprovalDecision) => {
      const res = await postAPI(`/api/approvals/${id}/decide`, { decision });
      if (!res.ok) {
        throw new Error(res.message || 'Failed to resolve approval');
      }
      await loadAll();
    },
    [loadAll]
  );

  const handleNewMcpThread = React.useCallback(async (agentId: string): Promise<MCPThread | null> => {
    const res = await newMcpThread(agentId);
    if (!res.ok || !res.data?.thread) return null;
    const created = res.data.thread;
    const key = created.agent_id || agentId;
    setSelectedMcpThreads({ [key]: created.id });
    setActiveAgentId(key);
    setIsTeamMode(false);
    updateHistorySelection({ kind: 'mcp', id: created.id });
    setStreamFilter('mcp');
    lastMcpJsonRef.current = '';
    setMcpStatus((prev) => {
      if (!prev) {
        return {
          running: false,
          port: 0,
          configured_port: 18790,
          tunnel_running: false,
          cloudflared_installed: false,
          require_auth: true,
          token: '',
          auto_start: false,
          agents: [],
          tools: [],
          recent_calls: [],
          threads: [created],
          current_threads: { [key]: created.id },
        };
      }
      const deduped = (prev.threads || []).filter((t) => t.id !== created.id);
      return {
        ...prev,
        threads: [created, ...deduped],
        current_threads: {
          ...(prev.current_threads || {}),
          [key]: created.id,
        },
      };
    });
    return created;
  }, [updateHistorySelection]);

  const handleSaveEphemeralAgent = async (ag: AgentProfile) => {
    const res = await postAPI<AgentsPayload>('/api/agents', {
      action: 'save',
      ...ag,
      auto_hired: true,
      ephemeral: false,
    });
    if (res.ok && res.data) {
      setAgents(res.data.agents || []);
    }
  };

  const handleBootstrapCEO = async (): Promise<{ ok: boolean; message: string }> => {
    const res = await postAPI<AgentsPayload>('/api/agents', { action: 'bootstrap_ceo' });
    if (!res.ok) return { ok: false, message: res.message };
    setAgents(res.data?.agents || []);
    setLeadAgentId(res.data?.lead_agent_id || 'ceo');
    setSection('workspace');
    return { ok: true, message: '' };
  };

  const syncLeadAgentState = async (res: ApiResult<AgentsPayload>, fallbackLeadId: string) => {
    if (!res.ok || !res.data) return;
    const nextAgents = res.data.agents || [];
    const nextLeadId = res.data.lead_agent_id || fallbackLeadId;
    setAgents(nextAgents);
    setLeadAgentId(nextLeadId);
    const modelsRes = await getAPI<ModelsPayload>('/api/models');
    if (modelsRes.ok && modelsRes.data && 'providers' in modelsRes.data) {
      setModels(modelsRes.data);
    } else {
      setModels((prev) => (prev ? { ...prev, lead_agent_id: nextLeadId } : prev));
    }
  };

  return (
    <div
      data-testid="app-shell"
      className="flex h-screen w-screen flex-col overflow-hidden bg-white text-zinc-900 dark:bg-[#0c0c0f] dark:text-zinc-100"
    >
      {/* Global Title / Utility Header (lighter, quieter chrome) */}
      <header className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-zinc-200/50 bg-zinc-50/40 px-3 dark:border-zinc-800/60 dark:bg-[#0b0b0e]">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            title="Toggle Sidebar (Ctrl+B)"
            className="grid size-7 place-items-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-200/60 hover:text-zinc-700 dark:text-zinc-500 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-200"
          >
            <PanelLeft className="size-4" />
          </button>
          <button
            type="button"
            data-testid="app-title-home-btn"
            onClick={() => setSection('workspace')}
            className="rounded-md px-1.5 py-0.5 text-[0.8125rem] font-medium text-zinc-500 transition-colors hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-100"
          >
            APW Desktop
          </button>
        </div>

        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="hidden sm:flex h-7 w-72 items-center justify-between rounded-lg border border-zinc-200/70 bg-white/70 px-2.5 text-[0.75rem] text-zinc-400 transition-colors hover:border-zinc-300 hover:text-zinc-600 dark:border-zinc-800/70 dark:bg-zinc-900/40 dark:text-zinc-500 dark:hover:border-zinc-700 dark:hover:text-zinc-300"
        >
          <span className="inline-flex items-center gap-1.5">
            <Search className="size-3" /> Search codebase...
          </span>
          <kbd className="font-mono text-[0.6875rem] opacity-75">Ctrl+K</kbd>
        </button>

        <div className="flex items-center gap-1.5">
          <div
            className="inline-flex h-7 items-center rounded-lg border border-zinc-200/60 bg-transparent p-0.5 text-[0.75rem] dark:border-zinc-800/60"
            title={lang === 'th' ? 'ปรับขนาดตัวอักษร' : 'Adjust text size'}
          >
            {(
              [
                ['sm', 'A-'],
                ['md', 'A'],
                ['lg', 'A+'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setUiScale(k)}
                className={`rounded-md px-1.5 py-0.5 font-medium transition-colors ${
                  uiScale === k
                    ? 'bg-zinc-200/80 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100'
                    : 'text-zinc-400 hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-200'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => openExternalURL('https://github.com/apw-dev/apw-agent')}
            className="hidden md:inline-flex h-7 items-center rounded-lg px-2 text-[0.75rem] text-zinc-400 transition-colors hover:bg-zinc-200/60 hover:text-zinc-700 dark:text-zinc-500 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-200"
          >
            Docs
          </button>
          <button
            type="button"
            data-testid="inspector-toggle-btn"
            onClick={toggleInspector}
            title="Toggle Review & File Panel (Ctrl+I)"
            className="relative grid size-7 place-items-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-200/60 hover:text-zinc-700 dark:text-zinc-500 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-200"
          >
            <PanelRight className="size-4" />
            {!inspectorOpen && (Boolean(currentPendingApprovalKey) || Boolean(currentDiffKey)) && (
              <span
                aria-hidden="true"
                className={`absolute top-1 right-1 size-1.5 rounded-full ${
                  currentPendingApprovalKey ? 'bg-amber-400' : 'bg-sky-400'
                }`}
              />
            )}
          </button>
        </div>
      </header>

      <UpdateBanner
        lang={lang}
        state={updateState}
        dismissed={Boolean(
          updateState?.latest?.version &&
            dismissedUpdateVersion === updateState.latest.version
        )}
        onOpenReleasePage={handleOpenReleasePage}
        onDownloadUpdate={handleDownloadUpdate}
        onCancelDownload={handleCancelUpdateDownload}
        onInstallUpdate={() => handleInstallUpdate(false)}
        onSkipVersion={handleSkipUpdateVersion}
        onDismiss={() => {
          if (updateState?.latest?.version) {
            setDismissedUpdateVersion(updateState.latest.version);
          }
        }}
        onOpenWhatsNew={() => setWhatsNewOpen(true)}
        onOpenURL={(u) => openExternalURL(u)}
      />

      {/* Main Rail + Sidebar + Center + Inspector Body */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <NavRail
          lang={lang}
          section={section}
          status={status}
          mcpRunning={Boolean(mcpStatus?.running)}
          jobs={allJobs}
          activeJobId={activeJob?.id}
          onSelectSection={(s) => {
            if (s === 'new-agent') {
              setEditingAgent(null);
              setAgentDraft(null);
              setReturnSection(section === 'agents' ? 'agents' : 'workspace');
            }
            setSection(s);
          }}
          onSelectJob={(j) => {
            setApplyError('');
            setSelectedMcpThreads({});
            const jobSession = j.session_id ? sessions.find((s) => s.id === j.session_id) : undefined;
            const jobAgentId = (j.agent_id || j.report?.agent_id || jobSession?.agent || '').trim();
            const jobIsLead = jobAgentId
              ? isLeadAgentEntry(jobAgentId, agents, leadAgent.id)
              : true;
            setIsTeamMode(jobIsLead);
            setActiveAgentId(jobIsLead ? leadAgent.id : jobAgentId);
            setStreamFilter('all');
            if (j.session_id) {
              if (j.session_id !== activeSessionIdRef.current) {
                if (activeSessionDetailRef.current?.id !== j.session_id) {
                  activeSessionDetailRef.current = null;
                  setActiveSessionDetail(null);
                }
                lastBoundSessionRef.current = '';
              }
              updateHistorySelection({ kind: 'session', id: j.session_id });
            } else {
              updateHistorySelection(null);
            }
            if (j.id !== activeJobIdRef.current) {
              setEvents([]);
            }
            applyActiveJobUpdate((prev) => {
              if (prev && prev.id === j.id) {
                const merged = mergeTaskJob(prev, j);
                return isJobUnchanged(prev, merged) ? prev : merged;
              }
              return j;
            });
            setSection('workspace');
            setInspectorOpen(true);
            setHighlightedTaskId(j.id);
            if (highlightTimerRef.current !== null) {
              window.clearTimeout(highlightTimerRef.current);
            }
            highlightTimerRef.current = window.setTimeout(() => {
              highlightTimerRef.current = null;
              if (!unmountedRef.current) {
                setHighlightedTaskId('');
              }
            }, 1500);
          }}
          onDiscardJob={handleDiscardJob}
          discardingJobId={discardingJobId}
          onNewChat={(agId) => void handleNewChat(agId)}
          onOpenSettings={() => openSettings()}
        />

        {/* Show chat history sidebar only on chat/workspace-contextual views, hiding it on full-screen Settings, MCP, and Agent Manager pages. */}
        {sidebarOpen && section !== 'settings' && section !== 'mcp' && section !== 'agents' && (
          <div style={{ width: sidebarWidth }} className="hidden lg:block shrink-0 h-full">
            <WorkspaceSidebar
              lang={lang}
              status={status}
              projects={projects}
              leadAgent={leadAgent}
              agents={agents}
              sessions={sessions}
              sessionNames={sessionNames}
              historySelection={historySelection}
              activeSessionId={activeSessionId}
              onSelectSession={(id) => {
                setApplyError('');
                const prevSelection = historySelectionRef.current;
                const sameSessionSelected = prevSelection?.kind === 'session' && prevSelection.id === id;
                const targetSession = sessions.find((s) => s.id === id);
                const nextMode = resolveSessionModeAndAgent(targetSession, agents, leadAgent.id);

                setSelectedMcpThreads({});
                setIsTeamMode(nextMode.isTeamMode);
                setActiveAgentId(nextMode.agentId);
                setStreamFilter('all');
                updateHistorySelection({ kind: 'session', id });

                if (!sameSessionSelected) {
                  if (activeSessionDetailRef.current?.id !== id) {
                    activeSessionDetailRef.current = null;
                    setActiveSessionDetail(null);
                  }
                  lastBoundSessionRef.current = '';
                  const matched = allJobs.find((j) => j.session_id === id) || null;
                  if ((matched?.id || '') !== activeJobIdRef.current) {
                    setEvents([]);
                  }
                  applyActiveJobUpdate(() => matched);
                }
                setSection('workspace');
              }}
              onDeleteSession={(id) => {
                void postAPI(`/api/sessions/${encodeURIComponent(id)}/delete`, {}).then((res) => {
                  if (res.ok) {
                    setSessionNames((prev) => {
                      if (!(id in prev)) return prev;
                      const next = { ...prev };
                      delete next[id];
                      try {
                        localStorage.setItem('apw_session_names', JSON.stringify(next));
                      } catch {}
                      return next;
                    });
                    if (historySelectionRef.current?.kind === 'session' && historySelectionRef.current.id === id) {
                      updateHistorySelection(null);
                      activeSessionDetailRef.current = null;
                      setActiveSessionDetail(null);
                      lastBoundSessionRef.current = '';
                      applyActiveJobUpdate(() => null);
                      setEvents([]);
                    }
                  }
                  return loadAll();
                });
              }}
              onNewChat={(agId, chatName) => void handleNewChat(agId, chatName)}
              mcpThreads={mcpStatus?.threads || []}
              mcpCalls={mcpStatus?.recent_calls || []}
              jobs={allJobs}
              approvals={approvals}
              leadAgentId={leadAgent.id}
              activeMcpThreadId={activeMcpThreadId}
              onSelectMcpThread={handleSelectMcpThread}
              onDeleteMcpThread={requestDeleteMcpThread}
              onSwitchWorkspace={async (dir) => {
                await openWorkspaceDir(dir);
                await loadAll();
              }}
            />
          </div>
        )}

        {sidebarOpen && section !== 'settings' && section !== 'mcp' && section !== 'agents' && (
          <ResizeHandle
            side="left"
            label="Resize left sidebar"
            onResize={(dx) => setSidebarWidth((w) => Math.max(260, Math.min(420, w + dx)))}
          />
        )}

        {/* Center Main Pane */}
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {section === 'workspace' && (
            <AgentWorkspaceView
              lang={lang}
              status={status}
              activeSession={activeSession}
              sessions={sessions}
              turns={
                activeSessionDetail && activeSessionDetail.id === activeSessionId
                  ? activeSessionDetail.turns || []
                  : []
              }
              job={activeJob}
              jobs={allJobs}
              events={events}
              agents={agents}
              hiredAgents={hiredAgents}
              leadAgent={leadAgent}
              activeAgent={activeAgent}
              runMode={runMode}
              isTeamMode={isTeamMode}
              onChangeRunMode={setRunMode}
              onToggleTeamMode={() => {
                setIsTeamMode((v) => {
                  const next = !v;
                  if (next) setActiveAgentId(leadAgent.id);
                  return next;
                });
              }}
              onSelectAgent={(ag) => {
                setActiveAgentId(ag.id);
                const isLead = ag.id === leadAgent.id || Boolean(ag.is_lead);
                if (!isLead) {
                  setIsTeamMode(false);
                }
                if (historySelectionRef.current?.kind === 'mcp') {
                  const nextThreadId = findAgentMcpThreadId(mcpStatus, ag.id);
                  if (nextThreadId) {
                    setSelectedMcpThreads({ [ag.id]: nextThreadId });
                    updateHistorySelection({ kind: 'mcp', id: nextThreadId });
                  } else {
                    setSelectedMcpThreads({});
                    updateHistorySelection(null);
                  }
                }
              }}
              onSendMessage={handleSendMessage}
              onCancelJob={async (id) => {
                await postAPI(`/v1/tasks/${id}/cancel`, {});
                await loadAll();
              }}
              onApplyJob={handleApplyJob}
              applying={Boolean(activeJob && applyingJobId === activeJob.id)}
              applyError={applyError}
              onClearApplyError={() => setApplyError('')}
              onTrustWorkspace={async () => {
                await postAPI('/api/trust', { trusted: true });
                await loadAll();
              }}
              onSaveEphemeralAgent={handleSaveEphemeralAgent}
              onOpenFile={(p) => void handleOpenFile(p)}
              onOpenSection={(s) => {
                if (s === 'new-agent') {
                  setEditingAgent(null);
                  setAgentDraft(null);
                  setReturnSection('workspace');
                }
                setSection(s);
              }}
              onOpenInspector={() => setInspectorPreference(true)}
              terminalState={terminalState}
              terminalBusy={terminalBusy}
              onStartTerminal={handleStartTerminal}
              onStopTerminal={handleStopTerminal}
              onOpenURL={(u) => void openExternalURL(u)}
              mcpCalls={mcpStatus?.recent_calls || []}
              mcpThreads={mcpStatus?.threads || []}
              mcpCurrentThreads={mcpStatus?.current_threads || {}}
              selectedMcpThreadId={selectedMcpThreadId}
              historySelection={historySelection}
              mcpFocusSeq={mcpFocusSeq}
              onNewMcpThread={handleNewMcpThread}
              onSelectMcpThread={handleSelectMcpThread}
              onDeleteMcpThread={requestDeleteMcpThread}
              streamFilter={streamFilter}
              onChangeStreamFilter={setStreamFilter}
              highlightedTaskId={highlightedTaskId}
              approvals={approvals}
              mcpStatus={mcpStatus}
              onDecideApproval={handleDecideApproval}
              onMcpAction={handleMCPAction}
            />
          )}

          {section === 'visual' && (
            <VisualAgentConversationView
              lang={lang}
              job={activeJob}
              events={events}
              mcpCalls={mcpStatus?.recent_calls || []}
              agents={agents}
              hiredAgents={hiredAgents}
              leadAgent={leadAgent}
              onSendPrompt={handleSendMessage}
              onSaveEphemeralAgent={handleSaveEphemeralAgent}
            />
          )}

          {section === 'graph' && (
            <WorkflowGraphView
              lang={lang}
              job={activeJob}
              events={events}
              onOpenFile={(p) => void handleOpenFile(p)}
            />
          )}

          {section === 'agents' && (
            <AgentManagerView
              lang={lang}
              agents={agents}
              leadAgentId={leadAgentId}
              providers={models?.providers || []}
              defaultProvider={models?.lead_provider || models?.architect || ''}
              onChatWithAgent={(agentId) => void handleNewChat(agentId)}
              onNewAgent={() => {
                setEditingAgent(null);
                setAgentDraft(null);
                setReturnSection('agents');
                setSection('new-agent');
              }}
              onEditAgent={(ag) => {
                setEditingAgent(ag);
                setAgentDraft(null);
                setReturnSection('agents');
                setSection('new-agent');
              }}
              onDuplicateAgent={(ag) => {
                setEditingAgent(null);
                setAgentDraft({
                  ...ag,
                  id: undefined,
                  name: `${ag.name} (copy)`,
                  is_lead: false,
                });
                setReturnSection('agents');
                setSection('new-agent');
              }}
              onSetLeadAgent={async (id) => {
                const res = await postAPI<AgentsPayload>('/api/agents', { action: 'set_lead', id });
                await syncLeadAgentState(res, id);
              }}
              onUseBuiltinCEO={async () => {
                const res = await clearLeadAgent();
                await syncLeadAgentState(res, '');
              }}
              onDeleteAgent={handleDeleteAgent}
              onUseTemplate={(tpl) => {
                setEditingAgent(null);
                setAgentDraft({
                  name: tpl.name,
                  role: tpl.role,
                  tier: tpl.tier,
                  capabilities: tpl.capabilities,
                  provider: tpl.provider,
                  system_prompt: tpl.system_prompt,
                  avatar: tpl.avatar,
                  expression: tpl.expression,
                  color: tpl.color,
                });
                setReturnSection('agents');
                setSection('new-agent');
              }}
            />
          )}

          {section === 'new-agent' && (
            <NewAgentView
              lang={lang}
              editingAgent={editingAgent}
              initialDraft={agentDraft}
              providers={models?.providers || []}
              defaultProvider={models?.lead_provider || models?.architect || ''}
              hasCEO={agents.some((a) => a.is_lead || a.tier === 'ceo')}
              onSave={(p) => handleSaveAgent(p, false)}
              onSaveAndOpenMCP={(p) => handleSaveAgent(p, true)}
              onDelete={handleDeleteAgent}
              onBootstrapCEO={handleBootstrapCEO}
              onCancel={() => {
                setEditingAgent(null);
                setAgentDraft(null);
                setSection(returnSection);
              }}
            />
          )}

          {section === 'traffic' && (
            <TrafficDashboardView
              lang={lang}
              mcp={mcpStatus}
              events={events}
              jobs={allJobs}
              onRefresh={async () => {
                const res = await getAPI<MCPStatusPayload>('/api/mcp');
                if (res.ok && res.data) setMcpStatus(res.data);
              }}
            />
          )}

          {section === 'mcp' && (
            <McpServerView
              lang={lang}
              mcp={mcpStatus}
              approvals={approvals}
              highlightAgentId={highlightMcpAgentId}
              agents={agents}
              leadAgent={leadAgent}
              onAction={handleMCPAction}
              onDecideApproval={handleDecideApproval}
              onRefresh={async () => {
                const res = await getAPI<MCPStatusPayload>('/api/mcp');
                if (res.ok && res.data) setMcpStatus(res.data);
              }}
              onOpenNewAgent={() => {
                setEditingAgent(null);
                setAgentDraft(null);
                setReturnSection('workspace');
                setSection('new-agent');
              }}
              onOpenAgentChat={(agentId) => {
                if (agentId) {
                  setActiveAgentId(agentId);
                  setIsTeamMode(false);
                  const nextThreadId = findAgentMcpThreadId(mcpStatus, agentId);
                  if (nextThreadId) {
                    setSelectedMcpThreads({ [agentId]: nextThreadId });
                    updateHistorySelection({ kind: 'mcp', id: nextThreadId });
                    setStreamFilter('mcp');
                    setMcpFocusSeq((n) => n + 1);
                  } else {
                    setSelectedMcpThreads((prev) => {
                      if (!prev[agentId]) return prev;
                      const next = { ...prev };
                      delete next[agentId];
                      return next;
                    });
                  }
                }
                setSection('workspace');
              }}
              onOpenURL={(u) => void openExternalURL(u)}
            />
          )}

          {section === 'settings' && (
            <SettingsView
              initialTab={settingsTab}
              lang={lang}
              theme={theme}
              version={status?.version}
              status={status}
              models={models}
              providers={providers}
              mcp={mcpStatus}
              agents={agents}
              escDisabled={
                searchOpen ||
                Boolean(pendingDeleteMcpThreadId) ||
                whatsNewOpen ||
                runningConfirmCount !== null
              }
              updateState={updateState}
              onCheckForUpdate={handleCheckForUpdate}
              onDownloadUpdate={handleDownloadUpdate}
              onCancelDownload={handleCancelUpdateDownload}
              onInstallUpdate={() => handleInstallUpdate(false)}
              onSetUpdateAutoCheck={handleSetUpdateAutoCheck}
              onOpenReleasePage={handleOpenReleasePage}
              onOpenWhatsNew={() => setWhatsNewOpen(true)}
              onClose={closeSettings}
              onBack={closeSettings}
              onSelectTab={setSettingsTab}
              onSetTheme={setTheme}
              onSetLang={setLang}
              onSaveModels={async (patch) => {
                const res = await postAPI<ModelsPayload>('/api/models', patch);
                if (!res.ok) return { ok: false, message: res.message };
                if (res.data) setModels(res.data);
                return { ok: true, message: '' };
              }}
              onSetLeadAgent={async (id) => {
                const res = await postAPI<AgentsPayload>('/api/agents', { action: 'set_lead', id });
                await syncLeadAgentState(res, id);
              }}
              onUseBuiltinCEO={async () => {
                const res = await clearLeadAgent();
                await syncLeadAgentState(res, '');
              }}
              onBootstrapCEO={async () => {
                await handleBootstrapCEO();
                const modelsRes = await getAPI<ModelsPayload>('/api/models');
                if (modelsRes.ok && modelsRes.data && 'providers' in modelsRes.data) {
                  setModels(modelsRes.data);
                }
              }}
              onManageAgents={() => setSection('agents')}
              onOpenMCP={() => setSection('mcp')}
              onRefreshProviders={async () => {
                const res = await getAPI<ProvidersPayload>('/api/providers?refresh=1');
                if (res.ok && res.data) setProviders(res.data);
                await loadAll();
              }}
              onClearAutoProviders={async () => {
                const res = await postAPI<ProvidersPayload>('/api/providers', { action: 'clear_auto' });
                if (res.ok && res.data) setProviders(res.data);
                await loadAll();
              }}
              onSaveProvider={async (payload) => {
                const res = await postAPI<ProvidersPayload>('/api/providers', { action: 'save', ...payload });
                if (!res.ok) return { ok: false, message: res.message };
                if (res.data) setProviders(res.data);
                await loadAll();
                return { ok: true, message: '' };
              }}
              onDeleteProvider={async (key) => {
                const res = await postAPI<ProvidersPayload>('/api/providers', { action: 'delete', key });
                if (!res.ok) return { ok: false, message: res.message };
                if (res.data) setProviders(res.data);
                await loadAll();
                return { ok: true, message: '' };
              }}
              onTrustWorkspace={async () => {
                await postAPI('/api/trust', { trusted: true });
                await loadAll();
              }}
              onInitInstructions={async () => {
                await postAPI('/api/instructions/init', {});
                await loadAll();
              }}
              onOpenInstructions={async (path) => {
                await handleOpenFile(path);
                setSection('workspace');
              }}
            />
          )}
        </main>

        {inspectorOpen && section === 'workspace' && (
          <ResizeHandle
            side="right"
            label="Resize right review panel"
            onResize={(dx) => setInspectorWidth((w) => Math.max(280, Math.min(560, w + dx)))}
          />
        )}

        {inspectorOpen && section === 'workspace' && (
          <div style={{ width: inspectorWidth }} className="hidden lg:block shrink-0 h-full">
            <ReviewPanel
              lang={lang}
              status={status}
              job={activeJob}
              approvals={approvals}
              repoFiles={repoFiles}
              selectedFilePath={selectedFileState.path}
              selectedFileContent={selectedFileState.content}
              selectedFile={selectedFileState}
              selectedFileOpenSeq={fileOpenSeq}
              onSelectFile={handleOpenFile}
              onCloseFile={handleCloseFile}
              onRefreshFiles={async () => {
                const res = await getAPI<{ files?: Array<string | { path?: string }> }>('/api/files');
                if (res.ok && res.data?.files) setRepoFiles(extractFilePaths(res.data.files));
              }}
              onApplyJob={handleApplyJob}
              applying={Boolean(activeJob && applyingJobId === activeJob.id)}
              applyError={applyError}
              onClearApplyError={() => setApplyError('')}
              onDiscardJob={async (id) => {
                await handleDiscardJob(id);
              }}
              discarding={Boolean(activeJob && discardingJobId === activeJob.id)}
              onVerifyProject={async () => {
                const res = await postAPI<TaskJob>('/api/verify', {});
                if (res.ok && res.data) {
                  const verifiedJob = res.data;
                  applyActiveJobUpdate(() => verifiedJob);
                }
              }}
              onTrustWorkspace={async () => {
                await postAPI('/api/trust', { trusted: true });
                await loadAll();
              }}
              onDecideApproval={handleDecideApproval}
              terminalState={terminalState}
              terminalBusy={terminalBusy}
              onStartTerminal={handleStartTerminal}
              onStopTerminal={handleStopTerminal}
              onRefreshTerminal={refreshTerminal}
              onOpenURL={(u) => void openExternalURL(u)}
              onClose={() => setInspectorPreference(false)}
            />
          </div>
        )}
      </div>

      {/* Global Search Modal */}
      {searchOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 pt-20 p-4 backdrop-blur-xs">
          <div className="w-[min(640px,100%)] overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-[#121318]">
            <div className="flex items-center gap-2 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
              <Search className="size-4 text-zinc-400" />
              <input
                autoFocus
                type="text"
                value={searchQuery}
                onChange={(e) => void handleRunSearch(e.target.value)}
                placeholder="Search workspace files & symbols..."
                className="flex-1 bg-transparent text-sm text-zinc-900 focus:outline-none dark:text-white"
              />
              <button type="button" onClick={() => setSearchOpen(false)} className="rounded-md p-1 text-zinc-400 hover:bg-zinc-800">
                <X className="size-4" />
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto p-2 space-y-1">
              {searchMatches.map((m, idx) => (
                <button
                  key={`${m.file}-${idx}`}
                  type="button"
                  onClick={() => {
                    setSearchOpen(false);
                    void handleOpenFile(m.file);
                  }}
                  className="block w-full rounded-xl px-3 py-2 text-left text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  <p className="font-mono font-semibold text-sky-600 dark:text-sky-400">{m.file}{m.line ? `:${m.line}` : ''}</p>
                  <p className="truncate text-zinc-600 dark:text-zinc-300">{m.text}</p>
                </button>
              ))}
              {!searchMatches.length && (
                <p className="py-6 text-center text-xs text-zinc-500">Type to search codebase via /api/search</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Delete MCP Thread Confirmation Dialog */}
      {pendingDeleteMcpThreadId && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="confirm-delete-mcp-thread"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deletingMcpThread) {
              setPendingDeleteMcpThreadId(null);
              setDeleteMcpThreadError('');
            }
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        >
          <div className="w-[min(440px,100%)] overflow-hidden rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-[#121318]">
            <p className="text-[0.9375rem] leading-relaxed font-medium text-zinc-900 dark:text-zinc-100">
              {lang === 'th'
                ? 'ลบแชทนี้? ข้อความและผลงานในแชทจะหายถาวร กู้คืนไม่ได้'
                : 'Delete this chat? Messages and artifacts in this chat will be permanently deleted and cannot be recovered.'}
            </p>
            {deleteMcpThreadError && (
              <p
                role="alert"
                data-testid="delete-mcp-thread-error"
                className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-300"
              >
                {deleteMcpThreadError}
              </p>
            )}
            <div className="mt-5 flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={deletingMcpThread}
                onClick={() => {
                  setPendingDeleteMcpThreadId(null);
                  setDeleteMcpThreadError('');
                }}
              >
                {lang === 'th' ? 'ยกเลิก' : 'Cancel'}
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={deletingMcpThread}
                onClick={() => void handleConfirmDeleteMcpThread()}
              >
                {lang === 'th' ? 'ลบ' : 'Delete'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {runningConfirmCount !== null && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="update-running-confirm"
          onClick={(e) => {
            if (e.target === e.currentTarget && !installingConfirmed) {
              setRunningConfirmCount(null);
            }
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        >
          <div className="w-[min(440px,100%)] overflow-hidden rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-[#121318]">
            <p className="text-[0.9375rem] leading-relaxed font-medium text-zinc-900 dark:text-zinc-100">
              {lang === 'th'
                ? `มีงานที่กำลังทำงานอยู่ ${runningConfirmCount} งานที่จะหยุดลงและสามารถทำต่อภายหลังได้ ติดตั้งเลยหรือไม่?`
                : `${runningConfirmCount} running ${runningConfirmCount === 1 ? 'task' : 'tasks'} will stop and can be resumed later. Install now?`}
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={installingConfirmed}
                onClick={() => setRunningConfirmCount(null)}
              >
                {lang === 'th' ? 'ยกเลิก' : 'Cancel'}
              </Button>
              <Button
                type="button"
                variant="accent"
                size="sm"
                data-testid="update-running-confirm-ok"
                disabled={installingConfirmed}
                onClick={() => void handleInstallUpdate(true)}
              >
                {lang === 'th' ? 'ติดตั้งเลย' : 'Install now'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {updatedToastVersion && (
        <div
          role="status"
          aria-live="polite"
          data-testid="updated-toast"
          className="fixed right-4 bottom-4 z-50 flex items-center gap-3 rounded-xl border border-emerald-500/30 bg-white px-4 py-2.5 text-sm font-medium text-zinc-900 shadow-lg dark:border-emerald-400/30 dark:bg-[#14161c] dark:text-zinc-100"
        >
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full bg-emerald-500 dark:bg-emerald-400"
          />
          <span>
            {lang === 'th'
              ? `อัปเดตเป็น ${updatedToastVersion} แล้ว`
              : `Updated to ${updatedToastVersion}`}
          </span>
          <button
            type="button"
            aria-label={lang === 'th' ? 'ปิด' : 'Close'}
            onClick={() => setUpdatedToastVersion('')}
            className="rounded-md p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      <WhatsNewModal
        open={whatsNewOpen}
        lang={lang}
        release={updateState?.latest}
        phase={updateState?.phase}
        onClose={() => setWhatsNewOpen(false)}
        onOpenReleasePage={handleOpenReleasePage}
        onDownloadUpdate={() => {
          setWhatsNewOpen(false);
          return handleDownloadUpdate();
        }}
        onInstallUpdate={() => {
          setWhatsNewOpen(false);
          return handleInstallUpdate(false);
        }}
        onOpenURL={(u) => openExternalURL(u)}
      />
    </div>
  );
}
