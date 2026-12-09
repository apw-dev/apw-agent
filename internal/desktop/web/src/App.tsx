import * as React from 'react';
import { PanelLeft, PanelRight, Search, X } from 'lucide-react';
import { ResizeHandle } from './framework/primitives';
import {
  apiFetch,
  getAPI,
  isReadyStatus,
  postAPI,
  type AgentProfile,
  type AgentsPayload,
  type ApprovalsPayload,
  type MCPStatusPayload,
  type ModelsPayload,
  type ProvidersPayload,
  type SessionSummary,
  type StatusPayload,
  type TaskEvent,
  type TaskJob,
  type TerminalStatePayload,
  type TurnView,
} from './lib/api';

interface SessionDetailView {
  id: string;
  turns?: TurnView[];
}
import {
  getNativeShellState,
  openExternalURL,
  openWorkspaceDir,
  type ProjectFolderView,
} from './lib/shell';
import type { LangMode, RunMode, ThemeMode, WorkspaceSection } from './types/workspace';
import { AgentWorkspaceView } from './components/AgentWorkspaceView';
import { McpServerView } from './components/McpServerView';
import { NewAgentView, type SaveAgentPayload } from './components/NewAgentView';
import { ReviewPanel } from './components/ReviewPanel';
import { SettingsModal, type SettingsTabId } from './components/SettingsModal';
import { TrafficDashboardView } from './components/TrafficDashboardView';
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

function extractFilePaths(raw: Array<string | { path?: string }> | undefined): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => (typeof entry === 'string' ? entry : entry?.path || ''))
    .filter((p): p is string => Boolean(p));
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
  const [inspectorOpen, setInspectorOpen] = React.useState(true);
  const [sidebarWidth, setSidebarWidth] = React.useState(304);
  const [inspectorWidth, setInspectorWidth] = React.useState(400);

  const [status, setStatus] = React.useState<StatusPayload | null>(null);
  const [models, setModels] = React.useState<ModelsPayload | null>(null);
  const [providers, setProviders] = React.useState<ProvidersPayload | null>(null);
  const [agents, setAgents] = React.useState<AgentProfile[]>([]);
  const [leadAgentId, setLeadAgentId] = React.useState<string>('');
  const [projects, setProjects] = React.useState<ProjectFolderView[]>([]);

  const [sessions, setSessions] = React.useState<SessionSummary[]>([]);
  const [activeSessionId, setActiveSessionId] = React.useState<string>('');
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
  const [selectedFilePath, setSelectedFilePath] = React.useState('');
  const [selectedFileContent, setSelectedFileContent] = React.useState('');
  const [mcpStatus, setMcpStatus] = React.useState<MCPStatusPayload | null>(null);
  const [highlightMcpAgentId, setHighlightMcpAgentId] = React.useState('');
  const autoStartedTasksRef = React.useRef<Set<string>>(new Set());
  const lastMcpJsonRef = React.useRef<string>('');
  const applyingJobRef = React.useRef<string | null>(null);
  const applyPollTimersRef = React.useRef<{ timeout: number | null; interval: number | null }>({
    timeout: null,
    interval: null,
  });
  const unmountedRef = React.useRef(false);
  const approvalsSeqRef = React.useRef(0);
  const [applyingJobId, setApplyingJobId] = React.useState<string | null>(null);
  const [applyError, setApplyError] = React.useState<string>('');

  const fetchLatestApprovals = React.useCallback(async () => {
    const seq = ++approvalsSeqRef.current;
    const appRes = await getAPI<ApprovalsPayload>('/api/approvals');
    if (!unmountedRef.current && appRes.ok && appRes.data && seq === approvalsSeqRef.current) {
      setApprovals(appRes.data);
      return appRes.data;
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
    };
  }, [clearApplyPollTimers]);

  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [settingsTab, setSettingsTab] = React.useState<SettingsTabId>('ceo');
  const [editingAgent, setEditingAgent] = React.useState<AgentProfile | null>(null);

  // Command Search Modal (/api/search?q=)
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [searchMatches, setSearchMatches] = React.useState<Array<{ file: string; line?: number; text: string }>>([]);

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
    if (ag.ok && ag.data) {
      setAgents(ag.data.agents || []);
      setLeadAgentId(ag.data.lead_agent_id || '');
    }
    if (ss.ok && ss.data) {
      const list = Array.isArray(ss.data) ? ss.data : (ss.data.sessions || []);
      setSessions(list);
      if (!activeSessionId && list.length > 0) {
        setActiveSessionId(list[0].id);
      }
    }
    if (filesRes.ok && filesRes.data?.files) {
      setRepoFiles(extractFilePaths(filesRes.data.files));
    }
    if (termRes.ok && termRes.data) setTerminalState(termRes.data);
    if (mcpRes.ok && mcpRes.data) setMcpStatus(mcpRes.data);
    if (shell?.projects) setProjects(shell.projects);

    // Load latest task list so switching sessions always binds the matching job/diff/events
    const jobsRes = await getAPI<{ tasks?: TaskJob[] } | TaskJob[]>('/v1/tasks');
    if (jobsRes.ok && jobsRes.data) {
      const list = Array.isArray(jobsRes.data) ? jobsRes.data : (jobsRes.data.tasks || []);
      setAllJobs(list);
      if (list.length > 0) {
        setActiveJob((prev) => {
          if (prev) return list.find((j) => j.id === prev.id) || prev;
          if (activeSessionId) {
            return list.find((j) => j.session_id === activeSessionId) || null;
          }
          return list[0];
        });
      }
    }
  }, [activeSessionId, fetchLatestApprovals]);

  React.useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Poll active job + events + approvals when task is active
  React.useEffect(() => {
    if (!activeJob?.id) return;
    const poll = async () => {
      const [jRes, evRes] = await Promise.all([
        getAPI<TaskJob>(`/v1/tasks/${activeJob.id}`),
        getAPI<{ events?: TaskEvent[] } | TaskEvent[]>(`/v1/tasks/${activeJob.id}/events`),
        fetchLatestApprovals(),
      ]);
      if (jRes.ok && jRes.data) {
        setActiveJob(jRes.data);
        setAllJobs((prev) => {
          const idx = prev.findIndex((item) => item.id === jRes.data!.id);
          if (idx === -1) return [jRes.data!, ...prev];
          const next = [...prev];
          next[idx] = jRes.data!;
          return next;
        });
      }
      if (evRes.ok && evRes.data) {
        setEvents(Array.isArray(evRes.data) ? evRes.data : (evRes.data.events || []));
      }
    };
    void poll();
    const isRunning = ['queued', 'analyzing', 'planning', 'patching', 'verifying', 'applying'].includes(activeJob.status);
    if (!isRunning) {
      // Refresh session list + turns once task settles so turn_count, t.success, and t.summary stay in sync
      void getAPI<SessionSummary[] | { sessions?: SessionSummary[] }>('/api/sessions').then((ss) => {
        if (ss.ok && ss.data) {
          setSessions(Array.isArray(ss.data) ? ss.data : (ss.data.sessions || []));
        }
      });
      return;
    }
    const timer = window.setInterval(() => void poll(), 900);
    return () => window.clearInterval(timer);
  }, [activeJob?.id, activeJob?.status, fetchLatestApprovals]);

  React.useEffect(() => {
    if (!activeSessionId) {
      setActiveSessionDetail(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      const res = await getAPI<SessionDetailView>(`/api/sessions/${encodeURIComponent(activeSessionId)}`);
      if (cancelled || !res.ok || !res.data) return;
      setActiveSessionDetail(res.data);
      const turns = res.data.turns || [];
      const turnTaskIds = new Set(turns.map((t) => t.task_id).filter(Boolean) as string[]);
      const matched =
        allJobs.find((j) => j.session_id === activeSessionId) ||
        allJobs.find((j) => turnTaskIds.has(j.id)) ||
        null;
      setActiveJob((prev) => {
        if (prev && (prev.session_id === activeSessionId || turnTaskIds.has(prev.id))) {
          return matched || prev;
        }
        if (!matched) setEvents([]);
        return matched;
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [activeSessionId, activeJob?.id, activeJob?.status, allJobs]);

  React.useEffect(() => {
    const hasRunning = Boolean(terminalState?.sessions?.some((s) => s.status === 'running'));
    if (!hasRunning) return;
    const timer = window.setInterval(() => {
      void refreshTerminal();
    }, 1800);
    return () => window.clearInterval(timer);
  }, [terminalState?.sessions, refreshTerminal]);

  // Poll parallel worktree tasks list whenever any background worktree job is running
  React.useEffect(() => {
    const anyRunning = allJobs.some((j) =>
      ['queued', 'analyzing', 'planning', 'patching', 'verifying', 'applying'].includes(j.status)
    );
    if (!anyRunning) return;
    const timer = window.setInterval(() => {
      void getAPI<{ tasks?: TaskJob[] } | TaskJob[]>('/v1/tasks').then((res) => {
        if (!res.ok || !res.data) return;
        const list = Array.isArray(res.data) ? res.data : (res.data.tasks || []);
        setAllJobs(list);
      });
    }, 2000);
    return () => window.clearInterval(timer);
  }, [allJobs]);

  React.useEffect(() => {
    if (!mcpStatus?.running) return;
    let cancelled = false;
    let controller: AbortController | null = null;
    let reconnectTimer: number | null = null;

    const connectSSE = async () => {
      if (cancelled) return;
      controller = new AbortController();
      try {
        const res = await apiFetch('/api/mcp/stream', {
          headers: { Accept: 'text/event-stream' },
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          throw new Error(`SSE HTTP ${res.status}`);
        }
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
            lastMcpJsonRef.current = rawFrame;
            try {
              const parsed = JSON.parse(rawFrame) as MCPStatusPayload;
              if (!cancelled && parsed) setMcpStatus(parsed);
            } catch {
              // ignore malformed keepalive/partial frame
            }
          }
        }
      } catch {
        // stream closed or test env without ReadableStream — fall back silently
      }
      if (!cancelled) {
        reconnectTimer = window.setTimeout(() => void connectSSE(), 2000);
      }
    };

    void connectSSE();

    // Lightweight approvals & fallback sync while MCP is active
    const pollApprovals = async () => {
      if (!cancelled) await fetchLatestApprovals();
    };
    const timer = window.setInterval(() => void pollApprovals(), 2500);

    return () => {
      cancelled = true;
      controller?.abort();
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      window.clearInterval(timer);
    };
  }, [mcpStatus?.running, fetchLatestApprovals]);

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
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.code === 'KeyO') {
        e.preventDefault();
        void (async () => { await loadAll(); })();
      } else if (e.code === 'KeyR') {
        e.preventDefault();
        void loadAll();
      } else if (e.key === ',') {
        e.preventDefault();
        setSettingsOpen((v) => !v);
      } else if (e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if (e.key.toLowerCase() === 'i') {
        e.preventDefault();
        setInspectorOpen((v) => !v);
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
  }, [loadAll]);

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
    return agents.find((a) => a.id === activeAgentId) || hiredAgents.find((a) => a.id === activeAgentId) || leadAgent;
  }, [agents, hiredAgents, activeAgentId, leadAgent]);

  const activeSession = React.useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || null,
    [sessions, activeSessionId]
  );

  const handleOpenFile = React.useCallback(async (path: string) => {
    setInspectorOpen(true);
    setSelectedFilePath(path);
    const res = await getAPI<{ content?: string }>(`/api/file?path=${encodeURIComponent(path)}`);
    if (res.ok && res.data) {
      setSelectedFileContent(res.data.content || '');
    }
  }, []);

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

  const handleNewChat = async (agentId?: string) => {
    setApplyError('');
    const res = await postAPI<{ id: string }>('/api/sessions', {
      kind: isTeamMode ? 'group' : 'direct',
      agent: agentId || leadAgent.id,
      reuse_empty: true,
    });
    if (res.ok && res.data?.id) {
      setActiveSessionId(res.data.id);
      setActiveJob(null);
      setEvents([]);
      setSection('workspace');
      await loadAll();
    }
  };

  const handleSendMessage = async (text: string) => {
    // Steer running job live if active
    if (activeJob && ['queued', 'analyzing', 'planning', 'patching', 'verifying'].includes(activeJob.status)) {
      await postAPI(`/v1/tasks/${activeJob.id}/steer`, { instruction: text });
      return;
    }

    let sessId = activeSessionId;
    if (!sessId) {
      const created = await postAPI<{ id: string }>('/api/sessions', {
        kind: isTeamMode ? 'group' : 'direct',
        agent: activeAgent.id,
      });
      if (created.ok && created.data?.id) {
        sessId = created.data.id;
        setActiveSessionId(sessId);
      }
    }

    const reqId = `req-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const runRes = await postAPI<TaskJob>('/api/run', {
      request_id: reqId,
      session_id: sessId,
      instruction: text,
      mode: runMode,
    });
    if (runRes.ok && runRes.data) {
      setEvents([]);
      setActiveJob(runRes.data);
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
          setActiveJob(res.data);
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
    [clearApplyPollTimers, fetchLatestApprovals, loadAll]
  );

  const handleSaveAgent = async (payload: SaveAgentPayload, openMCPAfter = false): Promise<{ ok: boolean; message: string }> => {
    const res = await postAPI<AgentsPayload & { agent?: AgentProfile }>('/api/agents', { action: 'save', ...payload });
    if (!res.ok) return { ok: false, message: res.message };
    setAgents(res.data?.agents || []);
    setLeadAgentId(res.data?.lead_agent_id || '');
    setEditingAgent(null);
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
      setSection('workspace');
    }
    return { ok: true, message: '' };
  };

  const handleMCPAction = async (payload: Record<string, unknown>): Promise<{ ok: boolean; message: string }> => {
    const res = await postAPI<MCPStatusPayload>('/api/mcp', payload);
    if (!res.ok) return { ok: false, message: res.message };
    if (res.data) setMcpStatus(res.data);
    return { ok: true, message: '' };
  };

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

  return (
    <div
      data-testid="app-shell"
      className="flex h-screen w-screen flex-col overflow-hidden bg-white text-zinc-900 dark:bg-[#0c0c0f] dark:text-zinc-100"
    >
      {/* Global Title / Utility Header */}
      <header className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-zinc-200 bg-zinc-50 px-3 dark:border-zinc-800/90 dark:bg-[#0b0b0e]">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            title="Toggle Sidebar (Ctrl+B)"
            className="grid size-7 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-200/70 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            <PanelLeft className="size-4" />
          </button>
          <span className="font-mono text-xs font-semibold tracking-tight text-zinc-800 dark:text-zinc-200">
            APW · Antigravity AgentKit Studio
          </span>
        </div>

        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="hidden sm:flex h-7 w-72 items-center justify-between rounded-lg border border-zinc-200 bg-white px-2.5 text-xs text-zinc-500 hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400"
        >
          <span className="inline-flex items-center gap-1.5">
            <Search className="size-3" /> Search codebase...
          </span>
          <kbd className="font-mono text-[10px]">Ctrl+K</kbd>
        </button>

        <div className="flex items-center gap-1.5">
          <div
            className="inline-flex h-7 items-center rounded-lg border border-zinc-200 bg-white p-0.5 text-[11px] dark:border-zinc-800 dark:bg-zinc-950"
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
                className={`rounded-md px-1.5 py-0.5 font-semibold transition-colors ${
                  uiScale === k
                    ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => openExternalURL('https://antigravity.google/docs')}
            className="hidden md:inline-flex h-7 items-center rounded-lg px-2 text-[11px] text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800"
          >
            Docs
          </button>
          <button
            type="button"
            onClick={() => setInspectorOpen((v) => !v)}
            title="Toggle Review & File Panel (Ctrl+I)"
            className="grid size-7 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-200/70 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            <PanelRight className="size-4" />
          </button>
        </div>
      </header>

      {/* Main 3-Pane Body */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {sidebarOpen && (
          <div style={{ width: sidebarWidth }} className="hidden lg:block shrink-0 h-full">
            <WorkspaceSidebar
              lang={lang}
              section={section}
              status={status}
              projects={projects}
              agents={agents}
              hiredAgents={hiredAgents}
              leadAgent={leadAgent}
              sessions={sessions}
              activeSessionId={activeSessionId}
              activeAgentId={activeAgent.id}
              onSelectSection={(s) => {
                if (s === 'new-agent') setEditingAgent(null);
                setSection(s);
              }}
              onSelectSession={(id) => {
                setApplyError('');
                setActiveSessionId(id);
                const matched = allJobs.find((j) => j.session_id === id) || null;
                setActiveJob(matched);
                if (!matched) setEvents([]);
                setSection('workspace');
              }}
              onDeleteSession={(id) => {
                void postAPI(`/api/sessions/${encodeURIComponent(id)}/delete`, {}).then(() => loadAll());
              }}
              onNewChat={(agId) => void handleNewChat(agId)}
              onStartTeamChat={() => {
                setIsTeamMode(true);
                void handleNewChat(leadAgent.id);
              }}
              onSelectAgent={(ag) => {
                setActiveAgentId(ag.id);
                setSection('workspace');
              }}
              onEditAgent={(ag) => {
                setEditingAgent(ag);
                setSection('new-agent');
              }}
              onOpenAgentMCP={(ag) => {
                setHighlightMcpAgentId(ag.id);
                setSection('mcp');
                void getAPI<MCPStatusPayload>('/api/mcp').then((r) => {
                  if (r.ok && r.data) setMcpStatus(r.data);
                });
              }}
              mcpRunning={Boolean(mcpStatus?.running)}
              jobs={allJobs}
              activeJobId={activeJob?.id}
              onSelectJob={(j) => {
                setApplyError('');
                setActiveJob(j);
                if (j.session_id) setActiveSessionId(j.session_id);
                setSection('workspace');
              }}
              onSaveEphemeralAgent={handleSaveEphemeralAgent}
              onSwitchWorkspace={async (dir) => {
                await openWorkspaceDir(dir);
                await loadAll();
              }}
              onOpenSettings={() => {
                setSettingsTab('ceo');
                setSettingsOpen(true);
                void getAPI<ProvidersPayload>('/api/providers').then((r) => {
                  if (r.ok && r.data) setProviders(r.data);
                });
              }}
            />
          </div>
        )}

        {sidebarOpen && (
          <ResizeHandle
            side="left"
            label="Resize left sidebar"
            onResize={(dx) => setSidebarWidth((w) => Math.max(220, Math.min(420, w + dx)))}
          />
        )}

        {/* Center Main Pane */}
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {section === 'workspace' && (
            <AgentWorkspaceView
              lang={lang}
              status={status}
              activeSession={activeSession}
              turns={activeSessionDetail?.turns || []}
              job={activeJob}
              events={events}
              agents={agents}
              hiredAgents={hiredAgents}
              leadAgent={leadAgent}
              activeAgent={activeAgent}
              runMode={runMode}
              isTeamMode={isTeamMode}
              onChangeRunMode={setRunMode}
              onToggleTeamMode={() => setIsTeamMode((v) => !v)}
              onSelectAgent={(ag) => setActiveAgentId(ag.id)}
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
              onOpenSection={setSection}
              onOpenInspector={() => setInspectorOpen(true)}
              terminalState={terminalState}
              terminalBusy={terminalBusy}
              onStartTerminal={handleStartTerminal}
              onStopTerminal={handleStopTerminal}
              onOpenURL={(u) => void openExternalURL(u)}
              mcpCalls={mcpStatus?.recent_calls || []}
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

          {section === 'new-agent' && (
            <NewAgentView
              lang={lang}
              editingAgent={editingAgent}
              providers={models?.providers || []}
              defaultProvider={models?.lead_provider || models?.architect || ''}
              hasCEO={agents.some((a) => a.is_lead || a.tier === 'ceo')}
              onSave={(p) => handleSaveAgent(p, false)}
              onSaveAndOpenMCP={(p) => handleSaveAgent(p, true)}
              onBootstrapCEO={handleBootstrapCEO}
              onCancel={() => {
                setEditingAgent(null);
                setSection('workspace');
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
              onAction={handleMCPAction}
              onDecideApproval={async (id, decision) => {
                await postAPI(`/api/approvals/${id}/decide`, { decision });
                await loadAll();
              }}
              onRefresh={async () => {
                const res = await getAPI<MCPStatusPayload>('/api/mcp');
                if (res.ok && res.data) setMcpStatus(res.data);
              }}
              onOpenNewAgent={() => {
                setEditingAgent(null);
                setSection('new-agent');
              }}
              onOpenAgentChat={(agentId) => {
                if (agentId) {
                  setActiveAgentId(agentId);
                  setIsTeamMode(false);
                }
                setSection('workspace');
              }}
              onOpenURL={(u) => void openExternalURL(u)}
            />
          )}
        </main>

        {inspectorOpen && (
          <ResizeHandle
            side="right"
            label="Resize right review panel"
            onResize={(dx) => setInspectorWidth((w) => Math.max(280, Math.min(560, w + dx)))}
          />
        )}

        {inspectorOpen && (
          <div style={{ width: inspectorWidth }} className="hidden lg:block shrink-0 h-full">
            <ReviewPanel
              lang={lang}
              status={status}
              job={activeJob}
              approvals={approvals}
              repoFiles={repoFiles}
              selectedFilePath={selectedFilePath}
              selectedFileContent={selectedFileContent}
              onSelectFile={handleOpenFile}
              onRefreshFiles={async () => {
                const res = await getAPI<{ files?: Array<string | { path?: string }> }>('/api/files');
                if (res.ok && res.data?.files) setRepoFiles(extractFilePaths(res.data.files));
              }}
              onApplyJob={handleApplyJob}
              applying={Boolean(activeJob && applyingJobId === activeJob.id)}
              applyError={applyError}
              onClearApplyError={() => setApplyError('')}
              onVerifyProject={async () => {
                const res = await postAPI<TaskJob>('/api/verify', {});
                if (res.ok && res.data) setActiveJob(res.data);
              }}
              onTrustWorkspace={async () => {
                await postAPI('/api/trust', { trusted: true });
                await loadAll();
              }}
              onDecideApproval={async (id, decision) => {
                await postAPI(`/api/approvals/${id}/decide`, { decision });
                await loadAll();
              }}
              terminalState={terminalState}
              terminalBusy={terminalBusy}
              onStartTerminal={handleStartTerminal}
              onStopTerminal={handleStopTerminal}
              onRefreshTerminal={refreshTerminal}
              onOpenURL={(u) => void openExternalURL(u)}
              onClose={() => setInspectorOpen(false)}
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
                  <p className="font-mono font-semibold text-blue-400">{m.file}{m.line ? `:${m.line}` : ''}</p>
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

      {/* Settings Modal */}
      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        lang={lang}
        theme={theme}
        status={status}
        models={models}
        providers={providers}
        agents={agents}
        onClose={() => setSettingsOpen(false)}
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
          if (res.ok && res.data) {
            setAgents(res.data.agents || []);
            setLeadAgentId(res.data.lead_agent_id || id);
          }
        }}
        onBootstrapCEO={async () => {
          await handleBootstrapCEO();
        }}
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
      />
    </div>
  );
}
