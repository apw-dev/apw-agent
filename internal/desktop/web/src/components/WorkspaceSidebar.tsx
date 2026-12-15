import * as React from 'react';
import {
  Check,
  ChevronDown,
  FolderOpen,
  PlugZap,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { cn } from '../framework/primitives';
import {
  formatMcpThreadParticipantsTitle,
  formatMcpThreadTeamChip,
  resolveAgentProfileById,
  resolveMcpThreadParticipants,
} from '../lib/agentIdentity';
import { RUNNING_TASK_STATUSES } from '../lib/agentActivity';
import type { AgentProfile, ApprovalsPayload, MCPCallLog, MCPThread, SessionSummary, StatusPayload, TaskJob } from '../lib/api';
import { hasPendingApprovalForMcpAgent, hasPendingApprovalForTask } from './ApprovalRequestCard';
import {
  deriveMcpThreadPreview,
  orderMcpCallsChronologically,
} from './RichAgentTraceCard';
import { chooseWorkspace, type ProjectFolderView } from '../lib/shell';
import { formatRelativeShort } from '../lib/time';
import type { HistorySelection, LangMode } from '../types/workspace';
import { AgentAvatar, profileToAvatarConfig } from './AgentAvatar';

function isLeadProfile(ag: AgentProfile, leadId: string): boolean {
  const lower = ag.id.toLowerCase();
  return (
    lower === leadId.toLowerCase() ||
    lower === 'ceo' ||
    Boolean(ag.is_lead || ag.tier === 'ceo' || ag.tier === 'lead')
  );
}

function resolveSessionRowMeta(
  sess: SessionSummary,
  agents: AgentProfile[],
  leadAgent: AgentProfile,
  tr: (en: string, th: string) => string
): { who: string; avatarProfile: Partial<AgentProfile> } {
  const rawAgent = (sess.agent || '').trim();
  const resolved = resolveAgentProfileById({
    agentId: rawAgent,
    agents,
    leadAgent,
  });

  if (sess.kind === 'group' || !rawAgent || resolved.isLead) {
    return {
      who: tr('CEO + team', 'CEO + ทีม'),
      avatarProfile: leadAgent,
    };
  }
  return {
    who: resolved.displayName,
    avatarProfile: resolved.profile,
  };
}

export function WorkspaceSidebar({
  lang,
  status,
  projects,
  leadAgent,
  agents = [],
  sessions,
  sessionNames = {},
  historySelection,
  activeSessionId,
  onSelectSession,
  onDeleteSession,
  onNewChat,
  onSwitchWorkspace,
  mcpThreads = [],
  mcpCalls = [],
  jobs = [],
  approvals = null,
  leadAgentId,
  activeMcpThreadId = '',
  onSelectMcpThread,
  onDeleteMcpThread,
}: {
  lang: LangMode;
  status: StatusPayload | null;
  projects: ProjectFolderView[];
  leadAgent: AgentProfile;
  agents?: AgentProfile[];
  sessions: SessionSummary[];
  sessionNames?: Record<string, string>;
  historySelection?: HistorySelection;
  activeSessionId: string;
  onSelectSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
  onNewChat: (agentId?: string, chatName?: string) => void;
  onSwitchWorkspace: (dir: string) => Promise<void>;
  mcpThreads?: MCPThread[];
  mcpCalls?: MCPCallLog[];
  jobs?: TaskJob[];
  approvals?: ApprovalsPayload | null;
  leadAgentId?: string;
  activeMcpThreadId?: string;
  onSelectMcpThread?: (thread: MCPThread) => void;
  onDeleteMcpThread?: (id: string) => void;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const [filter, setFilter] = React.useState('');
  const [projectMenuOpen, setProjectMenuOpen] = React.useState(false);
  const projectMenuRef = React.useRef<HTMLDivElement | null>(null);

  // New chat modal dialog state
  const [newChatDialogOpen, setNewChatDialogOpen] = React.useState(false);
  const [newChatName, setNewChatName] = React.useState('');
  const [newChatAgentSearch, setNewChatAgentSearch] = React.useState('');
  const [selectedAgentIds, setSelectedAgentIds] = React.useState<string[]>([]);

  React.useEffect(() => {
    if (!projectMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (projectMenuRef.current && !projectMenuRef.current.contains(e.target as Node)) {
        setProjectMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setProjectMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('click', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('click', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [projectMenuOpen]);

  React.useEffect(() => {
    if (projects.length === 0) {
      setProjectMenuOpen(false);
    }
  }, [projects.length]);

  React.useEffect(() => {
    if (!newChatDialogOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNewChatDialogOpen(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [newChatDialogOpen]);

  const nonLeadAgents = React.useMemo(
    () => agents.filter((ag) => ag.id.toLowerCase() !== leadAgent.id.toLowerCase()),
    [agents, leadAgent.id]
  );

  const dialogAgentEntries = React.useMemo(() => {
    const all = [leadAgent, ...nonLeadAgents];
    const q = newChatAgentSearch.trim().toLowerCase();
    if (!q) return all;
    return all.filter((ag) => {
      const isLead = ag.id.toLowerCase() === leadAgent.id.toLowerCase();
      return (
        ag.name.toLowerCase().includes(q) ||
        (ag.role || '').toLowerCase().includes(q) ||
        ag.id.toLowerCase() === q ||
        (isLead && ('ceo + team'.includes(q) || 'ceo + ทีม'.includes(q)))
      );
    });
  }, [leadAgent, nonLeadAgents, newChatAgentSearch]);

  const openNewChatDialog = () => {
    setNewChatName('');
    setNewChatAgentSearch('');
    setSelectedAgentIds([]);
    setNewChatDialogOpen(true);
  };

  const toggleDialogAgent = (agentId: string) => {
    setSelectedAgentIds((prev) =>
      prev.includes(agentId) ? prev.filter((id) => id !== agentId) : [...prev, agentId]
    );
  };

  const allDialogAgents = React.useMemo(
    () => [leadAgent, ...nonLeadAgents],
    [leadAgent, nonLeadAgents]
  );

  const dialogTargetResolution = React.useMemo(() => {
    if (selectedAgentIds.length === 1) {
      const chosenId = selectedAgentIds[0];
      const matched = allDialogAgents.find((a) => a.id === chosenId);
      const isLeadSelected = matched
        ? isLeadProfile(matched, leadAgent.id)
        : chosenId.toLowerCase() === leadAgent.id.toLowerCase() || chosenId.toLowerCase() === 'ceo';
      return {
        isTeam: isLeadSelected,
        agentId: isLeadSelected ? leadAgent.id : chosenId,
      };
    }
    return {
      isTeam: true,
      agentId: leadAgent.id,
    };
  }, [selectedAgentIds, allDialogAgents, leadAgent.id]);

  const handleCreateChatFromDialog = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmedName = newChatName.trim();
    const targetId = dialogTargetResolution.agentId;
    setNewChatDialogOpen(false);
    if (trimmedName) {
      onNewChat(targetId, trimmedName);
    } else {
      onNewChat(targetId);
    }
  };

  const filteredSessions = React.useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => {
      const rawAgent = (s.agent || '').trim();
      const matched = rawAgent
        ? agents.find((a) => a.id.toLowerCase() === rawAgent.toLowerCase())
        : undefined;
      const customTitle = sessionNames[s.id] || s.title || '';
      return (
        customTitle.toLowerCase().includes(q) ||
        (s.first_instruction || '').toLowerCase().includes(q) ||
        (s.last_instruction || '').toLowerCase().includes(q) ||
        rawAgent.toLowerCase().includes(q) ||
        (matched?.name || '').toLowerCase().includes(q)
      );
    });
  }, [sessions, agents, sessionNames, filter]);

  const mcpCallsByThread = React.useMemo(() => {
    const grouped = new Map<string, MCPCallLog[]>();
    for (const call of mcpCalls) {
      if (!call.thread_id) continue;
      const existing = grouped.get(call.thread_id);
      if (existing) {
        existing.push(call);
      } else {
        grouped.set(call.thread_id, [call]);
      }
    }
    for (const [tid, list] of grouped.entries()) {
      grouped.set(tid, orderMcpCallsChronologically(list));
    }
    return grouped;
  }, [mcpCalls]);

  const filteredMcpThreads = React.useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return mcpThreads;
    return mcpThreads.filter((t) => {
      const participants = resolveMcpThreadParticipants({
        thread: t,
        agents,
        leadAgent,
      });
      const participantTitle = formatMcpThreadParticipantsTitle(participants, lang);
      const teamChipLabel = formatMcpThreadTeamChip(participants);
      const threadCalls = mcpCallsByThread.get(t.id) || [];
      const rowPreview = deriveMcpThreadPreview(threadCalls, t, lang);
      return (
        (t.title || '').toLowerCase().includes(q) ||
        rowPreview.toLowerCase().includes(q) ||
        (t.agent_name || '').toLowerCase().includes(q) ||
        (t.agent_id || '').toLowerCase().includes(q) ||
        participantTitle.toLowerCase().includes(q) ||
        teamChipLabel.toLowerCase().includes(q) ||
        participants.some(
          (p) => p.id.toLowerCase().includes(q) || p.displayName.toLowerCase().includes(q)
        )
      );
    });
  }, [mcpThreads, mcpCallsByThread, agents, leadAgent, filter, lang]);

  const combinedThreads = React.useMemo(() => {
    const items: Array<
      | { kind: 'session'; sortTime: number; session: SessionSummary }
      | { kind: 'mcp'; sortTime: number; thread: MCPThread }
    > = [
      ...filteredSessions.map((session) => ({
        kind: 'session' as const,
        sortTime: Date.parse(session.updated_at || '') || 0,
        session,
      })),
      ...filteredMcpThreads.map((thread) => ({
        kind: 'mcp' as const,
        sortTime: Date.parse(thread.last_at || thread.started_at || '') || 0,
        thread,
      })),
    ];
    items.sort((a, b) => b.sortTime - a.sortTime);
    return items;
  }, [filteredSessions, filteredMcpThreads]);

  const wsName =
    (status?.workspace || 'workspace').split(/[/\\]/).filter(Boolean).pop() || 'APW Workspace';
  const effectiveLeadId = (leadAgentId || leadAgent?.id || '').trim();

  return (
    <aside
      data-testid="workspace-sidebar"
      className="flex h-full flex-col border-r border-zinc-200/70 bg-zinc-50/50 dark:border-zinc-800/70 dark:bg-[#0d0d11]"
    >
      {/* Workspace Project Switcher */}
      <div
        ref={projectMenuRef}
        className="relative shrink-0 border-b border-zinc-200/70 px-3 py-2.5 dark:border-zinc-800/70"
      >
        <button
          type="button"
          data-testid="project-menu-trigger"
          onClick={() => {
            if (projects.length === 0) {
              void chooseWorkspace();
            } else {
              setProjectMenuOpen((v) => !v);
            }
          }}
          title={tr('Open repository folder (Ctrl+O)', 'เปิดโฟลเดอร์โปรเจกต์ (Ctrl+O)')}
          aria-haspopup={projects.length > 0 ? 'menu' : undefined}
          aria-expanded={projects.length > 0 ? projectMenuOpen : undefined}
          className="flex h-10 w-full items-center justify-between gap-2 rounded-xl px-2.5 text-left transition-colors hover:bg-zinc-200/55 dark:hover:bg-zinc-800/60"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <AgentAvatar avatar={profileToAvatarConfig(leadAgent)} size="xs" />
            <span className="truncate text-[0.9375rem] font-semibold text-zinc-900 dark:text-white">
              {wsName}
            </span>
          </span>
          <ChevronDown className="size-4 shrink-0 text-zinc-400" />
        </button>

        {projectMenuOpen && projects.length > 0 && (
          <div
            data-testid="project-menu"
            role="menu"
            className="absolute left-3 right-3 top-full z-30 mt-1 overflow-hidden rounded-xl border border-zinc-200/80 bg-white p-1.5 shadow-md dark:border-zinc-800/80 dark:bg-[#141419]"
          >
            <div className="max-h-60 space-y-0.5 overflow-y-auto">
              {projects.map((p) => {
                const projectWaitingApproval = Boolean(
                  p.active && p.running && (approvals?.pending?.length || 0) > 0
                );
                return (
                  <button
                    key={p.path}
                    type="button"
                    role="menuitem"
                    data-active={p.active ? 'true' : undefined}
                    onClick={() => {
                      setProjectMenuOpen(false);
                      void onSwitchWorkspace(p.path);
                    }}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[0.875rem] transition-colors',
                      p.active
                        ? 'bg-sky-500/12 font-semibold text-sky-600 dark:text-sky-300'
                        : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/70'
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {p.active ? (
                        <Check className="size-3.5 shrink-0 text-sky-500 dark:text-sky-300" />
                      ) : (
                        <span className="size-3.5 shrink-0" />
                      )}
                      <span
                        className={cn(
                          'truncate',
                          projectWaitingApproval
                            ? 'font-medium text-amber-600 dark:text-amber-400'
                            : p.running && 'apw-shimmer-text'
                        )}
                      >
                        {p.name}
                      </span>
                    </span>
                    {projectWaitingApproval ? (
                      <span className="size-2 shrink-0 rounded-full bg-amber-500 dark:bg-amber-400" />
                    ) : p.running ? (
                      <span className="size-2 shrink-0 rounded-full bg-sky-400 animate-pulse" />
                    ) : null}
                  </button>
                );
              })}
            </div>
            <div className="my-1 border-t border-zinc-200/70 dark:border-zinc-800/70" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setProjectMenuOpen(false);
                void chooseWorkspace();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[0.875rem] font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/70"
            >
              <FolderOpen className="size-4 shrink-0 text-zinc-400" />
              <span className="truncate">{tr('Open folder… (Ctrl+O)', 'เปิดโฟลเดอร์… (Ctrl+O)')}</span>
            </button>
          </div>
        )}
      </div>

      {/* Search & New Chat Controls */}
      <div className="shrink-0 px-3 pt-3 pb-2">
        <div className="flex items-center gap-1.5">
          <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-full border border-zinc-200/80 bg-white/80 px-3 transition-colors focus-within:border-sky-500/50 dark:border-zinc-800/80 dark:bg-zinc-900/60">
            <Search className="size-4 shrink-0 text-zinc-400" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={tr('Filter threads & agents...', 'กรองประวัติแชท...')}
              className="w-full bg-transparent text-[0.875rem] text-zinc-900 placeholder:text-zinc-400 focus:outline-none dark:text-zinc-100 dark:placeholder:text-zinc-500"
            />
          </div>

          <button
            type="button"
            data-testid="new-conversation-btn"
            onClick={() => {
              setNewChatDialogOpen(false);
              onNewChat();
            }}
            title={tr('New CEO Task / Chat (Ctrl+K)', 'เริ่มงานใหม่กับ CEO (Ctrl+K)')}
            aria-label={tr('New chat', 'แชทใหม่')}
            className="grid size-9 shrink-0 place-items-center rounded-full bg-sky-600 text-white transition-colors hover:bg-sky-500 dark:bg-sky-500 dark:hover:bg-sky-400"
          >
            <Plus className="size-4" />
          </button>

          <button
            type="button"
            data-testid="new-chat-agent-menu-btn"
            aria-haspopup="dialog"
            aria-expanded={newChatDialogOpen}
            aria-label={tr('New chat with agent...', 'เริ่มแชทกับ Agent...')}
            title={tr('New chat with...', 'แชทใหม่กับ...')}
            onClick={openNewChatDialog}
            className={cn(
              'grid size-8 shrink-0 place-items-center rounded-full border border-zinc-200/80 text-zinc-500 transition-colors hover:bg-zinc-200/60 hover:text-zinc-900 dark:border-zinc-800/80 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-100',
              newChatDialogOpen && 'bg-sky-500/12 text-sky-600 dark:text-sky-300'
            )}
          >
            <ChevronDown className="size-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Chat List */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-3">
        <div data-testid="sidebar-threads-list" className="space-y-1">
          {combinedThreads.map((item) => {
            if (item.kind === 'mcp') {
              const t = item.thread;
              const active =
                historySelection !== undefined
                  ? historySelection?.kind === 'mcp' && historySelection.id === t.id
                  : Boolean(activeMcpThreadId && t.id === activeMcpThreadId);
              const relTime = formatRelativeShort(t.last_at || t.started_at);
              const participants = resolveMcpThreadParticipants({
                thread: t,
                agents,
                leadAgent,
              });
              const isMultiParticipant = participants.length >= 2;
              const leadDisplayName =
                participants[0]?.displayName || leadAgent?.name || t.agent_name || t.agent_id;
              const teamChipLabel = formatMcpThreadTeamChip(participants);
              const mcpDisplayName = formatMcpThreadParticipantsTitle(participants, lang);
              const mcpAvatarProfile = participants[0]?.profile || leadAgent;
              const threadCalls = mcpCallsByThread.get(t.id) || [];
              const runningThreadCalls = threadCalls.filter((c) => {
                const st = (c.status || '').trim().toLowerCase();
                return st === 'running' || st === 'in_progress';
              });
              const isThreadRunning = runningThreadCalls.length > 0;
              const isThreadWaitingApproval =
                isThreadRunning &&
                runningThreadCalls.some((c) =>
                  hasPendingApprovalForMcpAgent({
                    approvals,
                    agentId: (c.agent_id || t.agent_id || '').trim(),
                    leadAgentId: effectiveLeadId,
                  })
                );
              const rowPreview = deriveMcpThreadPreview(threadCalls, t, lang);
              const tooltip = `${mcpDisplayName || t.agent_id} · ${t.call_count} ${tr('calls', 'ครั้ง')}`;
              return (
                <div
                  key={`mcp-${t.id}`}
                  data-testid="mcp-thread-item"
                  data-mcp-thread-id={t.id}
                  data-active={active ? 'true' : undefined}
                  aria-current={active ? 'true' : undefined}
                  title={tooltip}
                  onClick={() => onSelectMcpThread?.(t)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectMcpThread?.(t);
                    }
                  }}
                  className={cn(
                    'group flex min-h-[64px] cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 transition-colors',
                    active
                      ? 'bg-sky-500/12 text-zinc-950 dark:bg-sky-500/15 dark:text-white'
                      : 'hover:bg-zinc-200/50 dark:hover:bg-zinc-800/50'
                  )}
                >
                  <div className="relative shrink-0">
                    {isMultiParticipant ? (
                      <div
                        data-testid="mcp-row-participants"
                        data-participant-count={participants.length}
                        title={participants.map((p) => p.displayName).join(', ')}
                        className="flex items-center -space-x-2.5"
                      >
                        {participants.slice(0, 3).map((p, idx) => (
                          <span
                            key={`${p.id}-${idx}`}
                            className="relative inline-flex rounded-full bg-zinc-100 ring-2 ring-zinc-50 dark:bg-zinc-900 dark:ring-[#0d0d11]"
                            style={{ zIndex: 3 - idx }}
                          >
                            <AgentAvatar avatar={profileToAvatarConfig(p.profile)} size="xs" />
                          </span>
                        ))}
                      </div>
                    ) : (
                      <AgentAvatar avatar={profileToAvatarConfig(mcpAvatarProfile)} size="md" />
                    )}
                    <span
                      aria-hidden="true"
                      data-testid="mcp-avatar-badge"
                      className="absolute -right-0.5 -bottom-0.5 z-10 grid size-4 place-items-center rounded-full bg-zinc-900 text-sky-400 ring-2 ring-zinc-50 dark:bg-zinc-950 dark:ring-[#0d0d11]"
                    >
                      <PlugZap className="size-2.5" />
                    </span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          data-testid="history-row-who"
                          className="min-w-0 truncate text-[0.9375rem] font-semibold leading-snug text-zinc-900 dark:text-zinc-100"
                        >
                          {leadDisplayName}
                        </span>
                        {teamChipLabel && (
                          <span
                            data-testid="mcp-row-team-chip"
                            className="shrink-0 whitespace-nowrap rounded bg-zinc-200/75 px-1.5 py-0.5 text-[0.6875rem] font-medium leading-none text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                          >
                            {teamChipLabel}
                          </span>
                        )}
                        <span
                          data-testid="mcp-row-tag"
                          className="shrink-0 rounded bg-zinc-200/70 px-1.5 py-0.5 text-[0.6875rem] font-medium leading-none text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400"
                        >
                          MCP
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {relTime && (
                          <span className="text-[0.75rem] tabular-nums text-zinc-400 dark:text-zinc-500">
                            {relTime}
                          </span>
                        )}
                        <button
                          type="button"
                          data-testid="delete-mcp-thread-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteMcpThread?.(t.id);
                          }}
                          title={tr('Delete chat', 'ลบแชทนี้')}
                          aria-label={tr('Delete chat', 'ลบแชทนี้')}
                          className="hidden shrink-0 rounded-md p-1 text-zinc-400 hover:bg-rose-500/15 hover:text-rose-500 group-hover:grid focus:grid"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    </div>
                    <div
                      data-testid="mcp-row-preview"
                      className="mt-0.5 truncate text-[0.875rem] leading-snug text-zinc-500 dark:text-zinc-400"
                    >
                      {isThreadWaitingApproval ? (
                        <span className="font-medium text-amber-600 dark:text-amber-400">
                          {tr('Waiting for your approval', 'รอคุณอนุมัติ')}
                        </span>
                      ) : isThreadRunning ? (
                        <span className="apw-shimmer-text">{rowPreview}</span>
                      ) : (
                        rowPreview
                      )}
                    </div>
                  </div>
                </div>
              );
            }

            const sess = item.session;
            const active =
              historySelection !== undefined
                ? historySelection?.kind === 'session' && historySelection.id === sess.id
                : sess.id === activeSessionId;
            const relTime = formatRelativeShort(sess.updated_at);
            const { who, avatarProfile } = resolveSessionRowMeta(sess, agents, leadAgent, tr);
            const preview =
              sessionNames[sess.id] ||
              sess.title ||
              sess.last_instruction ||
              sess.first_instruction ||
              tr('New chat', 'แชทใหม่');
            const runningSessionJobs = jobs.filter((j) => {
              if (j.session_id !== sess.id) return false;
              const st = (j.status || '').trim().toLowerCase();
              return st !== 'queued' && RUNNING_TASK_STATUSES.includes(st);
            });
            const isSessionRunning = runningSessionJobs.length > 0;
            const isSessionWaitingApproval = runningSessionJobs.some((j) =>
              hasPendingApprovalForTask({ approvals, taskId: j.id })
            );
            const tooltip = `${sess.agent || 'ceo'} · ${sess.turn_count || 0} turns`;
            return (
              <div
                key={sess.id}
                data-testid="session-item"
                data-session-id={sess.id}
                data-active={active ? 'true' : undefined}
                aria-current={active ? 'true' : undefined}
                title={tooltip}
                onClick={() => onSelectSession(sess.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectSession(sess.id);
                  }
                }}
                className={cn(
                  'group flex min-h-[64px] cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 transition-colors',
                  active
                    ? 'bg-sky-500/12 text-zinc-950 dark:bg-sky-500/15 dark:text-white'
                    : 'hover:bg-zinc-200/50 dark:hover:bg-zinc-800/50'
                )}
              >
                <AgentAvatar avatar={profileToAvatarConfig(avatarProfile)} size="md" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      data-testid="history-row-who"
                      className="min-w-0 truncate text-[0.9375rem] font-semibold leading-snug text-zinc-900 dark:text-zinc-100"
                    >
                      {who}
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      {relTime && (
                        <span className="text-[0.75rem] tabular-nums text-zinc-400 dark:text-zinc-500">
                          {relTime}
                        </span>
                      )}
                      <button
                        type="button"
                        data-testid="delete-session-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteSession(sess.id);
                        }}
                        title={tr('Delete conversation', 'ลบแชท')}
                        aria-label={tr('Delete conversation', 'ลบแชท')}
                        className="hidden shrink-0 rounded-md p-1 text-zinc-400 hover:bg-rose-500/15 hover:text-rose-500 group-hover:grid focus:grid"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-0.5 truncate text-[0.875rem] leading-snug text-zinc-500 dark:text-zinc-400">
                    {isSessionWaitingApproval ? (
                      <span className="font-medium text-amber-600 dark:text-amber-400">
                        {tr('Waiting for your approval', 'รอคุณอนุมัติ')}
                      </span>
                    ) : isSessionRunning ? (
                      <span className="apw-shimmer-text">{preview}</span>
                    ) : (
                      preview
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* New Chat Modal Dialog */}
      {newChatDialogOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setNewChatDialogOpen(false);
            }
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-chat-dialog-title"
            data-testid="new-chat-agent-menu"
            onSubmit={handleCreateChatFromDialog}
            className="w-[min(480px,100%)] overflow-hidden rounded-2xl border border-zinc-200/80 bg-white shadow-lg dark:border-zinc-800/80 dark:bg-[#131419]"
          >
            <div className="flex items-center justify-between border-b border-zinc-200/70 px-5 py-4 dark:border-zinc-800/70">
              <h2
                id="new-chat-dialog-title"
                className="text-[1.125rem] font-semibold text-zinc-950 dark:text-white"
              >
                {tr('New chat', 'แชทใหม่')}
              </h2>
              <button
                type="button"
                aria-label={tr('Close', 'ปิด')}
                onClick={() => setNewChatDialogOpen(false)}
                className="grid size-8 place-items-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="space-y-4 p-5">
              <div>
                <label
                  htmlFor="new-chat-name-field"
                  className="mb-1.5 block text-[0.8125rem] font-medium text-zinc-600 dark:text-zinc-300"
                >
                  {tr('Chat name (optional)', 'ชื่อแชท (ไม่บังคับ)')}
                </label>
                <input
                  id="new-chat-name-field"
                  data-testid="new-chat-name-input"
                  type="text"
                  value={newChatName}
                  onChange={(e) => setNewChatName(e.target.value)}
                  placeholder={tr('e.g. Refactor auth flow', 'เช่น ปรับปรุงระบบล็อกอิน')}
                  className="h-10 w-full rounded-xl border border-zinc-200/80 bg-zinc-50/60 px-3.5 text-[0.9375rem] text-zinc-900 placeholder:text-zinc-400 focus:border-sky-500/60 focus:outline-none dark:border-zinc-800/80 dark:bg-zinc-900/60 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center gap-2 rounded-xl border border-zinc-200/80 bg-zinc-50/60 px-3 py-2 focus-within:border-sky-500/60 dark:border-zinc-800/80 dark:bg-zinc-900/60">
                  <Search className="size-4 shrink-0 text-zinc-400" />
                  <input
                    type="text"
                    data-testid="new-chat-agent-search"
                    value={newChatAgentSearch}
                    onChange={(e) => setNewChatAgentSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.preventDefault();
                    }}
                    placeholder={tr('Search agents...', 'ค้นหา Agent...')}
                    className="w-full bg-transparent text-[0.875rem] text-zinc-900 placeholder:text-zinc-400 focus:outline-none dark:text-zinc-100 dark:placeholder:text-zinc-500"
                  />
                </div>

                <div className="max-h-64 space-y-1 overflow-y-auto pr-0.5">
                  {dialogAgentEntries.map((ag) => {
                    const isLead = ag.id.toLowerCase() === leadAgent.id.toLowerCase();
                    const checked = selectedAgentIds.includes(ag.id);
                    const displayTitle = isLead ? tr('CEO + team', 'CEO + ทีม') : ag.name;
                    const displayDesc = isLead
                      ? ag.role
                        ? `${ag.name} · ${ag.role}`
                        : ag.name
                      : ag.role || tr('Specialist', 'ผู้เชี่ยวชาญ');

                    return (
                      <div
                        key={ag.id}
                        data-testid="new-chat-agent-option"
                        data-agent-id={ag.id}
                        onClick={() => toggleDialogAgent(ag.id)}
                        className={cn(
                          'flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 transition-colors',
                          checked
                            ? 'bg-sky-500/12 dark:bg-sky-500/16'
                            : 'hover:bg-zinc-100 dark:hover:bg-zinc-800/60'
                        )}
                      >
                        <AgentAvatar avatar={profileToAvatarConfig(ag)} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[0.9375rem] font-semibold text-zinc-900 dark:text-zinc-100">
                            {displayTitle}
                          </div>
                          <div className="truncate text-[0.8125rem] text-zinc-500 dark:text-zinc-400">
                            {displayDesc}
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleDialogAgent(ag.id)}
                          onClick={(e) => e.stopPropagation()}
                          aria-label={displayTitle}
                          className="size-4 shrink-0 cursor-pointer rounded accent-sky-600"
                        />
                      </div>
                    );
                  })}
                  {dialogAgentEntries.length === 0 && (
                    <p className="py-6 text-center text-[0.875rem] text-zinc-500 dark:text-zinc-400">
                      {tr('No matching agents', 'ไม่พบ Agent ที่ตรงกัน')}
                    </p>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-zinc-200/70 px-5 py-3.5 dark:border-zinc-800/70">
              <span className="truncate text-[0.8125rem] text-zinc-500 dark:text-zinc-400">
                {selectedAgentIds.length === 0
                  ? tr('Starts team chat with CEO', 'เริ่มแชททีมกับ CEO')
                  : dialogTargetResolution.isTeam
                    ? tr('Starts team chat with CEO', 'เริ่มแชททีมกับ CEO')
                    : tr('Starts direct chat with agent', 'เริ่มแชทเดี่ยวกับ Agent')}
              </span>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setNewChatDialogOpen(false)}
                  className="h-9 rounded-xl px-3.5 text-[0.875rem] font-medium text-zinc-600 transition-colors hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  {tr('Cancel', 'ยกเลิก')}
                </button>
                <button
                  type="submit"
                  data-testid="new-chat-create-btn"
                  className="h-9 rounded-xl bg-sky-600 px-4 text-[0.875rem] font-semibold text-white transition-colors hover:bg-sky-500 dark:bg-sky-500 dark:hover:bg-sky-400"
                >
                  {tr('Create', 'เริ่มแชท')}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </aside>
  );
}
