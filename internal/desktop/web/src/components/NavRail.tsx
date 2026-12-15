import * as React from 'react';
import {
  BarChart3,
  GitBranch,
  Loader2,
  MessageSquare,
  PlugZap,
  Settings,
  Trash2,
  Users,
  Workflow,
} from 'lucide-react';
import { cn } from '../framework/primitives';
import {
  friendlyTaskStatus,
  isDiscardableStatus,
  isPreviewStatus,
  isReadyStatus,
  type ApiResult,
  type StatusPayload,
  type TaskJob,
} from '../lib/api';
import { RUNNING_TASK_STATUSES } from '../lib/agentActivity';
import { formatRelativeShort } from '../lib/time';
import type { LangMode, WorkspaceSection } from '../types/workspace';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_WORKTREES = 10;

export function NavRail({
  lang,
  section,
  status,
  mcpRunning,
  jobs = [],
  activeJobId,
  onSelectSection,
  onSelectJob,
  onDiscardJob,
  discardingJobId,
  onNewChat,
  onOpenSettings,
}: {
  lang: LangMode;
  section: WorkspaceSection;
  status: StatusPayload | null;
  mcpRunning?: boolean;
  jobs?: TaskJob[];
  activeJobId?: string;
  onSelectSection: (s: WorkspaceSection) => void;
  onSelectJob?: (job: TaskJob) => void;
  onDiscardJob?: (id: string) => Promise<ApiResult<TaskJob> | boolean | void>;
  discardingJobId?: string | null;
  onNewChat: (agentId?: string) => void;
  onOpenSettings: () => void;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const [worktreesMenuOpen, setWorktreesMenuOpen] = React.useState(false);
  const worktreesMenuRef = React.useRef<HTMLDivElement | null>(null);
  const [showAllWorktrees, setShowAllWorktrees] = React.useState(false);
  const [cleaningOld, setCleaningOld] = React.useState(false);
  const [cleanupResult, setCleanupResult] = React.useState('');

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

  const visibleWorktrees = showAllWorktrees
    ? [...activeJobs, ...finishedJobs].slice(0, MAX_WORKTREES)
    : activeJobs.slice(0, MAX_WORKTREES);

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

  const showWorktreesBtn =
    activeJobs.length > 0 || (worktreesMenuOpen && (Boolean(cleanupResult) || cleaningOld));

  const railBtnClass = (active: boolean) =>
    cn(
      'relative grid size-10 place-items-center rounded-xl transition-colors',
      active
        ? 'bg-sky-500/14 text-sky-600 dark:bg-sky-500/18 dark:text-sky-300'
        : 'text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-100'
    );

  const connectionLabel = status?.daemon_running ? 'apwd ready' : 'connecting';

  return (
    <nav
      data-testid="nav-rail"
      aria-label={tr('Primary navigation', 'เมนูหลัก')}
      className="relative z-20 flex h-full w-[60px] shrink-0 flex-col items-center justify-between border-r border-zinc-200/70 bg-zinc-50/75 py-3 dark:border-zinc-800/70 dark:bg-[#0b0b0f]"
    >
      {/* Top Section Navigation */}
      <div className="flex flex-col items-center gap-1.5">
        <button
          type="button"
          data-testid="nav-rail-chats-btn"
          onClick={() => onSelectSection('workspace')}
          title={tr('Chats', 'แชท')}
          aria-label={tr('Chats', 'แชท')}
          aria-pressed={section === 'workspace'}
          className={railBtnClass(section === 'workspace')}
        >
          <MessageSquare className="size-5 shrink-0" strokeWidth={1.75} />
          <span className="sr-only">{tr('Chats', 'แชท')}</span>
        </button>

        <button
          type="button"
          data-testid="sidebar-manage-agents-btn"
          onClick={() => onSelectSection('agents')}
          title={tr('Manage agents', 'จัดการ Agent')}
          aria-label={tr('Manage agents', 'จัดการ Agent')}
          aria-pressed={section === 'agents' || section === 'new-agent'}
          className={railBtnClass(section === 'agents' || section === 'new-agent')}
        >
          <Users className="size-5 shrink-0" strokeWidth={1.75} />
          <span className="sr-only">{tr('Agents', 'จัดการ Agent')}</span>
        </button>

        <button
          type="button"
          data-testid="sidebar-mcp-nav-btn"
          onClick={() => onSelectSection('mcp')}
          title={tr('Gemini MCP settings', 'ตั้งค่า Gemini MCP')}
          aria-label={tr('Gemini MCP settings', 'ตั้งค่า Gemini MCP')}
          aria-pressed={section === 'mcp'}
          className={railBtnClass(section === 'mcp')}
        >
          <PlugZap className="size-5 shrink-0" strokeWidth={1.75} />
          <span
            data-testid="sidebar-mcp-status-dot"
            className={cn(
              'absolute top-1.5 right-1.5 size-2 rounded-full ring-2 ring-zinc-50 dark:ring-[#0b0b0f]',
              mcpRunning ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-400/50'
            )}
          />
          <span className="sr-only">{tr('MCP', 'MCP')}</span>
        </button>

        <button
          type="button"
          data-testid="nav-rail-graph-btn"
          onClick={() => onSelectSection('graph')}
          title={tr('Graphs', 'กราฟิก')}
          aria-label={tr('Graphs', 'กราฟิก')}
          aria-pressed={section === 'graph'}
          className={railBtnClass(section === 'graph')}
        >
          <Workflow className="size-5 shrink-0" strokeWidth={1.75} />
          <span className="sr-only">{tr('Graphs', 'กราฟิก')}</span>
        </button>

        <button
          type="button"
          data-testid="sidebar-traffic-nav-btn"
          onClick={() => onSelectSection('traffic')}
          title={tr('Traffic & Token', 'ทราฟฟิก & Token')}
          aria-label={tr('Traffic & Token', 'ทราฟฟิก & Token')}
          aria-pressed={section === 'traffic'}
          className={railBtnClass(section === 'traffic')}
        >
          <BarChart3 className="size-5 shrink-0" strokeWidth={1.75} />
          <span className="sr-only">{tr('Traffic', 'ทราฟฟิก')}</span>
        </button>

        {showWorktreesBtn && (
          <div ref={worktreesMenuRef} className="relative">
            <button
              type="button"
              data-testid="sidebar-worktrees-row"
              aria-haspopup="menu"
              aria-expanded={worktreesMenuOpen}
              aria-label={worktreesSummaryText}
              title={worktreesSummaryText}
              onClick={() => setWorktreesMenuOpen((v) => !v)}
              className={railBtnClass(worktreesMenuOpen)}
            >
              {runningCount > 0 ? (
                <Loader2 className="size-5 shrink-0 animate-spin text-sky-500 dark:text-sky-400" strokeWidth={1.75} />
              ) : (
                <GitBranch className="size-5 shrink-0 text-emerald-500 dark:text-emerald-400" strokeWidth={1.75} />
              )}
              {activeJobs.length > 0 && (
                <span
                  aria-hidden="true"
                  data-testid="worktrees-active-badge"
                  className="absolute -top-1 -right-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-sky-600 px-1 text-[10px] font-semibold leading-none text-white ring-2 ring-zinc-50 dark:bg-sky-500 dark:ring-[#0b0b0f]"
                >
                  {activeJobs.length}
                </span>
              )}
              <span className="sr-only">{worktreesSummaryText}</span>
            </button>

            {worktreesMenuOpen && (
              <div
                data-testid="parallel-worktree-tasks"
                role="menu"
                className="absolute left-full top-0 z-40 ml-2 w-80 max-w-[calc(100vw-5rem)] overflow-hidden rounded-xl border border-zinc-200/80 bg-white p-2 shadow-lg dark:border-zinc-800/80 dark:bg-[#141419]"
              >
                <div className="border-b border-zinc-200/70 px-2.5 py-2 dark:border-zinc-800/70">
                  <div className="text-[0.875rem] font-semibold text-zinc-900 dark:text-zinc-100">
                    {tr('Parallel tasks', 'งานขนาน')}
                  </div>
                  <p className="mt-0.5 text-[0.75rem] leading-snug text-zinc-500 dark:text-zinc-400">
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
                    const isShimmering = running && st !== 'queued';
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
                            'flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[0.8125rem] transition-colors',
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
                            <span className="truncate font-medium">{title}</span>
                          </div>
                          <span className="flex shrink-0 items-center gap-1 text-[0.75rem] tabular-nums text-zinc-400 dark:text-zinc-500">
                            <span title={j.status} className={isShimmering ? 'apw-shimmer-text font-medium' : undefined}>
                              {statusLabel}
                            </span>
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
                              'shrink-0 rounded-md px-1.5 py-1 text-[0.75rem] font-medium text-zinc-500 transition-opacity hover:bg-rose-500/10 hover:text-rose-600 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/50 disabled:opacity-40 dark:text-zinc-400 dark:hover:text-rose-400',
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
                      className="w-full rounded-lg px-2.5 py-1.5 text-left text-[0.75rem] font-medium text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800/60 dark:hover:text-zinc-200"
                    >
                      {tr(`Show all (${jobs.length})`, `ดูทั้งหมด (${jobs.length})`)}
                    </button>
                  )}
                </div>
                {(oldDiscardableJobs.length > 0 || cleanupResult) && (
                  <>
                    <div className="my-1.5 border-t border-zinc-200/70 dark:border-zinc-800/70" />
                    {oldDiscardableJobs.length > 0 && (
                      <button
                        type="button"
                        data-testid="worktrees-cleanup-old-btn"
                        role="menuitem"
                        disabled={cleaningOld}
                        onClick={() => void handleCleanupOld()}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[0.8125rem] font-medium text-amber-600 hover:bg-amber-500/10 disabled:opacity-50 dark:text-amber-400"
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
                        <span className="shrink-0 text-[0.75rem] tabular-nums opacity-80">
                          {oldDiscardableJobs.length}
                        </span>
                      </button>
                    )}
                    {cleanupResult && (
                      <div
                        data-testid="worktrees-cleanup-result"
                        className="px-2.5 py-1 text-[0.75rem] font-medium tabular-nums text-emerald-600 dark:text-emerald-400"
                      >
                        {cleanupResult}
                      </div>
                    )}
                  </>
                )}
                <div className="my-1.5 border-t border-zinc-200/70 dark:border-zinc-800/70" />
                <button
                  type="button"
                  data-testid="worktrees-new-btn"
                  role="menuitem"
                  onClick={() => {
                    setWorktreesMenuOpen(false);
                    onNewChat();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[0.8125rem] font-medium text-sky-600 hover:bg-sky-500/10 dark:text-sky-400"
                >
                  <GitBranch className="size-3.5 shrink-0" />
                  <span>{tr('+ New parallel task', '+ งานขนานใหม่')}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Settings & Daemon Connection Dot */}
      <div
        data-testid="sidebar-footer"
        className="flex flex-col items-center gap-2"
      >
        <button
          type="button"
          data-testid="nav-rail-settings-btn"
          onClick={onOpenSettings}
          title={tr('Settings', 'ตั้งค่า')}
          aria-label={tr('Settings', 'ตั้งค่า')}
          aria-pressed={section === 'settings'}
          className={railBtnClass(section === 'settings')}
        >
          <Settings className="size-5 shrink-0" strokeWidth={1.75} />
          <span className="sr-only">{tr('Settings', 'ตั้งค่า')}</span>
        </button>

        <div
          data-testid="nav-rail-connection-dot"
          title={connectionLabel}
          aria-label={connectionLabel}
          className="grid size-6 place-items-center"
        >
          <span
            aria-hidden="true"
            className={cn(
              'size-2.5 rounded-full',
              status?.daemon_running ? 'bg-emerald-500 dark:bg-emerald-400' : 'bg-amber-500 dark:bg-amber-400'
            )}
          />
        </div>
      </div>
    </nav>
  );
}
