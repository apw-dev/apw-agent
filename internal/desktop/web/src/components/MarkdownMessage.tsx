import * as React from 'react';
import { AlertTriangle, Check, Copy, Info, Lightbulb, Terminal } from 'lucide-react';
import { cn } from '../framework/primitives';
import type { AgentProfile } from '../lib/api';
import { AgentAvatar, profileToAvatarConfig } from './AgentAvatar';

export function InlineCode({
  children,
  onClick,
}: {
  children: React.ReactNode;
  onClick?: () => void;
}) {
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="mx-0.5 max-w-full break-all rounded-md border border-sky-200/80 bg-sky-50/70 px-1.5 py-0.5 text-left font-mono text-[0.84375rem] text-sky-700 hover:bg-sky-100/80 dark:border-sky-500/25 dark:bg-sky-500/10 dark:text-sky-300 dark:hover:bg-sky-500/20"
      >
        {children}
      </button>
    );
  }
  return (
    <code className="mx-0.5 break-all rounded-md border border-zinc-200/80 bg-zinc-100 px-1.5 py-0.5 font-mono text-[0.84375rem] text-zinc-900 dark:border-white/[0.08] dark:bg-[#1a1a21] dark:text-sky-300">
      {children}
    </code>
  );
}

function MdCodeBlock({ code, language = 'text' }: { code: string; language?: string }) {
  const [copied, setCopied] = React.useState(false);
  const handleCopy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };
  return (
    <div className="overflow-hidden rounded-xl border border-zinc-200 bg-zinc-950 text-zinc-100 dark:border-white/[0.08] dark:bg-[#0c0c10]">
      <div className="flex items-center justify-between border-b border-zinc-800/80 bg-zinc-900/70 px-3.5 py-1.5 text-[11px] dark:border-white/[0.06] dark:bg-[#131318]">
        <span className="inline-flex items-center gap-1.5 font-mono text-zinc-400">
          <Terminal className="size-3" strokeWidth={1.75} />
          <span>{language || 'code'}</span>
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-white"
        >
          {copied ? (
            <>
              <Check className="size-3 text-emerald-400" strokeWidth={2} />
              <span className="text-emerald-400">Copied</span>
            </>
          ) : (
            <>
              <Copy className="size-3" strokeWidth={1.75} />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto px-4 py-3.5 font-mono text-[0.84375rem] leading-[1.6] text-zinc-200">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function Callout({
  variant = 'note',
  children,
}: {
  variant?: 'note' | 'tip' | 'warning';
  children: React.ReactNode;
}) {
  const styles = {
    note: { wrap: 'border-sky-500/25 bg-sky-500/[0.06] text-sky-950 dark:text-sky-200', icon: Info, iconColor: 'text-sky-500', title: 'Note' },
    tip: { wrap: 'border-zinc-300 bg-zinc-50 text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900/60 dark:text-zinc-200', icon: Lightbulb, iconColor: 'text-emerald-500', title: 'Tip' },
    warning: { wrap: 'border-amber-500/30 bg-amber-500/[0.07] text-amber-950 dark:text-amber-200', icon: AlertTriangle, iconColor: 'text-amber-500', title: 'Warning' },
  }[variant];
  const Icon = styles.icon;
  return (
    <div className={cn('rounded-xl border px-4 py-3 text-[0.9375rem] leading-[1.6]', styles.wrap)}>
      <div className="mb-1 flex items-center gap-1.5 font-semibold">
        <Icon className={cn('size-4 shrink-0', styles.iconColor)} strokeWidth={2} />
        <span>{styles.title}</span>
      </div>
      <div className="text-zinc-700 dark:text-zinc-300">{children}</div>
    </div>
  );
}

const FILE_EXT_REGEX = /^(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:go|ts|tsx|js|jsx|py|rs|json|yaml|yml|toml|md|css|html|sql|sh)(?::\d+(?:-\d+)?)?$/;

function matchAgentMention(raw: string, agents: AgentProfile[]): { agent: AgentProfile; matchedLen: number } | null {
  const lower = raw.toLowerCase();
  const sorted = [...agents].sort((a, b) => Math.max(b.name.length, b.id.length) - Math.max(a.name.length, a.id.length));
  for (const ag of sorted) {
    for (const label of [ag.name, ag.id]) {
      const clean = (label || '').trim();
      if (!clean) continue;
      if (lower.startsWith(clean.toLowerCase())) {
        const after = raw.charAt(clean.length);
        if (!after || /[\s,.:;!?)\]"'/\u0E00-\u0E7F]/.test(after)) {
          return { agent: ag, matchedLen: clean.length };
        }
      }
    }
  }
  return null;
}

function renderInlineMarkdown(
  text: string,
  agents: AgentProfile[],
  onOpenFile?: (path: string) => void,
  onSelectAgent?: (agent: AgentProfile) => void,
  opts?: { httpLinksOnly?: boolean; onOpenURL?: (url: string) => void }
): React.ReactNode {
  const tokenRegex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g;
  const segments = text.split(tokenRegex);

  const renderPlainWithMentions = (chunk: string, baseKey: string) => {
    if (!agents.length || !chunk.includes('@')) return chunk;
    const out: React.ReactNode[] = [];
    let pos = 0;
    let piece = 0;
    while (pos < chunk.length) {
      const atIdx = chunk.indexOf('@', pos);
      if (atIdx < 0) {
        out.push(chunk.slice(pos));
        break;
      }
      if (atIdx > pos) out.push(chunk.slice(pos, atIdx));
      const matched = matchAgentMention(chunk.slice(atIdx + 1), agents);
      if (matched) {
        const ag = matched.agent;
        const av = profileToAvatarConfig(ag);
        const color = av.color;
        out.push(
          <button
            key={`${baseKey}-m-${piece++}`}
            type="button"
            onClick={() => onSelectAgent?.(ag)}
            title={`@${ag.name} · ${ag.role || ag.provider || 'Agent'}`}
            style={{ backgroundColor: `${color}20`, borderColor: `${color}55` }}
            className="mx-0.5 inline-flex items-center gap-1 rounded-full border py-0.5 pl-0.5 pr-2 align-middle text-[12px] font-semibold text-zinc-900 transition-transform hover:-translate-y-px dark:text-zinc-100"
          >
            <AgentAvatar avatar={av} size="xs" className="size-4" />
            <span>@{ag.name}</span>
          </button>
        );
        pos = atIdx + 1 + matched.matchedLen;
      } else {
        out.push('@');
        pos = atIdx + 1;
      }
    }
    return out;
  };

  return segments.map((seg, idx) => {
    if (!seg) return null;
    if (seg.startsWith('`') && seg.endsWith('`') && seg.length > 2) {
      const inner = seg.slice(1, -1);
      const isFile = onOpenFile && FILE_EXT_REGEX.test(inner.trim()) && (inner.includes('/') || inner.includes('.'));
      const cleanPath = inner.replace(/:\d+(?:-\d+)?$/, '');
      return (
        <InlineCode key={idx} onClick={isFile ? () => onOpenFile(cleanPath) : undefined}>
          {inner}
        </InlineCode>
      );
    }
    if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-zinc-950 dark:text-white">
          {renderPlainWithMentions(seg.slice(2, -2), `b${idx}`)}
        </strong>
      );
    }
    if (seg.startsWith('*') && seg.endsWith('*') && seg.length > 2) {
      return <em key={idx} className="italic text-zinc-700 dark:text-zinc-300">{seg.slice(1, -1)}</em>;
    }
    const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(seg);
    if (linkMatch) {
      const [, label, href] = linkMatch;
      const trimmedHref = href.trim();
      const isHttp = /^https?:\/\//i.test(trimmedHref);
      const isSafeUrl = opts?.httpLinksOnly ? isHttp : /^(https?:\/\/|\/|#)/i.test(trimmedHref);
      if (!isSafeUrl) return <React.Fragment key={idx}>{label}</React.Fragment>;
      return (
        <a
          key={idx}
          href={trimmedHref}
          target={isHttp ? '_blank' : undefined}
          rel={isHttp ? 'noopener noreferrer' : undefined}
          onClick={
            isHttp && opts?.onOpenURL
              ? (e) => {
                  e.preventDefault();
                  opts.onOpenURL?.(trimmedHref);
                }
              : undefined
          }
          className="font-medium text-sky-600 underline underline-offset-2 hover:text-sky-500 dark:text-sky-400"
        >
          {label}
        </a>
      );
    }
    return <React.Fragment key={idx}>{renderPlainWithMentions(seg, `t${idx}`)}</React.Fragment>;
  });
}

type ParsedBlock =
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'code'; language: string; code: string }
  | { type: 'blockquote'; variant?: 'note' | 'tip' | 'warning'; lines: string[] }
  | { type: 'ul'; items: Array<{ text: string; subItems: string[] }> }
  | { type: 'ol'; items: Array<{ text: string; subItems: string[] }> }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'hr' }
  | { type: 'paragraph'; text: string };

function parseMarkdownBlocks(source: string): ParsedBlock[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: ParsedBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const startI = i;
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) { i += 1; continue; }

    if (trimmed.startsWith('```')) {
      const language = trimmed.slice(3).trim() || 'text';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: 'code', language, code: codeLines.join('\n') });
      continue;
    }

    if (/^(-{3,}|\*{3,})$/.test(trimmed)) { blocks.push({ type: 'hr' }); i += 1; continue; }

    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const clampedLevel = Math.min(headingMatch[1].length, 3) as 1 | 2 | 3;
      blocks.push({ type: 'heading', level: clampedLevel, text: headingMatch[2] });
      i += 1;
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const first = quoteLines[0] ?? '';
      const alertMatch = /^\[!(NOTE|TIP|WARNING)\]\s*(.*)$/i.exec(first);
      if (alertMatch) {
        const variant = alertMatch[1].toLowerCase() as 'note' | 'tip' | 'warning';
        blocks.push({ type: 'blockquote', variant, lines: [alertMatch[2], ...quoteLines.slice(1)].filter(Boolean) });
      } else {
        blocks.push({ type: 'blockquote', lines: quoteLines });
      }
      continue;
    }

    if (trimmed.startsWith('|') && i + 1 < lines.length && /^\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1].trim())) {
      const splitCells = (row: string) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
      const headers = splitCells(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(splitCells(lines[i]));
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const items: Array<{ text: string; subItems: string[] }> = [];
      const baseIndentMatch = /^(\s*)/.exec(line);
      const baseIndent = baseIndentMatch ? baseIndentMatch[1].length : 0;
      while (i < lines.length) {
        const cur = lines[i];
        const curTrim = cur.trim();
        const curIndentMatch = /^(\s*)/.exec(cur);
        const curIndent = curIndentMatch ? curIndentMatch[1].length : 0;
        if (/^[-*]\s+/.test(curTrim) && curIndent >= baseIndent + 2 && items.length > 0) {
          items[items.length - 1].subItems.push(curTrim.replace(/^[-*]\s+/, ''));
          i += 1;
        } else if (/^[-*]\s+/.test(curTrim) && (items.length === 0 || curIndent < baseIndent + 2)) {
          items.push({ text: curTrim.replace(/^[-*]\s+/, ''), subItems: [] });
          i += 1;
        } else {
          break;
        }
      }
      if (items.length > 0) {
        blocks.push({ type: 'ul', items });
        continue;
      }
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: Array<{ text: string; subItems: string[] }> = [];
      while (i < lines.length) {
        const cur = lines[i];
        const curTrim = cur.trim();
        if (/^\s{2,}[-*]\s+/.test(cur) && items.length > 0) {
          items[items.length - 1].subItems.push(curTrim.replace(/^[-*]\s+/, ''));
          i += 1;
        } else if (/^\d+\.\s+/.test(curTrim)) {
          items.push({ text: curTrim.replace(/^\d+\.\s+/, ''), subItems: [] });
          i += 1;
        } else {
          break;
        }
      }
      if (items.length > 0) {
        blocks.push({ type: 'ol', items });
        continue;
      }
    }

    const paraLines: string[] = [];
    while (i < lines.length) {
      const curTrim = lines[i].trim();
      if (!curTrim || curTrim.startsWith('```') || /^#{1,6}\s+/.test(curTrim) || curTrim.startsWith('>') || /^[-*]\s+/.test(curTrim) || /^\d+\.\s+/.test(curTrim) || /^(-{3,}|\*{3,})$/.test(curTrim)) {
        break;
      }
      paraLines.push(lines[i]);
      i += 1;
    }
    if (i <= startI) {
      blocks.push({ type: 'paragraph', text: line });
      i = startI + 1;
    } else if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', text: paraLines.join('\n') });
    }
  }
  return blocks;
}

export function MarkdownContent({
  content,
  agents = [],
  onOpenFile,
  onSelectAgent,
  onOpenURL,
  httpLinksOnly = false,
  compact = false,
  className,
}: {
  content: string;
  agents?: AgentProfile[];
  onOpenFile?: (path: string) => void;
  onSelectAgent?: (agent: AgentProfile) => void;
  onOpenURL?: (url: string) => void;
  httpLinksOnly?: boolean;
  compact?: boolean;
  className?: string;
}) {
  const blocks = React.useMemo(() => parseMarkdownBlocks(content || ''), [content]);
  const textSizing = compact ? 'text-[0.9375rem] leading-[1.55]' : 'text-[0.96875rem] leading-[1.6]';
  const renderInline = (text: string) =>
    renderInlineMarkdown(text, agents, onOpenFile, onSelectAgent, { httpLinksOnly, onOpenURL });

  return (
    <div
      className={cn(
        compact ? 'space-y-2' : 'space-y-3.5',
        textSizing,
        'text-zinc-900 dark:text-zinc-100',
        className
      )}
    >
      {blocks.map((block, idx) => {
        switch (block.type) {
          case 'heading':
            if (block.level === 1) {
              return (
                <h3
                  key={idx}
                  className={cn(
                    compact ? 'text-[1.03125rem]' : 'text-[1.1875rem]',
                    'font-semibold text-zinc-950 dark:text-white'
                  )}
                >
                  {renderInline(block.text)}
                </h3>
              );
            }
            if (block.level === 2) {
              return (
                <h4
                  key={idx}
                  className={cn(
                    compact ? 'text-[0.96875rem]' : 'text-[1.0625rem]',
                    'font-semibold text-zinc-900 dark:text-zinc-100'
                  )}
                >
                  {renderInline(block.text)}
                </h4>
              );
            }
            return (
              <h5
                key={idx}
                className={cn(
                  compact ? 'text-[0.9375rem]' : 'text-[0.96875rem]',
                  'font-semibold text-zinc-800 dark:text-zinc-200'
                )}
              >
                {renderInline(block.text)}
              </h5>
            );
          case 'code':
            return <MdCodeBlock key={idx} language={block.language} code={block.code} />;
          case 'blockquote':
            if (block.variant) {
              return (
                <Callout key={idx} variant={block.variant}>
                  {block.lines.map((l, lIdx) => <p key={lIdx}>{renderInline(l)}</p>)}
                </Callout>
              );
            }
            return (
              <blockquote key={idx} className={cn('border-l-2 border-zinc-300 pl-4 italic text-zinc-600 dark:border-zinc-700 dark:text-zinc-300', textSizing)}>
                {block.lines.map((l, lIdx) => <p key={lIdx}>{renderInline(l)}</p>)}
              </blockquote>
            );
          case 'ul':
            return (
              <ul
                key={idx}
                className={cn(
                  'list-disc pl-5 text-zinc-800 dark:text-zinc-200',
                  compact ? 'space-y-1' : 'space-y-2',
                  textSizing
                )}
              >
                {block.items.map((item, iIdx) => (
                  <li key={iIdx} className={compact ? 'space-y-0.5' : 'space-y-1'}>
                    <span>{renderInline(item.text)}</span>
                    {item.subItems.length > 0 && (
                      <ul className="list-disc space-y-1 pl-4 text-[0.9375rem] text-zinc-600 dark:text-zinc-300">
                        {item.subItems.map((sub, sIdx) => <li key={sIdx}>{renderInline(sub)}</li>)}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            );
          case 'ol':
            return (
              <ol
                key={idx}
                className={cn(
                  'list-decimal pl-5 text-zinc-800 dark:text-zinc-200',
                  compact ? 'space-y-1' : 'space-y-2',
                  textSizing
                )}
              >
                {block.items.map((item, iIdx) => (
                  <li key={iIdx} className={cn('pl-1', compact ? 'space-y-0.5' : 'space-y-1')}>
                    <span>{renderInline(item.text)}</span>
                    {item.subItems.length > 0 && (
                      <ul className="list-disc space-y-1 pl-4 text-[0.9375rem] text-zinc-600 dark:text-zinc-300">
                        {item.subItems.map((sub, sIdx) => <li key={sIdx}>{renderInline(sub)}</li>)}
                      </ul>
                    )}
                  </li>
                ))}
              </ol>
            );
          case 'table':
            return (
              <div key={idx} className="overflow-hidden rounded-xl border border-zinc-200/80 dark:border-white/[0.08]">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[0.875rem] tabular-nums">
                    <thead className="border-b border-zinc-200/80 bg-zinc-50 text-zinc-700 dark:border-white/[0.06] dark:bg-[#16161b] dark:text-zinc-200">
                      <tr>
                        {block.headers.map((h, hIdx) => <th key={hIdx} className="px-3.5 py-2.5 font-semibold whitespace-nowrap">{renderInline(h)}</th>)}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-200/70 bg-white dark:divide-white/[0.05] dark:bg-[#111114]">
                      {block.rows.map((row, rIdx) => (
                        <tr key={rIdx}>
                          {row.map((cell, cIdx) => <td key={cIdx} className="px-3.5 py-2.5 text-zinc-700 dark:text-zinc-200">{renderInline(cell)}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          case 'hr':
            return <hr key={idx} className="border-zinc-200/80 dark:border-white/[0.08]" />;
          default:
            return (
              <p key={idx} className={cn('whitespace-pre-wrap text-zinc-900 dark:text-zinc-100', textSizing)}>
                {renderInline(block.text)}
              </p>
            );
        }
      })}
    </div>
  );
}
