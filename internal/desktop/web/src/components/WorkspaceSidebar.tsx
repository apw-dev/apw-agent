import * as React from 'react';
import {
  BarChart3,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Crown,
  FolderOpen,
  Loader2,
  MessageSquare,
  PlugZap,
  Plus,
  Search,
  Settings,
  Settings2,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { cn } from '../framework/primitives';
import { isPreviewStatus, isReadyStatus, type AgentProfile, type MCPThread, type SessionSummary, type StatusPayload, type TaskJob } from '../lib/api';
import { RUNNING_TASK_STATUSES } from '../lib/agentActivity';
import { chooseWorkspace, type ProjectFolderView } from '../lib/shell';
import type { LangMode, WorkspaceSection } from '../types/workspace';
import { AgentAvatar, profileToAvatarConfig } from './AgentAvatar';

export function WorkspaceSidebar({
  lang,
  section,
  status,
  projects,
  agents,
  hiredAgents,
  leadAgent,
  sessions,
  activeSessionId,
  activeAgentId,
  onSelectSection,
  onSelectSession,
  onDeleteSession,
  onNewChat,
  onStartTeamChat,
  onSelectAgent,
  onEditAgent,
  onOpenAgentMCP,
  onSaveEphemeralAgent,
  onSwitchWorkspace,
  onOpenSettings,
  mcpRunning,
  mcpThreads = [],
  activeMcpThreadId = '',
  onSelectMcpThread,
  jobs = [],
  activeJobId,
  onSelectJob,
}: {
  lang: LangMode;
  section: WorkspaceSection;
  status: StatusPayload | null;
  projects: ProjectFolderView[];
  agents: AgentProfile[];
  hiredAgents: AgentProfile[];
  leadAgent: AgentProfile;
  sessions: SessionSummary[];
  activeSessionId: string;
  activeAgentId: string;
  onSelectSection: (s: WorkspaceSection) => void;
  onSelectSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
  onNewChat: (agentId?: string) => void;
  onStartTeamChat: () => void;
  onSelectAgent: (ag: AgentProfile) => void;
  onEditAgent: (ag: AgentProfile) => void;
  onOpenAgentMCP?: (ag: AgentProfile) => void;
  onSaveEphemeralAgent: (ag: AgentProfile) => Promise<void>;
  onSwitchWorkspace: (dir: string) => Promise<void>;
  onOpenSettings: () => void;
  mcpRunning?: boolean;
  mcpThreads?: MCPThread[];
  activeMcpThreadId?: string;
  onSelectMcpThread?: (thread: MCPThread) => void;
  jobs?: TaskJob[];
  activeJobId?: string;
  onSelectJob?: (job: TaskJob) => void;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const [filter, setFilter] = React.useState('');
  const [projectMenuOpen, setProjectMenuOpen] = React.useState(false);
  const projectMenuRef = React.useRef<HTMLDivElement | null>(null);

  const { activeJobs, finishedJobs, hasRunningJob, hasActiveJobSelected } = React.useMemo(() => {
    const active: TaskJob[] = [];
    const finished: TaskJob[] = [];
    let runningAny = false;
    let selectedInList = false;
    for (const j of jobs) {
      if (activeJobId && j.id === activeJobId) {
        selectedInList = true;
      }
      const st = (j.status || '').trim().toLowerCase();
      const running = RUNNING_TASK_STATUSES.includes(st);
      if (running) runningAny = true;
      if (running || isReadyStatus(st) || isPreviewStatus(st)) {
        active.push(j);
      } else {
        finished.push(j);
      }
    }
    return {
      activeJobs: active,
      finishedJobs: finished,
      hasRunningJob: runningAny,
      hasActiveJobSelected: selectedInList,
    };
  }, [jobs, activeJobId]);

  const [worktreesExpanded, setWorktreesExpanded] = React.useState(
    () => hasRunningJob || hasActiveJobSelected
  );
  const [showAllWorktrees, setShowAllWorktrees] = React.useState(false);
  const prevAutoExpandRef = React.useRef({
    running: hasRunningJob,
    selectedId: hasActiveJobSelected ? activeJobId : undefined,
  });

  React.useEffect(() => {
    const prev = prevAutoExpandRef.current;
    const becameRunning = !prev.running && hasRunningJob;
    const selectedChanged = hasActiveJobSelected && prev.selectedId !== activeJobId;
    if (becameRunning || selectedChanged) {
      setWorktreesExpanded(true);
    }
    prevAutoExpandRef.current = {
      running: hasRunningJob,
      selectedId: hasActiveJobSelected ? activeJobId : undefined,
    };
  }, [hasRunningJob, hasActiveJobSelected, activeJobId]);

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

  const MAX_WORKTREES = 10;
  const visibleWorktrees = showAllWorktrees
    ? [...activeJobs, ...finishedJobs].slice(0, MAX_WORKTREES)
    : activeJobs.slice(0, MAX_WORKTREES);

  const filteredSessions = React.useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) =>
        (s.first_instruction || '').toLowerCase().includes(q) ||
        (s.last_instruction || '').toLowerCase().includes(q) ||
        (s.agent || '').toLowerCase().includes(q)
    );
  }, [sessions, filter]);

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

  return (
    <aside
      data-testid="workspace-sidebar"
      className="flex h-full flex-col border-r border-zinc-200 bg-zinc-50 dark:border-zinc-800/90 dark:bg-[#0d0d11]"
    >
      {/* Workspace Header */}
      <div className="flex items-center justify-between gap-2 border-b border-zinc-200/80 px-3.5 py-3 dark:border-zinc-800/80">
        <div className="flex min-w-0 items-center gap-2.5">
          <AgentAvatar avatar={profileToAvatarConfig(leadAgent)} size="sm" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-zinc-900 dark:text-white">{wsName}</p>
            <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
              {status?.stack || tr('AI Workspace', 'พื้นที่ทำงาน AI')}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <div ref={projectMenuRef} className="relative">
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
              aria-label={tr('Open repository folder (Ctrl+O)', 'เปิดโฟลเดอร์โปรเจกต์ (Ctrl+O)')}
              aria-haspopup={projects.length > 0 ? 'menu' : undefined}
              aria-expanded={projects.length > 0 ? projectMenuOpen : undefined}
              className="grid size-7 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <FolderOpen className="size-3.5" />
            </button>
            {projectMenuOpen && projects.length > 0 && (
              <div
                data-testid="project-menu"
                role="menu"
                className="absolute right-0 top-full z-30 mt-1.5 w-60 overflow-hidden rounded-xl border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-800 dark:bg-[#141419]"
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
                        'flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors',
                        p.active
                          ? 'bg-blue-500/12 font-semibold text-blue-500 dark:text-blue-300'
                          : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/70'
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        {p.active ? (
                          <Check className="size-3 shrink-0 text-blue-500 dark:text-blue-300" />
                        ) : (
                          <span className="size-3 shrink-0" />
                        )}
                        <span className="truncate">{p.name}</span>
                      </span>
                      {p.running && <span className="size-2 shrink-0 rounded-full bg-amber-400 animate-pulse" />}
                    </button>
                  ))}
                </div>
                <div className="my-1 border-t border-zinc-200/80 dark:border-zinc-800" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setProjectMenuOpen(false);
                    void chooseWorkspace();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/70"
                >
                  <FolderOpen className="size-3.5 shrink-0 text-zinc-400" />
                  <span className="truncate">{tr('Open folder… (Ctrl+O)', 'เปิดโฟลเดอร์… (Ctrl+O)')}</span>
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            data-testid="new-conversation-btn"
            onClick={() => onNewChat()}
            title={tr('New CEO Task / Chat (Ctrl+K)', 'เริ่มงานใหม่กับ CEO (Ctrl+K)')}
            className="grid size-7 place-items-center rounded-lg bg-zinc-900 text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            <Plus className="size-3.5" />
          </button>
        </div>
      </div>

      {/* Primary Navigation */}
      <div className="border-b border-zinc-200/70 p-2.5 dark:border-zinc-800/70">
        <button
          type="button"
          data-testid="sidebar-workspace-nav-btn"
          onClick={() => onSelectSection('workspace')}
          className={cn(
            'flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-medium transition-colors',
            section === 'workspace'
              ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
              : 'text-zinc-600 hover:bg-zinc-200/50 dark:text-zinc-400 dark:hover:bg-zinc-800/60'
          )}
        >
          <MessageSquare className="size-3.5 shrink-0" />
          <span className="truncate">{tr('Assistant Chat', 'หน้าแชทผู้ช่วย')}</span>
        </button>
      </div>

      {/* Search Bar */}
      <div className="px-3 pt-2.5">
        <div className="flex items-center gap-2 rounded-xl border border-zinc-200 bg-white px-2.5 py-1.5 dark:border-zinc-800 dark:bg-zinc-950">
          <Search className="size-3.5 text-zinc-400" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={tr('Filter threads & agents...', 'กรองประวัติแชท...')}
            className="w-full bg-transparent text-xs text-zinc-900 placeholder:text-zinc-500 focus:outline-none dark:text-zinc-100"
          />
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
        {/* CEO + Team Roster */}
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-1.5 px-1.5">
            <span className="min-w-0 truncate text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400">
              {tr('Lead & Specialist Team', 'ทีม Agent (CEO + ผู้เชี่ยวชาญ)')}
            </span>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={onStartTeamChat}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-sky-500 hover:bg-sky-500/10"
              >
                <Users className="size-3" />
                <span>{tr('Team Mode', 'โหมดทีม')}</span>
              </button>
              <button
                type="button"
                data-testid="sidebar-manage-agents-btn"
                onClick={() => onSelectSection('agents')}
                title={tr('Manage agents', 'จัดการ Agent')}
                aria-label={tr('Manage agents', 'จัดการ Agent')}
                className={cn(
                  'grid size-6 shrink-0 place-items-center rounded-md transition-colors',
                  section === 'agents'
                    ? 'bg-zinc-200 text-zinc-950 dark:bg-zinc-800 dark:text-white'
                    : 'text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
                )}
              >
                <Settings2 className="size-3.5" />
              </button>
              <button
                type="button"
                data-testid="sidebar-new-agent-btn"
                onClick={() => onSelectSection('new-agent')}
                title={tr('New Assistant', 'เพิ่มผู้ช่วยใหม่')}
                aria-label={tr('New Assistant', 'เพิ่มผู้ช่วยใหม่')}
                className={cn(
                  'grid size-6 shrink-0 place-items-center rounded-md transition-colors',
                  section === 'new-agent'
                    ? 'bg-zinc-200 text-zinc-950 dark:bg-zinc-800 dark:text-white'
                    : 'text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
                )}
              >
                <UserPlus className="size-3.5" />
              </button>
            </div>
          </div>

          <div className="space-y-1">
            {[leadAgent, ...agents.filter((a) => a.id !== leadAgent.id), ...hiredAgents].map((ag) => {
              const isLead = ag.id === leadAgent.id || ag.is_lead;
              const isSelected = activeAgentId === ag.id;
              return (
                <div
                  key={ag.id}
                  onClick={() => onSelectAgent(ag)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') onSelectAgent(ag);
                  }}
                  className={cn(
                    'group flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2 py-1.5 transition-colors',
                    isSelected
                      ? 'bg-zinc-200/80 dark:bg-zinc-800/90'
                      : 'hover:bg-zinc-200/40 dark:hover:bg-zinc-800/50'
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <AgentAvatar avatar={profileToAvatarConfig(ag)} size="xs" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1">
                        <span className="truncate text-xs font-medium text-zinc-900 dark:text-zinc-100">
                          {ag.name}
                        </span>
                        {isLead && <Crown className="size-3 shrink-0 text-amber-400" />}
                        {ag.ephemeral && (
                          <span className="rounded bg-amber-500/15 px-1 text-[9.5px] font-semibold text-amber-400">
                            Auto
                          </span>
                        )}
                      </div>
                      <p className="truncate text-[10.5px] text-zinc-500 dark:text-zinc-400">
                        {ag.role || ag.provider || (isLead ? 'CEO Orchestrator' : 'Specialist')}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {ag.ephemeral ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void onSaveEphemeralAgent(ag);
                        }}
                        className="rounded-md bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-400 hover:bg-emerald-500/30"
                      >
                        {tr('Save', 'บันทึก')}
                      </button>
                    ) : (
                      <div className="hidden items-center gap-0.5 group-hover:inline-flex">
                        {onOpenAgentMCP && (
                          <button
                            type="button"
                            title={tr('Copy MCP URL', 'เปิด/คัดลอก MCP URL')}
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenAgentMCP(ag);
                            }}
                            className="rounded-md p-1 text-sky-500 hover:bg-sky-500/15"
                          >
                            <PlugZap className="size-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onEditAgent(ag);
                          }}
                          className="rounded-md px-1.5 py-0.5 text-[10px] text-zinc-400 hover:bg-zinc-700/40 hover:text-zinc-200"
                        >
                          {tr('Edit', 'แก้')}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Parallel Worktree Tasks (T3 Code-style multi-worktree switcher) */}
        {jobs.length > 0 && (
          <div data-testid="parallel-worktree-tasks">
            <div className="mb-1.5 flex items-center justify-between gap-1.5 px-1.5">
              <button
                type="button"
                data-testid="worktrees-toggle"
                aria-expanded={worktreesExpanded}
                onClick={() => setWorktreesExpanded((v) => !v)}
                className="inline-flex min-w-0 items-center gap-1 rounded-md py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
              >
                {worktreesExpanded ? (
                  <ChevronDown className="size-3 shrink-0" />
                ) : (
                  <ChevronRight className="size-3 shrink-0" />
                )}
                <span className="truncate">
                  {tr('Parallel Worktrees', 'งานขนาน')} ({activeJobs.length})
                </span>
              </button>
              <button
                type="button"
                onClick={() => onNewChat()}
                className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-sky-500 hover:bg-sky-500/10"
              >
                <Plus className="size-3" />
                <span>{tr('Parallel', 'เพิ่มงานขนาน')}</span>
              </button>
            </div>
            {worktreesExpanded && (
              <div className="space-y-1">
                {visibleWorktrees.map((j) => {
                  const st = (j.status || '').trim().toLowerCase();
                  const running = RUNNING_TASK_STATUSES.includes(st);
                  const selected = j.id === activeJobId;
                  return (
                    <button
                      key={j.id}
                      type="button"
                      data-testid="worktree-task-item"
                      onClick={() => onSelectJob?.(j)}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors',
                        selected
                          ? 'bg-sky-500/12 text-sky-600 dark:text-sky-300'
                          : 'text-zinc-600 hover:bg-zinc-200/40 dark:text-zinc-300 dark:hover:bg-zinc-800/50'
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
                          {j.instruction || j.id}
                        </span>
                      </div>
                      <span className="shrink-0 font-mono text-[10px] text-zinc-400">
                        {j.status}
                      </span>
                    </button>
                  );
                })}
                {!showAllWorktrees && finishedJobs.length > 0 && (
                  <button
                    type="button"
                    data-testid="worktrees-show-all"
                    onClick={() => setShowAllWorktrees(true)}
                    className="w-full rounded-lg px-2.5 py-1 text-left text-[11px] font-medium text-zinc-500 hover:bg-zinc-200/40 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800/50 dark:hover:text-zinc-200"
                  >
                    {tr(`Show all (${jobs.length})`, `ดูทั้งหมด (${jobs.length})`)}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Recent Conversations */}
        <div>
          <p className="mb-1.5 px-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400">
            {tr('Threads', 'ประวัติการสนทนา')} ({combinedThreads.length})
          </p>
          <div className="space-y-1">
            {combinedThreads.map((item) => {
              if (item.kind === 'mcp') {
                const t = item.thread;
                const active = Boolean(activeMcpThreadId && t.id === activeMcpThreadId);
                return (
                  <div
                    key={`mcp-${t.id}`}
                    data-testid="mcp-thread-item"
                    data-mcp-thread-id={t.id}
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
                      'group flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 transition-colors',
                      active
                        ? 'bg-zinc-200/80 dark:bg-zinc-800/90'
                        : 'hover:bg-zinc-200/40 dark:hover:bg-zinc-800/50'
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="shrink-0 rounded bg-purple-500/15 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-purple-600 dark:text-purple-300">
                          MCP
                        </span>
                        <p className="truncate text-xs font-medium text-zinc-900 dark:text-zinc-100">
                          {t.title || tr('MCP chat', 'แชท MCP')}
                        </p>
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[10px] tabular-nums text-zinc-500 dark:text-zinc-400">
                        {t.agent_name || t.agent_id} · {t.call_count} {tr('calls', 'ครั้ง')}
                      </p>
                    </div>
                  </div>
                );
              }
              const sess = item.session;
              const active = sess.id === activeSessionId;
              return (
                <div
                  key={sess.id}
                  data-testid="session-item"
                  data-session-id={sess.id}
                  onClick={() => onSelectSession(sess.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') onSelectSession(sess.id);
                  }}
                  className={cn(
                    'group flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 transition-colors',
                    active
                      ? 'bg-zinc-200/80 dark:bg-zinc-800/90'
                      : 'hover:bg-zinc-200/40 dark:hover:bg-zinc-800/50'
                  )}
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-zinc-900 dark:text-zinc-100">
                      {sess.first_instruction || sess.last_instruction || tr('New Conversation', 'บทสนทนาใหม่')}
                    </p>
                    <p className="truncate font-mono text-[10px] tabular-nums text-zinc-500 dark:text-zinc-400">
                      {sess.kind === 'group' ? 'team-pod' : sess.agent || 'ceo'} · {sess.turn_count || 0} turns
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="delete-session-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteSession(sess.id);
                    }}
                    title={tr('Delete conversation', 'ลบแชท')}
                    className="hidden shrink-0 rounded-md p-1 text-zinc-400 hover:bg-rose-500/15 hover:text-rose-400 group-hover:grid"
                  >
                    <Trash2 className="size-3" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Sidebar Footer */}
      <div
        data-testid="sidebar-footer"
        className="flex items-center justify-between gap-1 border-t border-zinc-200/80 px-2 py-2 dark:border-zinc-800/80"
      >
        <div className="flex min-w-0 items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400">
          <CheckCircle2 className={cn('size-3.5 shrink-0', status?.daemon_running ? 'text-emerald-400' : 'text-amber-400')} />
          <span className="truncate">{status?.daemon_running ? 'apwd ready' : 'connecting'}</span>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            data-testid="sidebar-mcp-nav-btn"
            onClick={() => onSelectSection('mcp')}
            title={tr('Gemini MCP settings', 'ตั้งค่า Gemini MCP')}
            aria-label={tr('Gemini MCP settings', 'ตั้งค่า Gemini MCP')}
            aria-pressed={section === 'mcp'}
            className={cn(
              'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-1 text-[11px] font-medium transition-colors',
              section === 'mcp'
                ? 'bg-white text-zinc-950 shadow-xs ring-1 ring-zinc-200/80 dark:bg-zinc-800 dark:text-white dark:ring-zinc-700/70'
                : 'text-zinc-600 hover:bg-zinc-200/70 dark:text-zinc-400 dark:hover:bg-zinc-800'
            )}
          >
            <span className="relative inline-flex shrink-0">
              <PlugZap className="size-3.5 text-sky-500" />
              <span
                data-testid="sidebar-mcp-status-dot"
                className={cn(
                  'absolute -top-0.5 -right-0.5 size-2 rounded-full ring-1 ring-zinc-50 dark:ring-[#0d0d11]',
                  mcpRunning ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-400/50'
                )}
              />
            </span>
            <span>{tr('MCP', 'MCP')}</span>
          </button>
          <button
            type="button"
            data-testid="sidebar-traffic-nav-btn"
            onClick={() => onSelectSection('traffic')}
            title={tr('Traffic & Token', 'ทราฟฟิก & Token')}
            aria-label={tr('Traffic & Token', 'ทราฟฟิก & Token')}
            aria-pressed={section === 'traffic'}
            className={cn(
              'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-1 text-[11px] font-medium transition-colors',
              section === 'traffic'
                ? 'bg-white text-zinc-950 shadow-xs ring-1 ring-zinc-200/80 dark:bg-zinc-800 dark:text-white dark:ring-zinc-700/70'
                : 'text-zinc-600 hover:bg-zinc-200/70 dark:text-zinc-400 dark:hover:bg-zinc-800'
            )}
          >
            <BarChart3 className="size-3.5 shrink-0 text-emerald-500" />
            <span>{tr('Traffic', 'ทราฟฟิก')}</span>
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-1 text-[11px] font-medium text-zinc-600 hover:bg-zinc-200/70 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <Settings className="size-3.5 shrink-0" />
            <span>{tr('Settings', 'ตั้งค่า')}</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
