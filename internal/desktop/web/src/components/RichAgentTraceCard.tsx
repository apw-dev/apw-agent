import * as React from 'react';
import {
  AlertCircle,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  Folder,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  Layers,
  ListChecks,
  Loader2,
  PlugZap,
  ShieldAlert,
  Sparkles,
  Terminal,
  WrapText,
} from 'lucide-react';
import { cn } from '../framework/primitives';
import { resolveAgentProfileById } from '../lib/agentIdentity';
import type { AgentProfile, MCPCallLog, MCPCommitSnapshot, MCPThread, MCPTraceStep } from '../lib/api';
import { evaluateFinishEvidence, resolveFinishClientName, type FinishEvidence } from '../lib/finishEvidence';
import { formatClock } from '../lib/time';
import type { LangMode } from '../types/workspace';
import { AgentAvatar, profileToAvatarConfig } from './AgentAvatar';
import { MarkdownContent } from './MarkdownMessage';

/* ============================================================================
 * Syntax Highlighter & Real Line-Number Parser (inspired by agentkit-ui)
 * ============================================================================ */

const CODE_KEYWORDS = new Set([
  'import', 'export', 'from', 'default', 'async', 'await', 'function', 'const', 'let', 'var',
  'return', 'if', 'else', 'for', 'while', 'switch', 'case', 'break', 'continue', 'new',
  'type', 'interface', 'extends', 'implements', 'typeof', 'as', 'true', 'false', 'null',
  'undefined', 'try', 'catch', 'finally', 'throw', 'package', 'func', 'struct', 'defer',
  'go', 'chan', 'select', 'range', 'def', 'class', 'None', 'True', 'False', 'in', 'of',
]);

function tokenizeLine(line: string, mode: 'code' | 'diff' | 'terminal'): React.ReactNode {
  if (mode === 'terminal') {
    if (line.trimStart().startsWith('$') || line.trimStart().startsWith('>')) {
      const idx = line.search(/[$>]/);
      return (
        <>
          <span className="text-emerald-400">{line.slice(0, idx + 1)}</span>
          <span className="text-zinc-100">{line.slice(idx + 1)}</span>
        </>
      );
    }
    if (/error|err_|fail/i.test(line)) return <span className="text-rose-400">{line}</span>;
    if (/pass|done|ready|ok|✓/i.test(line)) return <span className="text-emerald-400">{line}</span>;
    return <span className="text-zinc-300">{line}</span>;
  }

  const tokenRegex =
    /(\/\/.*$|\/\*.*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*\b|[^\s\w]+)/gm;

  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(line.slice(lastIndex, match.index));
    }
    const tok = match[0];
    const nextChar = line[match.index + tok.length];

    if (tok.startsWith('//') || tok.startsWith('/*')) {
      nodes.push(<span key={key++} className="text-zinc-500 italic">{tok}</span>);
    } else if (
      (tok.startsWith('"') && tok.endsWith('"')) ||
      (tok.startsWith("'") && tok.endsWith("'")) ||
      (tok.startsWith('`') && tok.endsWith('`'))
    ) {
      nodes.push(<span key={key++} className="text-sky-300">{tok}</span>);
    } else if (/^\d/.test(tok)) {
      nodes.push(<span key={key++} className="text-amber-300">{tok}</span>);
    } else if (CODE_KEYWORDS.has(tok)) {
      nodes.push(<span key={key++} className="text-rose-400">{tok}</span>);
    } else if (/^[A-Z][\w$]*$/.test(tok)) {
      nodes.push(<span key={key++} className="text-purple-400">{tok}</span>);
    } else if (/^[a-z_$][\w$]*$/.test(tok) && nextChar === '(') {
      nodes.push(<span key={key++} className="text-purple-300">{tok}</span>);
    } else if (/^[=<>!+-/*&|?:]+$/.test(tok)) {
      nodes.push(<span key={key++} className="text-rose-300">{tok}</span>);
    } else {
      nodes.push(<span key={key++} className="text-zinc-200">{tok}</span>);
    }

    lastIndex = match.index + tok.length;
  }

  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex));
  }
  return nodes.length > 0 ? nodes : '\u00A0';
}

const NUMBERED_PREFIX_RE = /^\s*(\d+)\|\s?(.*)$/;

function parseCodeLines(rawCode: string): Array<{ num: number; text: string }> {
  const rawLines = rawCode.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  const nonEmpty = rawLines.filter((l) => l.trim().length > 0);
  const numberedCount = nonEmpty.filter((l) => NUMBERED_PREFIX_RE.test(l)).length;
  const hasEmbeddedNumbers = nonEmpty.length > 0 && numberedCount >= Math.ceil(nonEmpty.length * 0.7);

  if (!hasEmbeddedNumbers) {
    return rawLines.map((text, idx) => ({ num: idx + 1, text }));
  }

  let lastNum = 0;
  return rawLines.map((line) => {
    const m = NUMBERED_PREFIX_RE.exec(line);
    if (m) {
      lastNum = Number.parseInt(m[1], 10);
      return { num: lastNum, text: m[2] };
    }
    lastNum += 1;
    return { num: lastNum, text: line };
  });
}

/* ============================================================================
 * File Tree Builder
 * ============================================================================ */

interface FileTreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children: FileTreeNode[];
}

function buildFileTree(paths: string[]): FileTreeNode[] {
  const root: FileTreeNode = { name: '', path: '', isDir: true, children: [] };
  const cleanPaths = Array.from(new Set(paths.map((p) => p.replace(/\\/g, '/').replace(/^\.\//, '').trim()).filter(Boolean)));
  for (const full of cleanPaths) {
    const parts = full.split('/').filter(Boolean);
    let cur = root;
    let acc = '';
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      acc = acc ? `${acc}/${part}` : part;
      const isDir = i < parts.length - 1;
      let next = cur.children.find((c) => c.name === part && c.isDir === isDir);
      if (!next) {
        next = { name: part, path: acc, isDir, children: [] };
        cur.children.push(next);
      }
      cur = next;
    }
  }
  const sortNodes = (nodes: FileTreeNode[]) => {
    nodes.sort((a, b) => (a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name)));
    for (const n of nodes) sortNodes(n.children);
  };
  sortNodes(root.children);
  return root.children;
}

function FileTreeBranch({
  nodes,
  depth,
  onOpenFile,
}: {
  nodes: FileTreeNode[];
  depth: number;
  onOpenFile?: (path: string) => void;
}) {
  const [closedDirs, setClosedDirs] = React.useState<Record<string, boolean>>({});
  return (
    <div className="space-y-0.5">
      {nodes.map((node) => {
        if (node.isDir) {
          const isOpen = !closedDirs[node.path];
          return (
            <div key={node.path}>
              <button
                type="button"
                onClick={() => setClosedDirs((prev) => ({ ...prev, [node.path]: !prev[node.path] }))}
                style={{ paddingLeft: `${depth * 14 + 6}px` }}
                className="flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left font-mono text-[12px] text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-200"
              >
                {isOpen ? <ChevronDown className="size-3 shrink-0 text-zinc-400" /> : <ChevronRight className="size-3 shrink-0 text-zinc-400" />}
                {isOpen ? <FolderOpen className="size-3.5 shrink-0 text-zinc-400" /> : <Folder className="size-3.5 shrink-0 text-zinc-400" />}
                <span className="truncate">{node.name}</span>
              </button>
              {isOpen && <FileTreeBranch nodes={node.children} depth={depth + 1} onOpenFile={onOpenFile} />}
            </div>
          );
        }
        return (
          <button
            key={node.path}
            type="button"
            onClick={() => onOpenFile?.(node.path)}
            style={{ paddingLeft: `${depth * 14 + 20}px` }}
            className="flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left font-mono text-[12px] text-zinc-800 transition-colors hover:bg-zinc-100 hover:text-blue-600 dark:text-zinc-200 dark:hover:bg-zinc-800/70 dark:hover:text-sky-300"
          >
            <FileCode2 className="size-3.5 shrink-0 text-zinc-400" />
            <span className="truncate">{node.name}</span>
          </button>
        );
      })}
    </div>
  );
}

/* ============================================================================
 * 1. Marker — Minimal horizontal divider & status line (agentkit-ui style)
 * ============================================================================ */

export function TimelineMarker({
  label,
  badge,
  tone = 'zinc',
  timestamp,
}: {
  label: string;
  badge?: string;
  tone?: 'zinc' | 'sky' | 'emerald' | 'amber' | 'rose' | 'purple';
  timestamp?: string;
}) {
  const dotColor: Record<string, string> = {
    zinc: 'bg-zinc-400',
    sky: 'bg-sky-400',
    emerald: 'bg-emerald-400',
    amber: 'bg-amber-400',
    rose: 'bg-rose-400',
    purple: 'bg-zinc-400',
  };
  const formattedTime = React.useMemo(() => {
    if (!timestamp) return '';
    return formatClock(timestamp, { seconds: true }) || timestamp;
  }, [timestamp]);

  return (
    <div role="separator" aria-label={label} className="flex items-center gap-3 py-1.5 select-none" data-testid="timeline-marker">
      <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800/90" />
      <div className="inline-flex items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
        <span className={cn('size-1.5 rounded-full', dotColor[tone])} />
        <span className="font-medium text-zinc-600 dark:text-zinc-300">{label}</span>
        {badge && <span className="tabular-nums text-zinc-400 dark:text-zinc-500">{badge}</span>}
        {formattedTime && <span className="tabular-nums text-zinc-400 dark:text-zinc-500">· {formattedTime}</span>}
      </div>
      <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800/90" />
    </div>
  );
}

/* ============================================================================
 * 2. Thinking & Reasoning — Frameless collapsible rail (agentkit-ui TraceList)
 * ============================================================================ */

export function ThinkingReasoningBlock({
  lang,
  reasoning,
  durationMs,
  defaultOpen = false,
}: {
  lang: LangMode;
  reasoning: string;
  durationMs?: number;
  defaultOpen?: boolean;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const [open, setOpen] = React.useState(defaultOpen);
  if (!reasoning.trim()) return null;

  return (
    <div className="space-y-1.5" data-testid="thinking-reasoning-block">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="group flex w-full max-w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left text-[0.875rem] transition-colors hover:bg-zinc-100/70 dark:hover:bg-zinc-900/80"
      >
        <Brain className="size-4 shrink-0 text-zinc-500 dark:text-zinc-400" strokeWidth={1.75} />
        <span className="truncate text-zinc-600 group-hover:text-zinc-900 dark:text-zinc-400 dark:group-hover:text-zinc-200">
          {tr('Thinking & Reasoning', 'Thinking · กระบวนการคิด')}
        </span>
        {typeof durationMs === 'number' && (
          <span className="shrink-0 text-[0.75rem] tabular-nums text-zinc-400 dark:text-zinc-500">
            {durationMs}ms
          </span>
        )}
        {open ? (
          <ChevronDown className="size-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" strokeWidth={1.75} />
        ) : (
          <ChevronRight className="size-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" strokeWidth={1.75} />
        )}
      </button>
      {open && (
        <div className="ml-3.5 border-l border-zinc-200/80 pl-3.5 dark:border-zinc-800/80">
          <div className="py-1 text-[0.875rem] leading-[1.6] text-zinc-600 dark:text-zinc-300">
            {reasoning}
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 3. Chain of Thought — Frameless collapsible vertical guide rail
 * ============================================================================ */

export function ChainOfThoughtStepper({
  lang,
  steps,
  defaultOpen = false,
}: {
  lang: LangMode;
  steps: MCPTraceStep[];
  defaultOpen?: boolean;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const [open, setOpen] = React.useState(defaultOpen);
  if (!steps.length) return null;

  return (
    <div className="space-y-1.5" data-testid="chain-of-thought-block">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="group flex w-full max-w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left text-[0.875rem] transition-colors hover:bg-zinc-100/70 dark:hover:bg-zinc-900/80"
      >
        <Layers className="size-4 shrink-0 text-zinc-500 dark:text-zinc-400" strokeWidth={1.75} />
        <span className="truncate text-zinc-600 group-hover:text-zinc-900 dark:text-zinc-400 dark:group-hover:text-zinc-200">
          {tr('Chain of Thought', 'Chain of Thought · ลำดับขั้นตอน')}
        </span>
        <span className="shrink-0 text-[0.75rem] tabular-nums text-zinc-400 dark:text-zinc-500">
          {steps.length} {tr('steps', 'ขั้น')}
        </span>
        {open ? (
          <ChevronDown className="size-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" strokeWidth={1.75} />
        ) : (
          <ChevronRight className="size-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" strokeWidth={1.75} />
        )}
      </button>
      {open && (
        <div className="ml-3.5 border-l border-zinc-200 pl-3.5 dark:border-zinc-800">
          <ol className="space-y-1.5 py-1">
            {steps.map((step, i) => (
              <li key={step.id || i} className="flex items-start gap-2 text-[12px]">
                {step.status === 'done' ? (
                  <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-500 dark:text-emerald-400" strokeWidth={1.75} />
                ) : step.status === 'failed' ? (
                  <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-rose-500 dark:text-rose-400" strokeWidth={1.75} />
                ) : (
                  <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin text-sky-400" strokeWidth={1.75} />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-zinc-800 dark:text-zinc-200">{step.label}</span>
                    {typeof step.duration_ms === 'number' && step.duration_ms > 0 && (
                      <span className="shrink-0 text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
                        {step.duration_ms}ms
                      </span>
                    )}
                  </div>
                  {step.detail && (
                    <p className="mt-0.5 truncate text-[11px] text-zinc-500 dark:text-zinc-400">{step.detail}</p>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 4. Commit Card — Clean agentkit-ui CommitPreview style
 * ============================================================================ */

export function CommitBadgeCard({
  lang,
  commit,
  onOpenInspector,
}: {
  lang: LangMode;
  commit?: MCPCommitSnapshot | null;
  onOpenInspector?: () => void;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  if (!commit || (!commit.branch && !commit.hash)) return null;

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-zinc-200/60 bg-zinc-50/70 px-4 py-2.5 text-[0.875rem] dark:border-zinc-800/60 dark:bg-zinc-900/45"
      data-testid="commit-badge-card"
    >
      <div className="flex min-w-0 items-center gap-2">
        <GitCommitHorizontal className="size-4 shrink-0 text-zinc-500 dark:text-zinc-400" strokeWidth={1.75} />
        <span
          title={commit.subjectTitle || undefined}
          className="truncate font-medium text-zinc-900 dark:text-zinc-100"
        >
          {commit.subject || tr('Workspace snapshot', 'สถานะ Git ปัจจุบัน')}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-2 text-[11px] tabular-nums">
        {commit.branch && (
          <span className="inline-flex items-center gap-1 rounded-md bg-zinc-200/70 px-1.5 py-0.5 font-mono text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
            <GitBranch className="size-3" />
            {commit.branch}
          </span>
        )}
        {commit.hash && <span className="font-mono text-zinc-500 dark:text-zinc-400">{commit.hash}</span>}
        {commit.dirty && <span className="text-amber-600 dark:text-amber-400">● {tr('modified', 'แก้ไข')}</span>}
        {onOpenInspector && (
          <button
            type="button"
            onClick={onOpenInspector}
            className="rounded-md px-2 py-0.5 text-[11px] font-medium text-sky-600 transition-colors hover:bg-sky-500/10 dark:text-sky-400"
          >
            {tr('Diff', 'ดู Diff')}
          </button>
        )}
      </div>
    </div>
  );
}

/* ============================================================================
 * 5. File Tree — Compact collapsible tree (agentkit-ui style)
 * ============================================================================ */

export function InlineFileTree({
  lang,
  files,
  title,
  onOpenFile,
  defaultOpen = false,
}: {
  lang: LangMode;
  files: string[];
  title?: string;
  onOpenFile?: (path: string) => void;
  defaultOpen?: boolean;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const [open, setOpen] = React.useState(defaultOpen);
  const tree = React.useMemo(() => buildFileTree(files), [files]);
  if (!files.length) return null;

  return (
    <div className="space-y-1.5" data-testid="inline-file-tree">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="group flex w-full max-w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left text-[0.875rem] transition-colors hover:bg-zinc-100/70 dark:hover:bg-zinc-900/80"
      >
        <FolderOpen className="size-4 shrink-0 text-zinc-500 dark:text-zinc-400" strokeWidth={1.75} />
        <span className="truncate text-zinc-600 group-hover:text-zinc-900 dark:text-zinc-400 dark:group-hover:text-zinc-200">
          {title || tr('File Tree', 'File Tree · โครงสร้างไฟล์')}
        </span>
        <span className="shrink-0 text-[0.75rem] tabular-nums text-zinc-400 dark:text-zinc-500">
          {files.length}
        </span>
        {open ? (
          <ChevronDown className="size-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" strokeWidth={1.75} />
        ) : (
          <ChevronRight className="size-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" strokeWidth={1.75} />
        )}
      </button>
      {open && (
        <div className="ml-3.5 border-l border-zinc-200 pl-3.5 dark:border-zinc-800">
          <div className="max-h-56 overflow-y-auto py-1">
            <FileTreeBranch nodes={tree} depth={0} onOpenFile={onOpenFile} />
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 6. Code Block — agentkit-ui CodeBlock with syntax highlighting & real line #s
 * ============================================================================ */

export function RichCodeBlock({
  code,
  language = 'text',
  filePath,
  onOpenFile,
  maxPreviewLines = 16,
}: {
  code: string;
  language?: string;
  filePath?: string;
  onOpenFile?: (path: string) => void;
  maxPreviewLines?: number;
}) {
  const [copied, setCopied] = React.useState(false);
  const [wrapped, setWrapped] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);

  const parsedLines = React.useMemo(() => parseCodeLines(code), [code]);
  const cleanCode = React.useMemo(() => parsedLines.map((l) => l.text).join('\n'), [parsedLines]);

  if (!code.trim()) return null;

  const isLong = parsedLines.length > maxPreviewLines;
  const shown = expanded || !isLong ? parsedLines : parsedLines.slice(0, maxPreviewLines);
  const mode: 'code' | 'diff' | 'terminal' =
    language === 'diff' ? 'diff' : language === 'bash' || language === 'powershell' ? 'terminal' : 'code';
  const maxNumWidth = String(parsedLines[parsedLines.length - 1]?.num || parsedLines.length).length;

  const handleCopy = () => {
    navigator.clipboard?.writeText(cleanCode).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  const handleDownload = () => {
    const blob = new Blob([cleanCode], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filePath ? filePath.split('/').pop() || 'snippet.txt' : 'snippet.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="overflow-hidden rounded-xl border border-zinc-200 bg-[#141417] text-zinc-100 dark:border-zinc-800"
      data-testid="rich-code-block"
    >
      <div className="flex items-center justify-between gap-3 border-b border-zinc-800/80 bg-[#18181b] px-4 py-2">
        <div className="flex min-w-0 items-center gap-2">
          {mode === 'terminal' ? (
            <Terminal className="size-3.5 shrink-0 text-zinc-400" strokeWidth={1.75} />
          ) : (
            <FileCode2 className="size-3.5 shrink-0 text-zinc-400" strokeWidth={1.75} />
          )}
          {filePath ? (
            <button
              type="button"
              onClick={() => onOpenFile?.(filePath)}
              className="truncate font-mono text-xs font-medium text-zinc-200 transition-colors hover:text-sky-300 hover:underline"
            >
              {filePath}
            </button>
          ) : (
            <span className="font-mono text-xs font-medium text-zinc-300">{language}</span>
          )}
          <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
            {language}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {isLong && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="rounded-md px-2 py-1 text-[11px] font-medium text-zinc-400 transition-colors hover:bg-zinc-800/80 hover:text-zinc-100"
            >
              {expanded ? 'Collapse' : `${parsedLines.length} lines`}
            </button>
          )}
          <button
            type="button"
            onClick={() => setWrapped((w) => !w)}
            aria-pressed={wrapped}
            title={wrapped ? 'Disable word wrap' : 'Toggle word wrap'}
            className={cn(
              'grid size-7 place-items-center rounded-md transition-colors',
              wrapped ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:bg-zinc-800/80 hover:text-zinc-100'
            )}
          >
            <WrapText className="size-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={handleDownload}
            title="Download snippet"
            className="grid size-7 place-items-center rounded-md text-zinc-400 transition-colors hover:bg-zinc-800/80 hover:text-zinc-100"
          >
            <Download className="size-3.5" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={handleCopy}
            title={copied ? 'Copied' : 'Copy code'}
            className={cn(
              'grid size-7 place-items-center rounded-md transition-colors',
              copied ? 'text-emerald-400' : 'text-zinc-400 hover:bg-zinc-800/80 hover:text-zinc-100'
            )}
          >
            {copied ? <Check className="size-3.5" strokeWidth={2} /> : <Copy className="size-3.5" strokeWidth={1.75} />}
          </button>
        </div>
      </div>

      <div className="overflow-x-auto py-2.5">
        <code
          className={cn(
            'block font-mono text-[12px] leading-[1.6]',
            wrapped ? 'whitespace-pre-wrap break-words' : 'whitespace-pre min-w-max'
          )}
        >
          {shown.map((entry, idx) => {
            const isDiffAdd = mode === 'diff' && entry.text.startsWith('+') && !entry.text.startsWith('+++');
            const isDiffDel = mode === 'diff' && entry.text.startsWith('-') && !entry.text.startsWith('---');
            return (
              <div
                key={`${entry.num}-${idx}`}
                className={cn(
                  'flex px-4 hover:bg-white/[0.03]',
                  isDiffAdd && 'bg-emerald-500/10',
                  isDiffDel && 'bg-rose-500/10'
                )}
              >
                <span
                  aria-hidden="true"
                  style={{ minWidth: `${Math.max(2, maxNumWidth)}ch` }}
                  className={cn(
                    'mr-4 shrink-0 select-none text-right text-[11px] tabular-nums',
                    isDiffAdd ? 'text-emerald-500/80' : isDiffDel ? 'text-rose-500/80' : 'text-zinc-600'
                  )}
                >
                  {entry.num}
                </span>
                <span className={cn('flex-1', isDiffAdd && 'text-emerald-300', isDiffDel && 'text-rose-300')}>
                  {isDiffAdd || isDiffDel ? entry.text : tokenizeLine(entry.text, mode)}
                </span>
              </div>
            );
          })}
        </code>
        {!expanded && isLong && (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="mt-1.5 w-full border-t border-zinc-800/70 px-4 pt-2 text-left font-mono text-[11px] text-zinc-500 transition-colors hover:text-zinc-300"
          >
            + {parsedLines.length - maxPreviewLines} more lines · click to expand
          </button>
        )}
      </div>
    </div>
  );
}

/* ============================================================================
 * Complete MCP External Turn Card (agentkit-ui clean composition)
 * ============================================================================ */

export function McpConversationTurnCard({
  lang,
  call,
  agent,
  allAgents,
  onOpenFile,
  onSelectAgent,
  onOpenInspector,
}: {
  lang: LangMode;
  call: MCPCallLog;
  agent: AgentProfile;
  allAgents: AgentProfile[];
  onOpenFile?: (path: string) => void;
  onSelectAgent?: (ag: AgentProfile) => void;
  onOpenInspector?: () => void;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const [traceOpen, setTraceOpen] = React.useState(false);

  const kindTone: Record<string, 'zinc' | 'sky' | 'emerald' | 'amber' | 'rose'> = {
    read: 'sky',
    inspect: 'sky',
    search: 'zinc',
    write: 'emerald',
    patch: 'amber',
    command: 'amber',
    agent: 'zinc',
    auth: 'rose',
    finish: 'emerald',
  };
  const tone = !call.success ? 'rose' : kindTone[call.kind || 'inspect'] || 'zinc';

  const hasCodeOutput = Boolean(
    call.output &&
      ['read_file', 'write_file', 'patch_file', 'run_command', 'git_diff', 'search_code', 'workspace_info'].includes(call.tool)
  );
  const isMarkdownOutput = call.tool === 'ask_agent' && Boolean(call.output);
  const showFileTree = Boolean(call.files && call.files.length > 0);

  // Avoid leaking raw code snippets (e.g. "150| const regex = ...") into the summary markdown bubble.
  const looksLikeRawNumberedCode = Boolean(call.summary && NUMBERED_PREFIX_RE.test(call.summary));
  const cleanSummaryText = React.useMemo(() => {
    if (isMarkdownOutput) return call.output || '';
    if (!call.success) {
      return `**${call.tool}** ${tr('failed', 'ทำงานไม่สำเร็จ')}${call.summary ? `\n\n${call.summary}` : ''}`;
    }
    if (call.tool === 'read_file' && call.file_path) {
      const count = call.output ? call.output.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n').length : 0;
      return tr(
        `Read \`${call.file_path}\` (${count} lines) in ${call.duration_ms}ms.`,
        `อ่านไฟล์ \`${call.file_path}\` (${count} บรรทัด) เรียบร้อยใน ${call.duration_ms}ms`
      );
    }
    if (call.summary && !looksLikeRawNumberedCode) {
      return call.summary;
    }
    return `**${call.tool}** ${tr('completed', 'ทำงานสำเร็จ')} (${call.duration_ms}ms)${call.file_path ? ` · \`${call.file_path}\`` : ''}`;
  }, [call, isMarkdownOutput, looksLikeRawNumberedCode, tr]);

  return (
    <div className="space-y-3" data-testid="mcp-conversation-turn">
      {/* 1. Marker */}
      <TimelineMarker
        label={`MCP · ${call.tool}`}
        badge={`${call.duration_ms}ms`}
        tone={tone}
        timestamp={call.timestamp}
      />

      {/* 2. User / External MCP Client Bubble */}
      <div className="flex justify-end">
        <div className="max-w-[82%] space-y-1 rounded-2xl bg-zinc-100 px-4 py-2.5 text-[13px] text-zinc-900 dark:bg-zinc-800/80 dark:text-zinc-100">
          <div className="flex items-center justify-end gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            <PlugZap className="size-3 text-zinc-400" />
            <span>{tr('External MCP', 'MCP ภายนอก')}</span>
            <span className="font-mono text-[11px] text-zinc-400">· {call.tool}</span>
          </div>
          <div className="text-[13px] leading-relaxed">
            <MarkdownContent
              content={call.prompt_text || `Call \`${call.tool}\``}
              agents={allAgents}
              onOpenFile={onOpenFile}
              onSelectAgent={onSelectAgent}
            />
          </div>
        </div>
      </div>

      {/* 3. Agent Response Column */}
      <div className="flex items-start gap-3">
        <AgentAvatar avatar={profileToAvatarConfig(agent)} size="sm" className="mt-0.5" />
        <div className="min-w-0 flex-1 space-y-2.5">
          {/* Compact Agent Header */}
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <span className="font-semibold text-zinc-900 dark:text-zinc-100">{agent.name}</span>
            {agent.role && <span className="text-zinc-500 dark:text-zinc-400">· {agent.role}</span>}
            <span
              className={cn(
                'inline-flex items-center gap-1 text-[11px] tabular-nums',
                call.success ? 'text-zinc-500 dark:text-zinc-400' : 'text-rose-500 dark:text-rose-400'
              )}
            >
              {call.success ? '200 OK' : 'Error'} · {call.duration_ms}ms
            </span>
          </div>

          {/* Frameless TraceList Group: Thinking + Chain of Thought + Execution Trace + File Tree */}
          <div className="space-y-0.5">
            {call.reasoning && (
              <ThinkingReasoningBlock lang={lang} reasoning={call.reasoning} durationMs={call.duration_ms} />
            )}

            {call.chain_of_thought && call.chain_of_thought.length > 0 && (
              <ChainOfThoughtStepper lang={lang} steps={call.chain_of_thought} />
            )}

            {/* Execution Trace Row */}
            <div className="space-y-1.5" data-testid="execution-trace-block">
              <button
                type="button"
                aria-expanded={traceOpen}
                onClick={() => setTraceOpen((v) => !v)}
                className="group flex w-full max-w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left text-[13px] transition-colors hover:bg-zinc-100/70 dark:hover:bg-zinc-900/80"
              >
                {call.success ? (
                  <CheckCircle2 className="size-4 shrink-0 text-emerald-500 dark:text-emerald-400" strokeWidth={1.75} />
                ) : (
                  <AlertCircle className="size-4 shrink-0 text-rose-500 dark:text-rose-400" strokeWidth={1.75} />
                )}
                <span className="truncate text-zinc-600 group-hover:text-zinc-900 dark:text-zinc-400 dark:group-hover:text-zinc-200">
                  {tr('Trace', 'Trace')} · <code className="font-mono text-[12px]">{call.tool}</code>
                </span>
                <span className="shrink-0 text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
                  {call.duration_ms}ms
                </span>
                {traceOpen ? (
                  <ChevronDown className="size-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" strokeWidth={1.75} />
                ) : (
                  <ChevronRight className="size-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" strokeWidth={1.75} />
                )}
              </button>
              {traceOpen && call.args_preview && (
                <div className="ml-3.5 border-l border-zinc-200 pl-3.5 dark:border-zinc-800">
                  <pre className="overflow-x-auto py-1 font-mono text-[12px] leading-relaxed text-zinc-800 dark:text-zinc-200">
                    {call.args_preview}
                  </pre>
                </div>
              )}
            </div>

            {showFileTree && (
              <InlineFileTree
                lang={lang}
                files={call.files || []}
                title={call.tool === 'list_files' ? tr('Workspace File Tree', 'File Tree · ไฟล์ในโปรเจกต์') : tr('Matched Files', 'File Tree · ไฟล์ที่พบ')}
                onOpenFile={onOpenFile}
                defaultOpen={call.tool === 'list_files'}
              />
            )}
          </div>

          {/* Commit Card */}
          {call.commit && <CommitBadgeCard lang={lang} commit={call.commit} onOpenInspector={onOpenInspector} />}

          {/* Syntax-highlighted Code Block */}
          {hasCodeOutput && call.output && (
            <RichCodeBlock
              code={call.output}
              language={call.language || 'text'}
              filePath={call.file_path}
              onOpenFile={onOpenFile}
            />
          )}

          {/* Clean Markdown Message (no duplicate raw code) */}
          <div className="text-[13px] leading-relaxed text-zinc-700 dark:text-zinc-300">
            <MarkdownContent
              content={cleanSummaryText}
              agents={allAgents}
              onOpenFile={onOpenFile}
              onSelectAgent={onSelectAgent}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * Grouped MCP Turn Card — Matches agentkit-ui Studio Agent & Pipeline Turn
 * Groups consecutive MCP calls into 1 clean turn:
 *  - Header (Avatar + Name + Time)
 *  - Pipeline Progress bar (done/total)
 *  - Compact 1-line Trace rows (expand on click to see Diff / Code / Tree)
 *  - Clear Markdown summary of what AI actually changed
 *  - Bottom "N files changed +X -Y > [Review]" bar
 * ============================================================================ */

export const MCP_TURN_WINDOW_MS = 180_000;
const MCP_WAITING_AFTER_MS = 15_000;
export const MCP_MAYBE_DONE_AFTER_MS = 60_000;

export type McpFinishStatus = 'done' | 'partial' | 'failed';

export function isMcpFinishCall(call?: MCPCallLog | null): boolean {
  if (!call) return false;
  return call.tool === 'finish_turn' || call.kind === 'finish';
}

function parseArgsPreviewObject(argsPreview?: string): Record<string, unknown> | null {
  if (!argsPreview) return null;
  try {
    const parsed = JSON.parse(argsPreview);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function isMcpHandoffCall(call?: MCPCallLog | null): boolean {
  if (!call || call.tool !== 'delegate_as_agent') return false;
  const parsed = parseArgsPreviewObject(call.args_preview);
  const inner = typeof parsed?.tool === 'string' ? parsed.tool.trim() : '';
  return !inner;
}

function parseHandoffTaskText(call: MCPCallLog): string {
  const parsed = parseArgsPreviewObject(call.args_preview);
  if (typeof parsed?.task === 'string' && parsed.task.trim()) {
    return parsed.task.trim();
  }
  if (call.args_preview) {
    const match = /"task"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(call.args_preview);
    if (match?.[1]?.trim()) {
      return match[1].replace(/\\(.)/g, '$1').trim();
    }
  }
  const prompt = (call.prompt_text || '').trim();
  if (prompt) {
    const arrowPrefix = /^\[[^\]]*→[^\]]*\]\s*(.+)$/s.exec(prompt);
    if (arrowPrefix?.[1]?.trim()) {
      return arrowPrefix[1].trim();
    }
    return prompt;
  }
  return (call.summary || '').trim();
}

function getFinishTurnStatus(call?: MCPCallLog | null): McpFinishStatus {
  if (!call) return 'done';
  if (!call.success || call.status === 'failed' || call.status === 'error') {
    return 'failed';
  }
  if (call.status === 'partial') {
    return 'partial';
  }
  if (call.args_preview) {
    try {
      const parsed = JSON.parse(call.args_preview) as { status?: unknown };
      const s = typeof parsed?.status === 'string' ? parsed.status.trim().toLowerCase() : '';
      if (s === 'failed') return 'failed';
      if (s === 'partial') return 'partial';
      if (s === 'done') return 'done';
    } catch {
      const m = /"status"\s*:\s*"(done|partial|failed)"/i.exec(call.args_preview);
      if (m) {
        const s = m[1].toLowerCase();
        if (s === 'failed') return 'failed';
        if (s === 'partial') return 'partial';
      }
    }
  }
  return 'done';
}

export interface McpTurnGroup {
  id: string;
  agentId: string;
  agentName: string;
  delegatedBy?: string;
  delegatedByName?: string;
  isHandoff?: boolean;
  startedAt: string;
  endedAt: string;
  calls: MCPCallLog[];
}

export function groupMcpCallsIntoTurns(
  chronologicalCalls: MCPCallLog[],
  gapMs = MCP_TURN_WINDOW_MS,
  closedAfterCallIds?: ReadonlySet<string>
): McpTurnGroup[] {
  const groups: McpTurnGroup[] = [];
  for (const call of chronologicalCalls) {
    const curIsHandoff = isMcpHandoffCall(call);
    const curDelegatedBy = (call.delegated_by || '').trim();
    const curDelegatedByName = (call.delegated_by_name || '').trim();
    const ts = Date.parse(call.timestamp || '') || 0;
    const prev = groups[groups.length - 1];
    const prevLastCall = prev ? prev.calls[prev.calls.length - 1] : undefined;
    const prevClosedByFinish = Boolean(prevLastCall && isMcpFinishCall(prevLastCall) && prevLastCall.status !== 'running');
    const prevClosedManually = Boolean(prevLastCall?.id && closedAfterCallIds?.has(prevLastCall.id));
    const prevTs = prev ? Date.parse(prev.endedAt || '') || 0 : 0;
    const sameAgent = Boolean(prev && prev.agentId.toLowerCase() === (call.agent_id || '').toLowerCase());
    const sameDelegatedBy = Boolean(
      prev && (prev.delegatedBy || '').toLowerCase() === curDelegatedBy.toLowerCase()
    );
    const withinWindow = prev && (ts === 0 || prevTs === 0 || Math.abs(ts - prevTs) <= gapMs);

    if (
      prev &&
      !prev.isHandoff &&
      !curIsHandoff &&
      !prevClosedByFinish &&
      !prevClosedManually &&
      sameAgent &&
      sameDelegatedBy &&
      withinWindow
    ) {
      prev.calls.push(call);
      if (call.timestamp) prev.endedAt = call.timestamp;
      if (!prev.delegatedByName && curDelegatedByName) {
        prev.delegatedByName = curDelegatedByName;
      }
    } else {
      groups.push({
        id: call.id,
        agentId: call.agent_id || '',
        agentName: call.agent_name || 'Agent',
        ...(curDelegatedBy ? { delegatedBy: curDelegatedBy } : {}),
        ...(curDelegatedByName ? { delegatedByName: curDelegatedByName } : {}),
        ...(curIsHandoff ? { isHandoff: true } : {}),
        startedAt: call.timestamp || '',
        endedAt: call.timestamp || '',
        calls: [call],
      });
    }
  }
  return groups;
}

export const McpHandoffBubble = React.memo(function McpHandoffBubble({
  lang,
  call,
  allAgents,
  leadAgent,
}: {
  lang: LangMode;
  call: MCPCallLog;
  allAgents: AgentProfile[];
  leadAgent?: AgentProfile;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const effectiveLead = React.useMemo<AgentProfile>(
    () =>
      leadAgent ||
      allAgents.find(
        (a) => a.is_lead || a.tier === 'ceo' || a.tier === 'lead' || a.id.toLowerCase() === 'ceo'
      ) || { id: 'ceo', name: 'CEO Orchestrator' },
    [leadAgent, allAgents]
  );
  const fromResolved = React.useMemo(
    () =>
      resolveAgentProfileById({
        agentId: call.delegated_by || effectiveLead.id,
        explicitName: call.delegated_by_name,
        agents: allAgents,
        leadAgent: effectiveLead,
      }),
    [call.delegated_by, call.delegated_by_name, allAgents, effectiveLead]
  );
  const toResolved = React.useMemo(
    () =>
      resolveAgentProfileById({
        agentId: call.agent_id,
        explicitName: call.agent_name,
        agents: allAgents,
        leadAgent: effectiveLead,
      }),
    [call.agent_id, call.agent_name, allAgents, effectiveLead]
  );
  const taskText = React.useMemo(() => parseHandoffTaskText(call), [call]);
  const timeLabel = React.useMemo(() => formatClock(call.timestamp), [call.timestamp]);

  return (
    <div
      data-testid="mcp-handoff-bubble"
      className="flex items-start gap-2.5 rounded-2xl border border-zinc-200/70 bg-zinc-50/70 px-3.5 py-2.5 dark:border-zinc-800/70 dark:bg-zinc-900/45"
    >
      <AgentAvatar avatar={profileToAvatarConfig(fromResolved.profile)} size="xs" className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5 text-[0.8125rem]">
          <span className="font-semibold text-zinc-900 dark:text-zinc-100">
            {fromResolved.displayName} → {toResolved.displayName}
          </span>
          <span className="rounded bg-zinc-200/70 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
            {tr('Handoff', 'ส่งต่อ')}
          </span>
          {timeLabel && (
            <span className="text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
              · {timeLabel}
            </span>
          )}
        </div>
        {taskText && (
          <p className="mt-0.5 whitespace-pre-wrap break-words text-[0.875rem] leading-snug text-zinc-700 dark:text-zinc-300">
            {taskText}
          </p>
        )}
      </div>
    </div>
  );
});

function parseReadLineRange(argsPreview?: string): string {
  if (!argsPreview) return '';
  try {
    const parsed = JSON.parse(argsPreview);
    const start = Number(parsed?.start_line);
    const end = Number(parsed?.end_line);
    if (Number.isFinite(start) && start > 0 && Number.isFinite(end) && end >= start) {
      return ` L${start}–${end}`;
    }
    if (Number.isFinite(start) && start > 0) {
      return ` L${start}+`;
    }
  } catch {
    // ignore non-JSON args_preview
  }
  return '';
}

function splitTraceRowLabel(call: MCPCallLog, isRunning = false): { verb: string; detail: string } {
  const verb = isRunning ? (call.tool === 'delegate_as_agent' ? 'Delegating' : 'Running') : 'Ran';
  switch (call.tool) {
    case 'read_file': {
      const range = parseReadLineRange(call.args_preview);
      return { verb, detail: `read_file("${call.file_path || ''}"${range})` };
    }
    case 'batch_read_files':
      return { verb, detail: `batch_read_files(${call.files?.length ? `${call.files.length} files` : 'parallel'})` };
    case 'write_file':
      return { verb, detail: `write_file on ${call.file_path || 'file'}` };
    case 'patch_file':
      return { verb, detail: `patch_file on ${call.file_path || 'file'}` };
    case 'list_files':
      return { verb, detail: `list_files(${call.files?.length ? `${call.files.length} files` : ''})` };
    case 'search_code':
      return { verb, detail: call.prompt_text || 'search_code(...)' };
    case 'run_command': {
      const cmd = (call.prompt_text || 'run_command(...)').replace(/^Run\s+/i, '');
      return { verb, detail: cmd };
    }
    case 'git_diff':
      return { verb, detail: 'git_diff()' };
    case 'workspace_info':
      return { verb, detail: 'workspace_info()' };
    case 'list_team_agents':
      return { verb, detail: 'list_team_agents()' };
    case 'delegate_as_agent':
      return { verb, detail: call.prompt_text || 'delegate_as_agent(...)' };
    case 'get_task_status':
      return { verb, detail: call.summary || 'get_task_status(...)' };
    case 'finish_turn':
      return { verb, detail: 'finish_turn()' };
    default:
      return { verb, detail: call.prompt_text || call.tool };
  }
}

function formatTraceRowLabel(call: MCPCallLog, isRunning = false): string {
  const { verb, detail } = splitTraceRowLabel(call, isRunning);
  return `${verb} ${detail}`;
}

const RAW_SNAKE_TOOL_RE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;
const BOILERPLATE_MCP_TOOLS = new Set(['list_team_agents', 'workspace_info']);
const PROVISIONAL_MCP_LABELS = new Set([
  'list_team_agents',
  'workspace_info',
  'inspect apw team roster',
  'ดูรายชื่อทีม apw',
  'inspect workspace info',
  'ดูข้อมูลโปรเจกต์',
  'mcp chat',
  'แชท mcp',
  'untitled thread',
]);

const FINISH_HEADING_ONLY_RE =
  /^(?:ทำอะไร|ตรวจแล้ว|สิ่งที่ตรวจ|ผลการตรวจ|ยังเหลือ|สิ่งที่เหลือ|สรุป|รายละเอียด|what\s+was\s+done|what\s+changed|done|changes|verified|testing|tests|remaining|next\s+steps?|summary|notes?)[:：\s-]*$/i;
const FINISH_HEADING_PREFIX_RE =
  /^(?:ทำอะไร|ตรวจแล้ว|ยังเหลือ|สรุป|what\s+was\s+done|verified|remaining|summary)\s*[:：]\s*/i;

/** Detect raw snake_case MCP tool identifiers so they never leak directly into UI chrome. */
export function isRawSnakeCaseToolName(value?: string | null): boolean {
  const trimmed = (value || '').trim();
  return Boolean(trimmed) && RAW_SNAKE_TOOL_RE.test(trimmed);
}

/** Map a raw MCP tool name to a concise human-readable label. */
export function humanizeMcpToolName(tool?: string | null, lang: LangMode = 'en'): string {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const raw = (tool || '').trim();
  const normalized = raw.toLowerCase();
  switch (normalized) {
    case 'list_team_agents':
      return tr('Inspect APW team roster', 'ดูรายชื่อทีม APW');
    case 'workspace_info':
      return tr('Inspect workspace info', 'ดูข้อมูลโปรเจกต์');
    case 'list_files':
      return tr('Browse workspace files', 'ดูรายการไฟล์ในโปรเจกต์');
    case 'read_file':
      return tr('Read file', 'อ่านไฟล์');
    case 'batch_read_files':
      return tr('Read multiple files', 'อ่านหลายไฟล์');
    case 'search_code':
      return tr('Search codebase', 'ค้นหาโค้ด');
    case 'write_file':
      return tr('Write file', 'เขียนไฟล์');
    case 'patch_file':
      return tr('Patch file', 'แก้ไขไฟล์');
    case 'run_command':
      return tr('Run command', 'รันคำสั่ง');
    case 'git_diff':
      return tr('Inspect git diff', 'ดูการเปลี่ยนแปลง Git');
    case 'delegate_as_agent':
      return tr('Delegate task to teammate', 'มอบหมายงานให้เพื่อนร่วมทีม');
    case 'get_task_status':
      return tr('Check background task status', 'เช็กสถานะงาน');
    case 'finish_turn':
      return tr('Summarize turn', 'สรุปงานรอบนี้');
    default: {
      if (!raw) return tr('MCP chat', 'แชท MCP');
      if (!isRawSnakeCaseToolName(raw)) return raw;
      const spaced = raw.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
      if (!spaced) return tr('MCP chat', 'แชท MCP');
      return spaced.charAt(0).toUpperCase() + spaced.slice(1);
    }
  }
}

function stripInlineMarkdownPreview(line: string): string {
  return line
    .trim()
    .replace(/^(?:>+\s*|#{1,6}\s*|[-*•+]\s+|\d+[.)]\s+)+/, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(^|\s)_([^_\n]+)_(?=$|\s|[.,!?;:])/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Clean arbitrary MCP title/preview text to a single plain-text line without raw snake_case leakage. */
export function sanitizeMcpDisplayText(raw?: string | null, lang: LangMode = 'en'): string {
  const value = (raw || '').trim();
  if (!value) return '';
  if (isRawSnakeCaseToolName(value)) {
    return humanizeMcpToolName(value, lang);
  }
  const lines = value.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('```') || /^[-*_]{3,}$/.test(trimmed)) continue;
    const stripped = stripInlineMarkdownPreview(trimmed);
    if (!stripped) continue;
    if (isRawSnakeCaseToolName(stripped)) {
      return humanizeMcpToolName(stripped, lang);
    }
    return stripped;
  }
  return '';
}

function isProvisionalMcpText(raw?: string | null): boolean {
  const clean = stripInlineMarkdownPreview(raw || '').toLowerCase();
  if (!clean) return true;
  if (isRawSnakeCaseToolName(clean)) return true;
  return PROVISIONAL_MCP_LABELS.has(clean);
}

/** Extract the raw markdown summary text from a finish_turn call. */
export function getFinishSummarySource(call?: MCPCallLog | null): string {
  if (!call) return '';
  const direct = (call.output || call.summary || '').trim();
  if (direct) return direct;
  const parsed = parseArgsPreviewObject(call.args_preview);
  if (typeof parsed?.summary === 'string' && parsed.summary.trim()) {
    return parsed.summary.trim();
  }
  return '';
}

/**
 * Extract the first meaningful summary bullet/line from a structured finish_turn payload,
 * skipping standalone section headers such as "**ทำอะไร**" or "**What was done**".
 */
export function extractFinishPreviewLine(summary?: string | null): string {
  const raw = (summary || '').trim();
  if (!raw) return '';
  const lines = raw.split(/\r?\n/);
  let inCodeFence = false;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('```')) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence || !trimmed || /^[-*_]{3,}$/.test(trimmed)) continue;
    let stripped = stripInlineMarkdownPreview(trimmed);
    if (!stripped) continue;
    if (FINISH_HEADING_ONLY_RE.test(stripped)) continue;
    stripped = stripped.replace(FINISH_HEADING_PREFIX_RE, '').trim();
    if (!stripped || FINISH_HEADING_ONLY_RE.test(stripped)) continue;
    if (isRawSnakeCaseToolName(stripped)) continue;
    return stripped;
  }
  return '';
}

/** Produce a friendly human label for a single MCPCallLog without exposing raw snake_case names. */
export function humanizeMcpCallLabel(call?: MCPCallLog | null, lang: LangMode = 'en'): string {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  if (!call) return tr('MCP chat', 'แชท MCP');
  if (isMcpHandoffCall(call)) {
    const task = sanitizeMcpDisplayText(parseHandoffTaskText(call), lang);
    if (task) return task;
  }
  if ((call.tool === 'read_file' || call.tool === 'write_file' || call.tool === 'patch_file') && call.file_path?.trim()) {
    return `${humanizeMcpToolName(call.tool, lang)} ${call.file_path.trim()}`;
  }
  if (call.tool === 'list_files' && call.files?.length) {
    return tr(`Browse ${call.files.length} files`, `ดูรายการไฟล์ ${call.files.length} รายการ`);
  }
  if (call.tool === 'batch_read_files' && call.files?.length) {
    return tr(`Read ${call.files.length} files`, `อ่าน ${call.files.length} ไฟล์`);
  }
  return humanizeMcpToolName(call.tool, lang);
}

/** Normalize a list of MCP calls (newest-first or chronological) into chronological order (oldest first). */
export function orderMcpCallsChronologically(calls: MCPCallLog[]): MCPCallLog[] {
  if (calls.length <= 1) return calls;
  const parsed = calls.map((call) => ({
    call,
    ts: call.timestamp ? Date.parse(call.timestamp) : Number.NaN,
  }));
  const validTs = parsed.filter((item) => Number.isFinite(item.ts));
  const looksNewestFirst =
    validTs.length >= 2 && validTs[0].ts > validTs[validTs.length - 1].ts;
  const base = looksNewestFirst ? [...parsed].reverse() : [...parsed];
  base.sort((a, b) => {
    if (Number.isFinite(a.ts) && Number.isFinite(b.ts) && a.ts !== b.ts) {
      return a.ts - b.ts;
    }
    return 0;
  });
  return base.map((item) => item.call);
}

function extractCleanCallPromptText(call: MCPCallLog, lang: LangMode): string {
  const rawPrompt = (call.prompt_text || '').trim();
  if (!rawPrompt) return '';
  const withoutArrow = rawPrompt.replace(/^\[[^\]]*→[^\]]*\]\s*/, '').trim();
  if (!withoutArrow || isProvisionalMcpText(withoutArrow)) return '';
  if (BOILERPLATE_MCP_TOOLS.has(call.tool)) return '';
  if (isRawSnakeCaseToolName(withoutArrow)) return '';
  return sanitizeMcpDisplayText(withoutArrow, lang);
}

/**
 * Derive the display title for a thread divider/header:
 * prefers explicit non-provisional thread title, else first handoff task,
 * else first meaningful prompt_text, else a humanized label (never raw snake_case).
 */
export function deriveMcpThreadTitle(
  chronologicalCalls: MCPCallLog[],
  thread?: Pick<MCPThread, 'title'> | null,
  lang: LangMode = 'en'
): string {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const explicit = (thread?.title || '').trim();
  if (explicit && !isProvisionalMcpText(explicit)) {
    return sanitizeMcpDisplayText(explicit, lang);
  }
  if (chronologicalCalls.length > 0) {
    for (const call of chronologicalCalls) {
      if (isMcpHandoffCall(call)) {
        const task = sanitizeMcpDisplayText(parseHandoffTaskText(call), lang);
        if (task) return task;
      }
    }
    for (const call of chronologicalCalls) {
      const prompt = extractCleanCallPromptText(call, lang);
      if (prompt) return prompt;
    }
    const firstMeaningful = chronologicalCalls.find((c) => !BOILERPLATE_MCP_TOOLS.has(c.tool));
    if (firstMeaningful) {
      return humanizeMcpCallLabel(firstMeaningful, lang);
    }
    return humanizeMcpCallLabel(chronologicalCalls[0], lang);
  }
  if (explicit) {
    return isRawSnakeCaseToolName(explicit)
      ? humanizeMcpToolName(explicit, lang)
      : sanitizeMcpDisplayText(explicit, lang);
  }
  return tr('MCP chat', 'แชท MCP');
}

/**
 * Derive the sidebar row preview text:
 * latest finish_turn summary (skipping headings) -> latest handoff task ->
 * latest meaningful prompt text -> humanized tool label (never raw snake_case).
 */
export function deriveMcpThreadPreview(
  chronologicalCalls: MCPCallLog[],
  thread?: Pick<MCPThread, 'title' | 'preview'> | null,
  lang: LangMode = 'en'
): string {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  if (chronologicalCalls.length > 0) {
    for (let i = chronologicalCalls.length - 1; i >= 0; i--) {
      const call = chronologicalCalls[i];
      if (isMcpFinishCall(call)) {
        const line = extractFinishPreviewLine(getFinishSummarySource(call));
        if (line) return line;
      }
    }
    for (let i = chronologicalCalls.length - 1; i >= 0; i--) {
      const call = chronologicalCalls[i];
      if (isMcpHandoffCall(call)) {
        const task = sanitizeMcpDisplayText(parseHandoffTaskText(call), lang);
        if (task) return task;
      }
    }
    for (let i = chronologicalCalls.length - 1; i >= 0; i--) {
      const prompt = extractCleanCallPromptText(chronologicalCalls[i], lang);
      if (prompt) return prompt;
    }
    for (let i = chronologicalCalls.length - 1; i >= 0; i--) {
      const call = chronologicalCalls[i];
      if (!BOILERPLATE_MCP_TOOLS.has(call.tool)) {
        return humanizeMcpCallLabel(call, lang);
      }
    }
    return humanizeMcpCallLabel(chronologicalCalls[chronologicalCalls.length - 1], lang);
  }
  const explicitPreview = (thread?.preview || '').trim();
  if (explicitPreview) {
    return sanitizeMcpDisplayText(explicitPreview, lang);
  }
  const explicitTitle = (thread?.title || '').trim();
  if (explicitTitle) {
    return isRawSnakeCaseToolName(explicitTitle)
      ? humanizeMcpToolName(explicitTitle, lang)
      : sanitizeMcpDisplayText(explicitTitle, lang);
  }
  return tr('MCP chat', 'แชท MCP');
}

/** Render Markdown inline backticks from backend prompt_text as inline code spans instead of literal backticks. */
function renderInlineCodeInLabel(text: string): React.ReactNode {
  if (!text.includes('`')) {
    return text;
  }
  return text
    .split(/(`[^`]+`)/g)
    .filter((part) => part.length > 0)
    .map((part, index) => {
      if (part.length >= 2 && part.startsWith('`') && part.endsWith('`')) {
        return (
          <code
            key={index}
            className="rounded bg-zinc-200/70 px-1 text-zinc-800 dark:bg-zinc-800/80 dark:text-sky-300"
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      return part;
    });
}

export const McpGroupedTurnCard = React.memo(function McpGroupedTurnCard({
  lang,
  group,
  agent,
  allAgents,
  leadAgent,
  isLatest = false,
  isManuallyClosed = false,
  waitingForApproval = false,
  onEndRound,
  onOpenFile,
  onSelectAgent,
  onOpenInspector,
}: {
  lang: LangMode;
  group: McpTurnGroup;
  agent: AgentProfile;
  allAgents: AgentProfile[];
  leadAgent?: AgentProfile;
  isLatest?: boolean;
  isManuallyClosed?: boolean;
  waitingForApproval?: boolean;
  onEndRound?: (lastCallId: string) => void;
  onOpenFile?: (path: string) => void;
  onSelectAgent?: (ag: AgentProfile) => void;
  onOpenInspector?: () => void;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const [detailsExpanded, setDetailsExpanded] = React.useState(false);
  const [expandedRows, setExpandedRows] = React.useState<Record<string, boolean>>({});
  const [showAllRows, setShowAllRows] = React.useState(false);
  const [changesExpanded, setChangesExpanded] = React.useState(false);
  const [thoughtExpanded, setThoughtExpanded] = React.useState(false);
  const [copiedSummary, setCopiedSummary] = React.useState(false);
  const [localClosedCallId, setLocalClosedCallId] = React.useState<string | null>(null);
  const [nowMs, setNowMs] = React.useState(() => Date.now());
  const traceRowRefs = React.useRef<Record<string, HTMLDivElement | null>>({});
  const [pendingScrollCallId, setPendingScrollCallId] = React.useState<string | null>(null);

  const toggleRow = (id: string) => setExpandedRows((prev) => ({ ...prev, [id]: !prev[id] }));

  const effectiveLead = React.useMemo<AgentProfile>(
    () =>
      leadAgent ||
      allAgents.find(
        (a) => a.is_lead || a.tier === 'ceo' || a.tier === 'lead' || a.id.toLowerCase() === 'ceo'
      ) || { id: 'ceo', name: 'CEO Orchestrator' },
    [leadAgent, allAgents]
  );

  const cardAgent = React.useMemo<AgentProfile>(() => {
    const groupAgentId = (
      group.agentId ||
      group.calls.find((c) => Boolean(c.agent_id?.trim()))?.agent_id ||
      ''
    ).trim();
    const groupAgentName = (
      group.agentName ||
      group.calls.find((c) => Boolean(c.agent_name?.trim()))?.agent_name ||
      ''
    ).trim();
    const fallbackAgentId = (agent?.id || '').trim();
    const fallbackAgentName = (agent?.name || '').trim();
    const explicitId = groupAgentId || fallbackAgentId;
    const explicitName =
      groupAgentName ||
      (!groupAgentId || groupAgentId.toLowerCase() === fallbackAgentId.toLowerCase()
        ? fallbackAgentName
        : '');

    if (!explicitId && !explicitName) {
      return effectiveLead;
    }
    const resolved = resolveAgentProfileById({
      agentId: explicitId,
      explicitName,
      agents: allAgents,
      leadAgent: effectiveLead,
    });
    const sameAsPassed =
      Boolean(explicitId) && explicitId.toLowerCase() === fallbackAgentId.toLowerCase();
    return {
      ...resolved.profile,
      id: resolved.profile.id || explicitId || effectiveLead.id,
      name: resolved.displayName || explicitName || explicitId || effectiveLead.name,
      avatar: resolved.profile.avatar || (sameAsPassed ? agent?.avatar : undefined),
      expression: resolved.profile.expression || (sameAsPassed ? agent?.expression : undefined),
      color: resolved.profile.color || (sameAsPassed ? agent?.color : undefined),
    };
  }, [group.agentId, group.agentName, group.calls, agent, allAgents, effectiveLead]);

  const lastCall = group.calls[group.calls.length - 1];
  const hasFinishTurn = isMcpFinishCall(lastCall) && lastCall?.status !== 'running';
  const finishCall = hasFinishTurn ? lastCall : undefined;
  const finishStatus = React.useMemo(() => getFinishTurnStatus(finishCall), [finishCall]);
  const finishClient = React.useMemo(
    () => resolveFinishClientName(finishCall?.client_name, cardAgent.name, lang),
    [finishCall?.client_name, cardAgent.name, lang]
  );
  const finishEvidence = React.useMemo<FinishEvidence>(
    () => (finishCall ? evaluateFinishEvidence(group.calls) : { status: 'none' }),
    [finishCall, group.calls]
  );

  const delegatedBy = React.useMemo(
    () =>
      (group.delegatedBy || group.calls.find((c) => Boolean(c.delegated_by?.trim()))?.delegated_by || '').trim(),
    [group.delegatedBy, group.calls]
  );
  const delegatedByName = React.useMemo(
    () =>
      (
        group.delegatedByName ||
        group.calls.find((c) => Boolean(c.delegated_by_name?.trim()))?.delegated_by_name ||
        ''
      ).trim(),
    [group.delegatedByName, group.calls]
  );
  const actingAsLabel = React.useMemo(() => {
    if (!delegatedBy || delegatedBy.toLowerCase() === cardAgent.id.toLowerCase()) return '';
    const leadResolved = resolveAgentProfileById({
      agentId: delegatedBy,
      explicitName: delegatedByName,
      agents: allAgents,
      leadAgent: effectiveLead,
    });
    const rawClientName = group.calls.find((c) => Boolean(c.client_name?.trim()))?.client_name;
    const actorName = resolveFinishClientName(rawClientName, leadResolved.displayName, lang);
    return lang === 'th'
      ? `${actorName} ทำในบท ${cardAgent.name}`
      : `${actorName} acting as ${cardAgent.name}`;
  }, [delegatedBy, delegatedByName, effectiveLead, allAgents, group.calls, cardAgent.id, cardAgent.name, lang]);

  const revealEvidenceCall = React.useCallback((callId: string) => {
    if (!callId) return;
    setDetailsExpanded(true);
    setShowAllRows(true);
    setExpandedRows((prev) => ({ ...prev, [callId]: true }));
    setPendingScrollCallId(callId);
  }, []);

  React.useEffect(() => {
    if (!pendingScrollCallId || !detailsExpanded) return;
    const el = traceRowRefs.current[pendingScrollCallId];
    if (el) {
      el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      setPendingScrollCallId(null);
    }
  }, [pendingScrollCallId, detailsExpanded, showAllRows]);

  const traceCalls = React.useMemo(
    () => group.calls.filter((c) => !isMcpFinishCall(c) || c.status === 'running'),
    [group.calls]
  );

  const runningCalls = React.useMemo(
    () => traceCalls.filter((c) => c.status === 'running'),
    [traceCalls]
  );
  const isCallRunning = !hasFinishTurn && runningCalls.length > 0;

  const endedAtMs = React.useMemo(() => Date.parse(group.endedAt || '') || 0, [group.endedAt]);
  const startedAtMs = React.useMemo(() => Date.parse(group.startedAt || '') || 0, [group.startedAt]);
  const msSinceLastActivity = endedAtMs > 0 ? Math.max(0, nowMs - endedAtMs) : Number.POSITIVE_INFINITY;
  const manuallyClosed = Boolean(isManuallyClosed || (lastCall?.id && localClosedCallId === lastCall.id));
  const isClosedBySignal = hasFinishTurn || manuallyClosed;

  // Keep the latest turn live across MCP_TURN_WINDOW_MS while Gemini Web may still be thinking or between tool calls,
  // unless closed early by finish_turn or the manual "End this round" fallback.
  const isThinkingLive = isLatest && !isCallRunning && !isClosedBySignal && msSinceLastActivity < MCP_TURN_WINDOW_MS;
  const isWaitingApproval = Boolean(waitingForApproval && !hasFinishTurn);
  const isMaybeDone = isThinkingLive && msSinceLastActivity >= MCP_MAYBE_DONE_AFTER_MS;
  const isWaitingGemini = isThinkingLive && msSinceLastActivity >= MCP_WAITING_AFTER_MS && !isMaybeDone;
  const isLive = !isClosedBySignal && (isCallRunning || isThinkingLive || isWaitingApproval);

  React.useEffect(() => {
    if (!isLive) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isLive]);

  const totalCalls = traceCalls.length;
  const completedCalls = traceCalls.filter((c) => c.status !== 'running');
  const succeededCalls = completedCalls.filter((c) => c.success).length;
  const progressPct = totalCalls > 0 ? Math.round((completedCalls.length / totalCalls) * 100) : 100;

  const totalToolDurationMs = React.useMemo(
    () => completedCalls.reduce((sum, c) => sum + (c.duration_ms || 0), 0),
    [completedCalls]
  );
  const thoughtSeconds = React.useMemo(() => {
    if (isThinkingLive) return Math.max(1, Math.round(msSinceLastActivity / 1000));
    if (startedAtMs > 0 && endedAtMs > startedAtMs) {
      const spanMs = endedAtMs - startedAtMs;
      const thinkMs = Math.max(0, spanMs - totalToolDurationMs);
      if (thinkMs >= 1000) return Math.round(thinkMs / 1000);
    }
    return 0;
  }, [isThinkingLive, msSinceLastActivity, startedAtMs, endedAtMs, totalToolDurationMs]);

  const latestReasoning = React.useMemo(() => {
    for (let i = traceCalls.length - 1; i >= 0; i--) {
      if (traceCalls[i].reasoning) return traceCalls[i].reasoning || '';
    }
    return '';
  }, [traceCalls]);

  // Aggregate modified files & total +/- lines
  const modifiedMap = React.useMemo(() => {
    const map = new Map<string, { path: string; added: number; removed: number; call: MCPCallLog }>();
    for (const c of traceCalls) {
      if ((c.tool === 'write_file' || c.tool === 'patch_file') && c.file_path && c.success && c.status !== 'running') {
        const cur = map.get(c.file_path);
        if (cur) {
          cur.added += c.lines_added || 0;
          cur.removed += c.lines_removed || 0;
          cur.call = c;
        } else {
          map.set(c.file_path, {
            path: c.file_path,
            added: c.lines_added || 0,
            removed: c.lines_removed || 0,
            call: c,
          });
        }
      }
    }
    return Array.from(map.values());
  }, [traceCalls]);

  const totalAdded = modifiedMap.reduce((sum, f) => sum + f.added, 0);
  const totalRemoved = modifiedMap.reduce((sum, f) => sum + f.removed, 0);

  const inspectedFiles = React.useMemo(() => {
    const set = new Set<string>();
    for (const c of traceCalls) {
      if (c.tool === 'read_file' && c.file_path) set.add(c.file_path);
    }
    return Array.from(set);
  }, [traceCalls]);

  const commandCalls = React.useMemo(
    () => traceCalls.filter((c) => c.tool === 'run_command'),
    [traceCalls]
  );

  // Build concise visible rows: always include running/mutations/commands/errors; collapse excess read_file rows if > 6
  const visibleRows = React.useMemo(() => {
    if (showAllRows || traceCalls.length <= 6) return traceCalls;
    const important = traceCalls.filter(
      (c) =>
        c.status === 'running' ||
        !c.success ||
        c.tool === 'write_file' ||
        c.tool === 'patch_file' ||
        c.tool === 'run_command' ||
        c.tool === 'ask_agent' ||
        c.tool === 'delegate_as_agent'
    );
    const tail = traceCalls.slice(-5);
    const merged: MCPCallLog[] = [];
    const seen = new Set<string>();
    for (const c of [...important, ...tail]) {
      if (!seen.has(c.id)) {
        seen.add(c.id);
        merged.push(c);
      }
    }
    return merged;
  }, [traceCalls, showAllRows]);

  const hiddenCount = traceCalls.length - visibleRows.length;

  const finishSummaryText = React.useMemo(() => {
    return getFinishSummarySource(finishCall);
  }, [finishCall]);

  const finishFiles = React.useMemo(() => {
    if (!finishCall?.files?.length) return [];
    return Array.from(new Set(finishCall.files.map((f) => f.trim()).filter(Boolean)));
  }, [finishCall]);

  // Build clear human-readable Markdown summary of what AI actually did when no finish_turn was sent
  const summaryMarkdown = React.useMemo(() => {
    const parts: string[] = [];
    if (modifiedMap.length > 0) {
      const header = tr(
        `Updated **${modifiedMap.length} file(s)** (+${totalAdded} / -${totalRemoved}):`,
        `แก้ไขไฟล์ทั้งหมด **${modifiedMap.length} ไฟล์** (+${totalAdded} / -${totalRemoved}):`
      );
      const bullets = modifiedMap.map(
        (f) => `- \`${f.path}\` (+${f.added} / -${f.removed})`
      );
      parts.push([header, ...bullets].join('\n'));
    }
    if (commandCalls.length > 0) {
      const cmdLines = commandCalls.map((c) => {
        const cleanCmd = (c.prompt_text || c.tool).replace(/^Run\s+/i, '').replace(/^`|`$/g, '');
        if (c.status === 'running') {
          return `- ⏳ Running \`${cleanCmd}\`...`;
        }
        const icon = c.success ? '✓' : '✗';
        return `- ${icon} Ran \`${cleanCmd}\` (${c.duration_ms}ms)`;
      });
      parts.push(cmdLines.join('\n'));
    }
    if (modifiedMap.length === 0 && commandCalls.length === 0 && inspectedFiles.length > 0) {
      const sample = inspectedFiles.slice(0, 4).map((p) => `\`${p}\``).join(', ');
      const extra = inspectedFiles.length > 4 ? ` +${inspectedFiles.length - 4}` : '';
      parts.push(
        tr(
          `Inspected **${inspectedFiles.length} file(s)**: ${sample}${extra}`,
          `อ่านและตรวจสอบโค้ด **${inspectedFiles.length} ไฟล์**: ${sample}${extra}`
        )
      );
    }
    if (parts.length === 0) {
      const last = traceCalls[traceCalls.length - 1] || group.calls[group.calls.length - 1];
      parts.push(last?.summary || tr(`Completed ${totalCalls} MCP tool calls.`, `ดำเนินการผ่าน MCP ครบ ${totalCalls} ขั้นตอน`));
    }
    return parts.join('\n\n');
  }, [modifiedMap, totalAdded, totalRemoved, commandCalls, inspectedFiles, traceCalls, group.calls, totalCalls, tr]);

  const timeLabel = React.useMemo(() => {
    const raw = group.endedAt || group.startedAt;
    return formatClock(raw);
  }, [group.endedAt, group.startedAt]);

  const handleCopySummary = () => {
    const textToCopy = finishCall ? finishSummaryText : summaryMarkdown;
    navigator.clipboard?.writeText(textToCopy).catch(() => {});
    setCopiedSummary(true);
    window.setTimeout(() => setCopiedSummary(false), 1400);
  };

  const handleEndRound = () => {
    if (!lastCall?.id) return;
    setLocalClosedCallId(lastCall.id);
    onEndRound?.(lastCall.id);
  };

  const durationLabel =
    totalToolDurationMs >= 1000
      ? `${(totalToolDurationMs / 1000).toFixed(1)}s`
      : `${totalToolDurationMs}ms`;

  // Process & Pipeline Progress Bar (borderless, left-indented when expanded)
  const progressBar = (
    <div className="space-y-1.5 border-l border-zinc-200 pl-3 py-1 text-[12px] dark:border-zinc-800">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="inline-flex items-center gap-2 font-medium text-zinc-700 dark:text-zinc-300">
          {isWaitingApproval ? (
            <ShieldAlert className="size-3.5 shrink-0 text-amber-500 dark:text-amber-400" strokeWidth={1.75} />
          ) : isCallRunning ? (
            <Loader2 className="size-3.5 shrink-0 animate-spin text-sky-400" strokeWidth={1.75} />
          ) : isThinkingLive ? (
            <Brain className="size-3.5 shrink-0 animate-pulse text-zinc-400" strokeWidth={1.75} />
          ) : (
            <ListChecks className="size-3.5 shrink-0 text-zinc-500 dark:text-zinc-400" strokeWidth={1.75} />
          )}
          {isWaitingApproval ? (
            <span>
              {tr('Process', 'การทำงาน')} ·{' '}
              <span className="font-medium text-amber-600 dark:text-amber-400">
                {tr('Waiting for your approval', 'รอคุณอนุมัติ')}
              </span>
            </span>
          ) : isCallRunning ? (
            <span>
              {tr('Process', 'การทำงาน')} ·{' '}
              <span className="apw-shimmer-text font-medium">
                {tr(`Running ${runningCalls[0].tool}...`, `กำลังรัน ${runningCalls[0].tool}...`)}
              </span>
            </span>
          ) : isMaybeDone ? (
            <span>
              {tr('Process', 'การทำงาน')} ·{' '}
              <span className="text-zinc-500 dark:text-zinc-400">
                {tr(`Idle ${thoughtSeconds}s`, `เงียบ ${thoughtSeconds}s`)}
              </span>
            </span>
          ) : isWaitingGemini ? (
            <span>
              {tr('Process', 'การทำงาน')} ·{' '}
              <span className="apw-shimmer-text font-medium">
                {tr(`Waiting for Gemini (${thoughtSeconds}s)...`, `รอ Gemini… (${thoughtSeconds}s)`)}
              </span>
            </span>
          ) : isThinkingLive ? (
            <span>
              <span className="apw-shimmer-text font-medium">
                {tr('Process · Thinking', 'การทำงาน · กำลังคิดและวิเคราะห์')}
              </span>{' '}
              <span className="tabular-nums text-zinc-500 dark:text-zinc-400">({thoughtSeconds}s)...</span>
            </span>
          ) : (
            <span>
              {tr('Process', 'การทำงาน')} ·{' '}
              <span className="text-zinc-500 dark:text-zinc-400">
                {tr('Completed', 'เสร็จสิ้น')}
              </span>
            </span>
          )}
        </span>
        <div className="flex items-center gap-2.5">
          <div className="h-1.5 w-24 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800 sm:w-36">
            <div
              className={cn(
                'h-full rounded-full transition-all duration-300',
                isWaitingApproval
                  ? 'bg-amber-500'
                  : isCallRunning || isThinkingLive
                    ? 'animate-pulse bg-sky-500'
                    : 'bg-sky-500'
              )}
              style={{ width: `${Math.max(progressPct, isCallRunning ? 15 : 0)}%` }}
            />
          </div>
          <span className="text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
            {succeededCalls}/{totalCalls}
          </span>
        </div>
      </div>

      {/* Process Breakdown Chips */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500 dark:text-zinc-400">
        {inspectedFiles.length > 0 && (
          <span>{tr(`Read ${inspectedFiles.length} files`, `อ่าน ${inspectedFiles.length} ไฟล์`)}</span>
        )}
        {modifiedMap.length > 0 && (
          <span>{tr(`Edited ${modifiedMap.length} files`, `แก้ไข ${modifiedMap.length} ไฟล์`)}</span>
        )}
        {commandCalls.length > 0 && (
          <span>{tr(`Ran ${commandCalls.length} cmd`, `รันคำสั่ง ${commandCalls.length} ครั้ง`)}</span>
        )}
        {totalToolDurationMs > 0 && (
          <span className="tabular-nums">{durationLabel}</span>
        )}
      </div>
    </div>
  );

  // Thinking / Thought Row (Studio Agent style)
  const thoughtRow =
    isWaitingApproval || isThinkingLive || thoughtSeconds > 0 || latestReasoning ? (
      <div className="space-y-1" data-testid="mcp-thought-row">
        <button
          type="button"
          aria-expanded={thoughtExpanded}
          onClick={() => setThoughtExpanded((v) => !v)}
          className="group flex w-full max-w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-[12px] transition-colors hover:bg-zinc-100/70 dark:hover:bg-zinc-800/60"
        >
          {isWaitingApproval ? (
            <ShieldAlert className="size-3.5 shrink-0 text-amber-500 dark:text-amber-400" strokeWidth={1.75} />
          ) : isThinkingLive ? (
            <Loader2 className="size-3.5 shrink-0 animate-spin text-sky-400" strokeWidth={1.75} />
          ) : (
            <Brain className="size-3.5 shrink-0 text-zinc-400" strokeWidth={1.75} />
          )}
          <span
            data-testid={isWaitingGemini && !isWaitingApproval ? 'mcp-waiting-gemini' : undefined}
            className={cn(
              'truncate',
              isWaitingApproval
                ? 'font-medium text-amber-600 dark:text-amber-400'
                : isWaitingGemini || (isThinkingLive && !isMaybeDone)
                  ? 'apw-shimmer-text'
                  : 'text-zinc-600 group-hover:text-zinc-900 dark:text-zinc-300 dark:group-hover:text-zinc-100'
            )}
          >
            {isWaitingApproval
              ? tr('Waiting for your approval', 'รอคุณอนุมัติ')
              : isWaitingGemini
                ? tr(`Waiting for Gemini (${thoughtSeconds}s)...`, `รอ Gemini… (${thoughtSeconds}s)`)
                : isThinkingLive && !isMaybeDone
                  ? tr(
                      `Thinking (${thoughtSeconds}s) — Gemini is analyzing results...`,
                      `กำลังคิดและวิเคราะห์ผลลัพธ์ (${thoughtSeconds}s)...`
                    )
                  : isMaybeDone
                    ? tr(`Idle (${thoughtSeconds}s)...`, `เงียบ (${thoughtSeconds}s)...`)
                    : tr(
                        `Thought${thoughtSeconds > 0 ? ` for ${thoughtSeconds}s` : ''} — ${latestReasoning || `coordinated ${totalCalls} steps`}`,
                        `คิดและวิเคราะห์${thoughtSeconds > 0 ? ` ${thoughtSeconds} วินาที` : ''} — ${latestReasoning || `ประสานงานทั้งหมด ${totalCalls} ขั้นตอน`}`
                      )}
          </span>
          {thoughtExpanded ? (
            <ChevronDown className="size-3.5 shrink-0 text-zinc-400" strokeWidth={1.75} />
          ) : (
            <ChevronRight className="size-3.5 shrink-0 text-zinc-400" strokeWidth={1.75} />
          )}
        </button>
        {thoughtExpanded && (
          <div className="ml-3.5 border-l border-zinc-200 pl-3.5 py-1 text-[12px] leading-relaxed text-zinc-600 dark:border-zinc-800 dark:text-zinc-300">
            {latestReasoning ||
              tr(
                'External MCP clients (like Gemini Web) keep raw private thoughts on the client side and stream tool invocations here. APW tracks elapsed thinking windows and every executed step.',
                'Gemini บนเว็บจะประมวลผลความคิดภายในฝั่งเว็บแล้วส่งคำสั่งมาที่ APW ทีละขั้นตอน โดย APW จะจับจังหวะช่วงที่กำลังคิดและบันทึกทุกขั้นตอนที่รันจริงไว้ให้ตรงนี้'
              )}
          </div>
        )}
      </div>
    ) : null;

  const traceRowsList = (
    <div className="space-y-0.5">
      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setShowAllRows(true)}
          className="px-1.5 py-1 text-[12px] font-medium text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
        >
          + {tr(`Show ${hiddenCount} earlier steps`, `แสดงขั้นตอนก่อนหน้าอีก ${hiddenCount} รายการ`)}
        </button>
      )}

      {visibleRows.map((call) => {
        const isOpen = !!expandedRows[call.id];
        const isRowRunning = call.status === 'running';
        const isRowWaitingApproval =
          isRowRunning &&
          isWaitingApproval &&
          ['write_file', 'patch_file', 'run_command', 'ask_agent', 'delegate_as_agent'].includes(call.tool);
        const isMutation = call.tool === 'write_file' || call.tool === 'patch_file';
        const { detail } = splitTraceRowLabel(call, isRowRunning);
        const hasDelta = !isRowRunning && isMutation && ((call.lines_added || 0) > 0 || (call.lines_removed || 0) > 0);
        const runningElapsedSec = isRowRunning
          ? Math.max(0, Math.round((nowMs - (Date.parse(call.timestamp || '') || nowMs)) / 1000))
          : 0;
        return (
          <div
            key={call.id}
            ref={(node) => {
              if (node) {
                traceRowRefs.current[call.id] = node;
              } else {
                delete traceRowRefs.current[call.id];
              }
            }}
            data-testid="mcp-trace-row"
            data-call-id={call.id}
            className="space-y-1"
          >
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => toggleRow(call.id)}
              className={cn(
                'group flex w-full max-w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-[12px] transition-colors',
                isRowWaitingApproval
                  ? 'bg-amber-500/10'
                  : isRowRunning
                    ? 'bg-sky-500/10'
                    : isOpen
                      ? 'bg-zinc-100/90 dark:bg-zinc-800/80'
                      : 'hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50'
              )}
            >
              {isRowWaitingApproval ? (
                <ShieldAlert className="size-3.5 shrink-0 text-amber-500 dark:text-amber-400" strokeWidth={1.75} />
              ) : isRowRunning ? (
                <Loader2 className="size-3.5 shrink-0 animate-spin text-sky-400" strokeWidth={1.75} />
              ) : call.success ? (
                <CheckCircle2
                  className={cn(
                    'size-3.5 shrink-0',
                    isMutation ? 'text-emerald-500 dark:text-emerald-400' : 'text-zinc-400 dark:text-zinc-500'
                  )}
                  strokeWidth={1.75}
                />
              ) : (
                <AlertCircle className="size-3.5 shrink-0 text-rose-500 dark:text-rose-400" strokeWidth={1.75} />
              )}

              <span
                className={cn(
                  'truncate font-mono text-[12px]',
                  isRowWaitingApproval
                    ? 'font-medium text-amber-700 dark:text-amber-300'
                    : isRowRunning
                      ? 'apw-shimmer-text font-medium text-zinc-700 dark:text-zinc-200'
                      : !call.success
                        ? 'text-rose-500 dark:text-rose-400'
                        : isMutation
                          ? 'font-medium text-zinc-900 dark:text-zinc-100'
                          : 'text-zinc-600 group-hover:text-zinc-900 dark:text-zinc-400 dark:group-hover:text-zinc-200'
                )}
              >
                {isRowWaitingApproval ? (
                  <>
                    <span className="font-medium text-amber-600 dark:text-amber-400">
                      {tr('Waiting approval', 'รออนุมัติ')}
                    </span>{' '}
                    {renderInlineCodeInLabel(detail)}
                  </>
                ) : (
                  renderInlineCodeInLabel(formatTraceRowLabel(call, isRowRunning))
                )}
              </span>

              {hasDelta && (
                <span className="inline-flex shrink-0 items-center gap-1 text-[11px] tabular-nums">
                  {(call.lines_added || 0) > 0 && <span className="text-emerald-600 dark:text-emerald-400">+{call.lines_added}</span>}
                  {(call.lines_removed || 0) > 0 && <span className="text-rose-500 dark:text-rose-400">-{call.lines_removed}</span>}
                </span>
              )}

              <span className="shrink-0 text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
                {isRowRunning ? `${runningElapsedSec}s...` : `${call.duration_ms}ms`}
              </span>

              {isOpen ? (
                <ChevronDown className="size-3.5 shrink-0 text-zinc-400" strokeWidth={1.75} />
              ) : (
                <ChevronRight className="size-3.5 shrink-0 text-zinc-400" strokeWidth={1.75} />
              )}
            </button>

            {(isOpen || (isRowRunning && Boolean(call.output))) && (
              <div className="ml-3.5 space-y-2 border-l border-zinc-200 pl-3.5 dark:border-zinc-800">
                {isRowRunning && call.output && (
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-sky-500 dark:text-sky-300">
                    <Loader2 className="size-3 animate-spin" />
                    <span>{tr('Live streaming output...', 'กำลังแสดงผลลัพธ์สดทีละบรรทัด...')}</span>
                  </div>
                )}
                {call.reasoning && (
                  <p className="text-[12px] leading-relaxed text-zinc-500 dark:text-zinc-400">{call.reasoning}</p>
                )}
                {call.tool === 'list_files' && call.files && call.files.length > 0 ? (
                  <InlineFileTree lang={lang} files={call.files} onOpenFile={onOpenFile} defaultOpen />
                ) : call.output ? (
                  <RichCodeBlock
                    code={call.diff_preview || call.output}
                    language={call.diff_preview ? 'diff' : call.language || 'text'}
                    filePath={call.file_path}
                    onOpenFile={onOpenFile}
                    maxPreviewLines={24}
                  />
                ) : call.args_preview ? (
                  <pre className="overflow-x-auto py-1 font-mono text-[12px] text-zinc-700 dark:text-zinc-300">
                    {call.args_preview}
                  </pre>
                ) : null}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="min-w-0 max-w-full space-y-3.5" data-testid="mcp-grouped-turn">
      {/* Header: Avatar + Agent Name + Time + MCP + Status */}
      <div className="flex flex-wrap items-center gap-2 text-[0.875rem]">
        <AgentAvatar avatar={profileToAvatarConfig(cardAgent)} size="sm" />
        <span className="font-semibold text-zinc-900 dark:text-zinc-100">{cardAgent.name}</span>
        {actingAsLabel && (
          <span
            data-testid="mcp-acting-as-label"
            className="rounded-md bg-zinc-100 px-1.5 py-0.5 text-[11px] font-medium text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400"
          >
            {actingAsLabel}
          </span>
        )}
        {timeLabel && <span className="text-[0.8125rem] tabular-nums text-zinc-400 dark:text-zinc-500">· {timeLabel}</span>}
        <span className="text-[0.8125rem] font-medium text-zinc-500 dark:text-zinc-400">
          MCP
        </span>
        {isWaitingApproval ? (
          <span
            data-testid="mcp-live-status"
            className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300"
          >
            <ShieldAlert className="size-3" />
            <span>{tr('Waiting for your approval', 'รอคุณอนุมัติ')}</span>
          </span>
        ) : isCallRunning ? (
          <span
            data-testid="mcp-live-status"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400"
          >
            <Loader2 className="size-3 animate-spin" />
            <span className="apw-shimmer-text">{tr('Running', 'กำลังทำงาน')}</span>
          </span>
        ) : isThinkingLive ? (
          <span
            data-testid="mcp-live-status"
            className="inline-flex items-center gap-1 rounded-full bg-zinc-200/70 px-2 py-0.5 text-[11px] font-medium text-zinc-700 dark:bg-zinc-800/70 dark:text-zinc-300"
          >
            <Brain className="size-3 animate-pulse" />
            <span>
              {isMaybeDone ? (
                <>
                  {tr('Maybe done', 'อาจเสร็จแล้ว')}{' '}
                  <span className="tabular-nums">{thoughtSeconds}s</span>
                </>
              ) : isWaitingGemini ? (
                <>
                  <span className="apw-shimmer-text">{tr('Waiting for Gemini', 'รอ Gemini')}</span>{' '}
                  <span className="tabular-nums">{thoughtSeconds}s</span>
                </>
              ) : (
                <>
                  <span className="apw-shimmer-text">{tr('Thinking', 'กำลังคิด')}</span>{' '}
                  <span className="tabular-nums">{thoughtSeconds}s</span>
                </>
              )}
            </span>
          </span>
        ) : finishCall && finishStatus === 'failed' ? (
          <span
            data-testid="mcp-turn-status"
            className="inline-flex items-center gap-1 rounded-full bg-rose-500/12 px-2 py-0.5 text-[11px] font-medium text-rose-600 dark:text-rose-400"
          >
            <AlertCircle className="size-3" />
            <span>{tr('Failed', 'ไม่สำเร็จ')}</span>
          </span>
        ) : finishCall && finishStatus === 'partial' ? (
          <span
            data-testid="mcp-turn-status"
            className="inline-flex items-center gap-1 rounded-full bg-zinc-200/70 px-2 py-0.5 text-[11px] font-medium text-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-300"
          >
            <span className="size-1.5 rounded-full bg-zinc-500 dark:bg-zinc-400" />
            <span>{tr('Partial', 'บางส่วน')}</span>
          </span>
        ) : (
          <span
            data-testid="mcp-turn-status"
            className="inline-flex items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400"
          >
            <Check className="size-3 text-emerald-500 dark:text-emerald-400" />
            <span>{tr('Done', 'เสร็จสิ้น')}</span>
          </span>
        )}
      </div>

      {/* Finished turns: collapsed to one summary line by default; clicking expands full trace rows */}
      {!isLive && totalCalls > 0 && (
        <div className="space-y-2.5">
          <button
            type="button"
            data-testid="mcp-turn-summary-toggle"
            aria-expanded={detailsExpanded}
            onClick={() => setDetailsExpanded((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-left text-[0.875rem] text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/60 dark:hover:text-zinc-200"
          >
            <span>
              {tr(
                `Used ${totalCalls} ${totalCalls === 1 ? 'call' : 'calls'} · ${durationLabel}`,
                `ใช้ ${totalCalls} คำสั่ง · ${durationLabel}`
              )}
            </span>
            {detailsExpanded ? (
              <ChevronDown className="size-3.5 shrink-0" />
            ) : (
              <ChevronRight className="size-3.5 shrink-0" />
            )}
          </button>

          {detailsExpanded && (
            <div className="ml-2 space-y-2 border-l border-zinc-200 pl-3 dark:border-zinc-800">
              {progressBar}
              {thoughtRow}
              {traceRowsList}
            </div>
          )}
        </div>
      )}

      {/* Live turns: keep expanded with live footer pinned at bottom */}
      {isLive && traceRowsList}

      {isLive && (
        <div className="space-y-2.5" data-testid="mcp-live-footer">
          {progressBar}
          {isMaybeDone ? (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-zinc-100/80 px-2.5 py-1.5 text-[12px] dark:bg-zinc-900/70"
              data-testid="mcp-maybe-done-bar"
            >
              <div className="flex min-w-0 items-center gap-2 text-zinc-600 dark:text-zinc-300">
                <Brain className="size-3.5 shrink-0 text-amber-500 dark:text-amber-400" strokeWidth={1.75} />
                <span data-testid="mcp-maybe-done" className="truncate">
                  {tr(
                    `Gemini may be done (${thoughtSeconds}s idle)`,
                    `Gemini อาจเสร็จแล้ว (เงียบ ${thoughtSeconds}s)`
                  )}
                </span>
              </div>
              <button
                type="button"
                data-testid="mcp-end-round-btn"
                onClick={handleEndRound}
                className="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium text-zinc-600 transition-colors hover:bg-zinc-200/80 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white"
              >
                {tr('End this round', 'จบรอบนี้')}
              </button>
            </div>
          ) : (
            thoughtRow
          )}
        </div>
      )}

      {!isLive && (
        <>
          {finishCall ? (
            <div
              data-testid="mcp-finish-summary"
              className={cn(
                'space-y-2.5 rounded-2xl border px-4 py-3.5',
                finishStatus === 'failed'
                  ? 'border-rose-500/20 bg-rose-500/[0.04]'
                  : 'border-zinc-200/70 bg-zinc-50/60 dark:border-zinc-800/70 dark:bg-zinc-900/40'
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-[0.8125rem] font-medium text-zinc-500 dark:text-zinc-400">
                <div className="flex min-w-0 items-center gap-1.5">
                  <Sparkles className="size-3.5 shrink-0 text-sky-500 dark:text-sky-400" />
                  <span data-testid="mcp-finish-client-label" className="truncate">
                    {tr(`Summary from ${finishClient}`, `สรุปจาก ${finishClient}`)}
                  </span>
                </div>
                {finishEvidence.status === 'passed' ? (
                  <button
                    type="button"
                    data-testid="finish-evidence-badge"
                    title={finishEvidence.command}
                    onClick={() => revealEvidenceCall(finishEvidence.call.id)}
                    className="inline-flex max-w-full items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 transition-colors hover:bg-emerald-500/15 dark:text-emerald-300"
                  >
                    <span className="truncate">
                      {tr(
                        `✓ Evidence: ${finishEvidence.displayCommand}`,
                        `✓ มีหลักฐาน: ${finishEvidence.displayCommand}`
                      )}
                    </span>
                  </button>
                ) : finishEvidence.status === 'failed' ? (
                  <button
                    type="button"
                    data-testid="finish-evidence-failed"
                    title={finishEvidence.command}
                    onClick={() => revealEvidenceCall(finishEvidence.call.id)}
                    className="inline-flex max-w-full items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-700 transition-colors hover:bg-rose-500/15 dark:text-rose-300"
                  >
                    <span className="truncate">
                      {tr(
                        `✗ ${finishEvidence.displayCommand} failed in this round`,
                        `✗ ${finishEvidence.displayCommand} ล้มเหลวในรอบนี้`
                      )}
                    </span>
                  </button>
                ) : (
                  <span
                    data-testid="finish-unverified-badge"
                    className="inline-flex items-center rounded-full bg-zinc-200/70 px-2 py-0.5 text-[11px] font-normal text-zinc-500 dark:bg-zinc-800/70 dark:text-zinc-400"
                  >
                    {tr('Agent report · not checked by APW', 'รายงานของ agent · APW ยังไม่ได้ตรวจ')}
                  </span>
                )}
              </div>
              {finishSummaryText && (
                <div className="text-[0.9375rem] leading-[1.55] text-zinc-800 dark:text-zinc-200">
                  <MarkdownContent
                    content={finishSummaryText}
                    agents={allAgents}
                    onOpenFile={onOpenFile}
                    onSelectAgent={onSelectAgent}
                    compact
                  />
                </div>
              )}
              {finishFiles.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5" data-testid="mcp-finish-files">
                  {finishFiles.map((file) =>
                    onOpenFile ? (
                      <button
                        key={file}
                        type="button"
                        onClick={() => onOpenFile(file)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200/70 bg-white/80 px-2.5 py-1 font-mono text-[0.8125rem] text-zinc-700 transition-colors hover:border-sky-400/50 hover:text-sky-600 dark:border-zinc-800/70 dark:bg-zinc-950/70 dark:text-zinc-300 dark:hover:border-sky-500/40 dark:hover:text-sky-300"
                      >
                        <FileCode2 className="size-3.5 shrink-0 text-zinc-400" />
                        <span>{file}</span>
                      </button>
                    ) : (
                      <span
                        key={file}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200/70 bg-white/80 px-2.5 py-1 font-mono text-[0.8125rem] text-zinc-700 dark:border-zinc-800/70 dark:bg-zinc-950/70 dark:text-zinc-300"
                      >
                        <FileCode2 className="size-3.5 shrink-0 text-zinc-400" />
                        <span>{file}</span>
                      </span>
                    )
                  )}
                </div>
              )}
            </div>
          ) : (
            /* Clear Markdown Summary */
            <div className="text-[0.9375rem] leading-[1.55] text-zinc-800 dark:text-zinc-200">
              <MarkdownContent
                content={summaryMarkdown}
                agents={allAgents}
                onOpenFile={onOpenFile}
                onSelectAgent={onSelectAgent}
                compact
              />
            </div>
          )}

          {/* Bottom "N files changed +X -Y > [Review]" Footer Bar (flat, no heavy outer border) */}
          {modifiedMap.length > 0 && (
            <div
              className="border-l-2 border-zinc-200/80 pl-3.5 dark:border-zinc-800/80"
              data-testid="mcp-files-changed-bar"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 py-1 text-[0.875rem]">
                <button
                  type="button"
                  onClick={() => setChangesExpanded((v) => !v)}
                  className="inline-flex items-center gap-2 rounded-md px-1.5 py-0.5 font-medium text-zinc-700 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800/60 dark:hover:text-white"
                >
                  <span>
                    {modifiedMap.length} {tr(modifiedMap.length === 1 ? 'file changed' : 'files changed', 'ไฟล์ที่แก้ไข')}
                  </span>
                  <span className="text-[11px] tabular-nums text-emerald-600 dark:text-emerald-400">
                    +{totalAdded}
                  </span>
                  <span className="text-[11px] tabular-nums text-rose-500 dark:text-rose-400">
                    -{totalRemoved}
                  </span>
                  {changesExpanded ? <ChevronDown className="size-3.5 text-zinc-400" /> : <ChevronRight className="size-3.5 text-zinc-400" />}
                </button>
                {onOpenInspector && (
                  <button
                    type="button"
                    onClick={onOpenInspector}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-sky-600 transition-colors hover:bg-sky-500/10 dark:text-sky-400"
                  >
                    <FileCode2 className="size-3.5" />
                    <span>{tr('Review', 'ดู Diff')}</span>
                  </button>
                )}
              </div>

              {changesExpanded && (
                <div className="mt-1.5 space-y-2.5 pl-1.5">
                  <InlineFileTree
                    lang={lang}
                    files={modifiedMap.map((f) => f.path)}
                    title={tr('Changed Files', 'ไฟล์ที่แก้ไขทั้งหมด')}
                    onOpenFile={onOpenFile}
                    defaultOpen
                  />
                  {modifiedMap.map((f) =>
                    f.call.diff_preview ? (
                      <RichCodeBlock
                        key={f.path}
                        code={f.call.diff_preview}
                        language="diff"
                        filePath={f.path}
                        onOpenFile={onOpenFile}
                        maxPreviewLines={20}
                      />
                    ) : null
                  )}
                </div>
              )}
            </div>
          )}

          {/* Subtle Action Footer */}
          <div className="flex items-center gap-3 pt-0.5 text-[11px] text-zinc-400 dark:text-zinc-500">
            <button
              type="button"
              onClick={handleCopySummary}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            >
              {copiedSummary ? <Check className="size-3 text-emerald-500 dark:text-emerald-400" /> : <Copy className="size-3" />}
              <span>{copiedSummary ? tr('Copied', 'คัดลอกแล้ว') : tr('Copy summary', 'คัดลอกสรุป')}</span>
            </button>
            {timeLabel && <span className="tabular-nums">{timeLabel}</span>}
          </div>
        </>
      )}
    </div>
  );
});
