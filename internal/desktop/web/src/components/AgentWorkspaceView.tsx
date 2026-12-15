import * as React from 'react';
import {
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Crown,
  ExternalLink,
  GitBranch,
  Loader2,
  MoreHorizontal,
  Paperclip,
  Play,
  PlugZap,
  Plus,
  RotateCcw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { Button, cn } from '../framework/primitives';
import {
  fetchMcpThread,
  friendlyTaskStatus,
  isCancelledStatus,
  isPreviewStatus,
  isReadyStatus,
  isRunningStatus,
  newMcpThread,
  type AgentProfile,
  type ApprovalDecision,
  type ApprovalsPayload,
  type MCPCallLog,
  type MCPStatusPayload,
  type MCPThread,
  type SessionSummary,
  type StatusPayload,
  type TaskEvent,
  type TaskJob,
  type TerminalStatePayload,
  type TurnView,
} from '../lib/api';
import { deriveAgentActivity, formatAgentActivityLabel, RUNNING_TASK_STATUSES, type AgentActivity } from '../lib/agentActivity';
import { resolveAgentProfileById } from '../lib/agentIdentity';
import type { HistorySelection, LangMode, RunMode, WorkspaceSection } from '../types/workspace';
import { AgentAvatar, profileToAvatarConfig } from './AgentAvatar';
import {
  ChatApprovalDock,
  hasPendingApprovalForMcpAgent,
  hasPendingApprovalForTask,
} from './ApprovalRequestCard';
import { MarkdownContent } from './MarkdownMessage';
import { TeamActivityPanel } from './TeamActivityPanel';
import {
  ChainOfThoughtStepper,
  CommitBadgeCard,
  InlineFileTree,
  MCP_TURN_WINDOW_MS,
  McpGroupedTurnCard,
  McpHandoffBubble,
  ThinkingReasoningBlock,
  TimelineMarker,
  deriveMcpThreadTitle,
  groupMcpCallsIntoTurns,
  isMcpHandoffCall,
  orderMcpCallsChronologically,
  type McpTurnGroup,
} from './RichAgentTraceCard';

const MCP_CLOSED_CALLS_STORAGE_PREFIX = 'apw_mcp_closed_turns:';

function loadClosedMcpCallIds(threadKey: string): string[] {
  if (!threadKey) return [];
  try {
    const raw = window.sessionStorage.getItem(`${MCP_CLOSED_CALLS_STORAGE_PREFIX}${threadKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string' && x.length > 0) : [];
  } catch {
    return [];
  }
}

function parseTimestampMs(raw?: string): number {
  if (!raw) return 0;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : 0;
}

function saveClosedMcpCallIds(threadKey: string, ids: string[]): void {
  if (!threadKey) return;
  try {
    window.sessionStorage.setItem(`${MCP_CLOSED_CALLS_STORAGE_PREFIX}${threadKey}`, JSON.stringify(ids));
  } catch {
    // ignore storage errors
  }
}

export function AgentWorkspaceView({
  lang,
  status,
  activeSession,
  sessions = [],
  turns,
  job,
  jobs = [],
  events,
  agents,
  hiredAgents,
  leadAgent,
  activeAgent,
  runMode,
  isTeamMode,
  onChangeRunMode,
  onToggleTeamMode,
  onSelectAgent,
  onSendMessage,
  onCancelJob,
  onApplyJob,
  applying = false,
  applyError = '',
  onClearApplyError,
  onTrustWorkspace,
  onSaveEphemeralAgent,
  onOpenFile,
  onOpenSection,
  onOpenInspector,
  terminalState,
  terminalBusy,
  onStartTerminal,
  onStopTerminal,
  onOpenURL,
  mcpCalls = [],
  mcpThreads = [],
  mcpCurrentThreads = {},
  selectedMcpThreadId = '',
  historySelection,
  mcpFocusSeq = 0,
  onNewMcpThread,
  onSelectMcpThread,
  onDeleteMcpThread,
  streamFilter: streamFilterProp,
  onChangeStreamFilter,
  highlightedTaskId = '',
  approvals = null,
  mcpStatus = null,
  onDecideApproval,
  onMcpAction,
}: {
  lang: LangMode;
  status: StatusPayload | null;
  activeSession: SessionSummary | null;
  sessions?: SessionSummary[];
  turns: TurnView[];
  job: TaskJob | null;
  jobs?: TaskJob[];
  events: TaskEvent[];
  agents: AgentProfile[];
  hiredAgents: AgentProfile[];
  leadAgent: AgentProfile;
  activeAgent: AgentProfile;
  runMode: RunMode;
  isTeamMode: boolean;
  onChangeRunMode: (m: RunMode) => void;
  onToggleTeamMode: () => void;
  onSelectAgent: (ag: AgentProfile) => void;
  onSendMessage: (text: string) => Promise<void>;
  onCancelJob: (id: string) => Promise<void>;
  onApplyJob: (id: string) => Promise<void>;
  applying?: boolean;
  applyError?: string;
  onClearApplyError?: () => void;
  onTrustWorkspace: () => Promise<void>;
  onSaveEphemeralAgent: (ag: AgentProfile) => Promise<void>;
  onOpenFile: (path: string) => void;
  onOpenSection: (s: WorkspaceSection) => void;
  onOpenInspector: () => void;
  terminalState?: TerminalStatePayload | null;
  terminalBusy?: boolean;
  onStartTerminal?: (req: { command: string; dir?: string; port?: number; source?: string }) => Promise<void>;
  onStopTerminal?: (id: string) => Promise<void>;
  onOpenURL?: (url: string) => void;
  mcpCalls?: MCPCallLog[];
  mcpThreads?: MCPThread[];
  mcpCurrentThreads?: Record<string, string>;
  selectedMcpThreadId?: string;
  historySelection?: HistorySelection;
  mcpFocusSeq?: number;
  onNewMcpThread?: (agentId: string) => Promise<MCPThread | null | void> | void;
  onSelectMcpThread?: (thread: MCPThread) => void;
  onDeleteMcpThread?: (id: string) => void;
  streamFilter?: 'all' | 'chat' | 'mcp';
  onChangeStreamFilter?: (f: 'all' | 'chat' | 'mcp') => void;
  highlightedTaskId?: string;
  approvals?: ApprovalsPayload | null;
  mcpStatus?: MCPStatusPayload | null;
  onDecideApproval?: (id: string, decision: ApprovalDecision) => Promise<void>;
  onMcpAction?: (payload: Record<string, unknown>) => Promise<{ ok: boolean; message: string }>;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const [draft, setDraft] = React.useState('');
  const [sending, setSending] = React.useState(false);
  const [showMentionMenu, setShowMentionMenu] = React.useState(false);
  const [attachedFiles, setAttachedFiles] = React.useState<string[]>([]);
  const isRunning = Boolean(job && RUNNING_TASK_STATUSES.includes((job.status || '').toLowerCase()));
  const [traceExpanded, setTraceExpanded] = React.useState(isRunning);
  const prevTraceStateRef = React.useRef({ jobId: job?.id || '', running: isRunning });
  React.useEffect(() => {
    const prev = prevTraceStateRef.current;
    const curJobId = job?.id || '';
    if (prev.jobId !== curJobId || prev.running !== isRunning) {
      prevTraceStateRef.current = { jobId: curJobId, running: isRunning };
      setTraceExpanded(isRunning);
    }
  }, [job?.id, isRunning]);
  const [moreMenuOpen, setMoreMenuOpen] = React.useState(false);
  const moreMenuRef = React.useRef<HTMLDivElement | null>(null);
  const [agentPickerOpen, setAgentPickerOpen] = React.useState(false);
  const agentPickerRef = React.useRef<HTMLDivElement | null>(null);
  const agentPickerBtnRef = React.useRef<HTMLButtonElement | null>(null);
  const agentPickerListboxRef = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    if (!moreMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [moreMenuOpen]);
  React.useEffect(() => {
    if (!agentPickerOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (agentPickerRef.current && !agentPickerRef.current.contains(e.target as Node)) {
        setAgentPickerOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAgentPickerOpen(false);
        agentPickerBtnRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [agentPickerOpen]);
  const [showAllFeed, setShowAllFeed] = React.useState(false);
  const [localStreamFilter, setLocalStreamFilter] = React.useState<'all' | 'chat' | 'mcp'>('all');
  const streamFilter = streamFilterProp ?? localStreamFilter;
  const setStreamFilter = React.useCallback(
    (next: 'all' | 'chat' | 'mcp') => {
      if (onChangeStreamFilter) {
        onChangeStreamFilter(next);
      } else {
        setLocalStreamFilter(next);
      }
    },
    [onChangeStreamFilter]
  );
  const [creatingMcpThread, setCreatingMcpThread] = React.useState(false);
  const [localCreatedThread, setLocalCreatedThread] = React.useState<MCPThread | null>(null);
  const [loadedMcpThread, setLoadedMcpThread] = React.useState<{
    id: string;
    thread: MCPThread;
    calls: MCPCallLog[];
  } | null>(null);
  const [loadingMcpThread, setLoadingMcpThread] = React.useState(false);
  const prevMcpFocusSeqRef = React.useRef(mcpFocusSeq);
  const prevSelectedMcpThreadIdRef = React.useRef(selectedMcpThreadId);
  const prevActiveSessionIdRef = React.useRef(activeSession?.id || '');
  const endRef = React.useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const pinnedToBottomRef = React.useRef(true);
  const justSentRef = React.useRef(false);
  const [showScrollToBottom, setShowScrollToBottom] = React.useState(false);

  const isMcpView =
    historySelection !== undefined
      ? historySelection?.kind === 'mcp'
      : Boolean(selectedMcpThreadId) || streamFilter === 'mcp';

  React.useEffect(() => {
    if (mcpFocusSeq > prevMcpFocusSeqRef.current) {
      prevMcpFocusSeqRef.current = mcpFocusSeq;
      setStreamFilter('mcp');
    }
  }, [mcpFocusSeq, setStreamFilter]);

  React.useEffect(() => {
    if (!highlightedTaskId) return;
    const container = scrollContainerRef.current;
    if (!container) return;
    const cards = container.querySelectorAll<HTMLElement>('[data-testid="task-card"][data-task-id]');
    for (const el of Array.from(cards)) {
      if (el.getAttribute('data-task-id') === highlightedTaskId) {
        pinnedToBottomRef.current = false;
        el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
        break;
      }
    }
  }, [highlightedTaskId, job?.id, turns.length, streamFilter, isMcpView]);

  React.useEffect(() => {
    if (selectedMcpThreadId !== prevSelectedMcpThreadIdRef.current) {
      prevSelectedMcpThreadIdRef.current = selectedMcpThreadId;
      if (localCreatedThread && selectedMcpThreadId !== localCreatedThread.id) {
        setLocalCreatedThread(null);
      }
    }
  }, [selectedMcpThreadId, localCreatedThread]);

  React.useEffect(() => {
    const curSessionId = activeSession?.id || '';
    if (curSessionId !== prevActiveSessionIdRef.current) {
      prevActiveSessionIdRef.current = curSessionId;
      if (curSessionId && localCreatedThread) {
        setLocalCreatedThread(null);
      }
    }
  }, [activeSession?.id, localCreatedThread]);

  React.useEffect(() => {
    if (localCreatedThread && mcpThreads.some((t) => t.id === localCreatedThread.id)) {
      setLocalCreatedThread(null);
    }
  }, [mcpThreads, localCreatedThread]);

  const effectiveMcpThreads = React.useMemo(() => {
    if (!localCreatedThread) return mcpThreads;
    if (mcpThreads.some((t) => t.id === localCreatedThread.id)) return mcpThreads;
    return [localCreatedThread, ...mcpThreads];
  }, [mcpThreads, localCreatedThread]);

  const currentThreadIdForAgent = React.useMemo(() => {
    const lower = activeAgent.id.toLowerCase();
    if (localCreatedThread && localCreatedThread.agent_id.toLowerCase() === lower) {
      return localCreatedThread.id;
    }
    const direct = mcpCurrentThreads[activeAgent.id];
    if (direct) return direct;
    for (const [k, v] of Object.entries(mcpCurrentThreads)) {
      if (k.toLowerCase() === lower && v) return v;
    }
    return '';
  }, [mcpCurrentThreads, activeAgent.id, localCreatedThread]);

  const activeMcpThread = React.useMemo<MCPThread | null>(() => {
    const lowerAgent = activeAgent.id.toLowerCase();
    if (localCreatedThread && localCreatedThread.agent_id.toLowerCase() === lowerAgent) {
      return localCreatedThread;
    }
    if (selectedMcpThreadId) {
      const selected = effectiveMcpThreads.find((t) => t.id === selectedMcpThreadId);
      if (selected) return selected;
      if (loadedMcpThread?.id === selectedMcpThreadId) return loadedMcpThread.thread;
    }
    if (currentThreadIdForAgent) {
      const cur = effectiveMcpThreads.find((t) => t.id === currentThreadIdForAgent);
      if (cur) return cur;
    }
    return effectiveMcpThreads.find((t) => t.agent_id.toLowerCase() === lowerAgent) || null;
  }, [effectiveMcpThreads, activeAgent.id, selectedMcpThreadId, currentThreadIdForAgent, localCreatedThread, loadedMcpThread]);

  const isCurrentMcpThread = Boolean(
    activeMcpThread && currentThreadIdForAgent && activeMcpThread.id === currentThreadIdForAgent
  );
  const hasMatchingRecentMcpCalls = React.useMemo(
    () => (activeMcpThread ? mcpCalls.some((c) => c.thread_id === activeMcpThread.id) : false),
    [mcpCalls, activeMcpThread]
  );
  const shouldFetchOlderThread = Boolean(
    isMcpView &&
      activeMcpThread &&
      !isCurrentMcpThread &&
      (Boolean(currentThreadIdForAgent) || !hasMatchingRecentMcpCalls)
  );

  React.useEffect(() => {
    if (!shouldFetchOlderThread || !activeMcpThread) {
      setLoadingMcpThread(false);
      return;
    }
    const threadId = activeMcpThread.id;
    if (loadedMcpThread?.id === threadId && loadedMcpThread.calls.length >= activeMcpThread.call_count) {
      return;
    }
    let cancelled = false;
    setLoadingMcpThread(true);
    void fetchMcpThread(threadId).then((res) => {
      if (cancelled) return;
      setLoadingMcpThread(false);
      if (res.ok && res.data) {
        setLoadedMcpThread({
          id: threadId,
          thread: res.data.thread,
          calls: res.data.calls || [],
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [shouldFetchOlderThread, activeMcpThread?.id, activeMcpThread?.call_count]);

  const filteredMcpCalls = React.useMemo(() => {
    if (activeMcpThread) {
      if (shouldFetchOlderThread && loadedMcpThread?.id === activeMcpThread.id) {
        return loadedMcpThread.calls;
      }
      const list = mcpCalls.filter((c) => c.thread_id === activeMcpThread.id);
      return [...list].reverse();
    }
    if (effectiveMcpThreads.length > 0) {
      return [];
    }
    const list = isTeamMode
      ? mcpCalls
      : mcpCalls.filter((c) => !c.agent_id || c.agent_id.toLowerCase() === activeAgent.id.toLowerCase());
    return [...list].reverse();
  }, [activeMcpThread, shouldFetchOlderThread, loadedMcpThread, mcpCalls, effectiveMcpThreads.length, isTeamMode, activeAgent.id]);

  const mcpLabelCount = activeMcpThread
    ? loadedMcpThread?.id === activeMcpThread.id
      ? loadedMcpThread.thread.call_count
      : activeMcpThread.call_count
    : filteredMcpCalls.length;

  const displayMcpThread =
    activeMcpThread && loadedMcpThread?.id === activeMcpThread.id
      ? loadedMcpThread.thread
      : activeMcpThread;

  const mcpThreadHeaderTitle = React.useMemo(() => {
    if (!displayMcpThread) return '';
    return deriveMcpThreadTitle(
      orderMcpCallsChronologically(filteredMcpCalls),
      displayMcpThread,
      lang
    );
  }, [displayMcpThread, filteredMcpCalls, lang]);

  const handleNewMcpThreadClick = async () => {
    if (creatingMcpThread) return;
    setCreatingMcpThread(true);
    try {
      let created: MCPThread | null = null;
      if (onNewMcpThread) {
        const res = await onNewMcpThread(activeAgent.id);
        if (res && typeof res === 'object' && 'id' in res) {
          created = res;
        }
      } else {
        const res = await newMcpThread(activeAgent.id);
        if (res.ok && res.data?.thread) {
          created = res.data.thread;
        }
      }
      if (created) {
        setLocalCreatedThread(created);
      }
      setStreamFilter('mcp');
    } finally {
      setCreatingMcpThread(false);
    }
  };

  const mcpThreadStorageKey =
    activeMcpThread?.id ||
    filteredMcpCalls[0]?.thread_id ||
    (isTeamMode ? 'team' : `agent:${activeAgent.id}`);
  const [manuallyClosedByThread, setManuallyClosedByThread] = React.useState<Record<string, string[]>>({});

  const closedMcpCallIds = React.useMemo(() => {
    const list = manuallyClosedByThread[mcpThreadStorageKey] ?? loadClosedMcpCallIds(mcpThreadStorageKey);
    return new Set(list);
  }, [manuallyClosedByThread, mcpThreadStorageKey]);

  const handleEndMcpRound = React.useCallback(
    (lastCallId: string) => {
      if (!lastCallId || !mcpThreadStorageKey) return;
      setManuallyClosedByThread((prev) => {
        const existing = prev[mcpThreadStorageKey] ?? loadClosedMcpCallIds(mcpThreadStorageKey);
        if (existing.includes(lastCallId)) return prev;
        const nextList = [...existing, lastCallId];
        saveClosedMcpCallIds(mcpThreadStorageKey, nextList);
        return { ...prev, [mcpThreadStorageKey]: nextList };
      });
    },
    [mcpThreadStorageKey]
  );

  const groupedMcpTurns = React.useMemo(
    () => groupMcpCallsIntoTurns(filteredMcpCalls, MCP_TURN_WINDOW_MS, closedMcpCallIds),
    [filteredMcpCalls, closedMcpCallIds]
  );

  const { allTeam, pickerEntries } = React.useMemo(() => {
    const permanent: AgentProfile[] = [];
    const ephemeral: AgentProfile[] = [];
    const seen = new Set<string>([leadAgent.id]);
    const permanentIds = new Set<string>([leadAgent.id]);
    for (const ag of agents) {
      if (seen.has(ag.id)) continue;
      seen.add(ag.id);
      if (ag.ephemeral) {
        ephemeral.push(ag);
      } else {
        permanentIds.add(ag.id);
        permanent.push(ag);
      }
    }
    for (const ag of hiredAgents) {
      if (seen.has(ag.id)) continue;
      seen.add(ag.id);
      ephemeral.push(ag);
    }
    const ordered = [leadAgent, ...permanent, ...ephemeral];
    return {
      allTeam: ordered,
      pickerEntries: ordered.map((ag) => ({
        agent: ag,
        isLead: ag.id === leadAgent.id || Boolean(ag.is_lead),
        isEphemeral: Boolean(ag.ephemeral || (!permanentIds.has(ag.id) && ag.ephemeral !== false)),
      })),
    };
  }, [leadAgent, agents, hiredAgents]);

  const effectiveJobs = React.useMemo<TaskJob[]>(() => {
    if (jobs.length === 0) return job ? [job] : [];
    if (!job) return jobs;
    let replaced = false;
    const next = jobs.map((j) => {
      if (j.id === job.id) {
        replaced = true;
        return job;
      }
      return j;
    });
    return replaced ? next : [job, ...next];
  }, [jobs, job]);

  const effectiveSessions = React.useMemo<SessionSummary[]>(() => {
    if (sessions.length === 0) return activeSession ? [activeSession] : [];
    if (!activeSession || sessions.some((s) => s.id === activeSession.id)) return sessions;
    return [activeSession, ...sessions];
  }, [sessions, activeSession]);

  const activityLabels = React.useMemo<Record<AgentActivity, string>>(
    () => ({
      working: formatAgentActivityLabel('working', lang),
      idle: formatAgentActivityLabel('idle', lang),
      awaiting: formatAgentActivityLabel('awaiting', lang),
      error: formatAgentActivityLabel('error', lang),
    }),
    [lang]
  );

  const teamActivities = React.useMemo(() => {
    const map = new Map<string, AgentActivity>();
    for (const ag of allTeam) {
      map.set(ag.id, deriveAgentActivity(ag.id, effectiveJobs, effectiveSessions, leadAgent.id));
    }
    return map;
  }, [allTeam, effectiveJobs, effectiveSessions, leadAgent.id]);

  const resolvedActiveAgent = React.useMemo(
    () =>
      resolveAgentProfileById({
        agentId: activeAgent.id,
        explicitName: activeAgent.name,
        agents: allTeam,
        leadAgent,
      }),
    [activeAgent.id, activeAgent.name, allTeam, leadAgent]
  );
  const isLeadActive = resolvedActiveAgent.isLead || Boolean(activeAgent.is_lead);
  const showTeamHeader = isTeamMode && isLeadActive;
  const headerAgent: AgentProfile = showTeamHeader
    ? leadAgent
    : {
        ...resolvedActiveAgent.profile,
        ...activeAgent,
        id: resolvedActiveAgent.profile.id || activeAgent.id,
        name: resolvedActiveAgent.displayName || activeAgent.name || activeAgent.id,
        avatar: activeAgent.avatar || resolvedActiveAgent.profile.avatar,
        expression: activeAgent.expression || resolvedActiveAgent.profile.expression,
        color: activeAgent.color || resolvedActiveAgent.profile.color,
      };
  const selectedPickerId = showTeamHeader ? leadAgent.id : headerAgent.id;
  const headerActivity = React.useMemo(
    () => teamActivities.get(headerAgent.id) ?? deriveAgentActivity(headerAgent.id, effectiveJobs, effectiveSessions, leadAgent.id),
    [teamActivities, headerAgent.id, effectiveJobs, effectiveSessions, leadAgent.id]
  );

  const handleAgentPickerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!agentPickerOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setAgentPickerOpen(true);
      }
      return;
    }
    const options = Array.from(
      agentPickerListboxRef.current?.querySelectorAll<HTMLElement>('[role="option"]') || []
    );
    if (options.length === 0) return;
    const activeIdx = options.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      options[(activeIdx + 1) % options.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      options[activeIdx <= 0 ? options.length - 1 : activeIdx - 1]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      options[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      options[options.length - 1]?.focus();
    }
  };

  const getAgentActivity = (agentId: string): AgentActivity =>
    teamActivities.get(agentId) ?? deriveAgentActivity(agentId, effectiveJobs, effectiveSessions, leadAgent.id);

  // Extract latest focus, checklist, agent messages, and hired agents from live events
  const liveInsights = React.useMemo(() => {
    let focus = '';
    let checklist: Array<{ id: string; title: string; status: string }> = [];
    const teamFeed: Array<{ key: string; actor: string; agentId?: string; message: string; stage: string; hired?: AgentProfile }> = [];
    for (const ev of events) {
      if (ev.data?.focus) focus = ev.data.focus;
      if (Array.isArray(ev.data?.checklist) && ev.data.checklist.length > 0) {
        checklist = ev.data.checklist;
      }
      if (ev.stage === 'agent_hired' && ev.data?.hired_agent) {
        teamFeed.push({
          key: `hired-${ev.seq}`,
          actor: ev.data.actor || ev.data.hired_agent.name,
          agentId: ev.data.agent_id,
          message: ev.message,
          stage: ev.stage,
          hired: ev.data.hired_agent,
        });
      } else if (['agent_message', 'agent_consult_start', 'worker_start', 'worker_done', 'verifying', 'verified'].includes(ev.stage)) {
        teamFeed.push({
          key: `msg-${ev.seq}`,
          actor: ev.data?.actor || leadAgent.name,
          agentId: ev.data?.agent_id,
          message: ev.message,
          stage: ev.stage,
        });
      }
    }
    if (!checklist.length && job?.report?.checklist?.length) {
      checklist = job.report.checklist;
    }
    return { focus, checklist, teamFeed };
  }, [events, job?.report?.checklist, leadAgent.name]);

  const liveMcpCall = React.useMemo(() => {
    return (
      mcpCalls.find((c) => {
        const st = (c.status || '').trim().toLowerCase();
        return st === 'running' || st === 'in_progress';
      }) || null
    );
  }, [mcpCalls]);

  const liveMcpThread = React.useMemo<MCPThread | null>(() => {
    if (!liveMcpCall) return null;
    if (liveMcpCall.thread_id) {
      const byId = effectiveMcpThreads.find((t) => t.id === liveMcpCall.thread_id);
      if (byId) return byId;
      const resolvedCallAgent = resolveAgentProfileById({
        agentId: liveMcpCall.agent_id || leadAgent.id,
        explicitName: liveMcpCall.agent_name,
        agents: allTeam,
        leadAgent,
      });
      return {
        id: liveMcpCall.thread_id,
        agent_id: liveMcpCall.agent_id || leadAgent.id,
        agent_name: resolvedCallAgent.displayName,
        title: liveMcpCall.prompt_text || liveMcpCall.summary || (lang === 'th' ? 'แชท MCP' : 'MCP chat'),
        started_at: liveMcpCall.timestamp || '',
        last_at: liveMcpCall.timestamp || '',
        call_count: 1,
      };
    }
    const callAgentId = (liveMcpCall.agent_id || '').trim();
    if (callAgentId) {
      const lower = callAgentId.toLowerCase();
      let mappedThreadId = mcpCurrentThreads[callAgentId] || '';
      if (!mappedThreadId) {
        for (const [k, v] of Object.entries(mcpCurrentThreads)) {
          if (k.toLowerCase() === lower && v) {
            mappedThreadId = v;
            break;
          }
        }
      }
      if (mappedThreadId) {
        const byMapped = effectiveMcpThreads.find((t) => t.id === mappedThreadId);
        if (byMapped) return byMapped;
      }
      const byAgent = effectiveMcpThreads.find((t) => t.agent_id.toLowerCase() === lower);
      if (byAgent) return byAgent;
    }
    if (effectiveMcpThreads[0]) return effectiveMcpThreads[0];
    const resolvedFallbackAgent = resolveAgentProfileById({
      agentId: callAgentId || leadAgent.id,
      explicitName: liveMcpCall.agent_name,
      agents: allTeam,
      leadAgent,
    });
    return {
      id: '',
      agent_id: callAgentId || leadAgent.id,
      agent_name: resolvedFallbackAgent.displayName,
      title: liveMcpCall.prompt_text || liveMcpCall.summary || (lang === 'th' ? 'แชท MCP' : 'MCP chat'),
      started_at: liveMcpCall.timestamp || '',
      last_at: liveMcpCall.timestamp || '',
      call_count: 1,
    };
  }, [liveMcpCall, effectiveMcpThreads, mcpCurrentThreads, allTeam, leadAgent, lang]);

  const latestMcp = filteredMcpCalls[filteredMcpCalls.length - 1];
  const latestStreamLen = events.length > 0 ? (events[events.length - 1]?.message?.length || 0) : 0;
  const scrollSignature = `${turns.length}|${events.length}|${latestStreamLen}|${job?.id || ''}|${job?.status || ''}|${isMcpView ? 'mcp' : 'chat'}|${filteredMcpCalls.length}|${latestMcp?.id || ''}|${latestMcp?.status || ''}|${latestMcp?.output?.length || 0}`;

  const scrollToBottom = React.useCallback((smooth = false, useSentinel = false) => {
    const el = scrollContainerRef.current;
    if (el) {
      if (smooth && typeof el.scrollTo === 'function') {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      } else {
        el.scrollTop = el.scrollHeight;
      }
      pinnedToBottomRef.current = true;
      setShowScrollToBottom(false);
      if (useSentinel) {
        endRef.current?.scrollIntoView?.({ behavior: smooth ? 'smooth' : 'auto', block: 'end' });
      }
      return;
    }
    endRef.current?.scrollIntoView?.({ behavior: smooth ? 'smooth' : 'auto', block: 'end' });
  }, []);

  const handleThreadScroll = React.useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const isNearBottom = distanceFromBottom <= 140;
    pinnedToBottomRef.current = isNearBottom;
    setShowScrollToBottom(!isNearBottom);
  }, []);

  React.useEffect(() => {
    if (!justSentRef.current && (!pinnedToBottomRef.current || highlightedTaskId)) return;
    const sentNow = justSentRef.current;
    const raf = window.requestAnimationFrame(() => {
      scrollToBottom(false, sentNow);
      if (sentNow) justSentRef.current = false;
    });
    return () => window.cancelAnimationFrame(raf);
  }, [scrollSignature, scrollToBottom, highlightedTaskId]);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const raw = draft.trim();
    if (!raw || sending) return;
    const prefix = attachedFiles.length > 0 ? `[Attached files: ${attachedFiles.join(', ')}]\n` : '';
    setDraft('');
    setAttachedFiles([]);
    setShowMentionMenu(false);
    pinnedToBottomRef.current = true;
    justSentRef.current = true;
    setShowScrollToBottom(false);
    setSending(true);
    try {
      await onSendMessage(prefix + raw);
      pinnedToBottomRef.current = true;
      justSentRef.current = true;
      window.requestAnimationFrame(() => scrollToBottom(false, true));
    } finally {
      setSending(false);
    }
  };

  const handleTextareaChange = (val: string) => {
    setDraft(val);
    const tail = val.slice(0, val.length);
    setShowMentionMenu(/(^|\s)@[^\s]*$/.test(tail));
  };

  const insertMention = (ag: AgentProfile) => {
    const next = draft.replace(/@[^\s]*$/, `@${ag.name} `);
    setDraft(next);
    setShowMentionMenu(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const text = e.dataTransfer?.getData('text/plain') || '';
    const fileNames: string[] = [];
    if (e.dataTransfer?.files?.length) {
      for (const f of Array.from(e.dataTransfer.files)) {
        if (f.name) fileNames.push(f.name);
      }
    } else if (text.trim()) {
      fileNames.push(text.trim());
    }
    if (fileNames.length) {
      setAttachedFiles((prev) => Array.from(new Set([...prev, ...fileNames])));
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files?.length) return;
    const names = Array.from(files)
      .map((f) => f.name)
      .filter(Boolean);
    if (names.length > 0) {
      setAttachedFiles((prev) => Array.from(new Set([...prev, ...names])));
    }
    e.target.value = '';
  };

  const findAgentMeta = (agentId?: string, actorName?: string): AgentProfile => {
    const usableExplicit = actorName && actorName !== 'Agent' ? actorName : '';
    if (!agentId && !usableExplicit) {
      return headerAgent;
    }
    const resolved = resolveAgentProfileById({
      agentId,
      explicitName: usableExplicit,
      agents: allTeam,
      leadAgent,
    });
    if (resolved.profile.id && resolved.displayName) {
      return {
        ...resolved.profile,
        id: resolved.profile.id,
        name: resolved.displayName,
      };
    }
    return leadAgent;
  };

  type MergedStreamItem =
    | { kind: 'turn'; key: string; sortMs: number; order: number; turn: TurnView; index: number }
    | { kind: 'active-job'; key: string; sortMs: number; order: number; job: TaskJob }
    | { kind: 'mcp'; key: string; sortMs: number; order: number; group: McpTurnGroup; mcpIdx: number };

  const mergedStreamItems = React.useMemo<MergedStreamItem[]>(() => {
    const items: MergedStreamItem[] = [];
    let order = 0;

    if (isMcpView) {
      for (let i = 0; i < groupedMcpTurns.length; i += 1) {
        const group = groupedMcpTurns[i];
        const sortMs =
          parseTimestampMs(group.startedAt) ||
          parseTimestampMs(group.endedAt) ||
          parseTimestampMs(group.calls[0]?.timestamp);
        items.push({
          kind: 'mcp',
          key: `mcp-${group.id}`,
          sortMs,
          order: order++,
          group,
          mcpIdx: i,
        });
      }
    } else {
      for (let i = 0; i < turns.length; i += 1) {
        const t = turns[i];
        const matchedJob =
          job && t.task_id && job.id === t.task_id
            ? job
            : t.task_id
              ? jobs.find((j) => j.id === t.task_id)
              : undefined;
        const sortMs =
          parseTimestampMs(t.timestamp) ||
          parseTimestampMs(matchedJob?.created_at) ||
          parseTimestampMs(matchedJob?.updated_at);
        items.push({
          kind: 'turn',
          key: `turn-${t.task_id || i}`,
          sortMs,
          order: order++,
          turn: t,
          index: i,
        });
      }
      if (job && !turns.some((t) => t.task_id === job.id)) {
        const sortMs =
          parseTimestampMs(job.created_at) ||
          parseTimestampMs(job.updated_at) ||
          Number.MAX_SAFE_INTEGER;
        items.push({
          kind: 'active-job',
          key: `job-${job.id}`,
          sortMs,
          order: order++,
          job,
        });
      }
    }

    items.sort((a, b) => a.sortMs - b.sortMs || a.order - b.order);
    return items;
  }, [isMcpView, groupedMcpTurns, turns, job, jobs]);

  const renderJobDetails = (cardAgent: AgentProfile = headerAgent) => {
    if (!job || isCancelledStatus(job.status)) return null;
    const visibleFeed = showAllFeed ? liveInsights.teamFeed : liveInsights.teamFeed.slice(-10);
    const showTeamPanel =
      isTeamMode &&
      (!job.agent_id || isLeadActive) &&
      (!job.report?.agent_id || job.report.agent_id === leadAgent.id);
    return (
      <div className="space-y-3">
        {showTeamPanel && (
          <TeamActivityPanel
            lang={lang}
            jobId={job.id}
            jobStatus={job.status}
            jobPassed={job.report?.passed}
            isRunning={isRunning}
            events={events}
            agents={agents}
            hiredAgents={hiredAgents}
            leadAgent={leadAgent}
            onSaveEphemeralAgent={onSaveEphemeralAgent}
          />
        )}
        {(isRunning || liveInsights.checklist.length > 0 || liveInsights.teamFeed.length > 0) && (
          <div>
            <button
              type="button"
              data-testid="task-trace-toggle"
              aria-expanded={traceExpanded}
              onClick={() => setTraceExpanded((v) => !v)}
              className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-[0.875rem] transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-800/60"
            >
              <div className="flex items-center gap-2 min-w-0">
                {isRunning ? (
                  <Loader2 className="size-4 shrink-0 animate-spin text-sky-400" />
                ) : (
                  <CheckCircle2 className={cn('size-4 shrink-0', job.status === 'failed' ? 'text-rose-400' : 'text-emerald-500 dark:text-emerald-400')} />
                )}
                <span
                  title={liveInsights.focus ? undefined : job.status}
                  className="truncate font-medium text-zinc-700 dark:text-zinc-200"
                >
                  {liveInsights.focus || `${cardAgent.name} · ${friendlyTaskStatus(job.status, lang)}`}
                </span>
              </div>
              <span className="flex items-center gap-1 shrink-0 text-[0.75rem] tabular-nums text-zinc-400 dark:text-zinc-500">
                <span>{events.length} events</span>
                {traceExpanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              </span>
            </button>

            {traceExpanded && (
              <div className="mt-1.5 ml-2.5 border-l border-zinc-200/80 pl-3.5 space-y-2.5 dark:border-zinc-800/80">
                {liveInsights.checklist.length > 0 && (
                  <div className="space-y-1.5">
                    {liveInsights.checklist.map((step) => (
                      <div key={step.id} className="flex items-center gap-2 text-[0.875rem]">
                        <span
                          className={cn(
                            'size-2 rounded-full shrink-0',
                            step.status === 'done'
                              ? 'bg-emerald-400'
                              : step.status === 'in_progress'
                                ? 'bg-sky-400 animate-pulse'
                                : step.status === 'failed'
                                  ? 'bg-rose-400'
                                  : 'bg-zinc-500'
                          )}
                        />
                        <span className={step.status === 'done' ? 'text-zinc-400 line-through' : 'text-zinc-700 dark:text-zinc-300'}>
                          {step.title}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {liveInsights.teamFeed.length > 0 && (
                  <div className="space-y-1.5 pt-0.5">
                    {liveInsights.teamFeed.length > 10 && !showAllFeed && (
                      <button
                        type="button"
                        onClick={() => setShowAllFeed(true)}
                        className="text-[11px] font-medium text-sky-500 hover:underline dark:text-sky-400"
                      >
                        {tr(`Show all ${liveInsights.teamFeed.length} team messages`, `แสดงข้อความทีมทั้งหมด (${liveInsights.teamFeed.length})`)}
                      </button>
                    )}
                    {visibleFeed.map((entry) => {
                      const ag = entry.hired || findAgentMeta(entry.agentId, entry.actor);
                      const agActivity = getAgentActivity(ag.id);
                      return (
                        <div
                          key={entry.key}
                          className={cn(
                            'flex items-start justify-between gap-2.5 rounded-lg px-2 py-1.5 text-[12px] transition-colors hover:bg-zinc-100/70 dark:hover:bg-zinc-800/40',
                            entry.hired && 'border-l-2 border-zinc-300 pl-2.5 dark:border-zinc-700'
                          )}
                        >
                          <div className="flex items-start gap-2 min-w-0 flex-1">
                            <AgentAvatar
                              avatar={profileToAvatarConfig(ag)}
                              size="xs"
                              className="mt-0.5"
                              activity={agActivity}
                              activityLabel={activityLabels[agActivity]}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="font-medium text-zinc-900 dark:text-zinc-100">{ag.name}</span>
                                {entry.hired && (
                                  <span className="rounded bg-zinc-200/80 px-1.5 py-0.5 text-[11px] font-medium text-zinc-600 dark:bg-zinc-800/60 dark:text-zinc-400">
                                    {tr('Auto-hired', 'จ้างชั่วคราว')}
                                  </span>
                                )}
                              </div>
                              <MarkdownContent
                                content={entry.message}
                                agents={allTeam}
                                onOpenFile={onOpenFile}
                                onSelectAgent={onSelectAgent}
                                className="mt-0.5 text-[13px] leading-relaxed"
                              />
                            </div>
                          </div>
                          {entry.hired && (
                            <button
                              type="button"
                              onClick={() => void onSaveEphemeralAgent(entry.hired!)}
                              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-sky-500/15 px-2 py-1 text-[11px] font-medium text-sky-600 hover:bg-sky-500/25 dark:text-sky-400"
                            >
                              <UserPlus className="size-3" />
                              <span>{tr('Save to Team', 'บันทึกเข้าทีม')}</span>
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {isRunning && (() => {
          const lastStream = [...events].reverse().find((ev) => ev.stage === 'token_stream' && ev.message);
          if (!lastStream) return null;
          return (
            <div className="ml-2 border-l-2 border-sky-500/40 pl-3 py-1 text-[12px]">
              <div className="mb-1 flex items-center gap-1.5 font-medium text-sky-600 dark:text-sky-300">
                <Loader2 className="size-3 animate-spin" />
                <span className="apw-shimmer-text">{tr('Streaming response...', 'กำลังสตรีมคำตอบสด...')}</span>
              </div>
              <p className="whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-zinc-700 dark:text-zinc-200">
                {lastStream.message}
                <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-sky-400 align-middle" />
              </p>
            </div>
          );
        })()}

        {liveInsights.focus && (
          <ThinkingReasoningBlock lang={lang} reasoning={liveInsights.focus} defaultOpen={isRunning} />
        )}

        {liveInsights.checklist.length > 0 && (
          <ChainOfThoughtStepper
            lang={lang}
            steps={liveInsights.checklist.map((step) => ({
              id: step.id,
              label: step.title,
              status: step.status,
            }))}
            defaultOpen={isRunning}
          />
        )}

        {(job.report?.modified_files?.length || 0) > 0 && (
          <InlineFileTree
            lang={lang}
            files={job.report!.modified_files!}
            title={tr('Modified Files Tree', 'File Tree · ไฟล์ที่แก้ไข')}
            onOpenFile={onOpenFile}
            defaultOpen={false}
          />
        )}

        {(job.report?.applied || (job.report?.modified_files?.length || 0) > 0) && (
          <CommitBadgeCard
            lang={lang}
            commit={{
              branch: status?.workspace ? status.workspace.split(/[/\\]/).filter(Boolean).pop() : 'workspace',
              hash: job.id ? job.id.slice(0, 8) : undefined,
              subject: job.report?.applied
                ? tr('Applied to workspace', 'Apply ลงโปรเจกต์แล้ว')
                : friendlyTaskStatus(job.status, lang),
              subjectTitle: job.report?.applied ? undefined : job.status,
              dirty: !job.report?.applied && (job.report?.modified_files?.length || 0) > 0,
            }}
            onOpenInspector={onOpenInspector}
          />
        )}

        {job.error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-[0.875rem] text-rose-400">
            {job.error}
          </div>
        )}
      </div>
    );
  };

  const renderModifiedBar = () => {
    const jobCancelled = isCancelledStatus(job?.status);
    const runCommands = jobCancelled ? [] : (job?.report?.run_commands || []);
    const runningSessions = jobCancelled ? [] : (terminalState?.sessions || []).filter((s) => s.status === 'running');
    const hasModified = Boolean(job && !jobCancelled && (job.report?.modified_files?.length || 0) > 0);
    if (!hasModified && runCommands.length === 0 && runningSessions.length === 0 && !applyError) return null;

    return (
      <div className="space-y-2">
        {applyError && (
          <div
            data-testid="apply-error-banner"
            role="alert"
            className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-[0.875rem] text-rose-400"
          >
            <span>{applyError}</span>
            {onClearApplyError && (
              <button
                type="button"
                aria-label="Dismiss apply error"
                onClick={onClearApplyError}
                className="rounded p-0.5 text-rose-300 hover:bg-rose-500/20"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
        )}
        {hasModified && job && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-zinc-200/70 bg-zinc-50/70 px-4 py-3 dark:border-zinc-800/70 dark:bg-zinc-900/45">
            <div className="text-[0.875rem] tabular-nums text-zinc-600 dark:text-zinc-300">
              <strong className="font-semibold text-zinc-900 dark:text-zinc-100">{job.report!.modified_files!.length}</strong>{' '}
              {tr('file(s) modified in worktree', 'ไฟล์ที่แก้ใน worktree')}
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="secondary" data-testid="review-diff-btn" onClick={onOpenInspector}>
                {tr('Review Diff', 'ดู Diff')}
              </Button>
              {(isReadyStatus(job.status) ||
                job.status === 'applying' ||
                (applying && !isCancelledStatus(job.status) && job.status !== 'succeeded')) &&
                !job.report?.applied && (
                  <Button
                    size="sm"
                    variant="accent"
                    data-testid="apply-task-btn"
                    disabled={applying || job.status === 'applying'}
                    onClick={() => void onApplyJob(job.id)}
                  >
                    {(applying || job.status === 'applying') && <Loader2 className="size-3 animate-spin" />}
                    <span>
                      {applying || job.status === 'applying'
                        ? tr('Applying...', 'กำลัง Apply...')
                        : tr('Apply to Repo', 'Apply ลง Repo')}
                    </span>
                  </Button>
                )}
            </div>
          </div>
        )}

        {(runCommands.length > 0 || runningSessions.length > 0) && (
          <div className="rounded-2xl border border-zinc-200/70 bg-zinc-50/70 px-4 py-3 space-y-2.5 dark:border-zinc-800/70 dark:bg-zinc-900/45">
            {runningSessions.map((sess) => {
              const primaryUrl = sess.urls?.[0] || (sess.port ? `http://localhost:${sess.port}` : '');
              return (
                <div key={sess.id} className="flex flex-wrap items-center justify-between gap-2 text-[0.875rem]">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="size-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                    <Terminal className="size-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
                    <code className="truncate font-mono text-zinc-900 dark:text-zinc-100">{sess.command}</code>
                    {primaryUrl && (
                      <button
                        type="button"
                        onClick={() => onOpenURL?.(primaryUrl)}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-medium text-sky-600 hover:bg-sky-500/10 dark:text-sky-400"
                      >
                        <span>{primaryUrl}</span>
                        <ExternalLink className="size-3" />
                      </button>
                    )}
                  </div>
                  {onStopTerminal && (
                    <Button size="sm" variant="danger" disabled={terminalBusy} onClick={() => void onStopTerminal(sess.id)}>
                      <Square className="size-3" />
                      <span>{tr('Stop', 'หยุด')}</span>
                    </Button>
                  )}
                </div>
              );
            })}
            {runCommands
              .filter((rc) => !runningSessions.some((s) => s.command.startsWith(rc.command)))
              .map((rc, i) => (
                <div key={`${rc.command}-${i}`} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <code className="font-mono text-zinc-800 dark:text-zinc-200">{rc.command}</code>
                    {rc.purpose && <span className="ml-2 text-zinc-500">— {rc.purpose}</span>}
                  </div>
                  {status?.trusted && onStartTerminal && (
                    <Button
                      size="sm"
                      variant="accent"
                      disabled={terminalBusy}
                      onClick={() => void onStartTerminal({ command: rc.command, dir: rc.dir, port: rc.port, source: 'run_command' })}
                    >
                      <Play className="size-3" />
                      <span>{tr('Run Now', 'รันเลย')}</span>
                    </Button>
                  )}
                </div>
              ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className="flex min-h-0 flex-1 flex-col bg-white dark:bg-[#0c0c0f]"
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
    >
      {/* Chat Header */}
      <header
        data-testid="workspace-header"
        className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-zinc-200/70 px-5 dark:border-zinc-800/70"
      >
        <div ref={agentPickerRef} onKeyDown={handleAgentPickerKeyDown} className="relative min-w-0">
          <button
            ref={agentPickerBtnRef}
            type="button"
            data-testid="workspace-agent-picker"
            aria-haspopup="listbox"
            aria-expanded={agentPickerOpen}
            title={tr('Switch agent', 'สลับ Agent')}
            onClick={() => setAgentPickerOpen((v) => !v)}
            className="flex min-w-0 items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-zinc-100/80 dark:hover:bg-zinc-800/60"
          >
            <AgentAvatar
              avatar={profileToAvatarConfig(headerAgent)}
              size="sm"
              activity={headerActivity}
              activityLabel={activityLabels[headerActivity]}
            />
            <span className="truncate text-[1.09375rem] font-semibold text-zinc-900 dark:text-white">
              {showTeamHeader ? `${leadAgent.name} + Agent Team` : headerAgent.name}
            </span>
            {(showTeamHeader || headerAgent.is_lead || headerAgent.id === leadAgent.id) && (
              <Crown
                aria-label="CEO"
                className="size-4 shrink-0 text-zinc-400 dark:text-zinc-500"
              />
            )}
            <ChevronDown className="size-4 shrink-0 text-zinc-400" />
          </button>

          {agentPickerOpen && (
            <div
              data-testid="workspace-agent-picker-menu"
              className="absolute left-0 top-full z-30 mt-1.5 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-zinc-200/80 bg-white p-1.5 shadow-md dark:border-zinc-800/80 dark:bg-[#141419]"
            >
              <div
                ref={agentPickerListboxRef}
                role="listbox"
                aria-label={tr('Agents', 'Agent')}
                className="max-h-72 space-y-0.5 overflow-y-auto"
              >
                {pickerEntries.map(({ agent: ag, isLead, isEphemeral }) => {
                  const isSelected = selectedPickerId === ag.id;
                  const agActivity = getAgentActivity(ag.id);
                  return (
                    <div
                      key={ag.id}
                      data-testid="workspace-agent-picker-row"
                      className="flex items-center gap-1"
                    >
                      <button
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        data-testid="workspace-agent-option"
                        data-agent-id={ag.id}
                        onClick={() => {
                          onSelectAgent(ag);
                          setAgentPickerOpen(false);
                        }}
                        className={cn(
                          'flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors',
                          isSelected
                            ? 'bg-sky-500/12 text-sky-700 dark:text-sky-300'
                            : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800/70'
                        )}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <AgentAvatar
                            avatar={profileToAvatarConfig(ag)}
                            size="xs"
                            activity={agActivity}
                            activityLabel={activityLabels[agActivity]}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-[0.875rem] font-medium text-zinc-900 dark:text-zinc-100">
                                {ag.name}
                              </span>
                              {isLead && (
                                <Crown
                                  data-testid="workspace-agent-lead-crown"
                                  aria-label="CEO"
                                  className="size-3.5 shrink-0 text-zinc-400 dark:text-zinc-500"
                                />
                              )}
                              {isEphemeral && (
                                <span className="shrink-0 rounded bg-zinc-200/80 px-1.5 py-0.5 text-[0.6875rem] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
                                  {tr('Temporary', 'ชั่วคราว')}
                                </span>
                              )}
                            </div>
                            <p className="truncate text-[0.75rem] text-zinc-500 dark:text-zinc-400">
                              {ag.role || ag.provider || (isLead ? 'CEO Orchestrator' : 'Specialist')}
                            </p>
                          </div>
                        </div>
                        {isSelected && <Check className="size-3.5 shrink-0 text-sky-500 dark:text-sky-400" />}
                      </button>

                      {isEphemeral && (
                        <button
                          type="button"
                          data-testid="workspace-agent-save-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            void onSaveEphemeralAgent(ag);
                          }}
                          className="shrink-0 rounded-md bg-sky-500/15 px-2 py-1 text-[0.75rem] font-medium text-sky-600 hover:bg-sky-500/25 dark:text-sky-400"
                        >
                          {tr('Save', 'บันทึก')}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="my-1 border-t border-zinc-200/70 dark:border-zinc-800/70" />

              <div className="space-y-0.5">
                <button
                  type="button"
                  data-testid="workspace-agent-picker-manage"
                  onClick={() => {
                    setAgentPickerOpen(false);
                    onOpenSection('agents');
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[0.875rem] font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800/70"
                >
                  <Settings2 className="size-4 shrink-0 text-zinc-400" />
                  <span>{tr('Manage Agents…', 'จัดการ Agent…')}</span>
                </button>
                <button
                  type="button"
                  data-testid="workspace-agent-picker-new"
                  onClick={() => {
                    setAgentPickerOpen(false);
                    onOpenSection('new-agent');
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[0.875rem] font-medium text-sky-600 hover:bg-sky-500/10 dark:text-sky-400"
                >
                  <UserPlus className="size-4 shrink-0" />
                  <span>{tr('+ New Agent', '+ สร้าง Agent')}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        <div ref={moreMenuRef} className="relative shrink-0">
          <button
            type="button"
            data-testid="workspace-more-menu"
            aria-haspopup="menu"
            aria-expanded={moreMenuOpen}
            aria-label={tr('Workspace options', 'ตัวเลือกพื้นที่ทำงาน')}
            onClick={() => setMoreMenuOpen((v) => !v)}
            className="grid size-9 place-items-center rounded-xl text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <MoreHorizontal className="size-4.5" />
          </button>

          {moreMenuOpen && (
            <div
              data-testid="workspace-more-popover"
              role="menu"
              className="absolute right-0 top-full z-30 mt-1.5 w-64 overflow-hidden rounded-xl border border-zinc-200/80 bg-white p-1.5 shadow-md dark:border-zinc-800/80 dark:bg-[#141419]"
            >
              <div className="px-2 py-1.5">
                <label
                  htmlFor="workspace-run-mode-select"
                  className="mb-1 block text-[0.75rem] font-medium text-zinc-500 dark:text-zinc-400"
                >
                  {tr('Run mode', 'โหมดการทำงาน')}
                </label>
                <select
                  id="workspace-run-mode-select"
                  data-testid="run-mode-select"
                  value={runMode}
                  onChange={(e) => onChangeRunMode(e.target.value as RunMode)}
                  className="h-8 w-full rounded-lg border border-zinc-200/80 bg-zinc-50 px-2.5 text-[0.8125rem] font-medium text-zinc-800 dark:border-zinc-800/80 dark:bg-zinc-900 dark:text-zinc-200"
                >
                  <option value="execute">{tr('Execute · Auto-Verify', 'Execute · แก้ + Verify จนผ่าน')}</option>
                  <option value="preview">{tr('Preview · Worktree Diff', 'Preview · ดู Diff ก่อน')}</option>
                  <option value="review">{tr('Review Only', 'Review อย่างเดียว')}</option>
                  <option value="unverified">{tr('Unverified Patch', 'แก้โดยไม่รันคำสั่ง')}</option>
                </select>
              </div>

              <div className="my-1 border-t border-zinc-200/70 dark:border-zinc-800/70" />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMoreMenuOpen(false);
                  onOpenSection('visual');
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[0.875rem] font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800/70"
              >
                <Sparkles className="size-4 text-zinc-400" />
                <span>{tr('Visual Pod', '3D Pod')}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMoreMenuOpen(false);
                  onOpenSection('graph');
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[0.875rem] font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800/70"
              >
                <GitBranch className="size-4 text-zinc-400" />
                <span>{tr('Graph', 'กราฟ')}</span>
              </button>

              <div className="my-1 border-t border-zinc-200/70 dark:border-zinc-800/70" />

              {status?.trusted ? (
                <div
                  data-testid="workspace-trusted-status"
                  className="flex items-center gap-2 px-2.5 py-2 text-[0.875rem] text-zinc-600 dark:text-zinc-300"
                >
                  <ShieldCheck className="size-4 shrink-0 text-emerald-500" />
                  <span>Trusted</span>
                </div>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    void onTrustWorkspace();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[0.875rem] font-medium text-amber-600 hover:bg-amber-500/10 dark:text-amber-400"
                >
                  <ShieldAlert className="size-4 shrink-0" />
                  <span>{tr('Not trusted · Trust Repo', 'ยังไม่เชื่อถือ · เชื่อถือ Repo')}</span>
                </button>
              )}

              {isMcpView && displayMcpThread && (
                <>
                  <div className="my-1 border-t border-zinc-200/70 dark:border-zinc-800/70" />
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="mcp-thread-delete-menu-item"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onDeleteMcpThread?.(displayMcpThread.id);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[0.875rem] font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                  >
                    <Trash2 className="size-4 shrink-0" />
                    <span>{tr('Delete this chat', 'ลบแชทนี้')}</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Scrollable Thread Canvas */}
      <div
        ref={scrollContainerRef}
        onScroll={handleThreadScroll}
        className="relative flex-1 overflow-y-auto overflow-x-hidden px-5 py-7 sm:px-8"
      >
        <div className="mx-auto w-full max-w-[780px] min-w-0 space-y-8">
          {/* MCP thread controls (only in MCP thread view) */}
          {isMcpView && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                data-testid="mcp-thread-count-label"
                className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-3 py-1 text-[0.8125rem] font-medium text-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
              >
                <PlugZap className="size-3.5 text-zinc-500 dark:text-zinc-400" />
                <span>MCP ({mcpLabelCount})</span>
              </span>

              <button
                type="button"
                data-testid="new-mcp-chat-btn"
                disabled={creatingMcpThread}
                onClick={() => void handleNewMcpThreadClick()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[0.8125rem] font-medium text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-200"
              >
                <Plus className="size-3.5" />
                <span>{tr('New MCP chat', 'แชท MCP ใหม่')}</span>
              </button>
            </div>
          )}

          {/* Unobtrusive live MCP activity pill when viewing a session */}
          {!isMcpView && liveMcpCall && (() => {
            const liveWaitingApproval = hasPendingApprovalForMcpAgent({
              approvals,
              agentId: liveMcpCall.agent_id,
              leadAgentId: leadAgent.id,
            });
            return (
              <div
                data-testid="mcp-live-banner"
                className={cn(
                  'flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-2.5 text-[0.875rem]',
                  liveWaitingApproval
                    ? 'border-amber-500/35 bg-amber-50/90 text-amber-800 dark:border-amber-500/30 dark:bg-[#1a1610] dark:text-amber-200'
                    : 'border-zinc-200/70 bg-zinc-50/80 text-zinc-700 dark:border-zinc-800/70 dark:bg-zinc-900/50 dark:text-zinc-200'
                )}
              >
                <div className="flex min-w-0 items-center gap-2">
                  {liveWaitingApproval ? (
                    <ShieldAlert className="size-3.5 shrink-0 text-amber-500 dark:text-amber-400" aria-hidden="true" />
                  ) : (
                    <span className="size-2 shrink-0 rounded-full bg-sky-400 animate-pulse" aria-hidden="true" />
                  )}
                  <span className={cn('truncate font-medium', !liveWaitingApproval && 'apw-shimmer-text')}>
                    {liveWaitingApproval
                      ? tr('Waiting for your approval', 'รอคุณอนุมัติ')
                      : tr('Gemini is working via MCP', 'Gemini กำลังทำงานผ่าน MCP')}
                  </span>
                  {(liveMcpCall.agent_name || liveMcpCall.agent_id) && (
                    <span className="hidden truncate text-[0.8125rem] text-zinc-500 sm:inline dark:text-zinc-400">
                      ·{' '}
                      {
                        resolveAgentProfileById({
                          agentId: liveMcpCall.agent_id,
                          explicitName: liveMcpCall.agent_name,
                          agents: allTeam,
                          leadAgent,
                        }).displayName
                      }
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  data-testid="mcp-live-open-btn"
                  onClick={() => {
                    if (liveMcpThread && onSelectMcpThread) {
                      onSelectMcpThread(liveMcpThread);
                    } else {
                      setStreamFilter('mcp');
                    }
                  }}
                  className="shrink-0 rounded-lg bg-zinc-200/80 px-3 py-1 text-[0.8125rem] font-medium text-zinc-800 transition-colors hover:bg-zinc-300/80 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
                >
                  {tr('Open', 'เปิดดู')}
                </button>
              </div>
            );
          })()}

          {!isMcpView && mergedStreamItems.length === 0 && (
            <div data-testid="workspace-empty-state" className="flex min-h-[42vh] items-center justify-center text-center">
              <p className="text-[0.96875rem] text-zinc-500 dark:text-zinc-400">
                {tr('Type a message below to start working with your AI team.', 'พิมพ์คำสั่งด้านล่างเพื่อเริ่มทำงานกับทีมผู้ช่วย AI')}
              </p>
            </div>
          )}

          {(() => {
            const renderChatTurnEntry = ({
              entryKey,
              instruction,
              turnId,
              turnAgentId,
              isActiveTurn,
              turnJob,
              turnApplied,
              turnSuccess,
              turnSummary,
              requireCardContent,
            }: {
              entryKey: string;
              instruction: string;
              turnId: string;
              turnAgentId?: string;
              isActiveTurn: boolean;
              turnJob?: TaskJob;
              turnApplied: boolean;
              turnSuccess: boolean;
              turnSummary: string;
              requireCardContent: boolean;
            }) => {
              const explicitCardAgentId = (
                turnJob?.agent_id ||
                turnJob?.report?.agent_id ||
                turnAgentId ||
                ''
              ).trim();
              const cardAgent: AgentProfile = explicitCardAgentId
                ? (() => {
                    const resolved = resolveAgentProfileById({
                      agentId: explicitCardAgentId,
                      explicitName: turnJob?.report?.agent_name,
                      agents: allTeam,
                      leadAgent,
                    });
                    return {
                      ...resolved.profile,
                      id: resolved.profile.id || explicitCardAgentId,
                      name:
                        resolved.displayName ||
                        turnJob?.report?.agent_name ||
                        explicitCardAgentId,
                    };
                  })()
                : headerAgent;
              const rawStatus = turnJob?.status || (turnApplied ? 'succeeded' : '');
              const normalizedRawStatus = rawStatus.trim().toLowerCase();
              const turnCancelled = Boolean(turnJob && isCancelledStatus(turnJob.status));
              const turnQueued = normalizedRawStatus === 'queued';
              const turnRunning = isActiveTurn
                ? isRunning
                : Boolean(turnJob && isRunningStatus(turnJob.status));
              const turnWaitingApproval = Boolean(
                turnRunning && !turnQueued && hasPendingApprovalForTask({ approvals, taskId: turnId })
              );
              const effectiveApplied = !turnCancelled && Boolean(turnApplied || turnJob?.report?.applied);
              const effectiveSuccess =
                !turnCancelled &&
                Boolean(
                  turnSuccess ||
                    (turnJob &&
                      (isReadyStatus(turnJob.status) ||
                        turnJob.status === 'succeeded' ||
                        turnJob.report?.passed))
                );
              const effectiveSummary = turnCancelled ? '' : turnSummary || turnJob?.report?.summary || '';
              const statusText = turnCancelled
                ? tr('Discarded', 'ทิ้งแล้ว')
                : turnWaitingApproval
                  ? tr('Waiting for your approval', 'รอคุณอนุมัติ')
                  : turnQueued
                    ? friendlyTaskStatus('queued', lang)
                    : turnRunning
                      ? tr('Running...', 'กำลังทำงาน...')
                      : effectiveApplied
                        ? 'Applied'
                        : effectiveSuccess
                          ? 'Verified'
                          : turnJob?.status
                            ? friendlyTaskStatus(turnJob.status, lang)
                            : 'Ended';
              const statusClass = turnCancelled
                ? 'text-zinc-500 dark:text-zinc-400'
                : turnWaitingApproval
                  ? 'font-medium text-amber-600 dark:text-amber-400'
                  : turnQueued
                    ? 'font-medium text-zinc-500 dark:text-zinc-400'
                    : turnRunning
                      ? 'apw-shimmer-text font-medium'
                      : effectiveSuccess || effectiveApplied
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : turnJob && isPreviewStatus(turnJob.status)
                          ? 'text-amber-500 dark:text-amber-400'
                          : 'text-rose-500 dark:text-rose-400';
              const showCard = !requireCardContent || Boolean(effectiveSummary || isActiveTurn || turnCancelled);

              return (
                <div key={entryKey} data-testid="conversation-turn" className="space-y-5">
                  <div className="flex justify-end">
                    <div className="max-w-[80%] whitespace-pre-wrap rounded-3xl bg-zinc-100/90 px-5 py-3.5 text-[0.96875rem] leading-[1.6] text-zinc-900 dark:bg-zinc-800/75 dark:text-zinc-100">
                      {instruction}
                    </div>
                  </div>
                  {showCard && (
                    <div
                      data-testid={turnId ? 'task-card' : undefined}
                      data-task-id={turnId || undefined}
                      className={cn(
                        'flex items-start gap-3.5 transition-shadow',
                        highlightedTaskId &&
                          turnId === highlightedTaskId &&
                          '-m-2 rounded-xl bg-sky-500/5 p-2 ring-2 ring-sky-500/70'
                      )}
                    >
                      <AgentAvatar avatar={profileToAvatarConfig(cardAgent)} size="sm" className="mt-0.5" />
                      <div className="min-w-0 flex-1 space-y-3">
                        <div className="flex items-center gap-2 text-[0.875rem] text-zinc-500">
                          <span className="font-semibold text-zinc-900 dark:text-zinc-100">{cardAgent.name}</span>
                          <span>·</span>
                          <span
                            data-testid="task-status"
                            title={rawStatus || undefined}
                            className={statusClass}
                          >
                            {statusText}
                          </span>
                        </div>
                        {turnCancelled ? (
                          <p className="text-[0.875rem] text-zinc-400 dark:text-zinc-500">
                            {tr('Changes in this task were discarded.', 'ทิ้งการแก้ไขในงานนี้แล้ว')}
                          </p>
                        ) : (
                          <>
                            {isActiveTurn && renderJobDetails(cardAgent)}
                            {effectiveSummary && (
                              <MarkdownContent
                                content={effectiveSummary}
                                agents={allTeam}
                                onOpenFile={onOpenFile}
                                onSelectAgent={onSelectAgent}
                              />
                            )}
                            {isActiveTurn && renderModifiedBar()}
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            };

            const renderMcpGroupItem = (group: McpTurnGroup, mcpIdx: number) => {
              if (group.isHandoff || (group.calls.length === 1 && isMcpHandoffCall(group.calls[0]))) {
                return (
                  <McpHandoffBubble
                    key={group.id}
                    lang={lang}
                    call={group.calls[0]}
                    allAgents={allTeam}
                    leadAgent={leadAgent}
                  />
                );
              }
              const callAgent = findAgentMeta(group.agentId, group.agentName);
              const lastCallId = group.calls[group.calls.length - 1]?.id || '';
              const isTurnLatest = (!activeMcpThread || isCurrentMcpThread) && mcpIdx === groupedMcpTurns.length - 1;
              const waitingForApproval =
                isTurnLatest &&
                hasPendingApprovalForMcpAgent({
                  approvals,
                  agentId: group.agentId || callAgent.id,
                  leadAgentId: leadAgent.id,
                });
              return (
                <McpGroupedTurnCard
                  key={group.id}
                  lang={lang}
                  group={group}
                  agent={callAgent}
                  allAgents={allTeam}
                  leadAgent={leadAgent}
                  isLatest={isTurnLatest}
                  isManuallyClosed={Boolean(lastCallId && closedMcpCallIds.has(lastCallId))}
                  waitingForApproval={waitingForApproval}
                  onEndRound={handleEndMcpRound}
                  onOpenFile={onOpenFile}
                  onSelectAgent={onSelectAgent}
                  onOpenInspector={onOpenInspector}
                />
              );
            };

            if (isMcpView) {
              return (
                <div className="space-y-7 pt-2" data-testid="mcp-chat-history-stream">
                  <TimelineMarker
                    label={
                      displayMcpThread
                        ? `MCP · ${mcpThreadHeaderTitle || tr('MCP chat', 'แชท MCP')}`
                        : tr('External MCP Agent Activity', 'ประวัติการทำงานจาก MCP ภายนอก')
                    }
                    badge={`${groupedMcpTurns.length} ${tr('turns', 'รอบ')} · ${mcpLabelCount} ${tr('calls', 'คำสั่ง')}`}
                    tone="zinc"
                  />
                  {groupedMcpTurns.length === 0 ? (
                    <p
                      data-testid="mcp-empty-state"
                      className="py-12 text-center text-[0.9375rem] text-zinc-500 dark:text-zinc-400"
                    >
                      {loadingMcpThread ? (
                        <span className="apw-shimmer-text">{tr('Loading MCP thread…', 'กำลังโหลดแชท MCP…')}</span>
                      ) : (
                        tr('Waiting for Gemini to call this agent…', 'รอ Gemini เรียกใช้ agent นี้…')
                      )}
                    </p>
                  ) : (
                    mergedStreamItems.map((item) =>
                      item.kind === 'mcp' ? renderMcpGroupItem(item.group, item.mcpIdx) : null
                    )
                  )}
                </div>
              );
            }

            return mergedStreamItems.map((item) => {
              if (item.kind === 'mcp') {
                return renderMcpGroupItem(item.group, item.mcpIdx);
              }
              if (item.kind === 'turn') {
                const t = item.turn;
                const isActiveTurn = Boolean(job && t.task_id && job.id === t.task_id);
                const matchedJob = isActiveTurn
                  ? job || undefined
                  : t.task_id
                    ? jobs.find((j) => j.id === t.task_id)
                    : undefined;
                return renderChatTurnEntry({
                  entryKey: item.key,
                  instruction: t.instruction,
                  turnId: t.task_id || '',
                  turnAgentId: t.agent_id || matchedJob?.agent_id || matchedJob?.report?.agent_id,
                  isActiveTurn,
                  turnJob: matchedJob,
                  turnApplied: t.applied,
                  turnSuccess: t.success,
                  turnSummary: t.summary,
                  requireCardContent: true,
                });
              }
              return renderChatTurnEntry({
                entryKey: item.key,
                instruction: item.job.instruction,
                turnId: item.job.id,
                turnAgentId: item.job.agent_id || item.job.report?.agent_id,
                isActiveTurn: true,
                turnJob: item.job,
                turnApplied: Boolean(item.job.report?.applied),
                turnSuccess: Boolean(item.job.report?.passed),
                turnSummary: item.job.report?.summary || '',
                requireCardContent: false,
              });
            });
          })()}

          <div ref={endRef} />
        </div>
      </div>

      {/* Floating Scroll-to-Bottom Button when user scrolled up */}
      {showScrollToBottom && (
        <div className="pointer-events-none relative mx-auto w-full max-w-[780px]">
          <button
            type="button"
            onClick={() => scrollToBottom(true)}
            className="pointer-events-auto absolute right-4 bottom-3 z-20 inline-flex items-center gap-1.5 rounded-full border border-zinc-200/80 bg-white/95 px-3.5 py-1.5 text-[0.8125rem] font-medium text-zinc-700 shadow-md backdrop-blur-xs transition-colors hover:bg-zinc-100 dark:border-zinc-700/80 dark:bg-zinc-900/95 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <ChevronDown className="size-3.5 text-sky-400" />
            <span>{tr('Scroll to latest', 'เลื่อนลงล่างสุด')}</span>
          </button>
        </div>
      )}

      {/* Docked Bottom-Center Composer Pill */}
      <div className="bg-white px-5 pt-2 pb-5 sm:px-8 dark:bg-[#0c0c0f]">
        <div className="relative mx-auto max-w-[780px]">
          {showMentionMenu && (
            <div className="absolute bottom-full left-0 mb-2 w-72 rounded-xl border border-zinc-200/80 bg-white p-1.5 shadow-md dark:border-zinc-800/80 dark:bg-[#14151b]">
              {allTeam.map((ag) => {
                const agActivity = getAgentActivity(ag.id);
                return (
                  <button
                    key={ag.id}
                    type="button"
                    onClick={() => insertMention(ag)}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[0.875rem] hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  >
                    <AgentAvatar
                      avatar={profileToAvatarConfig(ag)}
                      size="xs"
                      activity={agActivity}
                      activityLabel={activityLabels[agActivity]}
                    />
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-zinc-900 dark:text-white">@{ag.name}</p>
                      <p className="truncate text-[0.75rem] text-zinc-500">{ag.role || ag.provider || 'Agent'}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {attachedFiles.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5 px-2">
              {attachedFiles.map((f) => (
                <span key={f} className="inline-flex items-center gap-1 rounded-full border border-zinc-200/80 bg-zinc-100 px-2.5 py-0.5 font-mono text-[0.75rem] text-zinc-800 dark:border-zinc-700/80 dark:bg-zinc-900 dark:text-zinc-200">
                  <Paperclip className="size-3" /> {f}
                  <button
                    type="button"
                    aria-label={`Remove ${f}`}
                    onClick={() => setAttachedFiles((prev) => prev.filter((item) => item !== f))}
                    className="ml-0.5 rounded-full p-0.5 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-white"
                  >
                    <X className="size-2.5" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <ChatApprovalDock
            lang={lang}
            approvals={approvals}
            mcpStatus={mcpStatus}
            agents={allTeam}
            leadAgent={leadAgent}
            onDecideApproval={onDecideApproval}
            onMcpAction={onMcpAction}
          />

          <form
            onSubmit={handleSubmit}
            className="min-h-[56px] rounded-[28px] border border-zinc-200/80 bg-zinc-50/85 px-3 py-2 transition-colors focus-within:border-sky-500/50 dark:border-white/[0.08] dark:bg-[#14151b]"
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={handleFileSelect}
            />
            <div className="flex items-end gap-2">
              <button
                type="button"
                data-testid="composer-attach-btn"
                onClick={() => fileInputRef.current?.click()}
                aria-label={tr('Attach files', 'แนบไฟล์')}
                title={tr('Attach files', 'แนบไฟล์')}
                className="grid size-9 shrink-0 place-items-center rounded-full text-zinc-500 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100"
              >
                <Paperclip className="size-4" />
              </button>

              <textarea
                data-testid="composer-input"
                rows={1}
                value={draft}
                onChange={(e) => handleTextareaChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSubmit();
                  }
                }}
                placeholder={
                  isRunning
                    ? showTeamHeader
                      ? tr('Steer the running CEO & team live (Enter to steer)...', 'พิมพ์สั่งแทรก/ปรับทิศทางทีมที่กำลังรันอยู่ได้ทันที...')
                      : tr(`Message ${headerAgent.name}...`, `ส่งข้อความถึง ${headerAgent.name}...`)
                    : showTeamHeader
                      ? tr('Ask the CEO & Agent Team to build, refactor, or verify (@ to tag an agent)...', 'สั่งงานทีม CEO แก้โค้ด สร้างฟีเจอร์ หรือพิมพ์ @ เพื่อแท็ก Agent...')
                      : tr(`Chat with ${headerAgent.name} or ask for a task...`, `คุยกับ ${headerAgent.name} หรือสั่งงาน...`)
                }
                className="min-h-[38px] max-h-40 flex-1 resize-none bg-transparent py-1.5 text-[0.96875rem] leading-[1.6] text-zinc-900 placeholder:text-zinc-400 focus:outline-none dark:text-zinc-100 dark:placeholder:text-zinc-500"
              />

              <div className="flex shrink-0 items-center gap-1.5">
                {isRunning && job && (
                  <button
                    type="button"
                    onClick={() => void onCancelJob(job.id)}
                    className="inline-flex h-9 items-center gap-1 rounded-full border border-rose-500/35 bg-rose-500/10 px-3 text-[0.8125rem] font-medium text-rose-500 hover:bg-rose-500/20 dark:text-rose-400"
                  >
                    <RotateCcw className="size-3.5" />
                    <span>{tr('Stop', 'หยุด')}</span>
                  </button>
                )}
                <button
                  type="submit"
                  data-testid="composer-send-btn"
                  disabled={!draft.trim() || sending}
                  aria-label="Send message"
                  className="grid size-9 place-items-center rounded-full bg-sky-600 text-white transition-colors hover:bg-sky-500 disabled:opacity-30 dark:bg-sky-500 dark:hover:bg-sky-400"
                >
                  <ArrowUp className="size-4" />
                </button>
              </div>
            </div>

            <div className="mt-1 flex items-center justify-between gap-2 pl-11 pr-2">
              <button
                type="button"
                onClick={onToggleTeamMode}
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.75rem] font-medium transition-colors',
                  isTeamMode
                    ? 'bg-sky-500/10 text-sky-600 hover:bg-sky-500/15 dark:text-sky-300'
                    : 'text-zinc-500 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:bg-zinc-800/70'
                )}
              >
                <Users className="size-3" />
                <span>{isTeamMode ? tr('Team Mode: ON', 'โหมดทีม: เปิด') : tr('Direct Mode', 'คุยเดี่ยว')}</span>
              </button>
              <span className="hidden text-[0.75rem] text-zinc-400 sm:inline dark:text-zinc-500">
                {activeAgent.provider || status?.brain1_model || 'auto'}
              </span>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
