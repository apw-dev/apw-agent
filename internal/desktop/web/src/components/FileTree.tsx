import * as React from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FileCode2,
  Folder,
  FolderOpen,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { cn } from '../framework/primitives';
import type { FileDiff } from '../lib/diff';
import { inDesktopShell, revealInExplorer } from '../lib/shell';
import type { LangMode } from '../types/workspace';

export interface FileTreeProps {
  lang: LangMode;
  files: string[];
  selectedFilePath?: string;
  openSeq?: number;
  diffFiles?: FileDiff[];
  onSelectFile: (path: string) => void | Promise<void>;
  onRefreshFiles?: () => void | Promise<void>;
  className?: string;
}

interface FileLeaf {
  name: string;
  path: string;
}

interface DirNode {
  name: string;
  path: string;
  dirs: DirNode[];
  files: FileLeaf[];
  totalFiles: number;
}

interface MutableDirNode {
  name: string;
  path: string;
  dirs: Map<string, MutableDirNode>;
  files: FileLeaf[];
  totalFiles: number;
}

interface TreeRow {
  kind: 'dir' | 'file';
  name: string;
  path: string;
  depth: number;
  fileCount?: number;
}

interface TreeContextMenuState {
  kind: 'dir' | 'file';
  path: string;
  name: string;
  x: number;
  y: number;
  triggerRowKey: string;
}

const MENU_MARGIN = 8;
const DEFAULT_MENU_WIDTH = 210;
const DEFAULT_MENU_HEIGHT = 160;

function normalizeTreePath(raw: string): string {
  return raw
    .replace(/\\/g, '/')
    .trim()
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '');
}

function finalizeDirNode(node: MutableDirNode): DirNode {
  const dirs = Array.from(node.dirs.values())
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(finalizeDirNode);
  const files = [...node.files].sort((a, b) => a.name.localeCompare(b.name));
  return {
    name: node.name,
    path: node.path,
    dirs,
    files,
    totalFiles: node.totalFiles,
  };
}

function buildSortedTree(paths: string[]): DirNode {
  const root: MutableDirNode = {
    name: '',
    path: '',
    dirs: new Map(),
    files: [],
    totalFiles: 0,
  };
  const seen = new Set<string>();

  for (const raw of paths) {
    const clean = normalizeTreePath(raw);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);

    const parts = clean.split('/').filter(Boolean);
    if (parts.length === 0) continue;

    let curr = root;
    curr.totalFiles += 1;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const seg = parts[i];
      const subPath = parts.slice(0, i + 1).join('/');
      let next = curr.dirs.get(seg);
      if (!next) {
        next = {
          name: seg,
          path: subPath,
          dirs: new Map(),
          files: [],
          totalFiles: 0,
        };
        curr.dirs.set(seg, next);
      }
      next.totalFiles += 1;
      curr = next;
    }

    const fileName = parts[parts.length - 1];
    curr.files.push({ name: fileName, path: clean });
  }

  return finalizeDirNode(root);
}

function isDirCollapsed(
  dirPath: string,
  isFiltering: boolean,
  collapsedDirs: Record<string, boolean>
): boolean {
  if (isFiltering) return false;
  if (Object.prototype.hasOwnProperty.call(collapsedDirs, dirPath)) {
    return Boolean(collapsedDirs[dirPath]);
  }
  return dirPath.includes('/');
}

function flattenVisibleRows(
  root: DirNode,
  isFiltering: boolean,
  collapsedDirs: Record<string, boolean>
): TreeRow[] {
  const out: TreeRow[] = [];

  function walk(node: DirNode, depth: number) {
    for (const dir of node.dirs) {
      out.push({
        kind: 'dir',
        name: dir.name,
        path: dir.path,
        depth,
        fileCount: dir.totalFiles,
      });
      if (!isDirCollapsed(dir.path, isFiltering, collapsedDirs)) {
        walk(dir, depth + 1);
      }
    }
    for (const file of node.files) {
      out.push({
        kind: 'file',
        name: file.name,
        path: file.path,
        depth,
      });
    }
  }

  walk(root, 0);
  return out;
}

function clampMenuPosition(
  rawX: number,
  rawY: number,
  menuWidth: number,
  menuHeight: number
): { left: number; top: number } {
  if (typeof window === 'undefined') {
    return { left: rawX, top: rawY };
  }
  const vw = window.innerWidth || 1024;
  const vh = window.innerHeight || 768;
  const maxLeft = Math.max(MENU_MARGIN, vw - menuWidth - MENU_MARGIN);
  const maxTop = Math.max(MENU_MARGIN, vh - menuHeight - MENU_MARGIN);
  return {
    left: Math.max(MENU_MARGIN, Math.min(rawX, maxLeft)),
    top: Math.max(MENU_MARGIN, Math.min(rawY, maxTop)),
  };
}

function fallbackCopyText(text: string) {
  if (typeof document === 'undefined') return;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
  } catch {
    // ignore clipboard fallback errors
  }
  document.body.removeChild(ta);
}

function copyToClipboard(text: string) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).catch(() => {
      fallbackCopyText(text);
    });
    return;
  }
  fallbackCopyText(text);
}

export function FileTree({
  lang,
  files,
  selectedFilePath = '',
  openSeq = 0,
  diffFiles = [],
  onSelectFile,
  onRefreshFiles,
  className,
}: FileTreeProps) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const [filterText, setFilterText] = React.useState('');
  const [collapsedDirs, setCollapsedDirs] = React.useState<Record<string, boolean>>({});
  const [refreshing, setRefreshing] = React.useState(false);
  const [focusedRowKey, setFocusedRowKey] = React.useState<string>('');
  const [ctxMenu, setCtxMenu] = React.useState<TreeContextMenuState | null>(null);
  const [menuPos, setMenuPos] = React.useState<{ left: number; top: number } | null>(null);

  const rowRefs = React.useRef<Map<string, HTMLButtonElement>>(new Map());
  const menuRef = React.useRef<HTMLDivElement | null>(null);

  const normalizedSelectedPath = React.useMemo(
    () => normalizeTreePath(selectedFilePath),
    [selectedFilePath]
  );

  const normalizedFiles = React.useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const raw of files) {
      const clean = normalizeTreePath(raw);
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    }
    return out;
  }, [files]);

  const baseTree = React.useMemo(() => buildSortedTree(normalizedFiles), [normalizedFiles]);

  const trimmedQuery = filterText.trim().toLowerCase();
  const isFiltering = trimmedQuery.length > 0;

  const activeTree = React.useMemo(() => {
    if (!isFiltering) return baseTree;
    const matched = normalizedFiles.filter((p) => p.toLowerCase().includes(trimmedQuery));
    return buildSortedTree(matched);
  }, [baseTree, isFiltering, normalizedFiles, trimmedQuery]);

  const visibleRows = React.useMemo(
    () => flattenVisibleRows(activeTree, isFiltering, collapsedDirs),
    [activeTree, isFiltering, collapsedDirs]
  );

  const diffStatsByFile = React.useMemo(() => {
    const map = new Map<string, { added: number; deleted: number }>();
    for (const df of diffFiles) {
      if (df.unchanged) continue;
      const clean = normalizeTreePath(df.file);
      if (!clean) continue;
      map.set(clean, { added: df.added, deleted: df.deleted });
    }
    return map;
  }, [diffFiles]);

  // Expand all ancestor directories whenever a file is opened (from tree, diff, search, or chat).
  const prevOpenTriggerRef = React.useRef<{ path: string; seq: number }>({
    path: '',
    seq: -1,
  });

  React.useEffect(() => {
    const prev = prevOpenTriggerRef.current;
    if (!normalizedSelectedPath) {
      prevOpenTriggerRef.current = { path: '', seq: openSeq };
      return;
    }
    if (normalizedSelectedPath === prev.path && openSeq === prev.seq) {
      return;
    }
    prevOpenTriggerRef.current = { path: normalizedSelectedPath, seq: openSeq };
    setFocusedRowKey(`file:${normalizedSelectedPath}`);

    const parts = normalizedSelectedPath.split('/').filter(Boolean);
    if (parts.length <= 1) return;

    setCollapsedDirs((curr) => {
      let changed = false;
      const next = { ...curr };
      for (let i = 1; i < parts.length; i += 1) {
        const ancestor = parts.slice(0, i).join('/');
        const collapsedNow = Object.prototype.hasOwnProperty.call(curr, ancestor)
          ? Boolean(curr[ancestor])
          : ancestor.includes('/');
        if (collapsedNow) {
          next[ancestor] = false;
          changed = true;
        }
      }
      return changed ? next : curr;
    });
  }, [normalizedSelectedPath, openSeq]);

  const focusRowByKey = React.useCallback((rowKey: string) => {
    setFocusedRowKey(rowKey);
    const el = rowRefs.current.get(rowKey);
    if (el) {
      el.focus();
    }
  }, []);

  const toggleDir = React.useCallback(
    (dirPath: string) => {
      if (isFiltering) return;
      setCollapsedDirs((curr) => ({
        ...curr,
        [dirPath]: !isDirCollapsed(dirPath, false, curr),
      }));
    },
    [isFiltering]
  );

  const setDirCollapsed = React.useCallback((dirPath: string, collapsed: boolean) => {
    setCollapsedDirs((curr) => ({
      ...curr,
      [dirPath]: collapsed,
    }));
  }, []);

  const openContextMenuAt = React.useCallback(
    (row: TreeRow, rowKey: string, x: number, y: number) => {
      setFocusedRowKey(rowKey);
      setMenuPos(null);
      setCtxMenu({
        kind: row.kind,
        path: row.path,
        name: row.name,
        x,
        y,
        triggerRowKey: rowKey,
      });
    },
    []
  );

  const handleRowContextMenu = React.useCallback(
    (e: React.MouseEvent<HTMLButtonElement>, row: TreeRow, rowKey: string) => {
      e.preventDefault();
      e.stopPropagation();
      openContextMenuAt(row, rowKey, e.clientX, e.clientY);
    },
    [openContextMenuAt]
  );

  const handleRowKeyDown = React.useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>, row: TreeRow, index: number, rowKey: string) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const next = visibleRows[index + 1];
        if (next) focusRowByKey(`${next.kind}:${next.path}`);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        const prev = visibleRows[index - 1];
        if (prev) focusRowByKey(`${prev.kind}:${prev.path}`);
        return;
      }
      if (e.key === 'Home') {
        e.preventDefault();
        const first = visibleRows[0];
        if (first) focusRowByKey(`${first.kind}:${first.path}`);
        return;
      }
      if (e.key === 'End') {
        e.preventDefault();
        const last = visibleRows[visibleRows.length - 1];
        if (last) focusRowByKey(`${last.kind}:${last.path}`);
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (row.kind === 'dir') {
          if (!isFiltering && isDirCollapsed(row.path, false, collapsedDirs)) {
            setDirCollapsed(row.path, false);
          } else {
            const child = visibleRows[index + 1];
            if (child && child.depth > row.depth) {
              focusRowByKey(`${child.kind}:${child.path}`);
            }
          }
        }
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (row.kind === 'dir' && !isFiltering && !isDirCollapsed(row.path, false, collapsedDirs)) {
          setDirCollapsed(row.path, true);
          return;
        }
        if (row.depth > 0) {
          const parentPath = row.path.split('/').slice(0, -1).join('/');
          if (parentPath) {
            focusRowByKey(`dir:${parentPath}`);
          }
        }
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setFocusedRowKey(rowKey);
        if (row.kind === 'dir') {
          toggleDir(row.path);
        } else {
          void onSelectFile(row.path);
        }
        return;
      }
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
        e.preventDefault();
        e.stopPropagation();
        const rect = e.currentTarget.getBoundingClientRect();
        openContextMenuAt(row, rowKey, rect.left + 24, rect.bottom - 4);
      }
    },
    [
      collapsedDirs,
      focusRowByKey,
      isFiltering,
      onSelectFile,
      openContextMenuAt,
      setDirCollapsed,
      toggleDir,
      visibleRows,
    ]
  );

  // Measure and clamp context menu within viewport before paint.
  React.useLayoutEffect(() => {
    if (!ctxMenu) {
      setMenuPos(null);
      return;
    }
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = rect.width > 0 ? rect.width : DEFAULT_MENU_WIDTH;
    const height = rect.height > 0 ? rect.height : DEFAULT_MENU_HEIGHT;
    setMenuPos(clampMenuPosition(ctxMenu.x, ctxMenu.y, width, height));
  }, [ctxMenu]);

  // Dismiss context menu on outside click, Escape, scroll, or window resize.
  React.useEffect(() => {
    if (!ctxMenu) return;

    const triggerKey = ctxMenu.triggerRowKey;
    const firstItem = menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]');
    firstItem?.focus();

    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      setCtxMenu(null);
    };

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setCtxMenu(null);
        focusRowByKey(triggerKey);
      }
    };

    const handleGlobalScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      setCtxMenu(null);
    };

    const handleResize = () => {
      setCtxMenu(null);
    };

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('click', handleOutside);
    window.addEventListener('keydown', handleGlobalKeyDown, true);
    window.addEventListener('scroll', handleGlobalScroll, true);
    window.addEventListener('resize', handleResize);

    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('click', handleOutside);
      window.removeEventListener('keydown', handleGlobalKeyDown, true);
      window.removeEventListener('scroll', handleGlobalScroll, true);
      window.removeEventListener('resize', handleResize);
    };
  }, [ctxMenu, focusRowByKey]);

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') || []);
    if (items.length === 0) return;
    const idx = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      items[(idx + 1) % items.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      items[idx <= 0 ? items.length - 1 : idx - 1]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (e.key === 'Tab') {
      setCtxMenu(null);
    }
  };

  const handleRefresh = async () => {
    if (!onRefreshFiles || refreshing) return;
    setRefreshing(true);
    try {
      await onRefreshFiles();
    } finally {
      setRefreshing(false);
    }
  };

  // Determine which treeitem receives tabIndex=0 (roving tabindex).
  const activeTabKey = React.useMemo(() => {
    if (visibleRows.length === 0) return '';
    if (focusedRowKey && visibleRows.some((r) => `${r.kind}:${r.path}` === focusedRowKey)) {
      return focusedRowKey;
    }
    if (normalizedSelectedPath && visibleRows.some((r) => r.kind === 'file' && r.path === normalizedSelectedPath)) {
      return `file:${normalizedSelectedPath}`;
    }
    return `${visibleRows[0].kind}:${visibleRows[0].path}`;
  }, [focusedRowKey, normalizedSelectedPath, visibleRows]);

  const showExplorerAction = ctxMenu ? inDesktopShell() : false;
  const resolvedMenuPos = ctxMenu
    ? menuPos ?? clampMenuPosition(ctxMenu.x, ctxMenu.y, DEFAULT_MENU_WIDTH, DEFAULT_MENU_HEIGHT)
    : null;

  return (
    <div
      data-testid="files-tree-view"
      className={cn('flex min-h-0 flex-1 flex-col', className)}
    >
      {/* Header & Refresh */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-3.5 pt-2.5 pb-1.5">
        <span className="text-[12px] font-semibold text-zinc-700 dark:text-zinc-200">
          {tr('Repository Files', 'ไฟล์ในโปรเจกต์')}{' '}
          <span className="font-mono text-[11px] font-normal tabular-nums text-zinc-400 dark:text-zinc-500">
            ({normalizedFiles.length})
          </span>
        </span>
        {onRefreshFiles && (
          <button
            type="button"
            data-testid="file-tree-refresh-btn"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
            title={tr('Refresh file list', 'รีเฟรชรายการไฟล์')}
            aria-label={tr('Refresh file list', 'รีเฟรชรายการไฟล์')}
            className="rounded-md p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-50 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} />
          </button>
        )}
      </div>

      {/* Filter Bar */}
      <div className="shrink-0 border-b border-zinc-200/80 px-3.5 pb-2 dark:border-zinc-800/80">
        <div className="flex h-8 items-center gap-1.5 rounded-lg border border-zinc-200/80 bg-zinc-50/70 px-2.5 transition-colors focus-within:border-sky-500/60 dark:border-zinc-800/80 dark:bg-zinc-900/60">
          <Search className="size-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" />
          <input
            type="text"
            data-testid="file-tree-filter"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder={tr('Filter files…', 'ค้นหาไฟล์…')}
            aria-label={tr('Filter files', 'ค้นหาไฟล์')}
            className="min-w-0 flex-1 bg-transparent text-[12px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />
          {filterText && (
            <button
              type="button"
              data-testid="file-tree-filter-clear"
              onClick={() => setFilterText('')}
              title={tr('Clear filter', 'ล้างคำค้นหา')}
              aria-label={tr('Clear filter', 'ล้างคำค้นหา')}
              className="rounded p-0.5 text-zinc-400 hover:bg-zinc-200/70 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      </div>

      {/* Tree */}
      <div
        role="tree"
        data-testid="file-tree-list"
        aria-label={tr('Workspace file tree', 'โครงสร้างไฟล์ในโปรเจกต์')}
        className="min-h-0 flex-1 overflow-y-auto px-2 py-1.5"
      >
        {visibleRows.length === 0 ? (
          <div
            data-testid="file-tree-empty"
            className="px-2 py-6 text-center text-[12px] text-zinc-500 dark:text-zinc-400"
          >
            {normalizedFiles.length === 0
              ? tr('No files in workspace.', 'ไม่พบไฟล์ในโปรเจกต์')
              : tr('No files match your filter.', 'ไม่พบไฟล์ที่ตรงกับคำค้นหา')}
          </div>
        ) : (
          visibleRows.map((row, index) => {
            const rowKey = `${row.kind}:${row.path}`;
            if (row.kind === 'dir') {
              const collapsed = isDirCollapsed(row.path, isFiltering, collapsedDirs);
              return (
                <button
                  key={rowKey}
                  ref={(el) => {
                    if (el) rowRefs.current.set(rowKey, el);
                    else rowRefs.current.delete(rowKey);
                  }}
                  type="button"
                  role="treeitem"
                  aria-level={row.depth + 1}
                  aria-expanded={!collapsed}
                  aria-selected={false}
                  tabIndex={activeTabKey === rowKey ? 0 : -1}
                  data-testid="tree-dir-row"
                  data-dir-path={row.path}
                  title={row.path}
                  style={{ paddingLeft: `${8 + row.depth * 14}px` }}
                  onClick={() => {
                    setFocusedRowKey(rowKey);
                    toggleDir(row.path);
                  }}
                  onKeyDown={(e) => handleRowKeyDown(e, row, index, rowKey)}
                  onContextMenu={(e) => handleRowContextMenu(e, row, rowKey)}
                  className="flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-[12px] font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
                >
                  <span className="inline-flex shrink-0 items-center text-zinc-400 dark:text-zinc-500">
                    {collapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                  </span>
                  <span className="inline-flex shrink-0 items-center text-zinc-400 dark:text-zinc-500">
                    {collapsed ? <Folder className="size-3.5" /> : <FolderOpen className="size-3.5" />}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{row.name}</span>
                  <span
                    data-testid="tree-dir-count"
                    className="shrink-0 font-mono text-[10.5px] tabular-nums text-zinc-400 dark:text-zinc-500"
                  >
                    {row.fileCount}
                  </span>
                </button>
              );
            }

            const isSelected = normalizedSelectedPath === row.path;
            const diff = diffStatsByFile.get(row.path);
            return (
              <button
                key={rowKey}
                ref={(el) => {
                  if (el) rowRefs.current.set(rowKey, el);
                  else rowRefs.current.delete(rowKey);
                }}
                type="button"
                role="treeitem"
                aria-level={row.depth + 1}
                aria-selected={isSelected}
                tabIndex={activeTabKey === rowKey ? 0 : -1}
                data-testid="tree-file-row"
                data-file-path={row.path}
                title={row.path}
                style={{ paddingLeft: `${22 + row.depth * 14}px` }}
                onClick={() => {
                  setFocusedRowKey(rowKey);
                  void onSelectFile(row.path);
                }}
                onKeyDown={(e) => handleRowKeyDown(e, row, index, rowKey)}
                onContextMenu={(e) => handleRowContextMenu(e, row, rowKey)}
                className={cn(
                  'flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-[12px] transition-colors',
                  isSelected
                    ? 'bg-sky-500/12 font-medium text-sky-600 dark:text-sky-300'
                    : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/60'
                )}
              >
                <FileCode2
                  className={cn(
                    'size-3.5 shrink-0',
                    isSelected ? 'text-sky-500 dark:text-sky-300' : 'text-zinc-400 dark:text-zinc-500'
                  )}
                />
                <span className="min-w-0 flex-1 truncate font-mono">{row.name}</span>
                {diff && (
                  <span
                    data-testid="tree-diff-badge"
                    className="inline-flex shrink-0 items-center gap-1 font-mono text-[10.5px] font-semibold tabular-nums"
                  >
                    <span className="text-emerald-600 dark:text-emerald-400">+{diff.added}</span>
                    <span className="text-rose-500 dark:text-rose-400">-{diff.deleted}</span>
                  </span>
                )}
              </button>
            );
          })
        )}
      </div>

      {/* Tree Row Context Menu */}
      {ctxMenu && resolvedMenuPos && (
        <div
          ref={menuRef}
          role="menu"
          data-testid="file-tree-context-menu"
          aria-label={tr('File actions', 'คำสั่งจัดการไฟล์')}
          onKeyDown={handleMenuKeyDown}
          style={{ left: `${resolvedMenuPos.left}px`, top: `${resolvedMenuPos.top}px` }}
          className="fixed z-50 min-w-[180px] rounded-xl border border-zinc-200/80 bg-white p-1 shadow-lg dark:border-zinc-800/80 dark:bg-[#141419]"
        >
          {ctxMenu.kind === 'file' && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const targetPath = ctxMenu.path;
                setCtxMenu(null);
                void onSelectFile(targetPath);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-zinc-700 transition-colors hover:bg-zinc-100 focus:bg-zinc-100 focus:outline-none dark:text-zinc-200 dark:hover:bg-zinc-800/70 dark:focus:bg-zinc-800/70"
            >
              <FileCode2 className="size-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" />
              <span>{tr('Open', 'เปิดไฟล์')}</span>
            </button>
          )}
          {showExplorerAction && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const targetPath = ctxMenu.path;
                setCtxMenu(null);
                void revealInExplorer(targetPath);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-zinc-700 transition-colors hover:bg-zinc-100 focus:bg-zinc-100 focus:outline-none dark:text-zinc-200 dark:hover:bg-zinc-800/70 dark:focus:bg-zinc-800/70"
            >
              <ExternalLink className="size-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" />
              <span>{tr('Show in Explorer', 'แสดงใน Explorer')}</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              copyToClipboard(ctxMenu.path);
              setCtxMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-zinc-700 transition-colors hover:bg-zinc-100 focus:bg-zinc-100 focus:outline-none dark:text-zinc-200 dark:hover:bg-zinc-800/70 dark:focus:bg-zinc-800/70"
          >
            <Copy className="size-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" />
            <span>{tr('Copy path', 'คัดลอกพาธ')}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              copyToClipboard(ctxMenu.name);
              setCtxMenu(null);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-zinc-700 transition-colors hover:bg-zinc-100 focus:bg-zinc-100 focus:outline-none dark:text-zinc-200 dark:hover:bg-zinc-800/70 dark:focus:bg-zinc-800/70"
          >
            <Copy className="size-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" />
            <span>{tr('Copy name', 'คัดลอกชื่อ')}</span>
          </button>
        </div>
      )}
    </div>
  );
}
