export type ThemeMode = 'light' | 'dark';
export type LangMode = 'en' | 'th';
export type WorkspaceSection = 'workspace' | 'visual' | 'graph' | 'new-agent' | 'agents' | 'mcp' | 'traffic' | 'autonomy' | 'terminal' | 'settings';
export type RunMode = 'execute' | 'preview' | 'review' | 'unverified';
export type HistorySelection =
  | { kind: 'session'; id: string }
  | { kind: 'mcp'; id: string }
  | null;

export type AvatarShape =
  | 'dolphin'
  | 'diamond'
  | 'blob'
  | 'cube'
  | 'cone'
  | 'cloud';

export type AvatarExpression =
  | 'pill'
  | 'happy'
  | 'bubbles'
  | 'excited'
  | 'sleepy'
  | 'wink'
  | 'sparkle'
  | 'worried';

export type AvatarStyle = 'frameless' | 'soft' | 'dark';

export interface AgentAvatarConfig {
  name: string;
  shape?: AvatarShape;
  expression: AvatarExpression;
  color: string;
  style: AvatarStyle;
}

export interface LiveAgentMessage {
  id: string;
  seq: number;
  actor: string;
  agentId?: string;
  stage: string;
  message: string;
  timestamp?: string;
}

export interface LiveTraceStep {
  id: string;
  kind: 'reasoning' | 'plan' | 'tool' | 'confirmation' | 'sandbox' | 'sources' | 'hire';
  title: string;
  duration: string;
  status: 'completed' | 'running' | 'awaiting_approval' | 'denied' | 'error';
  input: string;
  output: string;
  actor?: string;
  agentId?: string;
}
