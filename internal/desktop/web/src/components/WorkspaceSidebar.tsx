import * as React from 'react';
import {
  BarChart3,
  Check,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  GitBranch,
  Loader2,
  PlugZap,
  Plus,
  Search,
  Settings,
  Trash2,
  Users,
} from 'lucide-react';
import { cn } from '../framework/primitives';
import { friendlyTaskStatus, isDiscardableStatus, isPreviewStatus, isReadyStatus, type AgentProfile, type ApiResult, type MCPThread, type SessionSummary, type StatusPayload, type TaskJob } from '../lib/api';
import { RUNNING_TASK_STATUSES } from '../lib/agentActivity';
import { chooseWorkspace, type ProjectFolderView } from '../lib/shell';
import { formatRelativeShort } from '../lib/time';
import type { HistorySelection, LangMode, WorkspaceSection } from '../types/workspace';
import { AgentAvatar, profileToAvatarConfig } from './AgentAvatar';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function resolveSessionRowMeta(
  sess: SessionSummary,
  agents: AgentProfile[],
  leadAgent: AgentProfile,
  tr: (en: string, th: string) => string
): { who: string; avatarProfile: Partial<AgentProfile> } {
  const rawAgent = (sess.agent || '').trim();
  const lowerAgent = rawAgent.toLowerCase();
  const matched = rawAgent
    ? agents.find((a) => a.id.toLowerCase() === lowerAgent)
    : undefined;
  const isLeadOrCeo =
    sess.kind === 'group' ||
    !rawAgent ||
    lowerAgent === leadAgent.id.toLowerCase() ||
    lowerAgent === 'ceo' ||
    Boolean(matched && (matched.is_lead || matched.tier === 'ceo' || matched.tier === 'lead'));

  if (isLeadOrCeo) {
    return {
      who: tr('CEO + team', 'CEO + ทีม'),
      avatarProfile: leadAgent,
    };
  }
  return {
    who: matched?.name || rawAgent,
    avatarProfile: matched || { id: rawAgent, name: rawAgent },
  };
}

export function WorkspaceSidebar({
  lang,
  section,
  status,
  projects,
  leadAgent,
  agents = [],
  sessions,
  historySelection,
  activeSessionId,
  onSelectSection,
  onSelectSession,
  onDeleteSession,
  onNewChat,
  onSwitchWorkspace,
  onOpenSettings,
  mcpRunning,
  mcpThreads = [],
  activeMcpThreadId = '',
  onSelectMcpThread,
  jobs = [],
  activeJobId,
  onSelectJob,
  onDiscardJob,
  discardingJobId,
}: {
  lang: LangMode;
  section: WorkspaceSection;
  status: StatusPayload | null;
  projects: ProjectFolderView[];
  leadAgent: AgentProfile;
  agents?: AgentProfile[];
  sessions: SessionSummary[];
  historySelection?: HistorySelection;
  activeSessionId: string;
  onSelectSection: (s: WorkspaceSection) => void;
  onSelectSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
  onNewChat: (agentId?: string) => void;
  onSwitchWorkspace: (dir: string) => Promise<void>;
  onOpenSettings: () => void;
  mcpRunning?: boolean;
  mcpThreads?: MCPThread[];
  activeMcpThreadId?: string;
  onSelectMcpThread?: (thread: MCPThread) => void;
  jobs?: TaskJob[];
  activeJobId?: string;
  onSelectJob?: (job: TaskJob) => void;
  onDiscardJob?: (id: string) => Promise<ApiResult<TaskJob> | boolean | void>;
  discardingJobId?: string | null;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const [filter, setFilter] = React.useState('');
  const [projectMenuOpen, setProjectMenuOpen] = React.useState(false);
  const projectMenuRef = React.useRef<HTMLDivElement | null>(null);
  const [worktreesMenuOpen, setWorktreesMenuOpen] = React.useState(false);
  const worktreesMenuRef = React.useRef<HTMLDivElement | null>(null);
  const [newChatMenuOpen, setNewChatMenuOpen] = React.useState(false);
  const newChatMenuRef = React.useRef<HTMLDivElement | null>(null);

  const { activeJobs, finishedJobs, runningCount, readyCount, previewCount } = React.useMemo(() => {
    const active: TaskJob[] = [];
    const finished: TaskJob[] = [];
    let running = 0;
    let ready = 0;
    let preview = 0;
    for (const j of jobs) {
      const st = (j.status || '').trim().toLowerCase();
      if (RUNNING_TASK_STATUSES.includes(st)) {
        running += 1;
        active.push(j);
      } else if (isReadyStatus(st)) {
        ready += 1;
        active.push(j);
      } else if (isPreviewStatus(st)) {
        preview += 1;
        active.push(j);
      } else {
        finished.push(j);
      }
    }
    return {
      activeJobs: active,
      finishedJobs: finished,
      runningCount: running,
      readyCount: ready,
      previewCount: preview,
    };
  }, [jobs]);

  const [threadsExpanded, setThreadsExpanded] = React.useState(true);
  const [showAllWorktrees, setShowAllWorktrees] = React.useState(false);
  const [cleaningOld, setCleaningOld] = React.useState(false);
  const [cleanupResult, setCleanupResult] = React.useState('');

  const oldDiscardableJobs = React.useMemo(() => {
    const cutoff = Date.now() - SEVEN_DAYS_MS;
    return jobs.filter((j) => {
      if (!isDiscardableStatus(j.status) || j.report?.applied) return false;
      const raw = j.updated_at || j.created_at;
      if (!raw) return false;
      const ts = Date.parse(raw);
      return Number.isFinite(ts) && ts < cutoff;
    });
  }, [jobs]);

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
    if (!worktreesMenuOpen) {
      setShowAllWorktrees(false);
      setCleanupResult('');
      return;
    }
    const handleOutside = (e: MouseEvent) => {
      if (worktreesMenuRef.current && !worktreesMenuRef.current.contains(e.target as Node)) {
        setWorktreesMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setWorktreesMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [worktreesMenuOpen]);

  React.useEffect(() => {
    if (!newChatMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (newChatMenuRef.current && !newChatMenuRef.current.contains(e.target as Node)) {
        setNewChatMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNewChatMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [newChatMenuOpen]);

  React.useEffect(() => {
    if (activeJobs.length === 0 && !cleanupResult && !cleaningOld) {
      setWorktreesMenuOpen(false);
    }
  }, [activeJobs.length, cleanupResult, cleaningOld]);

  const handleDiscardRow = async (j: TaskJob) => {
    if (cleaningOld || discardingJobId === j.id) return;
    const title = j.instruction || j.id;
    const confirmed = window.confirm(
      tr(
        `Discard "${title}"? Its changes will be deleted.`,
        `ทิ้งงาน "${title}"? การแก้ไขในงานนี้จะถูกลบ`
      )
    );
    if (!confirmed) return;
    setCleanupResult('');
    await onDiscardJob?.(j.id);
  };

  const handleCleanupOld = async () => {
    if (cleaningOld || oldDiscardableJobs.length === 0) return;
    const count = oldDiscardableJobs.length;
    const confirmed = window.confirm(
      tr(
        `Discard ${count} task(s) older than 7 days? Their changes will be deleted.`,
        `ทิ้งงานที่ค้างเกิน 7 วัน จำนวน ${count} งาน? การแก้ไขในงานเหล่านี้จะถูกลบ`
      )
    );
    if (!confirmed) return;
    setCleaningOld(true);
    setCleanupResult('');
    let discarded = 0;
    let failed = 0;
    for (const j of oldDiscardableJobs) {
      try {
        const res = await onDiscardJob?.(j.id);
        const failedRes =
          res === false || (res && typeof res === 'object' && 'ok' in res && !res.ok);
        if (failedRes) {
          failed += 1;
        } else {
          discarded += 1;
        }
      } catch {
        failed += 1;
      }
    }
    setCleaningOld(false);
    if (failed > 0) {
      setCleanupResult(
        tr(
          `Discarded ${discarded} task(s), ${failed} failed`,
          `ทิ้งแล้ว ${discarded} งาน (ไม่สำเร็จ ${failed} งาน)`
        )
      );
    } else {
      setCleanupResult(tr(`Discarded ${discarded} task(s)`, `ทิ้งแล้ว ${discarded} งาน`));
    }
  };

  const MAX_WORKTREES = 10;
  const visibleWorktrees = showAllWorktrees
    ? [...activeJobs, ...finishedJobs].slice(0, MAX_WORKTREES)
    : activeJobs.slice(0, MAX_WORKTREES);

  const nonLeadAgents = React.useMemo(
    () => agents.filter((ag) => ag.id.toLowerCase() !== leadAgent.id.toLowerCase()),
    [agents, leadAgent.id]
  );

  const filteredSessions = React.useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => {
      const rawAgent = (s.agent || '').trim();
      const matched = rawAgent
        ? agents.find((a) => a.id.toLowerCase() === rawAgent.toLowerCase())
        : undefined;
      return (
        (s.first_instruction || '').toLowerCase().includes(q) ||
        (s.last_instruction || '').toLowerCase().includes(q) ||
        rawAgent.toLowerCase().includes(q) ||
        (matched?.name || '').toLowerCase().includes(q)
      );
    });
  }, [sessions, agents, filter]);

  const filteredMcpThreads = React.useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return mcpThreads;
    return mcpThreads.filter(
      (t) =>
        (t.title || '').toLowerCase().includes(q) ||
        (t.agent_name || '').toLowerCase().includes(q) ||
        (t.agent_id || '').toLowerCase().includes(q)
    );
  }, [mcpThreads, filter]);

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

  const wsName = (status?.workspace || 'workspace').split(/[/\\]/).filter(Boolean).pop() || 'APW Workspace';
  const worktreesSummaryText = React.useMemo(() => {
    if (lang === 'th') {
      const parts: string[] = [];
      if (runningCount > 0) parts.push(`${runningCount} กำลังทำ`);
      if (readyCount > 0) parts.push(`${readyCount} รอ apply`);
      if (previewCount > 0) parts.push(`${previewCount} พรีวิว`);
      return parts.length > 0 ? `งานขนาน · ${parts.join(' · ')}` : 'งานขนาน';
    }
    const enParts: string[] = [];
    if (runningCount > 0) enParts.push(`${runningCount} running`);
    if (readyCount > 0) {
      enParts.push(
        runningCount === 0 && previewCount === 0
          ? `${readyCount} ready to apply`
          : `${readyCount} ready`
      );
    }
    if (previewCount > 0) enParts.push(`${previewCount} preview`);
    return enParts.length > 0 ? `Parallel tasks · ${enParts.join(', ')}` : 'Parallel tasks';
  }, [lang, runningCount, readyCount, previewCount]);

  return (
    <aside
      data-testid="workspace-sidebar"
      className="flex h-full flex-col border-r border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-[#0d0d11]"
    >
      {/* Workspace Project Switcher */}
      <div
        ref={projectMenuRef}
        className="relative shrink-0 border-b border-zinc-200 px-2 py-2 dark:border-zinc-800"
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
          className="flex h-9 w-full items-center justify-between gap-2 rounded-lg px-2 text-left transition-colors hover:bg-zinc-200/60 dark:hover:bg-zinc-800/70"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <AgentAvatar avatar={profileToAvatarConfig(leadAgent)} size="xs" />
            <span className="truncate text-[14px] font-semibold text-zinc-900 dark:text-white">
              {wsName}
            </span>
          </span>
          <ChevronDown className="size-4 shrink-0 text-zinc-400" />
        </button>

        {projectMenuOpen && projects.length > 0 && (
          <div
            data-testid="project-menu"
            role="menu"
            className="absolute left-2 right-2 top-full z-30 mt-1 overflow-hidden rounded-xl border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-800 dark:bg-[#141419]"
          >
            <div className="max-h-60 space-y-0.5 overflow-y-auto">
              {projects.map((p) => (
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
                    'flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] transition-colors',
                    p.active
                      ? 'bg-sky-500/12 font-semibold text-sky-600 dark:text-sky-300'
                      : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/70'
                  )}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    {p.active ? (
                      <Check className="size-3 shrink-0 text-sky-500 dark:text-sky-300" />
                    ) : (
                      <span className="size-3 shrink-0" />
                    )}
                    <span className="truncate">{p.name}</span>
                  </span>
                  {p.running && <span className="size-2 shrink-0 rounded-full bg-sky-400 animate-pulse" />}
                </button>
              ))}
            </div>
            <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setProjectMenuOpen(false);
                void chooseWorkspace();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/70"
            >
              <FolderOpen className="size-3.5 shrink-0 text-zinc-400" />
              <span className="truncate">{tr('Open folder… (Ctrl+O)', 'เปิดโฟลเดอร์… (Ctrl+O)')}</span>
            </button>
          </div>
        )}
      </div>

      {/* Primary Actions & Navigation */}
      <div className="shrink-0 space-y-0.5 border-b border-zinc-200 px-2 py-2 dark:border-zinc-800">
        <div ref={newChatMenuRef} className="relative">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              data-testid="new-conversation-btn"
              onClick={() => {
                setNewChatMenuOpen(false);
                onNewChat();
              }}
              title={tr('New CEO Task / Chat (Ctrl+K)', 'เริ่มงานใหม่กับ CEO (Ctrl+K)')}
              className="flex h-8 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium text-sky-600 transition-colors hover:bg-sky-500/10 dark:text-sky-400 dark:hover:bg-sky-500/10"
            >
              <Plus className="size-4 shrink-0" />
              <span className="truncate">{tr('New chat', 'แชทใหม่')}</span>
            </button>
            <button
              type="button"
              data-testid="new-chat-agent-menu-btn"
              aria-haspopup="menu"
              aria-expanded={newChatMenuOpen}
              aria-label={tr('Start chat with specific agent', 'เริ่มแชทกับ Agent ที่เลือก')}
              title={tr('New chat with agent', 'แชทใหม่กับ Agent')}
              onClick={() => setNewChatMenuOpen((v) => !v)}
              className={cn(
                'grid size-8 shrink-0 place-items-center rounded-lg text-sky-600 transition-colors hover:bg-sky-500/10 dark:text-sky-400 dark:hover:bg-sky-500/10',
                newChatMenuOpen && 'bg-sky-500/10'
              )}
            >
              <ChevronDown className="size-3.5" />
            </button>
          </div>

          {newChatMenuOpen && (
            <div
              data-testid="new-chat-agent-menu"
              role="menu"
              className="absolute left-0 right-0 top-full z-30 mt-1 max-h-72 space-y-0.5 overflow-y-auto rounded-xl border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-800 dark:bg-[#141419]"
            >
              <button
                type="button"
                role="menuitem"
                data-testid="new-chat-agent-option"
                data-agent-id={leadAgent.id}
                onClick={() => {
                  setNewChatMenuOpen(false);
                  onNewChat(leadAgent.id);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-800/70"
              >
                <AgentAvatar avatar={profileToAvatarConfig(leadAgent)} size="xs" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                    {tr('CEO + team', 'CEO + ทีม')}
                  </div>
                  <div className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                    {leadAgent.name}
                  </div>
                </div>
              </button>
              {nonLeadAgents.map((ag) => (
                <button
                  key={ag.id}
                  type="button"
                  role="menuitem"
                  data-testid="new-chat-agent-option"
                  data-agent-id={ag.id}
                  onClick={() => {
                    setNewChatMenuOpen(false);
                    onNewChat(ag.id);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-800/70"
                >
                  <AgentAvatar avatar={profileToAvatarConfig(ag)} size="xs" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                      {ag.name}
                    </div>
                    {ag.role && (
                      <div className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                        {ag.role}
                      </div>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          data-testid="sidebar-manage-agents-btn"
          onClick={() => onSelectSection('agents')}
          title={tr('Manage agents', 'จัดการ Agent')}
          aria-label={tr('Manage agents', 'จัดการ Agent')}
          className={cn(
            'flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors',
            section === 'agents'
              ? 'bg-zinc-200/75 text-zinc-950 dark:bg-zinc-800/80 dark:text-white'
              : 'text-zinc-600 hover:bg-zinc-200/50 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/50 dark:hover:text-zinc-100'
          )}
        >
          <Users className="size-4 shrink-0" />
          <span className="truncate">{tr('Agents', 'จัดการ Agent')}</span>
        </button>

        <button
          type="button"
          data-testid="sidebar-mcp-nav-btn"
          onClick={() => onSelectSection('mcp')}
          title={tr('Gemini MCP settings', 'ตั้งค่า Gemini MCP')}
          aria-label={tr('Gemini MCP settings', 'ตั้งค่า Gemini MCP')}
          aria-pressed={section === 'mcp'}
          className={cn(
            'flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors',
            section === 'mcp'
              ? 'bg-zinc-200/75 text-zinc-950 dark:bg-zinc-800/80 dark:text-white'
              : 'text-zinc-600 hover:bg-zinc-200/50 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/50 dark:hover:text-zinc-100'
          )}
        >
          <PlugZap className="size-4 shrink-0" />
          <span className="truncate">{tr('MCP', 'MCP')}</span>
          <span
            data-testid="sidebar-mcp-status-dot"
            className={cn(
              'size-2 shrink-0 rounded-full',
              mcpRunning ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-400/50'
            )}
          />
        </button>

        <button
          type="button"
          data-testid="sidebar-traffic-nav-btn"
          onClick={() => onSelectSection('traffic')}
          title={tr('Traffic & Token', 'ทราฟฟิก & Token')}
          aria-label={tr('Traffic & Token', 'ทราฟฟิก & Token')}
          aria-pressed={section === 'traffic'}
          className={cn(
            'flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors',
            section === 'traffic'
              ? 'bg-zinc-200/75 text-zinc-950 dark:bg-zinc-800/80 dark:text-white'
              : 'text-zinc-600 hover:bg-zinc-200/50 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/50 dark:hover:text-zinc-100'
          )}
        >
          <BarChart3 className="size-4 shrink-0" />
          <span className="truncate">{tr('Traffic', 'ทราฟฟิก')}</span>
        </button>

        {(activeJobs.length > 0 || (worktreesMenuOpen && (Boolean(cleanupResult) || cleaningOld))) && (
          <div ref={worktreesMenuRef} className="relative">
            <button
              type="button"
              data-testid="sidebar-worktrees-row"
              aria-haspopup="menu"
              aria-expanded={worktreesMenuOpen}
              onClick={() => setWorktreesMenuOpen((v) => !v)}
              className={cn(
                'flex h-8 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-[13px] font-medium transition-colors',
                worktreesMenuOpen
                  ? 'bg-zinc-200/75 text-zinc-950 dark:bg-zinc-800/80 dark:text-white'
                  : 'text-zinc-700 hover:bg-zinc-200/50 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800/50 dark:hover:text-white'
              )}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                {runningCount > 0 ? (
                  <Loader2 className="size-4 shrink-0 animate-spin text-sky-400" />
                ) : (
                  <GitBranch className="size-4 shrink-0 text-emerald-500 dark:text-emerald-400" />
                )}
                <span className="truncate">{worktreesSummaryText}</span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-zinc-400" />
            </button>

            {worktreesMenuOpen && (
              <div
                data-testid="parallel-worktree-tasks"
                role="menu"
                className="absolute left-0 top-full z-30 mt-1 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-zinc-200 bg-white p-1.5 shadow-lg dark:border-zinc-800 dark:bg-[#141419]"
              >
                <div className="border-b border-zinc-200/80 px-2 py-1.5 dark:border-zinc-800/80">
                  <div className="text-[12px] font-semibold text-zinc-900 dark:text-zinc-100">
                    {tr('Parallel tasks', 'งานขนาน')}
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug text-zinc-500 dark:text-zinc-400">
                    {tr(
                      'Changes the team made in a separate copy. Review the diff, then Apply to bring them into your project.',
                      'งานที่ทีมแก้ในสำเนาแยก ตรวจ diff แล้วกด Apply เพื่อเอาเข้าโปรเจกต์'
                    )}
                  </p>
                </div>
                <div className="mt-1 max-h-64 space-y-0.5 overflow-y-auto">
                  {visibleWorktrees.map((j) => {
                    const st = (j.status || '').trim().toLowerCase();
                    const running = RUNNING_TASK_STATUSES.includes(st);
                    const selected = j.id === activeJobId;
                    const canDiscard = isDiscardableStatus(j.status) && !j.report?.applied;
                    const statusLabel = friendlyTaskStatus(j.status, lang);
                    const ageLabel = formatRelativeShort(j.updated_at || j.created_at);
                    const title = j.instruction || j.id;
                    return (
                      <div key={j.id} className="group flex items-center gap-1">
                        <button
                          type="button"
                          role="menuitem"
                          data-testid="worktree-task-item"
                          onClick={() => {
                            setWorktreesMenuOpen(false);
                            onSelectJob?.(j);
                          }}
                          className={cn(
                            'flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] transition-colors',
                            selected
                              ? 'bg-sky-500/12 text-sky-600 dark:text-sky-300'
                              : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/70'
                          )}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            {running ? (
                              <Loader2 className="size-3.5 shrink-0 animate-spin text-sky-400" />
                            ) : (
                              <span
                                className={cn(
                                  'size-2 shrink-0 rounded-full',
                                  isReadyStatus(st) || st === 'succeeded'
                                    ? 'bg-emerald-400'
                                    : isPreviewStatus(st)
                                      ? 'bg-amber-400'
                                      : 'bg-rose-400'
                                )}
                              />
                            )}
                            <span className="truncate font-medium">
                              {title}
                            </span>
                          </div>
                          <span className="flex shrink-0 items-center gap-1 text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
                            <span title={j.status}>{statusLabel}</span>
                            {ageLabel && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{ageLabel}</span>
                              </>
                            )}
                          </span>
                        </button>
                        {canDiscard && (
                          <button
                            type="button"
                            data-testid="worktree-discard-btn"
                            disabled={discardingJobId === j.id || cleaningOld}
                            aria-label={tr(`Discard ${title}`, `ทิ้งงาน ${title}`)}
                            title={tr('Discard', 'ทิ้ง')}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDiscardRow(j);
                            }}
                            className={cn(
                              'shrink-0 rounded-md px-1.5 py-1 text-[11px] font-medium text-zinc-500 transition-opacity hover:bg-rose-500/10 hover:text-rose-600 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/50 disabled:opacity-40 dark:text-zinc-400 dark:hover:text-rose-400',
                              discardingJobId === j.id
                                ? 'opacity-100'
                                : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100'
                            )}
                          >
                            {discardingJobId === j.id ? (
                              <Loader2 className="size-3 animate-spin" />
                            ) : (
                              <span className="inline-flex items-center gap-1">
                                <Trash2 className="size-3" />
                                <span>{tr('Discard', 'ทิ้ง')}</span>
                              </span>
                            )}
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {!showAllWorktrees && finishedJobs.length > 0 && (
                    <button
                      type="button"
                      data-testid="worktrees-show-all"
                      onClick={() => setShowAllWorktrees(true)}
                      className="w-full rounded-lg px-2 py-1 text-left text-[11px] font-medium text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800/60 dark:hover:text-zinc-200"
                    >
                      {tr(`Show all (${jobs.length})`, `ดูทั้งหมด (${jobs.length})`)}
                    </button>
                  )}
                </div>
                {(oldDiscardableJobs.length > 0 || cleanupResult) && (
                  <>
                    <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />
                    {oldDiscardableJobs.length > 0 && (
                      <button
                        type="button"
                        data-testid="worktrees-cleanup-old-btn"
                        role="menuitem"
                        disabled={cleaningOld}
                        onClick={() => void handleCleanupOld()}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] font-medium text-amber-600 hover:bg-amber-500/10 disabled:opacity-50 dark:text-amber-400"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          {cleaningOld ? (
                            <Loader2 className="size-3.5 shrink-0 animate-spin" />
                          ) : (
                            <Trash2 className="size-3.5 shrink-0" />
                          )}
                          <span className="truncate">
                            {tr('Clean up tasks older than 7 days', 'ล้างงานที่ค้างเกิน 7 วัน')}
                          </span>
                        </span>
                        <span className="shrink-0 text-[11px] tabular-nums opacity-80">
                          {oldDiscardableJobs.length}
                        </span>
                      </button>
                    )}
                    {cleanupResult && (
                      <div
                        data-testid="worktrees-cleanup-result"
                        className="px-2 py-1 text-[11px] font-medium tabular-nums text-emerald-600 dark:text-emerald-400"
                      >
                        {cleanupResult}
                      </div>
                    )}
                  </>
                )}
                <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />
                <button
                  type="button"
                  data-testid="worktrees-new-btn"
                  role="menuitem"
                  onClick={() => {
                    setWorktreesMenuOpen(false);
                    onNewChat();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] font-medium text-sky-600 hover:bg-sky-500/10 dark:text-sky-400"
                >
                  <GitBranch className="size-3.5 shrink-0" />
                  <span>{tr('+ New parallel task', '+ งานขนานใหม่')}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Search Bar */}
      <div className="shrink-0 px-2.5 pt-2 pb-1.5">
        <div className="flex items-center gap-2 rounded-lg bg-zinc-100 px-2.5 py-1.5 dark:bg-zinc-900/70">
          <Search className="size-3.5 shrink-0 text-zinc-400" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={tr('Filter threads & agents...', 'กรองประวัติแชท...')}
            className="w-full bg-transparent text-[12px] text-zinc-900 placeholder:text-zinc-500 focus:outline-none dark:text-zinc-100"
          />
        </div>
      </div>

      {/* Scrollable Chat History */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <div data-testid="sidebar-threads-section">
          <div className="mb-1 flex items-center justify-between gap-1.5 px-1.5">
            <button
              type="button"
              data-testid="threads-toggle"
              aria-expanded={threadsExpanded}
              onClick={() => setThreadsExpanded((v) => !v)}
              className="inline-flex min-w-0 items-center gap-1 rounded-md py-0.5 text-[12px] font-medium text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
            >
              {threadsExpanded ? (
                <ChevronDown className="size-3 shrink-0" />
              ) : (
                <ChevronRight className="size-3 shrink-0" />
              )}
              <span className="truncate">
                {tr('Threads', 'ประวัติการสนทนา')} ({combinedThreads.length})
              </span>
            </button>
          </div>
          {threadsExpanded && (
            <div data-testid="sidebar-threads-list" className="space-y-0.5">
              {combinedThreads.map((item) => {
                if (item.kind === 'mcp') {
                  const t = item.thread;
                  const active =
                    historySelection !== undefined
                      ? historySelection?.kind === 'mcp' && historySelection.id === t.id
                      : Boolean(activeMcpThreadId && t.id === activeMcpThreadId);
                  const relTime = formatRelativeShort(t.last_at || t.started_at);
                  const lowerMcpAgent = (t.agent_id || '').trim().toLowerCase();
                  const mcpAvatarProfile =
                    (lowerMcpAgent === leadAgent.id.toLowerCase() ? leadAgent : undefined) ||
                    agents.find((a) => a.id.toLowerCase() === lowerMcpAgent) ||
                    { id: t.agent_id, name: t.agent_name || t.agent_id };
                  const mcpWho = `MCP · ${t.agent_name || t.agent_id}`;
                  const tooltip = `${t.agent_name || t.agent_id} · ${t.call_count} ${tr('calls', 'ครั้ง')}`;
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
                        'group flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 transition-colors',
                        active
                          ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300'
                          : 'hover:bg-zinc-200/45 dark:hover:bg-zinc-800/50'
                      )}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <AgentAvatar avatar={profileToAvatarConfig(mcpAvatarProfile)} size="xs" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13px] leading-snug text-zinc-900 dark:text-zinc-100">
                            {t.title || tr('MCP chat', 'แชท MCP')}
                          </div>
                          <div
                            data-testid="history-row-who"
                            className="truncate text-[11px] leading-snug text-zinc-500 dark:text-zinc-400"
                          >
                            {mcpWho}
                          </div>
                        </div>
                      </div>
                      {relTime && (
                        <span className="shrink-0 text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
                          {relTime}
                        </span>
                      )}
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
                      'group flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 transition-colors',
                      active
                        ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300'
                        : 'hover:bg-zinc-200/45 dark:hover:bg-zinc-800/50'
                    )}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <AgentAvatar avatar={profileToAvatarConfig(avatarProfile)} size="xs" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] leading-snug text-zinc-900 dark:text-zinc-100">
                          {sess.first_instruction || sess.last_instruction || tr('New Conversation', 'บทสนทนาใหม่')}
                        </div>
                        <div
                          data-testid="history-row-who"
                          className="truncate text-[11px] leading-snug text-zinc-500 dark:text-zinc-400"
                        >
                          {who}
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {relTime && (
                        <span className="text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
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
                        className="hidden shrink-0 rounded-md p-0.5 text-zinc-400 hover:bg-rose-500/15 hover:text-rose-500 group-hover:grid"
                      >
                        <Trash2 className="size-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Sidebar Footer */}
      <div
        data-testid="sidebar-footer"
        className="flex shrink-0 items-center justify-between gap-2 border-t border-zinc-200 px-3 py-2 dark:border-zinc-800"
      >
        <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
          <span
            aria-hidden="true"
            className={cn(
              'size-2 shrink-0 rounded-full',
              status?.daemon_running ? 'bg-emerald-500 dark:bg-emerald-400' : 'bg-amber-500 dark:bg-amber-400'
            )}
          />
          <span className="truncate">{status?.daemon_running ? 'apwd ready' : 'connecting'}</span>
        </div>
        <button
          type="button"
          onClick={onOpenSettings}
          className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1 text-[12px] font-medium text-zinc-600 hover:bg-zinc-200/70 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <Settings className="size-3.5 shrink-0" />
          <span>{tr('Settings', 'ตั้งค่า')}</span>
        </button>
      </div>
    </aside>
  );
}
