import { describe, expect, it } from 'vitest';
import type { MCPCallLog } from './api';
import {
  evaluateFinishEvidence,
  extractRunCommandText,
  formatFinishSummaryLabel,
  isBuildOrTestCommand,
  resolveFinishClientName,
  sanitizeClientName,
  truncateCommandLabel,
} from './finishEvidence';

function makeCall(overrides: Partial<MCPCallLog> = {}): MCPCallLog {
  return {
    id: 'call-1',
    timestamp: '2026-12-14T00:00:00Z',
    agent_id: 'builder',
    agent_name: 'Core Builder',
    tool: 'read_file',
    status: 'done',
    success: true,
    duration_ms: 10,
    ...overrides,
  };
}

describe('finishEvidence client name helpers', () => {
  it('maps known MCP clientInfo names and preserves unknown sanitized names', () => {
    expect(resolveFinishClientName('Gemini CLI', 'Core Builder', 'th')).toBe('Gemini');
    expect(resolveFinishClientName('gemini-web', 'Core Builder', 'en')).toBe('Gemini');
    expect(resolveFinishClientName('claude-code', 'Core Builder', 'th')).toBe('Claude');
    expect(resolveFinishClientName('OpenAI Codex', 'Core Builder', 'en')).toBe('Codex');
    expect(resolveFinishClientName('Cursor IDE', 'Core Builder', 'en')).toBe('Cursor');
    expect(resolveFinishClientName('Antigravity', 'Core Builder', 'th')).toBe('Antigravity');
    expect(resolveFinishClientName('my-tool', 'Core Builder', 'th')).toBe('my-tool');
  });

  it('falls back to agent display name and then "agent" when client_name is empty', () => {
    expect(resolveFinishClientName('', 'Core Builder', 'th')).toBe('Core Builder');
    expect(resolveFinishClientName(undefined, 'Core Builder', 'en')).toBe('Core Builder');
    expect(resolveFinishClientName('   ', '', 'th')).toBe('agent');
    expect(resolveFinishClientName('', undefined, 'en')).toBe('agent');
  });

  it('formats localized summary labels without hard-coding Gemini', () => {
    expect(formatFinishSummaryLabel('Gemini CLI', 'Core Builder', 'th')).toBe('สรุปจาก Gemini');
    expect(formatFinishSummaryLabel('Gemini CLI', 'Core Builder', 'en')).toBe('Summary from Gemini');
    expect(formatFinishSummaryLabel('claude-code', 'Core Builder', 'th')).toBe('สรุปจาก Claude');
    expect(formatFinishSummaryLabel('my-tool', 'Core Builder', 'en')).toBe('Summary from my-tool');
    expect(formatFinishSummaryLabel('', 'Core Builder', 'th')).toBe('สรุปจาก Core Builder');
    expect(formatFinishSummaryLabel('', '', 'th')).toBe('สรุปจาก agent');
  });

  it('sanitizes control characters and caps length to 64 chars', () => {
    expect(sanitizeClientName('  \x00\x1bHello\t\nClient  ')).toBe('HelloClient');
    const longName = 'x'.repeat(90);
    expect(sanitizeClientName(longName)).toHaveLength(64);
  });
});

describe('finishEvidence build/test command matching', () => {
  it('recognizes supported build and test command patterns', () => {
    for (const cmd of [
      'npm run build',
      'npm run test',
      'npm test',
      'pnpm run build',
      'pnpm test',
      'yarn run build',
      'yarn test',
      'vitest run',
      'npx vitest',
      'jest',
      'npx playwright test',
      'go test ./...',
      'go build ./internal/mcpserver',
      'cargo build --release',
      'cargo test',
      'pytest -q',
      'tsc --noEmit',
      'make test',
    ]) {
      expect(isBuildOrTestCommand(cmd)).toBe(true);
    }
  });

  it('does not treat non-build/test or config file inspections as verification commands', () => {
    for (const cmd of [
      '',
      'go version',
      'git status',
      'ls -la',
      'npm install',
      'npm run dev',
      'cat vitest.config.ts',
      'cat pytest.ini',
      'echo go test',
    ]) {
      expect(isBuildOrTestCommand(cmd)).toBe(false);
    }
  });

  it('extracts commands from args_preview or prompt_text and truncates long labels', () => {
    const fromArgs = makeCall({
      tool: 'run_command',
      args_preview: '{\n  "command": "npm run build"\n}',
      prompt_text: 'Run `npm run build`',
    });
    expect(extractRunCommandText(fromArgs)).toBe('npm run build');

    const fromPrompt = makeCall({
      tool: 'run_command',
      prompt_text: 'Run `go test ./...`',
    });
    expect(extractRunCommandText(fromPrompt)).toBe('go test ./...');

    const truncated = truncateCommandLabel('go test -v ./internal/very/long/package/path/that/exceeds/limit', 24);
    expect(truncated.length).toBeLessThanOrEqual(24);
    expect(truncated.endsWith('…')).toBe(true);
  });
});

describe('evaluateFinishEvidence', () => {
  it('returns none when turn has only non-build/test calls', () => {
    const result = evaluateFinishEvidence([
      makeCall({ id: 'c1', tool: 'read_file', file_path: 'src/App.tsx' }),
      makeCall({ id: 'c2', tool: 'run_command', prompt_text: 'Run `go version`', args_preview: '{"command":"go version"}' }),
      makeCall({ id: 'c3', tool: 'finish_turn', kind: 'finish', output: 'Done' }),
    ]);
    expect(result).toEqual({ status: 'none' });
  });

  it('returns passed when a matching build/test command succeeded before finish_turn', () => {
    const buildCall = makeCall({
      id: 'c-build',
      tool: 'run_command',
      success: true,
      status: 'done',
      args_preview: '{"command":"npm run build"}',
      prompt_text: 'Run `npm run build`',
    });
    const finishCall = makeCall({ id: 'c-finish', tool: 'finish_turn', kind: 'finish', output: 'Built OK' });

    const result = evaluateFinishEvidence([buildCall, finishCall]);
    expect(result.status).toBe('passed');
    if (result.status === 'passed') {
      expect(result.call.id).toBe('c-build');
      expect(result.command).toBe('npm run build');
      expect(result.displayCommand).toBe('npm run build');
    }
  });

  it('returns failed when a matching build/test command failed and was not retried successfully', () => {
    const failedBuild = makeCall({
      id: 'c-fail',
      tool: 'run_command',
      success: false,
      status: 'error',
      args_preview: '{"command":"npm run build"}',
    });
    const finishCall = makeCall({ id: 'c-finish', tool: 'finish_turn', kind: 'finish', status: 'done', success: false });

    const result = evaluateFinishEvidence([failedBuild, finishCall]);
    expect(result.status).toBe('failed');
    if (result.status === 'failed') {
      expect(result.call.id).toBe('c-fail');
      expect(result.command).toBe('npm run build');
    }
  });

  it('resolves to passed when a failed command is fixed and passes later in the same turn', () => {
    const firstFail = makeCall({
      id: 'c-1',
      tool: 'run_command',
      success: false,
      status: 'error',
      args_preview: '{"command":"npm run build"}',
    });
    const secondPass = makeCall({
      id: 'c-2',
      tool: 'run_command',
      success: true,
      status: 'done',
      args_preview: '{"command":"npm run build"}',
    });
    const finishCall = makeCall({ id: 'c-3', tool: 'finish_turn', kind: 'finish' });

    const result = evaluateFinishEvidence([firstFail, secondPass, finishCall]);
    expect(result.status).toBe('passed');
    if (result.status === 'passed') {
      expect(result.call.id).toBe('c-2');
    }
  });

  it('ignores running calls and calls appearing after finish_turn', () => {
    const runningBuild = makeCall({
      id: 'c-run',
      tool: 'run_command',
      status: 'running',
      success: true,
      args_preview: '{"command":"npm run build"}',
    });
    const finishCall = makeCall({ id: 'c-finish', tool: 'finish_turn', kind: 'finish' });
    const afterFinish = makeCall({
      id: 'c-after',
      tool: 'run_command',
      status: 'done',
      success: true,
      args_preview: '{"command":"npm run test"}',
    });

    expect(evaluateFinishEvidence([runningBuild, finishCall, afterFinish])).toEqual({ status: 'none' });
  });
});
