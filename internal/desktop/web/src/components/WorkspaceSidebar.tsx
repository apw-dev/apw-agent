import * as React from 'react';
import {
  BarChart3,
  CheckCircle2,
  Crown,
  FolderOpen,
  GitBranch,
  Loader2,
  MessageSquare,
  PlugZap,
  Plus,
  Search,
  Settings,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { cn } from '../framework/primitives';
import { isPreviewStatus, isReadyStatus, type AgentProfile, type SessionSummary, type StatusPayload, type TaskJob } from '../lib/api';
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
  jobs?: TaskJob[];
  activeJobId?: string;
  onSelectJob?: (job: TaskJob) => void;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const [filter, setFilter] = React.useState('');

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

  const wsName = (status?.workspace || 'workspace').split(/[/\\]/).filter(Boolean).pop() || 'APW Workspace';

  return (
    <aside className="flex h-full flex-col border-r border-zinc-200 bg-zinc-50 dark:border-zinc-800/90 dark:bg-[#0d0d11]">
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
          <button
            type="button"
            onClick={() => void chooseWorkspace()}
            title={tr('Open repository folder (Ctrl+O)', 'เปิดโฟลเดอร์โปรเจกต์ (Ctrl+O)')}
            className="grid size-7 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <FolderOpen className="size-3.5" />
          </button>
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

      {/* Navigation Switcher */}
      <div className="grid grid-cols-2 gap-1.5 border-b border-zinc-200/70 p-2.5 dark:border-zinc-800/70">
        {(
          [
            { id: 'workspace', label: tr('Assistant Chat', 'หน้าแชทผู้ช่วย'), icon: MessageSquare },
            { id: 'visual', label: tr('Team Room 3D', 'ห้องทำงานทีม 3D'), icon: Sparkles },
            { id: 'graph', label: tr('Workflow', 'แผนภาพงาน'), icon: GitBranch },
            { id: 'new-agent', label: tr('New Assistant', 'เพิ่มผู้ช่วยใหม่'), icon: UserPlus },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              className={cn(
                'flex items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-medium transition-colors',
                active
                  ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
                  : 'text-zinc-600 hover:bg-zinc-200/50 dark:text-zinc-400 dark:hover:bg-zinc-800/60'
              )}
            >
              <Icon className="size-3.5 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => onSelectSection('mcp')}
          data-testid="sidebar-mcp-nav-btn"
          className={cn(
            'flex items-center justify-between gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium transition-colors',
            section === 'mcp'
              ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
              : 'text-zinc-600 hover:bg-zinc-200/50 dark:text-zinc-400 dark:hover:bg-zinc-800/60'
          )}
        >
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <PlugZap className="size-3.5 shrink-0 text-sky-500" />
            <span className="truncate">{tr('Gemini MCP', 'เชื่อม Gemini')}</span>
          </span>
          <span className={cn('size-2 shrink-0 rounded-full', mcpRunning ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-400/50')} />
        </button>
        <button
          type="button"
          onClick={() => onSelectSection('traffic')}
          data-testid="sidebar-traffic-nav-btn"
          className={cn(
            'flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium transition-colors',
            section === 'traffic'
              ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white'
              : 'text-zinc-600 hover:bg-zinc-200/50 dark:text-zinc-400 dark:hover:bg-zinc-800/60'
          )}
        >
          <BarChart3 className="size-3.5 shrink-0 text-emerald-500" />
          <span className="truncate">{tr('Traffic & Token', 'ทราฟฟิก & Token')}</span>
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
          <div className="mb-1.5 flex items-center justify-between px-1.5">
            <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400">
              {tr('Lead & Specialist Team', 'ทีม Agent (CEO + ผู้เชี่ยวชาญ)')}
            </span>
            <button
              type="button"
              onClick={onStartTeamChat}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-sky-500 hover:bg-sky-500/10"
            >
              <Users className="size-3" />
              <span>{tr('Team Mode', 'โหมดทีม')}</span>
            </button>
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
            <div className="mb-1.5 flex items-center justify-between px-1.5">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400">
                {tr('Parallel Worktrees', 'งานขนาน (Worktrees)')}
              </span>
              <button
                type="button"
                onClick={() => onNewChat()}
                className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-sky-500 hover:bg-sky-500/10"
              >
                <Plus className="size-3" />
                <span>{tr('Parallel', 'เพิ่มงานขนาน')}</span>
              </button>
            </div>
            <div className="space-y-1">
              {jobs.slice(0, 6).map((j) => {
                const running = RUNNING_TASK_STATUSES.includes((j.status || '').toLowerCase());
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
                            isReadyStatus(j.status) || j.status === 'succeeded'
                              ? 'bg-emerald-400'
                              : isPreviewStatus(j.status)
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
            </div>
          </div>
        )}

        {/* Projects (Wails multi-workspace) */}
        {projects.length > 0 && (
          <div>
            <p className="mb-1.5 px-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400">
              {tr('Repositories', 'โปรเจกต์ที่เปิดล่าสุด')}
            </p>
            <div className="space-y-1">
              {projects.map((p) => (
                <button
                  key={p.path}
                  type="button"
                  onClick={() => void onSwitchWorkspace(p.path)}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors',
                    p.active
                      ? 'bg-blue-500/12 font-semibold text-blue-500 dark:text-blue-300'
                      : 'text-zinc-600 hover:bg-zinc-200/40 dark:text-zinc-400 dark:hover:bg-zinc-800/50'
                  )}
                >
                  <span className="truncate">{p.name}</span>
                  {p.running && <span className="size-2 rounded-full bg-amber-400 animate-pulse" />}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Recent Conversations */}
        <div>
          <p className="mb-1.5 px-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400">
            {tr('Threads', 'ประวัติการสนทนา')} ({filteredSessions.length})
          </p>
          <div className="space-y-1">
            {filteredSessions.map((sess) => {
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
      <div className="flex items-center justify-between border-t border-zinc-200/80 px-3 py-2.5 dark:border-zinc-800/80">
        <div className="flex items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
          <CheckCircle2 className={cn('size-3.5', status?.daemon_running ? 'text-emerald-400' : 'text-amber-400')} />
          <span>{status?.daemon_running ? 'apwd ready' : 'connecting'}</span>
        </div>
        <button
          type="button"
          onClick={onOpenSettings}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-200/70 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          <Settings className="size-3.5" />
          <span>{tr('Settings', 'ตั้งค่า')}</span>
        </button>
      </div>
    </aside>
  );
}
