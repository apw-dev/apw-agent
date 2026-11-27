import { get, writable } from "svelte/store";
import { tNow } from "../i18n";
import {
  getAPI,
  postAPI,
  type StatusPayload,
  type ModelsPayload,
  type ProvidersPayload,
  type ChannelsPayload,
  type AutonomyPayload,
  type FileSymbols,
  type GraphPayload,
  type FilePayload,
  type FileTreeEntry,
  type FilesTreePayload,
  type AgentBoardPayload
} from "../api";

export const workspaceStatus = writable<StatusPayload | null>(null);
export const activeProjectPath = writable<string>("");

export function setActiveProjectPath(path: string) {
  const clean = (path || "").trim();
  if (clean && clean !== "__current__") {
    if (clean !== get(activeProjectPath)) resetWorkspaceIndexes();
    activeProjectPath.set(clean);
    workspaceStatus.update((cur) => (cur ? { ...cur, workspace: clean } : cur));
  }
}
export const agentBoardState = writable<AgentBoardPayload | null>(null);
export const connectionState = writable<"connecting" | "connected" | "error">("connecting");
export const connectionError = writable<string>("");
export const modelsState = writable<ModelsPayload | null>(null);
export const providersState = writable<ProvidersPayload | null>(null);
export const channelsState = writable<ChannelsPayload | null>(null);
export const autonomyState = writable<AutonomyPayload | null>(null);
export const instructionsContent = writable<{ path: string; content: string; truncated: boolean } | null>(null);
export const workspaceSymbols = writable<FileSymbols[]>([]);
export const workspaceGraph = writable<GraphPayload | null>(null);
export type WorkspaceIndexState = "idle" | "loading" | "loaded" | "error";
export const workspaceSymbolsState = writable<WorkspaceIndexState>("idle");
export const workspaceGraphState = writable<WorkspaceIndexState>("idle");
export const workspaceFiles = writable<FileTreeEntry[]>([]);
export const workspaceFilesSource = writable<string>("workspace");
export const activeFileView = writable<FilePayload | null>(null);
export const inlineWorkspaceError = writable<string>("");

let symbolsRequest: Promise<{ ok: boolean; message: string }> | null = null;
let graphRequest: Promise<{ ok: boolean; message: string }> | null = null;

function resetWorkspaceIndexes() {
  workspaceSymbols.set([]);
  workspaceGraph.set(null);
  workspaceSymbolsState.set("idle");
  workspaceGraphState.set("idle");
  symbolsRequest = null;
  graphRequest = null;
}

export async function loadStatus(): Promise<StatusPayload | null> {
  const res = await getAPI<StatusPayload>("/api/status");
  if (!res.ok || !res.data) {
    connectionState.update((cur) => (cur === "connected" ? "error" : "connecting"));
    connectionError.set(res.message || tNow("Connecting to APW service...", "กำลังเชื่อมต่อกับบริการ APW..."));
    return null;
  }
  workspaceStatus.set(res.data);
  if (res.data.workspace) {
    setActiveProjectPath(res.data.workspace);
  }
  connectionState.set("connected");
  connectionError.set("");
  return res.data;
}

export async function loadModels(forceRefresh = false): Promise<ModelsPayload | null> {
  const url = forceRefresh ? "/api/models?refresh=1" : "/api/models";
  const res = await getAPI<ModelsPayload>(url);
  if (res.ok && res.data) {
    modelsState.set(res.data);
    return res.data;
  }
  return null;
}

export async function saveModelsConfig(patch: {
  architect?: string;
  reflex?: string;
  architect_fallbacks?: string[];
  reflex_fallbacks?: string[];
  approval?: string;
  sandbox_mode?: string;
}): Promise<{ ok: boolean; message: string }> {
  const res = await postAPI<ModelsPayload>("/api/models", patch);
  if (!res.ok || !res.data) {
    return { ok: false, message: res.message };
  }
  modelsState.set(res.data);
  await loadStatus();
  return { ok: true, message: "" };
}

export async function loadProviders(forceRefresh = false): Promise<ProvidersPayload | null> {
  const res = await getAPI<ProvidersPayload>(forceRefresh ? "/api/providers?refresh=1" : "/api/providers");
  if (!res.ok || !res.data) return null;
  providersState.set(res.data);
  return res.data;
}

export async function saveProviderConfig(patch: {
  action?: "save" | "delete";
  key: string;
  type?: string;
  endpoint?: string;
  model?: string;
  api_key?: string;
}): Promise<{ ok: boolean; message: string }> {
  const res = await postAPI<ProvidersPayload>("/api/providers", patch);
  if (!res.ok || !res.data) return { ok: false, message: res.message };
  providersState.set(res.data);
  await loadModels();
  return { ok: true, message: "" };
}

export async function loadChannels(): Promise<ChannelsPayload | null> {
  const res = await getAPI<ChannelsPayload>("/api/channels");
  if (res.ok && res.data) {
    channelsState.set(res.data);
    return res.data;
  }
  return null;
}

export async function saveChannelsConfig(patch: {
  telegram: {
    enabled?: boolean;
    token?: string;
    clear_token?: boolean;
    allow_users?: number[];
  };
}): Promise<{ ok: boolean; message: string }> {
  const res = await postAPI<ChannelsPayload>("/api/channels", patch);
  if (!res.ok || !res.data) {
    return { ok: false, message: res.message };
  }
  channelsState.set(res.data);
  return { ok: true, message: "" };
}

export async function toggleWorkspaceTrust(trusted: boolean): Promise<{ ok: boolean; message: string }> {
  const res = await postAPI<{ trusted: boolean }>("/api/trust", { trusted });
  if (!res.ok) {
    inlineWorkspaceError.set(res.message);
    return { ok: false, message: res.message };
  }
  inlineWorkspaceError.set("");
  await loadStatus();
  return { ok: true, message: "" };
}

export async function loadInstructions(): Promise<{ ok: boolean; message: string }> {
  const res = await getAPI<{ path: string; content: string; truncated: boolean }>("/api/instructions");
  if (!res.ok || !res.data) {
    return { ok: false, message: res.message };
  }
  instructionsContent.set(res.data);
  return { ok: true, message: "" };
}

export async function initInstructionsFile(): Promise<{ ok: boolean; path?: string; message: string }> {
  const res = await postAPI<{ path: string; created: boolean }>("/api/instructions/init", {});
  if (!res.ok || !res.data) {
    inlineWorkspaceError.set(res.message);
    return { ok: false, message: res.message };
  }
  inlineWorkspaceError.set("");
  await loadStatus();
  await loadInstructions();
  return { ok: true, path: res.data.path, message: "" };
}

export async function loadAutonomy(): Promise<AutonomyPayload | null> {
  const res = await getAPI<AutonomyPayload>("/api/autonomy");
  if (res.ok && res.data) {
    autonomyState.set(res.data);
    return res.data;
  }
  return null;
}

export async function updateGovernorState(patch: {
  max_tasks_per_hour: number;
  max_consecutive_failures: number;
  paused: boolean;
  pause_reason?: string;
}): Promise<{ ok: boolean; message: string }> {
  const res = await postAPI("/api/autonomy/governor", patch);
  if (!res.ok) return { ok: false, message: res.message };
  await loadAutonomy();
  return { ok: true, message: "" };
}

export async function addGoal(title: string, instruction: string, priority = 10): Promise<{ ok: boolean; message: string }> {
  const res = await postAPI("/api/autonomy/goals", { title, instruction, priority });
  if (!res.ok) return { ok: false, message: res.message };
  await loadAutonomy();
  return { ok: true, message: "" };
}

export async function deleteGoal(id: string): Promise<{ ok: boolean; message: string }> {
  const res = await postAPI("/api/autonomy/goals", { action: "delete", id });
  if (!res.ok) return { ok: false, message: res.message };
  await loadAutonomy();
  return { ok: true, message: "" };
}

export async function addSchedule(
  name: string,
  instruction: string,
  interval_sec: number
): Promise<{ ok: boolean; message: string }> {
  const res = await postAPI("/api/autonomy/schedules", {
    name,
    instruction,
    interval_sec,
    mode: "execute"
  });
  if (!res.ok) return { ok: false, message: res.message };
  await loadAutonomy();
  return { ok: true, message: "" };
}

export async function toggleSchedule(id: string, enabled: boolean): Promise<{ ok: boolean; message: string }> {
  const res = await postAPI("/api/autonomy/schedules", { action: "toggle", id, enabled });
  if (!res.ok) return { ok: false, message: res.message };
  await loadAutonomy();
  return { ok: true, message: "" };
}

export async function deleteSchedule(id: string): Promise<{ ok: boolean; message: string }> {
  const res = await postAPI("/api/autonomy/schedules", { action: "delete", id });
  if (!res.ok) return { ok: false, message: res.message };
  await loadAutonomy();
  return { ok: true, message: "" };
}

export async function createProceduralSkill(payload: {
  slug?: string;
  title?: string;
  instruction?: string;
  task_id?: string;
}): Promise<{ ok: boolean; status: number; message: string; path?: string }> {
  const res = await postAPI<{ path: string; skill_path: string }>("/api/autonomy/skills", payload);
  if (!res.ok) {
    return { ok: false, status: res.status, message: res.message };
  }
  await loadAutonomy();
  await loadStatus();
  return { ok: true, status: res.status, message: "", path: res.data?.skill_path || res.data?.path };
}

export async function fetchWorkspaceFile(path: string, taskId?: string): Promise<{ ok: boolean; message: string }> {
  const q = "/api/file?path=" + encodeURIComponent(path) + (taskId ? "&task=" + encodeURIComponent(taskId) : "");
  const res = await getAPI<FilePayload>(q);
  if (!res.ok || !res.data) {
    return { ok: false, message: res.message };
  }
  activeFileView.set(res.data);
  return { ok: true, message: "" };
}

export async function fetchWorkspaceSymbols(force = false): Promise<{ ok: boolean; message: string }> {
  if (!force && get(workspaceSymbolsState) === "loaded") return { ok: true, message: "" };
  if (symbolsRequest) return symbolsRequest;

  const requestedPath = get(activeProjectPath);
  workspaceSymbolsState.set("loading");
  const request = (async () => {
    const res = await getAPI<FileSymbols[]>("/api/symbols");
    if (requestedPath !== get(activeProjectPath)) return { ok: false, message: "Workspace changed" };
    if (!res.ok) {
      workspaceSymbolsState.set("error");
      return { ok: false, message: res.message };
    }
    workspaceSymbols.set(res.data || []);
    workspaceSymbolsState.set("loaded");
    return { ok: true, message: "" };
  })();
  symbolsRequest = request;
  const result = await request;
  if (symbolsRequest === request) symbolsRequest = null;
  return result;
}

export async function fetchWorkspaceGraph(force = false): Promise<{ ok: boolean; message: string }> {
  if (!force && get(workspaceGraphState) === "loaded") return { ok: true, message: "" };
  if (graphRequest) return graphRequest;

  const requestedPath = get(activeProjectPath);
  workspaceGraphState.set("loading");
  const request = (async () => {
    const res = await getAPI<GraphPayload>("/api/graph");
    if (requestedPath !== get(activeProjectPath)) return { ok: false, message: "Workspace changed" };
    if (!res.ok || !res.data) {
      workspaceGraphState.set("error");
      return { ok: false, message: res.message };
    }
    workspaceGraph.set(res.data);
    workspaceGraphState.set("loaded");
    return { ok: true, message: "" };
  })();
  graphRequest = request;
  const result = await request;
  if (graphRequest === request) graphRequest = null;
  return result;
}

export async function fetchWorkspaceFiles(taskId?: string): Promise<{ ok: boolean; message: string }> {
  const url = "/api/files" + (taskId ? "?task=" + encodeURIComponent(taskId) : "");
  const res = await getAPI<FilesTreePayload>(url);
  if (!res.ok || !res.data) return { ok: false, message: res.message };
  workspaceFiles.set(res.data.files || []);
  workspaceFilesSource.set(res.data.source || "workspace");
  return { ok: true, message: "" };
}

export async function loadAgentBoard(taskId?: string): Promise<AgentBoardPayload | null> {
  const url = "/api/board" + (taskId ? "?task=" + encodeURIComponent(taskId) : "");
  const res = await getAPI<AgentBoardPayload>(url);
  if (res.ok && res.data) {
    agentBoardState.set(res.data);
    return res.data;
  }
  return null;
}
