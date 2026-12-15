export interface StatusPayload {
  version?: string;
  brain1_name: string;
  brain1_model?: string;
  brain1_state: string;
  brain1_latency_ms: number;
  brain2_name: string;
  brain2_model?: string;
  brain2_state: string;
  daemon_running: boolean;
  daemon_pid: number;
  skills_loaded: number;
  workspace: string;
  stack: string;
  trusted: boolean;
  sandbox_mode: string;
  instructions_loaded: boolean;
  instructions_path: string;
  instructions_lines: number;
  instructions_size: number;
}

export interface ProviderOption {
  key: string;
  type: string;
  model: string;
}

export interface ManagedProvider {
  key: string;
  type: string;
  endpoint?: string;
  model: string;
  credential_set: boolean;
  credential_masked?: string;
}

export interface ProviderConnection {
  name: string;
  source: string;
  connected: boolean;
  auth_method: string;
  detail: string;
}

export interface ProvidersPayload {
  providers: ManagedProvider[];
  connections: ProviderConnection[];
}

export interface ModelsPayload {
  lead_agent_id?: string;
  lead_provider?: string;
  architect: string;
  reflex: string;
  architect_fallbacks?: string[];
  reflex_fallbacks?: string[];
  approval: string;
  sandbox_mode: string;
  providers: ProviderOption[];
}

export interface TelegramChannelConfig {
  enabled: boolean;
  token_env: string;
  token_configured: boolean;
  token_masked: string;
  allow_users: number[];
}

export interface ChannelsPayload {
  telegram: TelegramChannelConfig;
}

export interface AgentProfile {
  id: string;
  name: string;
  role?: string;
  tier?: "ceo" | "lead" | "specialist" | string;
  is_lead?: boolean;
  can_auto_hire?: boolean;
  capabilities?: string[];
  avatar?: string;
  expression?: string;
  color?: string;
  provider?: string;
  fallbacks?: string[];
  system_prompt?: string;
  auto_hired?: boolean;
  ephemeral?: boolean;
  reason?: string;
}

export interface AgentsPayload {
  agents: AgentProfile[];
  lead_agent_id?: string;
}

export interface AgentTemplate {
  id: string;
  name: string;
  role?: string;
  tier?: "ceo" | "lead" | "specialist" | string;
  capabilities?: string[];
  provider?: string;
  system_prompt?: string;
  avatar?: string;
  expression?: string;
  color?: string;
  created_at?: string;
}

export interface AgentTemplatesPayload {
  templates: AgentTemplate[];
  template?: AgentTemplate;
}

export interface SessionSummary {
  id: string;
  title?: string;
  updated_at: string;
  turn_count: number;
  first_instruction?: string;
  last_instruction: string;
  kind?: "direct" | "group";
  agent?: string;
  provider?: string;
}

export interface TurnView {
  index: number;
  task_id?: string;
  agent_id?: string;
  timestamp: string;
  instruction: string;
  success: boolean;
  applied: boolean;
  summary: string;
}

export interface SubtaskPlan {
  id: string;
  action: string;
  target_file?: string;
  description: string;
}

export interface RunCommand {
  command: string;
  purpose: string;
  kind: "app" | "dev" | "preview" | "build" | "test" | string;
  port?: number;
  dir?: string;
  auto_start?: boolean;
}

export interface ExecutionPlan {
  plan_id: string;
  objective: string;
  affected_files?: string[];
  subtasks?: SubtaskPlan[];
  acceptance_criteria?: string[];
  run_commands?: RunCommand[];
}

export interface SurgeonStepReport {
  subtask_id: string;
  action: string;
  target_file?: string;
  success: boolean;
  message: string;
}

export interface SubagentReport {
  id: string;
  role: string;
  action: string;
  target_file?: string;
  status: "running" | "done" | "failed" | string;
  detail?: string;
}

// The report types mirror the Go JSON (executor.ExecutionReport, reflex.VerificationResult,
// executor.CheckResult). Fixtures generated from Go (src/fixtures, internal/desktop/devfixture)
// keep them honest.
export interface ReflexDiagnostic {
  stage: string;
  file?: string;
  line?: number;
  col?: number;
  message: string;
  raw_error?: string;
}

export interface VerificationResult {
  passed: boolean;
  failed_stage?: string;
  diagnostics?: ReflexDiagnostic[];
  raw_output?: string;
  duration?: number;
  sandbox?: string;
}

export interface ReflexAttempt {
  Number: number;
  Result?: VerificationResult;
}

export interface AcceptanceCheckReport {
  criterion: string;
  passed: boolean;
  evidence: string;
}

export interface OrchestratorStep {
  id: string;
  title: string;
  status: "pending" | "in_progress" | "done" | "failed" | "skipped" | string;
  detail?: string;
}

export interface OrchestratorTurnRecord {
  turn: number;
  focus?: string;
  thought?: string;
  actions: string[];
  outcome?: string;
}

export interface TaskReport {
  task_id?: string;
  agent_id?: string;
  agent_name?: string;
  mode?: string;
  passed?: boolean;
  unverified?: boolean;
  /** Set when a question was answered from the source instead of planning a change. */
  answered?: boolean;
  summary?: string;
  diff?: string;
  modified_files?: string[];
  duration?: number;
  plan?: ExecutionPlan;
  steps?: SurgeonStepReport[];
  subagents?: SubagentReport[];
  reflex_attempts?: ReflexAttempt[];
  baseline?: VerificationResult;
  acceptance?: AcceptanceCheckReport[];
  applied?: boolean;
  worktree_path?: string;
  run_commands?: RunCommand[];
  orchestrator_mode?: string;
  checklist?: OrchestratorStep[];
  orchestrator_turns?: OrchestratorTurnRecord[];
}

export interface TaskJob {
  id: string;
  session_id?: string;
  agent_id?: string;
  instruction: string;
  mode: string;
  status: string;
  error?: string;
  worktree_path?: string;
  created_at?: string;
  updated_at?: string;
  report?: TaskReport;
}

export interface PromptTrace {
  request_id: string;
  stage: string;
  provider: string;
  model: string;
  prompt: string;
  prompt_bytes?: number;
  response?: string;
  response_bytes?: number;
  input_tokens?: number;
  output_tokens?: number;
  cache_read_tokens?: number;
  cache_creation_tokens?: number;
  status: "running" | "completed" | "failed" | "fallback";
  error?: string;
  duration_ms?: number;
  timestamp?: string;
}

export interface RouteCandidateInfo {
  provider_key: string;
  provider: string;
  model: string;
  priority: number;
  role: "primary" | "fallback" | "architect" | "reflex" | string;
  status: "ready" | "active" | "paused" | "failed";
  detail?: string;
}

export interface TaskEvent {
  seq: number;
  stage: string;
  message: string;
  timestamp?: string;
  data?: {
    actor?: string;
    trace?: PromptTrace;
    route_candidates?: RouteCandidateInfo[];
    focus?: string;
    checklist?: OrchestratorStep[];
    [key: string]: any;
  };
}

export type ApprovalDecision = 'once' | 'always' | 'agent_edits' | 'deny';

export interface ToolApprovalRequest {
  id: string;
  task_id?: string;
  tool_name: string;
  command: string;
  target_path?: string;
  description: string;
  status: string;
  created_at: string;
}

export interface ApprovalsPayload {
  pending: ToolApprovalRequest[];
  always_allowed: string[];
}

export interface QuickScript {
  id: string;
  label: string;
  command: string;
  category: string;
  source: string;
  default_port?: number;
  target_port?: number;
  port_conflict?: boolean;
  hint_url?: string;
  description?: string;
}

export interface TerminalSessionView {
  id: string;
  command: string;
  cwd: string;
  port?: number;
  status: "running" | "exited" | "failed" | "stopped" | string;
  pid?: number;
  exit_code: number;
  started_at: string;
  updated_at: string;
  output: string;
  urls: string[];
}

export interface ActivePortInfo {
  port: number;
  url: string;
  source?: string;
}

export interface TerminalStatePayload {
  workspace: string;
  scripts: QuickScript[];
  sessions: TerminalSessionView[];
  active_ports: ActivePortInfo[];
}

export interface SearchSymbol {
  name: string;
  kind: string;
  file: string;
  start_line: number;
  end_line: number;
}

export interface SearchSkill {
  slug: string;
  title?: string;
  description?: string;
}

export interface SearchPayload {
  files: string[];
  symbols: SearchSymbol[];
  skills: SearchSkill[];
}

export interface FilePayload {
  path: string;
  content: string;
  source: string;
  truncated: boolean;
  binary: boolean;
}

export interface FileTreeEntry {
  path: string;
  size: number;
}

export interface FilesTreePayload {
  workspace: string;
  source: string;
  files: FileTreeEntry[];
}

export interface SymbolSpan {
  Name: string;
  Kind: string;
  StartLine: number;
  EndLine: number;
}

export interface FileSymbols {
  file: string;
  symbols: SymbolSpan[];
}

export interface CallEdge {
  from_file: string;
  from_symbol: string;
  to_symbol: string;
  line: number;
}

export interface GraphPayload {
  definitions: SearchSymbol[];
  calls: CallEdge[];
}

export interface AutonomyPayload {
  governor: {
    max_tasks_per_hour: number;
    max_consecutive_failures: number;
    consecutive_failures: number;
    paused: boolean;
    pause_reason?: string;
  };
  goals: Array<{
    id: string;
    title: string;
    instruction: string;
    mode: string;
    priority: number;
    status: string;
  }>;
  schedules: Array<{
    id: string;
    name: string;
    instruction: string;
    mode: string;
    interval_sec: number;
    enabled: boolean;
    next_run_at?: string;
  }>;
  episodes: Array<{
    id?: string;
    task_id?: string;
    instruction: string;
    status?: string;
    outcome?: string;
    lesson: string;
  }>;
  skills: string[];
  skills_loaded: number;
}

export interface BoardArchitectureInfo {
  app_type: string;
  license: string;
  core_base: string;
  diff_engine: string;
  plugin_system: string;
  supported_os: string[];
  integration_mode: string;
  recommended_models: string[];
  active_architect: string;
  active_reflex: string;
  trace_access: string;
  read_only_mode: boolean;
  base_branch: string;
  current_branch: string;
  workspace: string;
}

export interface BoardSequenceNode {
  id: string;
  label: string;
  role: string;
  file: string;
  start_line: number;
  end_line: number;
  description: string;
}

export interface BoardSequenceEdge {
  id: string;
  from: string;
  to: string;
  symbol: string;
  label: string;
  file: string;
  line: number;
  step_order: number;
}

export interface BoardERColumn {
  name: string;
  type: string;
  key?: string;
}

export interface BoardERTable {
  id: string;
  name: string;
  file: string;
  line: number;
  description: string;
  columns: BoardERColumn[];
}

export interface BoardERRelation {
  id: string;
  from_table: string;
  to_table: string;
  cardinality: string;
  label: string;
  file: string;
  line: number;
}

export interface BoardTraceNote {
  id: string;
  stage: string;
  title: string;
  summary: string;
  file: string;
  line: number;
  timestamp: string;
}

export interface BoardDiagramCanvas {
  sequence_nodes: BoardSequenceNode[];
  sequence_edges: BoardSequenceEdge[];
  er_tables: BoardERTable[];
  er_relations: BoardERRelation[];
  trace_notes: BoardTraceNote[];
}

export interface BoardPseudocode {
  input: string;
  process: string;
  output: string;
}

export interface BoardStructuralItem {
  id: string;
  file: string;
  symbol: string;
  category: "core" | "test" | "docs" | string;
  category_label: string;
  auto_collapsed: boolean;
  start_line: number;
  end_line: number;
  added: number;
  deleted: number;
  pseudocode: BoardPseudocode;
  code_snippet: string;
}

export interface BoardDecisionItem {
  id: string;
  kind: "unprompted" | "requested" | string;
  pinned_alert: boolean;
  title: string;
  user_requested: string;
  agent_decision: string;
  rationale: string;
  file: string;
  line: number;
  symbol: string;
}

export interface BoardPromptStep {
  step: number;
  title: string;
  description: string;
  example: string;
}

export interface BoardPromptTemplate {
  id: string;
  name: string;
  category: string;
  description: string;
  steps: BoardPromptStep[];
  prompt_text: string;
}

export interface BoardPrivacySpec {
  telemetry_enabled: boolean;
  redacted_fields: string[];
  beta_constraints: string[];
}

export interface AgentBoardPayload {
  architecture: BoardArchitectureInfo;
  diagram: BoardDiagramCanvas;
  structural_diff: BoardStructuralItem[];
  decision_log: BoardDecisionItem[];
  prompt_templates: BoardPromptTemplate[];
  privacy: BoardPrivacySpec;
}

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  message: string;
}

export function getApiToken(): string {
  if (typeof document === "undefined") return "";
  const meta = document.querySelector('meta[name="apw-token"]');
  return meta?.getAttribute("content") || "";
}

export interface MCPToolDef {
  name: string;
  description: string;
  annotations?: {
    title?: string;
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
  };
}

export interface MCPAgentEndpoint {
  id: string;
  name: string;
  role?: string;
  tier?: string;
  color?: string;
  avatar?: string;
  enabled: boolean;
  path: string;
  local_url?: string;
  public_url?: string;
  plug_url?: string;
  client_config?: string;
  tools: string[];
}

export interface MCPCommitSnapshot {
  branch?: string;
  hash?: string;
  subject?: string;
  subjectTitle?: string;
  dirty?: boolean;
}

export interface MCPTraceStep {
  id: string;
  label: string;
  status: string;
  detail?: string;
  duration_ms?: number;
}

export interface MCPCallLog {
  id: string;
  timestamp: string;
  agent_id: string;
  agent_name: string;
  delegated_by?: string;
  delegated_by_name?: string;
  client_name?: string;
  client_version?: string;
  thread_id?: string;
  tool: string;
  kind?: string;
  status?: 'running' | 'done' | 'error' | string;
  success: boolean;
  duration_ms: number;
  summary?: string;
  prompt_text?: string;
  reasoning?: string;
  chain_of_thought?: MCPTraceStep[];
  args_preview?: string;
  output?: string;
  file_path?: string;
  files?: string[];
  language?: string;
  lines_added?: number;
  lines_removed?: number;
  diff_preview?: string;
  input_bytes?: number;
  output_bytes?: number;
  est_input_tokens?: number;
  est_output_tokens?: number;
  commit?: MCPCommitSnapshot;
}

export interface MCPThread {
  id: string;
  agent_id: string;
  agent_name: string;
  title: string;
  preview?: string;
  started_at: string;
  last_at: string;
  call_count: number;
  participants?: string[];
}

export interface MCPThreadDetail {
  thread: MCPThread;
  calls: MCPCallLog[];
}

export interface MCPNewThreadResponse {
  thread: MCPThread;
}

export interface MCPDeleteThreadResponse {
  id: string;
  deleted: boolean;
}

export interface MCPAgentTrafficStat {
  agent_id: string;
  agent_name: string;
  calls: number;
  errors: number;
  est_tokens: number;
  avg_latency_ms: number;
}

export interface MCPToolTrafficStat {
  tool: string;
  calls: number;
  errors: number;
  est_tokens: number;
  avg_latency_ms: number;
}

export interface MCPTrafficMetrics {
  total_calls: number;
  succeeded_calls: number;
  failed_calls: number;
  active_calls: number;
  active_sessions: number;
  total_input_bytes: number;
  total_output_bytes: number;
  est_input_tokens: number;
  est_output_tokens: number;
  est_total_tokens: number;
  avg_latency_ms: number;
  by_agent: MCPAgentTrafficStat[];
  by_tool: MCPToolTrafficStat[];
}

export interface MCPStatusPayload {
  running: boolean;
  port: number;
  configured_port: number;
  local_base_url?: string;
  tunnel_running: boolean;
  tunnel_mode?: string;
  tunnel_token_set?: boolean;
  tunnel_url?: string;
  tunnel_error?: string;
  tunnel_error_code?: string;
  tunnel_logs?: string[];
  cloudflared_installed: boolean;
  cloudflared_path?: string;
  custom_public_url?: string;
  require_auth: boolean;
  require_apw_approval?: boolean;
  skip_client_confirm?: boolean;
  run_command_enabled?: boolean;
  token: string;
  token_ttl_hours?: number;
  token_expires_at?: string;
  token_expired?: boolean;
  locked_clients?: number;
  auto_start: boolean;
  workspace?: string;
  agents: MCPAgentEndpoint[];
  tools: MCPToolDef[];
  recent_calls: MCPCallLog[];
  threads?: MCPThread[];
  current_threads?: Record<string, string>;
  traffic?: MCPTrafficMetrics;
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers || {});
  const token = getApiToken();
  if (token) {
    headers.set("Authorization", "Bearer " + token);
  }
  return fetch(path, { ...init, headers });
}

export async function getAPI<T>(path: string): Promise<ApiResult<T>> {
  try {
    const res = await apiFetch(path);
    const text = await res.text();
    let parsed: any = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: parsed?.error || "http_" + res.status,
        message: parsed?.message || text.trim() || ("HTTP " + res.status)
      };
    }
    return { ok: true, status: res.status, data: parsed as T, message: "" };
  } catch (err: any) {
    return {
      ok: false,
      status: 0,
      error: "network_error",
      message: err?.message || "Failed to connect to APW server"
    };
  }
}

export async function postAPI<T>(path: string, body: unknown = {}): Promise<ApiResult<T>> {
  try {
    const res = await apiFetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {})
    });
    const text = await res.text();
    let parsed: any = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: parsed?.error || "http_" + res.status,
        message: parsed?.message || text.trim() || ("HTTP " + res.status)
      };
    }
    return { ok: true, status: res.status, data: parsed as T, message: "" };
  } catch (err: any) {
    return {
      ok: false,
      status: 0,
      error: "network_error",
      message: err?.message || "Failed to connect to APW server"
    };
  }
}

export async function fetchMcpThread(id: string): Promise<ApiResult<MCPThreadDetail>> {
  return getAPI<MCPThreadDetail>(`/api/mcp/thread?id=${encodeURIComponent(id)}`);
}

export async function newMcpThread(agentId: string): Promise<ApiResult<MCPNewThreadResponse>> {
  return postAPI<MCPNewThreadResponse>("/api/mcp", { action: "new_thread", agent_id: agentId });
}

export async function deleteMcpThread(id: string): Promise<ApiResult<MCPDeleteThreadResponse>> {
  return postAPI<MCPDeleteThreadResponse>(`/api/mcp/threads/${encodeURIComponent(id)}/delete`, {});
}

export async function clearLeadAgent(): Promise<ApiResult<AgentsPayload>> {
  return postAPI<AgentsPayload>("/api/agents", { action: "clear_lead" });
}

export async function fetchAgentTemplates(): Promise<ApiResult<AgentTemplatesPayload>> {
  return getAPI<AgentTemplatesPayload>("/api/agent-templates");
}

export async function saveAgentTemplate(
  template: Partial<AgentTemplate> & { name: string }
): Promise<ApiResult<AgentTemplatesPayload>> {
  return postAPI<AgentTemplatesPayload>("/api/agent-templates", {
    action: "save",
    template,
  });
}

export async function deleteAgentTemplate(id: string): Promise<ApiResult<AgentTemplatesPayload>> {
  return postAPI<AgentTemplatesPayload>("/api/agent-templates", {
    action: "delete",
    id,
  });
}

export async function discardTask(id: string): Promise<ApiResult<TaskJob>> {
  return postAPI<TaskJob>(`/api/tasks/${encodeURIComponent(id)}/discard`, {});
}

export function isReadyStatus(status?: string): boolean {
  return status === "ready_to_apply" || status === "ready";
}

export function isPreviewStatus(status?: string): boolean {
  return status === "preview_ready" || status === "preview";
}

const RUNNING_STATUSES = new Set([
  "queued",
  "analyzing",
  "planning",
  "patching",
  "verifying",
  "applying",
  "running",
  "in_progress",
]);

export function isRunningStatus(status?: string): boolean {
  return RUNNING_STATUSES.has((status || "").trim().toLowerCase());
}

export function isCancelledStatus(status?: string): boolean {
  const st = (status || "").trim().toLowerCase();
  return st === "cancelled" || st === "canceled";
}

export function friendlyTaskStatus(status: string | undefined, lang: "en" | "th"): string {
  const tr = (en: string, th: string) => (lang === "th" ? th : en);
  const st = (status || "").trim().toLowerCase();
  if (isReadyStatus(st)) return tr("Ready to apply", "รอ apply");
  if (isPreviewStatus(st)) return tr("Preview", "พรีวิว");
  if (isRunningStatus(st)) return tr("Running", "กำลังทำ");
  if (st === "failed" || st === "interrupted" || st === "error") return tr("Failed", "ล้มเหลว");
  if (isCancelledStatus(st)) return tr("Cancelled", "ยกเลิก");
  if (st === "succeeded" || st === "applied" || st === "done" || st === "completed") return tr("Succeeded", "สำเร็จ");
  if (st === "provider_unavailable") return tr("Unavailable", "เชื่อมต่อไม่ได้");
  return status || "";
}

export type ProviderTestErrorCode =
  | "unauthorized"
  | "not_found"
  | "timeout"
  | "network"
  | "bad_response";

export interface ProviderTestRequest {
  type?: "api" | "openai" | "local";
  endpoint?: string;
  api_key?: string;
  provider_key?: string;
  model?: string;
}

export interface ProviderTestResponse {
  ok: boolean;
  latency_ms: number;
  models: string[];
  model_found?: boolean;
  error?: string;
  error_code?: ProviderTestErrorCode | string;
}

export async function testProvider(
  payload: ProviderTestRequest
): Promise<ApiResult<ProviderTestResponse>> {
  return postAPI<ProviderTestResponse>("/api/providers/test", payload);
}

export function isDiscardableStatus(status?: string): boolean {
  const st = (status || "").trim().toLowerCase();
  return (
    st === "ready_to_apply" ||
    st === "ready" ||
    st === "preview_ready" ||
    st === "preview" ||
    st === "failed" ||
    st === "interrupted"
  );
}
