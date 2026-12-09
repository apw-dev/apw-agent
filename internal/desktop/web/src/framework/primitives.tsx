import * as React from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  Terminal,
  WrapText,
} from 'lucide-react';

export function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(' ');
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'accent';
  size?: 'sm' | 'md';
}

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  type = 'button',
  ...props
}: ButtonProps) {
  const variantClasses: Record<NonNullable<ButtonProps['variant']>, string> = {
    primary:
      'bg-zinc-900 text-white border-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-100 dark:hover:bg-zinc-200',
    accent:
      'bg-blue-600 text-white border-blue-600 hover:bg-blue-700 dark:bg-blue-600 dark:border-blue-600 dark:hover:bg-blue-500',
    secondary:
      'bg-white text-zinc-800 border-zinc-200 hover:bg-zinc-50 hover:border-zinc-300 dark:bg-zinc-900 dark:text-zinc-200 dark:border-zinc-800 dark:hover:bg-zinc-800',
    ghost:
      'bg-transparent text-zinc-600 border-transparent hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-100',
    danger:
      'bg-white text-red-700 border-red-200 hover:bg-red-50 dark:bg-red-950/30 dark:text-red-300 dark:border-red-900/60 dark:hover:bg-red-950/60',
  };

  const sizeClasses: Record<NonNullable<ButtonProps['size']>, string> = {
    sm: 'h-8 px-3 text-xs gap-1.5',
    md: 'h-10 px-4 text-sm gap-2',
  };

  return (
    <button
      type={type}
      className={cn(
        'inline-flex items-center justify-center rounded-lg border font-medium whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-50 disabled:pointer-events-none',
        variantClasses[variant],
        sizeClasses[size],
        className
      )}
      {...props}
    />
  );
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
}: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (val: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        'inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-zinc-100/80 p-1 overflow-x-auto max-w-full no-scrollbar dark:border-zinc-800 dark:bg-zinc-900',
        className
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-all duration-150',
              active
                ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-800 dark:text-white'
                : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
            )}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

const TS_KEYWORDS = new Set([
  'import', 'export', 'from', 'default', 'async', 'await', 'function',
  'const', 'let', 'var', 'return', 'if', 'else', 'for', 'while',
  'switch', 'case', 'break', 'new', 'type', 'interface', 'extends',
  'implements', 'typeof', 'as', 'true', 'false', 'null', 'undefined',
  'try', 'catch', 'func', 'package', 'struct', 'go', 'defer',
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
    if (/error|err_|fail/i.test(line)) {
      return <span className="text-rose-400">{line}</span>;
    }
    if (/pass|done|ready|ok|✓/i.test(line)) {
      return <span className="text-emerald-400">{line}</span>;
    }
    return <span className="text-zinc-300">{line}</span>;
  }

  const tokenRegex =
    /(\/\/.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*\b|[^\s\w]+)/gm;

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

    if (tok.startsWith('//')) {
      nodes.push(<span key={key++} className="text-zinc-500 italic">{tok}</span>);
    } else if (
      (tok.startsWith('"') && tok.endsWith('"')) ||
      (tok.startsWith("'") && tok.endsWith("'")) ||
      (tok.startsWith('`') && tok.endsWith('`'))
    ) {
      nodes.push(<span key={key++} className="text-sky-300">{tok}</span>);
    } else if (/^\d/.test(tok)) {
      nodes.push(<span key={key++} className="text-amber-300">{tok}</span>);
    } else if (TS_KEYWORDS.has(tok)) {
      nodes.push(<span key={key++} className="text-rose-400">{tok}</span>);
    } else if (/^[A-Z][\w$]*$/.test(tok)) {
      nodes.push(<span key={key++} className="text-purple-400">{tok}</span>);
    } else if (/^[a-z_$][\w$]*$/.test(tok) && nextChar === '(') {
      nodes.push(<span key={key++} className="text-purple-300">{tok}</span>);
    } else if (/^[a-z_$][\w$]*$/.test(tok) && nextChar === ':') {
      nodes.push(<span key={key++} className="text-zinc-200">{tok}</span>);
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

export interface CodeBlockProps {
  code: string;
  filename?: string;
  showHeader?: boolean;
  showLineNumbers?: boolean;
  highlightLines?: number[];
  mode?: 'code' | 'diff' | 'terminal';
  defaultWrap?: boolean;
  className?: string;
}

export function CodeBlock({
  code,
  filename,
  showHeader = true,
  showLineNumbers = true,
  highlightLines = [],
  mode = 'code',
  defaultWrap = false,
  className,
}: CodeBlockProps) {
  const [copied, setCopied] = React.useState(false);
  const [wrapped, setWrapped] = React.useState(defaultWrap);

  const highlightSet = React.useMemo(() => new Set(highlightLines), [highlightLines]);
  const lines = React.useMemo(() => code.replace(/\n$/, '').split('\n'), [code]);

  const handleCopy = React.useCallback(() => {
    const finish = () => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(code).then(finish).catch(() => {
        fallbackCopy(code);
        finish();
      });
    } else {
      fallbackCopy(code);
      finish();
    }
  }, [code]);

  const handleDownload = React.useCallback(() => {
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename ? filename.split('/').pop() || 'snippet.txt' : 'snippet.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [code, filename]);

  return (
    <div
      className={cn(
        'overflow-hidden rounded-xl border border-zinc-800 bg-[#141417] text-zinc-100',
        className
      )}
    >
      {showHeader && (
        <div className="flex items-center justify-between gap-3 border-b border-zinc-800/80 bg-[#18181b] px-4 py-2">
          <div className="flex min-w-0 items-center gap-2">
            {mode === 'terminal' ? (
              <Terminal className="size-4 shrink-0 text-zinc-400" strokeWidth={1.75} />
            ) : (
              <FileCode2 className="size-4 shrink-0 text-zinc-400" strokeWidth={1.75} />
            )}
            <span className="truncate font-mono text-xs font-medium text-zinc-200">
              {filename || (mode === 'terminal' ? 'terminal' : 'snippet.ts')}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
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
              title="Download file"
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
      )}

      <div className="overflow-x-auto py-3">
        <code
          className={cn(
            'block font-mono text-[12.5px] leading-[1.65]',
            wrapped ? 'whitespace-pre-wrap break-words' : 'whitespace-pre min-w-max'
          )}
        >
          {lines.map((line, index) => {
            const lineNum = index + 1;
            const isHighlighted = highlightSet.has(lineNum);
            const isDiffAdd = mode === 'diff' && line.startsWith('+') && !line.startsWith('+++');
            const isDiffDel = mode === 'diff' && line.startsWith('-') && !line.startsWith('---');
            return (
              <div
                key={lineNum}
                className={cn(
                  'flex px-4',
                  isHighlighted && 'bg-white/[0.06]',
                  isDiffAdd && 'bg-emerald-500/10',
                  isDiffDel && 'bg-rose-500/10'
                )}
              >
                {showLineNumbers && (
                  <span
                    aria-hidden="true"
                    className={cn(
                      'mr-5 w-8 shrink-0 select-none text-right tabular-nums',
                      isDiffAdd ? 'text-emerald-500/80' : isDiffDel ? 'text-rose-500/80' : 'text-zinc-600'
                    )}
                  >
                    {lineNum}
                  </span>
                )}
                <span className={cn('flex-1', isDiffAdd && 'text-emerald-300', isDiffDel && 'text-rose-300')}>
                  {isDiffAdd || isDiffDel ? line : tokenizeLine(line, mode)}
                </span>
              </div>
            );
          })}
        </code>
      </div>
    </div>
  );
}

function fallbackCopy(text: string) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
  } catch {
    // ignore
  }
  document.body.removeChild(ta);
}

export function CollapsibleRow({
  title,
  meta,
  icon,
  open,
  onToggle,
  children,
}: {
  title: React.ReactNode;
  meta?: React.ReactNode;
  icon?: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="border-b border-zinc-200 last:border-b-0 bg-white dark:border-zinc-800 dark:bg-zinc-900">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-800/70"
      >
        <span className="flex min-w-0 items-center gap-2.5">
          {icon}
          <span className="truncate font-medium text-zinc-900 dark:text-zinc-100">{title}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2 font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
          {meta}
          {open ? (
            <ChevronDown className="size-4 text-zinc-400" strokeWidth={1.75} />
          ) : (
            <ChevronRight className="size-4 text-zinc-400" strokeWidth={1.75} />
          )}
        </span>
      </button>
      {open && (
        <div className="border-t border-dashed border-zinc-200 bg-zinc-50 px-4 py-3 text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200">
          {children}
        </div>
      )}
    </div>
  );
}

export function ResizeHandle({
  side,
  onResize,
  label,
}: {
  side: 'left' | 'right';
  onResize: (deltaX: number) => void;
  label: string;
}) {
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    let lastX = startX;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - lastX;
      lastX = ev.clientX;
      onResize(side === 'left' ? dx : -dx);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') onResize(side === 'left' ? -16 : 16);
        if (e.key === 'ArrowRight') onResize(side === 'left' ? 16 : -16);
      }}
      className="hidden lg:block w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-blue-500/40 focus-visible:bg-blue-500/60"
    />
  );
}
