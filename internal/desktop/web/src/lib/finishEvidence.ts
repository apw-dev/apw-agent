import type { MCPCallLog } from './api';
import type { LangMode } from '../types/workspace';

const MAX_CLIENT_NAME_CHARS = 64;
const MAX_COMMAND_PREVIEW_CHARS = 48;

const KNOWN_CLIENT_MAP: ReadonlyArray<{ needle: string; label: string }> = [
  { needle: 'gemini', label: 'Gemini' },
  { needle: 'claude', label: 'Claude' },
  { needle: 'codex', label: 'Codex' },
  { needle: 'cursor', label: 'Cursor' },
  { needle: 'antigravity', label: 'Antigravity' },
];

// Matches build or test commands executed via the MCP run_command tool.
const BUILD_TEST_PATTERNS: ReadonlyArray<RegExp> = [
  /(?:^|\s|[/\\])(?:npm|pnpm|yarn)(?:\.cmd|\.exe)?\s+(?:run\s+)?(?:build|test)(?:[:_-][\w-]+)?(?=\s|$)/i,
  /(?:^|\s|[/\\])(?:vitest|jest|playwright|pytest|tsc)(?:\.exe|\.cmd|\.bat)?(?=\s|$)/i,
  /(?:^|\s|[/\\])go(?:\.exe)?\s+(?:test|build)(?=\s|$)/i,
  /(?:^|\s|[/\\])cargo(?:\.exe)?\s+(?:build|test)(?=\s|$)/i,
  /(?:^|\s|[/\\])make(?:\.exe)?\s+test(?=\s|$)/i,
];

export type FinishEvidence =
  | { status: 'none' }
  | { status: 'passed'; call: MCPCallLog; command: string; displayCommand: string }
  | { status: 'failed'; call: MCPCallLog; command: string; displayCommand: string };

/**
 * Strips non-printable control characters, trims whitespace, and caps length to 64 code points.
 */
export function sanitizeClientName(raw?: string | null): string {
  if (!raw) return '';
  const printable = raw.replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim();
  if (!printable) return '';
  const chars = Array.from(printable);
  if (chars.length > MAX_CLIENT_NAME_CHARS) {
    return chars.slice(0, MAX_CLIENT_NAME_CHARS).join('').trim();
  }
  return printable;
}

/**
 * Resolves a friendly client label for a finish_turn summary card without hard-coding Gemini.
 */
export function resolveFinishClientName(
  clientName?: string | null,
  agentDisplayName?: string | null,
  lang: LangMode = 'en'
): string {
  const cleanedClient = sanitizeClientName(clientName);
  if (cleanedClient) {
    const lower = cleanedClient.toLowerCase();
    for (const entry of KNOWN_CLIENT_MAP) {
      if (lower.includes(entry.needle)) {
        return entry.label;
      }
    }
    return cleanedClient;
  }
  const cleanedAgent = (agentDisplayName || '').trim();
  if (cleanedAgent) {
    return cleanedAgent;
  }
  return lang === 'th' ? 'agent' : 'agent';
}

/**
 * Formats the localized finish_turn summary header label (`Summary from <client>` / `สรุปจาก <client>`).
 */
export function formatFinishSummaryLabel(
  clientName?: string | null,
  agentDisplayName?: string | null,
  lang: LangMode = 'en'
): string {
  const client = resolveFinishClientName(clientName, agentDisplayName, lang);
  return lang === 'th' ? `สรุปจาก ${client}` : `Summary from ${client}`;
}

/**
 * Extracts the executed command text from an MCP run_command CallLog.
 */
export function extractRunCommandText(call: MCPCallLog): string {
  if (call.args_preview) {
    try {
      const parsed = JSON.parse(call.args_preview) as { command?: unknown };
      if (typeof parsed?.command === 'string' && parsed.command.trim()) {
        return parsed.command.trim();
      }
    } catch {
      const match = /"command"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(call.args_preview);
      if (match?.[1]?.trim()) {
        return match[1].replace(/\\(.)/g, '$1').trim();
      }
    }
  }
  if (call.prompt_text) {
    const stripped = call.prompt_text
      .trim()
      .replace(/^Run\s+/i, '')
      .trim()
      .replace(/^`+|`+$/g, '')
      .trim();
    if (stripped && stripped !== call.tool) {
      return stripped;
    }
  }
  return '';
}

/**
 * Returns true if the command represents a recognized build or test verification command.
 */
export function isBuildOrTestCommand(command: string): boolean {
  const trimmed = command.trim();
  if (!trimmed) return false;
  if (/^(?:echo|printf)\b/i.test(trimmed)) return false;
  return BUILD_TEST_PATTERNS.some((re) => re.test(trimmed));
}

/**
 * Truncates long command strings for compact badge display.
 */
export function truncateCommandLabel(command: string, maxLen = MAX_COMMAND_PREVIEW_CHARS): string {
  const compact = command.replace(/\s+/g, ' ').trim();
  const chars = Array.from(compact);
  if (chars.length <= maxLen) return compact;
  if (maxLen <= 1) return chars.slice(0, Math.max(0, maxLen)).join('');
  return `${chars.slice(0, maxLen - 1).join('').trimEnd()}…`;
}

/**
 * Inspects calls within the same MCP turn before finish_turn to find build/test execution evidence.
 */
export function evaluateFinishEvidence(turnCalls: ReadonlyArray<MCPCallLog>): FinishEvidence {
  const finishIdx = turnCalls.findIndex(
    (c) => (c.tool === 'finish_turn' || c.kind === 'finish') && c.status !== 'running'
  );
  const preFinishCalls = finishIdx >= 0 ? turnCalls.slice(0, finishIdx) : turnCalls;

  const latestByCmd = new Map<string, { passed: boolean; call: MCPCallLog; command: string }>();

  for (const call of preFinishCalls) {
    if (call.tool !== 'run_command') continue;
    const st = (call.status || '').trim().toLowerCase();
    if (st === 'running' || st === 'in_progress') continue;

    const command = extractRunCommandText(call);
    if (!command || !isBuildOrTestCommand(command)) continue;

    const passed = Boolean(call.success) && st !== 'error' && st !== 'failed';
    const normKey = command.replace(/\s+/g, ' ').trim().toLowerCase();
    if (latestByCmd.has(normKey)) {
      latestByCmd.delete(normKey);
    }
    latestByCmd.set(normKey, { passed, call, command });
  }

  if (latestByCmd.size === 0) {
    return { status: 'none' };
  }

  const ordered = Array.from(latestByCmd.values()).reverse();
  const latestFailed = ordered.find((entry) => !entry.passed);
  if (latestFailed) {
    return {
      status: 'failed',
      call: latestFailed.call,
      command: latestFailed.command,
      displayCommand: truncateCommandLabel(latestFailed.command),
    };
  }

  const latestPassed = ordered[0];
  return {
    status: 'passed',
    call: latestPassed.call,
    command: latestPassed.command,
    displayCommand: truncateCommandLabel(latestPassed.command),
  };
}
