import * as React from 'react';
import {
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Crown,
  ExternalLink,
  GitBranch,
  Loader2,
  Paperclip,
  Play,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { Button, cn } from '../framework/primitives';
import { fetchMcpThread, isPreviewStatus, isReadyStatus, newMcpThread, type AgentProfile, type MCPCallLog, type MCPThread, type SessionSummary, type StatusPayload, type TaskEvent, type TaskJob, type TerminalStatePayload, type TurnView } from '../lib/api';
import { deriveAgentActivity, formatAgentActivityLabel, RUNNING_TASK_STATUSES, type AgentActivity } from '../lib/agentActivity';
import type { LangMode, RunMode, WorkspaceSection } from '../types/workspace';
import { AgentAvatar, profileToAvatarConfig } from './AgentAvatar';
import { MarkdownContent } from './MarkdownMessage';
import { TeamActivityPanel } from './TeamActivityPanel';
import {
  ChainOfThoughtStepper,
  CommitBadgeCard,
  InlineFileTree,
  McpGroupedTurnCard,
  ThinkingReasoningBlock,
  TimelineMarker,
  groupMcpCallsIntoTurns,
} from './RichAgentTraceCard';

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
  mcpFocusSeq = 0,
  onNewMcpThread,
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
  mcpFocusSeq?: number;
  onNewMcpThread?: (agentId: string) => Promise<MCPThread | null | void> | void;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const [draft, setDraft] = React.useState('');
  const [sending, setSending] = React.useState(false);
  const [showMentionMenu, setShowMentionMenu] = React.useState(false);
  const [attachedFiles, setAttachedFiles] = React.useState<string[]>([]);
  const [traceExpanded, setTraceExpanded] = React.useState(true);
  const [showAllFeed, setShowAllFeed] = React.useState(false);
  const [streamFilter, setStreamFilter] = React.useState<'all' | 'chat' | 'mcp'>('all');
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
  const endRef = React.useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const pinnedToBottomRef = React.useRef(true);
  const [showScrollToBottom, setShowScrollToBottom] = React.useState(false);

  React.useEffect(() => {
    if (mcpFocusSeq > prevMcpFocusSeqRef.current) {
      prevMcpFocusSeqRef.current = mcpFocusSeq;
      setStreamFilter('mcp');
    }
  }, [mcpFocusSeq]);

  React.useEffect(() => {
    if (selectedMcpThreadId !== prevSelectedMcpThreadIdRef.current) {
      prevSelectedMcpThreadIdRef.current = selectedMcpThreadId;
      if (localCreatedThread && selectedMcpThreadId !== localCreatedThread.id) {
        setLocalCreatedThread(null);
      }
    }
  }, [selectedMcpThreadId, localCreatedThread]);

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

  const groupedMcpTurns = React.useMemo(() => groupMcpCallsIntoTurns(filteredMcpCalls), [filteredMcpCalls]);

  const allTeam = React.useMemo(() => {
    const out: AgentProfile[] = [leadAgent];
    const seen = new Set<string>([leadAgent.id]);
    for (const ag of [...agents, ...hiredAgents]) {
      if (!seen.has(ag.id)) {
        seen.add(ag.id);
        out.push(ag);
      }
    }
    return out;
  }, [leadAgent, agents, hiredAgents]);

  const isRunning = Boolean(job && RUNNING_TASK_STATUSES.includes((job.status || '').toLowerCase()));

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

  const headerAgent = isTeamMode ? leadAgent : activeAgent;
  const headerActivity = React.useMemo(
    () => teamActivities.get(headerAgent.id) ?? deriveAgentActivity(headerAgent.id, effectiveJobs, effectiveSessions, leadAgent.id),
    [teamActivities, headerAgent.id, effectiveJobs, effectiveSessions, leadAgent.id]
  );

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

  const latestMcp = filteredMcpCalls[filteredMcpCalls.length - 1];
  const latestStreamLen = events.length > 0 ? (events[events.length - 1]?.message?.length || 0) : 0;
  const scrollSignature = `${turns.length}|${events.length}|${latestStreamLen}|${job?.status || ''}|${filteredMcpCalls.length}|${latestMcp?.id || ''}|${latestMcp?.status || ''}|${latestMcp?.output?.length || 0}`;

  const scrollToBottom = React.useCallback((smooth = false) => {
    const el = scrollContainerRef.current;
    if (el) {
      if (smooth && typeof el.scrollTo === 'function') {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      } else {
        el.scrollTop = el.scrollHeight;
      }
      pinnedToBottomRef.current = true;
      setShowScrollToBottom(false);
      return;
    }
    endRef.current?.scrollIntoView?.({ behavior: smooth ? 'smooth' : 'auto' });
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
    if (!pinnedToBottomRef.current) return;
    const raf = window.requestAnimationFrame(() => {
      scrollToBottom(false);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [scrollSignature, scrollToBottom]);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const raw = draft.trim();
    if (!raw || sending) return;
    const prefix = attachedFiles.length > 0 ? `[Attached files: ${attachedFiles.join(', ')}]\n` : '';
    setDraft('');
    setAttachedFiles([]);
    setShowMentionMenu(false);
    setSending(true);
    try {
      await onSendMessage(prefix + raw);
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

  const findAgentMeta = (agentId?: string, actorName?: string): AgentProfile => {
    if (agentId) {
      const m = allTeam.find((a) => a.id === agentId);
      if (m) return m;
    }
    if (actorName) {
      const lower = actorName.toLowerCase();
      const m = allTeam.find((a) => a.name.toLowerCase() === lower);
      if (m) return m;
    }
    return leadAgent;
  };

  const renderJobDetails = () => {
    if (!job) return null;
    const visibleFeed = showAllFeed ? liveInsights.teamFeed : liveInsights.teamFeed.slice(-10);
    return (
      <div className="space-y-3">
        {isTeamMode && (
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
          <div className="rounded-2xl border border-zinc-200 bg-zinc-50/80 overflow-hidden dark:border-white/[0.08] dark:bg-[#13141a]">
            <button
              type="button"
              onClick={() => setTraceExpanded((v) => !v)}
              className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-xs"
            >
              <div className="flex items-center gap-2 min-w-0">
                {isRunning ? (
                  <Loader2 className="size-3.5 shrink-0 animate-spin text-sky-400" />
                ) : (
                  <CheckCircle2 className={cn('size-3.5 shrink-0', job.status === 'failed' ? 'text-rose-400' : 'text-emerald-400')} />
                )}
                <span className="truncate font-semibold text-zinc-900 dark:text-zinc-100">
                  {liveInsights.focus || `${leadAgent.name} · ${job.status}`}
                </span>
              </div>
              <span className="flex items-center gap-1.5 shrink-0 font-mono text-[11px] tabular-nums text-zinc-400">
                <span>{events.length} events</span>
                {traceExpanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              </span>
            </button>

            {traceExpanded && (
              <div className="border-t border-zinc-200/80 px-4 py-3 space-y-3 dark:border-white/[0.06]">
                {liveInsights.checklist.length > 0 && (
                  <div className="space-y-1.5">
                    {liveInsights.checklist.map((step) => (
                      <div key={step.id} className="flex items-center gap-2 text-xs">
                        <span
                          className={cn(
                            'size-2 rounded-full shrink-0',
                            step.status === 'done'
                              ? 'bg-emerald-400'
                              : step.status === 'in_progress'
                                ? 'bg-sky-400 animate-pulse'
                                : step.status === 'failed'
                                  ? 'bg-rose-400'
                                  : 'bg-zinc-600'
                          )}
                        />
                        <span className={step.status === 'done' ? 'text-zinc-400 line-through' : 'text-zinc-800 dark:text-zinc-200'}>
                          {step.title}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {liveInsights.teamFeed.length > 0 && (
                  <div className="space-y-2 pt-1">
                    {liveInsights.teamFeed.length > 10 && !showAllFeed && (
                      <button
                        type="button"
                        onClick={() => setShowAllFeed(true)}
                        className="text-[11px] font-medium text-sky-400 hover:underline"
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
                            'flex items-start justify-between gap-2.5 rounded-xl border px-3 py-2 text-xs',
                            entry.hired
                              ? 'border-amber-500/35 bg-amber-500/[0.08]'
                              : 'border-zinc-200/70 bg-white dark:border-white/[0.05] dark:bg-[#0e0f14]'
                          )}
                        >
                          <div className="flex items-start gap-2.5 min-w-0 flex-1">
                            <AgentAvatar
                              avatar={profileToAvatarConfig(ag)}
                              size="xs"
                              className="mt-0.5"
                              activity={agActivity}
                              activityLabel={activityLabels[agActivity]}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="font-semibold text-zinc-900 dark:text-white">{ag.name}</span>
                                {entry.hired && (
                                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-amber-300">
                                    AUTO-HIRED (TEMP)
                                  </span>
                                )}
                              </div>
                              <MarkdownContent
                                content={entry.message}
                                agents={allTeam}
                                onOpenFile={onOpenFile}
                                onSelectAgent={onSelectAgent}
                                className="mt-1 text-[13px] leading-relaxed"
                              />
                            </div>
                          </div>
                          {entry.hired && (
                            <button
                              type="button"
                              onClick={() => void onSaveEphemeralAgent(entry.hired!)}
                              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-500/20 px-2 py-1 text-[11px] font-semibold text-emerald-400 hover:bg-emerald-500/30"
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
            <div className="rounded-xl border border-sky-500/25 bg-sky-500/[0.06] px-3.5 py-2.5 text-xs">
              <div className="mb-1 flex items-center gap-1.5 font-medium text-sky-500 dark:text-sky-300">
                <Loader2 className="size-3 animate-spin" />
                <span>{tr('Streaming response...', 'กำลังสตรีมคำตอบสด...')}</span>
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
              subject: job.report?.applied ? tr('Applied to workspace', 'Apply ลงโปรเจกต์แล้ว') : job.status,
              dirty: !job.report?.applied && (job.report?.modified_files?.length || 0) > 0,
            }}
            onOpenInspector={onOpenInspector}
          />
        )}

        {job.error && (
          <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-400">
            {job.error}
          </div>
        )}
      </div>
    );
  };

  const renderModifiedBar = () => {
    const runCommands = job?.report?.run_commands || [];
    const runningSessions = (terminalState?.sessions || []).filter((s) => s.status === 'running');
    const hasModified = Boolean(job && (job.report?.modified_files?.length || 0) > 0);
    if (!hasModified && runCommands.length === 0 && runningSessions.length === 0 && !applyError) return null;

    return (
      <div className="space-y-2">
        {applyError && (
          <div
            data-testid="apply-error-banner"
            role="alert"
            className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-400"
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
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 dark:border-zinc-800 dark:bg-[#13141a]">
            <div className="text-xs tabular-nums text-zinc-600 dark:text-zinc-300">
              <strong>{job.report!.modified_files!.length}</strong> {tr('file(s) modified in worktree', 'ไฟล์ที่แก้ใน worktree')}
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="secondary" data-testid="review-diff-btn" onClick={onOpenInspector}>
                {tr('Review Diff', 'ดู Diff')}
              </Button>
              {isReadyStatus(job.status) && !job.report?.applied && (
                <Button
                  size="sm"
                  variant="accent"
                  data-testid="apply-task-btn"
                  disabled={applying}
                  onClick={() => void onApplyJob(job.id)}
                >
                  {applying && <Loader2 className="size-3 animate-spin" />}
                  <span>{applying ? tr('Applying...', 'กำลัง Apply...') : tr('Apply to Repo', 'Apply ลง Repo')}</span>
                </Button>
              )}
            </div>
          </div>
        )}

        {(runCommands.length > 0 || runningSessions.length > 0) && (
          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-3.5 py-2.5 space-y-2">
            {runningSessions.map((sess) => {
              const primaryUrl = sess.urls?.[0] || (sess.port ? `http://localhost:${sess.port}` : '');
              return (
                <div key={sess.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="size-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                    <Terminal className="size-3.5 text-emerald-400 shrink-0" />
                    <code className="truncate font-mono text-zinc-900 dark:text-zinc-100">{sess.command}</code>
                    {primaryUrl && (
                      <button
                        type="button"
                        onClick={() => onOpenURL?.(primaryUrl)}
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-400 hover:bg-emerald-500/25"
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
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/80 px-4 py-2.5 dark:border-zinc-800/80">
        <div className="flex items-center gap-2.5 min-w-0">
          <AgentAvatar
            avatar={profileToAvatarConfig(headerAgent)}
            size="sm"
            activity={headerActivity}
            activityLabel={activityLabels[headerActivity]}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-sm font-semibold text-zinc-900 dark:text-white">
                {isTeamMode ? `${leadAgent.name} + Agent Team` : headerAgent.name}
              </span>
              {(isTeamMode || headerAgent.is_lead || headerAgent.id === leadAgent.id) && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-amber-400">
                  <Crown className="size-3" /> CEO
                </span>
              )}
            </div>
            <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
              {headerAgent.role || activeSession?.first_instruction || tr('Autonomous Engineering & Verification Team', 'ทีม Agent อัจฉริยะ วางแผน จ้างเพิ่ม และตรวจสอบจนจบ')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!status?.trusted && (
            <button
              type="button"
              onClick={() => void onTrustWorkspace()}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 text-[11px] font-medium text-amber-400 hover:bg-amber-500/20"
            >
              <ShieldAlert className="size-3.5" />
              <span>{tr('Trust Repo', 'เชื่อถือ Repo')}</span>
            </button>
          )}
          {status?.trusted && (
            <span className="hidden sm:inline-flex h-7 items-center gap-1 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 text-[11px] text-emerald-400">
              <ShieldCheck className="size-3.5" /> Trusted
            </span>
          )}

          <select
            data-testid="run-mode-select"
            value={runMode}
            onChange={(e) => onChangeRunMode(e.target.value as RunMode)}
            className="h-7 rounded-lg border border-zinc-200 bg-zinc-50 px-2 text-[11px] font-medium text-zinc-800 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
          >
            <option value="execute">{tr('Execute · Auto-Verify', 'Execute · แก้ + Verify จนผ่าน')}</option>
            <option value="preview">{tr('Preview · Worktree Diff', 'Preview · ดู Diff ก่อน')}</option>
            <option value="review">{tr('Review Only', 'Review อย่างเดียว')}</option>
            <option value="unverified">{tr('Unverified Patch', 'แก้โดยไม่รันคำสั่ง')}</option>
          </select>

          {(mcpCalls.length > 0 || effectiveMcpThreads.length > 0 || Boolean(activeMcpThread) || streamFilter !== 'all') && (
            <div className="inline-flex h-7 items-center rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 text-[11px] dark:border-zinc-800 dark:bg-zinc-900">
              {(
                [
                  ['all', tr('All', 'ทั้งหมด')],
                  ['chat', tr('Chat', 'แชท')],
                  ['mcp', `MCP (${mcpLabelCount})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStreamFilter(key)}
                  className={cn(
                    'rounded-md px-2 py-0.5 font-medium transition-colors',
                    streamFilter === key
                      ? 'bg-sky-500/20 text-sky-500 dark:text-sky-300'
                      : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            data-testid="new-mcp-chat-btn"
            disabled={creatingMcpThread}
            onClick={() => void handleNewMcpThreadClick()}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 text-[11px] font-medium text-sky-600 hover:bg-sky-500/20 disabled:opacity-50 dark:border-sky-500/30 dark:text-sky-300"
          >
            <Plus className="size-3" />
            <span>{tr('New MCP chat', 'แชท MCP ใหม่')}</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenSection('visual')}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <Sparkles className="size-3.5 text-sky-400" />
            <span>{tr('Visual Pod', '3D Pod')}</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenSection('graph')}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <GitBranch className="size-3.5 text-purple-400" />
            <span>{tr('Graph', 'กราฟ')}</span>
          </button>
        </div>
      </div>

      {/* Scrollable Thread Canvas */}
      <div
        ref={scrollContainerRef}
        onScroll={handleThreadScroll}
        className="relative flex-1 overflow-y-auto overflow-x-hidden px-4 py-6 sm:px-6"
      >
        <div className="mx-auto w-full max-w-3xl min-w-0 space-y-6">
          {streamFilter !== 'mcp' && turns.length === 0 && !job && filteredMcpCalls.length === 0 && !activeMcpThread && (
            <div className="flex flex-col items-center justify-center py-14 text-center space-y-4">
              <AgentAvatar
                avatar={profileToAvatarConfig(headerAgent)}
                size="xl"
                activity={headerActivity}
                activityLabel={activityLabels[headerActivity]}
              />
              <div className="space-y-2 max-w-lg">
                <h2 className="text-lg font-semibold text-zinc-900 dark:text-white">
                  {tr('Hi! How can your AI team help today?', 'สวัสดีครับ วันนี้อยากให้ทีมผู้ช่วย AI ช่วยเรื่องอะไรดี?')}
                </h2>
                <p className="text-sm leading-relaxed text-zinc-500 dark:text-zinc-400">
                  {tr(
                    'Just type what you want in plain language. Your CEO assistant will coordinate the team, check files, and summarize every change clearly for you.',
                    'พิมพ์บอกสิ่งที่ต้องการเป็นภาษาปกติได้เลย หัวหน้าทีมจะช่วยวางแผน กระจายงานให้ผู้ช่วยเฉพาะทาง และสรุปผลให้อ่านง่ายๆ ครับ'
                  )}
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2 pt-2">
                {[
                  tr('Explain this project in simple terms', 'ช่วยอธิบายโครงสร้างงานนี้ให้เข้าใจง่ายๆ'),
                  tr('Improve UI design & readability', 'ช่วยปรับหน้าตา UI ให้สวยและอ่านง่ายขึ้น'),
                  tr('Check for bugs and run tests', 'ช่วยตรวจหาบั๊กและทดสอบความถูกต้องให้หน่อย'),
                ].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => setDraft(sample)}
                    className="rounded-full border border-zinc-200 bg-zinc-50 px-3.5 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Previous & Active Session Turns */}
          {streamFilter !== 'mcp' && turns.map((t, idx) => {
            const isActiveTurn = Boolean(job && t.task_id && job.id === t.task_id);
            const turnRunning = isActiveTurn && isRunning;
            const effectiveApplied = Boolean(t.applied || (isActiveTurn && job?.report?.applied));
            const effectiveSuccess = Boolean(
              t.success ||
                (isActiveTurn && (isReadyStatus(job?.status) || job?.status === 'succeeded' || job?.report?.passed))
            );
            const effectiveSummary = t.summary || (isActiveTurn ? job?.report?.summary || '' : '');
            const statusText = turnRunning
              ? tr('Running...', 'กำลังทำงาน...')
              : effectiveApplied
                ? 'Applied'
                : effectiveSuccess
                  ? 'Verified'
                  : isActiveTurn && isPreviewStatus(job?.status)
                    ? 'Preview'
                    : 'Ended';
            const statusClass = turnRunning
              ? 'text-sky-400'
              : effectiveSuccess || effectiveApplied
                ? 'text-emerald-400'
                : isActiveTurn && isPreviewStatus(job?.status)
                  ? 'text-amber-400'
                  : 'text-rose-400';
            return (
              <div key={t.task_id || idx} data-testid="conversation-turn" className="space-y-4">
                <div className="flex justify-end">
                  <div className="max-w-[82%] rounded-2xl border border-zinc-200 bg-zinc-100 px-4 py-2.5 text-[15px] leading-relaxed text-zinc-900 dark:border-white/[0.08] dark:bg-[#17171d] dark:text-zinc-100">
                    {t.instruction}
                  </div>
                </div>
                {(effectiveSummary || isActiveTurn) && (
                  <div
                    data-testid={t.task_id ? 'task-card' : undefined}
                    data-task-id={t.task_id || undefined}
                    className="flex items-start gap-3.5"
                  >
                    <AgentAvatar avatar={profileToAvatarConfig(headerAgent)} size="sm" className="mt-0.5" />
                    <div className="min-w-0 flex-1 space-y-3">
                      <div className="flex items-center gap-2 text-xs text-zinc-500">
                        <span className="font-semibold text-zinc-900 dark:text-zinc-100">{headerAgent.name}</span>
                        <span>·</span>
                        <span data-testid="task-status" className={statusClass}>{statusText}</span>
                      </div>
                      {isActiveTurn && renderJobDetails()}
                      {effectiveSummary && (
                        <MarkdownContent
                          content={effectiveSummary}
                          agents={allTeam}
                          onOpenFile={onOpenFile}
                          onSelectAgent={onSelectAgent}
                        />
                      )}
                      {isActiveTurn && renderModifiedBar()}
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {/* Active / In-Flight Job Stream */}
          {streamFilter !== 'mcp' && job && !turns.some((t) => t.task_id === job.id) && (
            <div data-testid="conversation-turn" className="space-y-4">
              <div className="flex justify-end">
                <div className="max-w-[82%] rounded-2xl border border-zinc-200 bg-zinc-100 px-4 py-2.5 text-[15px] leading-relaxed text-zinc-900 dark:border-white/[0.08] dark:bg-[#17171d] dark:text-zinc-100">
                  {job.instruction}
                </div>
              </div>

              <div data-testid="task-card" data-task-id={job.id} className="flex items-start gap-3.5">
                <AgentAvatar avatar={profileToAvatarConfig(headerAgent)} size="sm" className="mt-0.5" />
                <div className="min-w-0 flex-1 space-y-3">
                  {renderJobDetails()}
                  {job.report?.summary && (
                    <MarkdownContent
                      content={job.report.summary}
                      agents={allTeam}
                      onOpenFile={onOpenFile}
                      onSelectAgent={onSelectAgent}
                    />
                  )}
                  {renderModifiedBar()}
                </div>
              </div>
            </div>
          )}

          {/* External MCP Conversation History (Grouped into clean Pipeline + Trace + Changed Files Turns) */}
          {streamFilter !== 'chat' && (groupedMcpTurns.length > 0 || Boolean(activeMcpThread) || streamFilter === 'mcp') && (
            <div className="space-y-6 pt-2" data-testid="mcp-chat-history-stream">
              <TimelineMarker
                label={
                  activeMcpThread
                    ? `MCP · ${activeMcpThread.title || tr('MCP chat', 'แชท MCP')}`
                    : tr('External MCP Agent Activity', 'ประวัติการทำงานจาก MCP ภายนอก')
                }
                badge={`${groupedMcpTurns.length} ${tr('turns', 'รอบ')} · ${mcpLabelCount} ${tr('calls', 'คำสั่ง')}`}
                tone="purple"
              />
              {groupedMcpTurns.length === 0 ? (
                <div
                  data-testid="mcp-empty-state"
                  className="rounded-2xl border border-dashed border-zinc-200 bg-zinc-50/70 px-6 py-10 text-center text-sm text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/40 dark:text-zinc-400"
                >
                  {loadingMcpThread
                    ? tr('Loading MCP thread…', 'กำลังโหลดแชท MCP…')
                    : tr('Waiting for Gemini to call this agent…', 'รอ Gemini เรียกใช้ agent นี้…')}
                </div>
              ) : (
                groupedMcpTurns.map((group, idx) => {
                  const callAgent = findAgentMeta(group.agentId, group.agentName);
                  return (
                    <McpGroupedTurnCard
                      key={group.id}
                      lang={lang}
                      group={group}
                      agent={callAgent}
                      allAgents={allTeam}
                      isLatest={(!activeMcpThread || isCurrentMcpThread) && idx === groupedMcpTurns.length - 1}
                      onOpenFile={onOpenFile}
                      onSelectAgent={onSelectAgent}
                      onOpenInspector={onOpenInspector}
                    />
                  );
                })
              )}
            </div>
          )}

          <div ref={endRef} />
        </div>
      </div>

      {/* Floating Scroll-to-Bottom Button when user scrolled up */}
      {showScrollToBottom && (
        <div className="pointer-events-none relative mx-auto w-full max-w-3xl">
          <button
            type="button"
            onClick={() => scrollToBottom(true)}
            className="pointer-events-auto absolute right-4 bottom-3 z-20 inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white/95 px-3 py-1.5 text-xs font-medium text-zinc-700 shadow-lg backdrop-blur-xs transition-colors hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900/95 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <ChevronDown className="size-3.5 text-sky-400" />
            <span>{tr('Scroll to latest', 'เลื่อนลงล่างสุด')}</span>
          </button>
        </div>
      )}

      {/* Floating Composer */}
      <div className="border-t border-zinc-200/70 bg-white px-4 py-3 sm:px-6 dark:border-zinc-800/70 dark:bg-[#0c0c0f]">
        <div className="relative mx-auto max-w-3xl">
          {showMentionMenu && (
            <div className="absolute bottom-full left-0 mb-2 w-72 rounded-2xl border border-zinc-200 bg-white p-1.5 shadow-2xl dark:border-zinc-800 dark:bg-[#14151b]">
              {allTeam.map((ag) => {
                const agActivity = getAgentActivity(ag.id);
                return (
                  <button
                    key={ag.id}
                    type="button"
                    onClick={() => insertMention(ag)}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  >
                    <AgentAvatar
                      avatar={profileToAvatarConfig(ag)}
                      size="xs"
                      activity={agActivity}
                      activityLabel={activityLabels[agActivity]}
                    />
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-zinc-900 dark:text-white">@{ag.name}</p>
                      <p className="truncate text-[10.5px] text-zinc-500">{ag.role || ag.provider || 'Agent'}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {attachedFiles.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {attachedFiles.map((f) => (
                <span key={f} className="inline-flex items-center gap-1 rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-0.5 font-mono text-[11px] text-zinc-200">
                  <Paperclip className="size-3" /> {f}
                  <button
                    type="button"
                    aria-label={`Remove ${f}`}
                    onClick={() => setAttachedFiles((prev) => prev.filter((item) => item !== f))}
                    className="ml-0.5 rounded-full p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                  >
                    <X className="size-2.5" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            className="rounded-2xl border border-zinc-200 bg-zinc-50 p-2.5 transition-colors focus-within:border-blue-500/60 dark:border-white/[0.1] dark:bg-[#13141a]"
          >
            <textarea
              data-testid="composer-input"
              rows={2}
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
                  ? tr('Steer the running CEO & team live (Enter to steer)...', 'พิมพ์สั่งแทรก/ปรับทิศทางทีมที่กำลังรันอยู่ได้ทันที...')
                  : tr('Ask the CEO & Agent Team to build, refactor, or verify (@ to tag an agent)...', 'สั่งงานทีม CEO แก้โค้ด สร้างฟีเจอร์ หรือพิมพ์ @ เพื่อแท็ก Agent...')
              }
              className="w-full resize-none bg-transparent px-1.5 text-[15px] leading-relaxed text-zinc-900 placeholder:text-zinc-500 focus:outline-none dark:text-zinc-100"
            />
            <div className="mt-1.5 flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onToggleTeamMode}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                    isTeamMode
                      ? 'border-sky-500/40 bg-sky-500/15 text-sky-400'
                      : 'border-zinc-200 bg-white text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400'
                  )}
                >
                  <Users className="size-3" />
                  <span>{isTeamMode ? tr('Team Mode: ON', 'โหมดทีม: เปิด') : tr('Direct Mode', 'คุยเดี่ยว')}</span>
                </button>
                <span className="hidden text-[11px] text-zinc-500 sm:inline">
                  {activeAgent.provider || status?.brain1_model || 'auto'}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                {isRunning && job && (
                  <button
                    type="button"
                    onClick={() => void onCancelJob(job.id)}
                    className="inline-flex h-8 items-center gap-1 rounded-xl border border-rose-500/40 bg-rose-500/10 px-2.5 text-xs font-medium text-rose-400 hover:bg-rose-500/20"
                  >
                    <RotateCcw className="size-3" />
                    <span>{tr('Stop', 'หยุด')}</span>
                  </button>
                )}
                <button
                  type="submit"
                  data-testid="composer-send-btn"
                  disabled={!draft.trim() || sending}
                  aria-label="Send message"
                  className="grid size-8 place-items-center rounded-xl bg-zinc-900 text-white hover:bg-zinc-700 disabled:opacity-35 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white"
                >
                  <ArrowUp className="size-4" />
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
