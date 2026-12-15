import * as React from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ExternalLink,
  FileCode2,
  FolderTree,
  GitCommit,
  Info,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { Button, CodeBlock, cn } from '../framework/primitives';
import { isCancelledStatus, isDiscardableStatus, isReadyStatus, type ApprovalsPayload, type StatusPayload, type TaskJob, type TerminalStatePayload } from '../lib/api';
import { parseUnifiedDiff } from '../lib/diff';
import type { LangMode } from '../types/workspace';
import { FileTree } from './FileTree';

export interface SelectedFileState {
  path: string;
  content: string;
  source?: string;
  loading?: boolean;
  binary?: boolean;
  truncated?: boolean;
  error?: string;
}

export function ReviewPanel({
  lang,
  status,
  job,
  approvals,
  repoFiles,
  selectedFilePath,
  selectedFileContent,
  selectedFile,
  selectedFileOpenSeq = 0,
  onSelectFile,
  onCloseFile,
  onRefreshFiles,
  onApplyJob,
  applying = false,
  applyError = '',
  onClearApplyError,
  onDiscardJob,
  discarding = false,
  onVerifyProject,
  onTrustWorkspace,
  onDecideApproval,
  terminalState,
  terminalBusy,
  onStartTerminal,
  onStopTerminal,
  onRefreshTerminal,
  onOpenURL,
  onClose,
}: {
  lang: LangMode;
  status: StatusPayload | null;
  job: TaskJob | null;
  approvals: ApprovalsPayload | null;
  repoFiles: string[];
  selectedFilePath: string;
  selectedFileContent: string;
  selectedFile?: SelectedFileState | null;
  selectedFileOpenSeq?: number;
  onSelectFile: (path: string) => Promise<void>;
  onCloseFile?: () => void;
  onRefreshFiles: () => Promise<void>;
  onApplyJob: (taskId: string) => Promise<void>;
  applying?: boolean;
  applyError?: string;
  onClearApplyError?: () => void;
  onDiscardJob?: (taskId: string) => Promise<void>;
  discarding?: boolean;
  onVerifyProject: () => Promise<void>;
  onTrustWorkspace: () => Promise<void>;
  onDecideApproval: (id: string, decision: 'once' | 'always' | 'deny') => Promise<void>;
  terminalState?: TerminalStatePayload | null;
  terminalBusy?: boolean;
  onStartTerminal?: (req: { command: string; dir?: string; port?: number; source?: string }) => Promise<void>;
  onStopTerminal?: (id: string) => Promise<void>;
  onRefreshTerminal?: () => Promise<void>;
  onOpenURL?: (url: string) => void;
  onClose: () => void;
}) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const activeFilePath = selectedFilePath || selectedFile?.path || '';
  const effectiveFile: SelectedFileState | null = activeFilePath
    ? {
        path: selectedFile?.path || activeFilePath,
        content: selectedFile ? selectedFile.content : selectedFileContent,
        source: selectedFile?.source,
        loading: Boolean(selectedFile?.loading),
        binary: Boolean(selectedFile?.binary),
        truncated: Boolean(selectedFile?.truncated),
        error: selectedFile?.error || '',
      }
    : null;
  const [tab, setTab] = React.useState<'diff' | 'files'>(() => (activeFilePath ? 'files' : 'diff'));

  const isCancelledJob = Boolean(job && isCancelledStatus(job.status));

  const diffFiles = React.useMemo(
    () => (isCancelledJob ? [] : parseUnifiedDiff(job?.report?.diff || '', job?.report?.modified_files || [])),
    [isCancelledJob, job?.report?.diff, job?.report?.modified_files]
  );
  const changedDiffFiles = React.useMemo(
    () => diffFiles.filter((df) => !df.unchanged),
    [diffFiles]
  );
  const unchangedDiffFiles = React.useMemo(
    () => diffFiles.filter((df) => df.unchanged),
    [diffFiles]
  );

  const prevOpenTriggerRef = React.useRef<{ path: string; seq: number }>({
    path: activeFilePath,
    seq: selectedFileOpenSeq,
  });

  React.useEffect(() => {
    const prev = prevOpenTriggerRef.current;
    if (!activeFilePath) {
      prevOpenTriggerRef.current = { path: '', seq: selectedFileOpenSeq };
      return;
    }
    if (activeFilePath !== prev.path || selectedFileOpenSeq !== prev.seq) {
      setTab('files');
    }
    prevOpenTriggerRef.current = { path: activeFilePath, seq: selectedFileOpenSeq };
  }, [activeFilePath, selectedFileOpenSeq]);

  const normalizedStatus = (job?.status || '').trim().toLowerCase();
  const isApplyingStatus = normalizedStatus === 'applying';
  const canApply = Boolean(
    job &&
      !isCancelledJob &&
      (isReadyStatus(normalizedStatus) ||
        ((isApplyingStatus || applying) &&
          normalizedStatus !== 'succeeded' &&
          normalizedStatus !== 'applied' &&
          normalizedStatus !== 'failed' &&
          normalizedStatus !== 'interrupted')) &&
      !job.report?.applied &&
      (job.report?.modified_files?.length || 0) > 0
  );
  const canDiscard = Boolean(job && isDiscardableStatus(job.status) && !job.report?.applied);
  const pendingApprovals = approvals?.pending || [];
  const applyBusy = applying || isApplyingStatus;

  return (
    <aside data-testid="review-panel" className="flex h-full flex-col border-l border-zinc-200 bg-white dark:border-zinc-800/90 dark:bg-[#0d0d11]">
      <div className="flex items-center justify-between border-b border-zinc-200/80 px-3.5 py-2 dark:border-zinc-800/80">
        <div className="inline-flex rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-900">
          <button
            type="button"
            data-testid="inspector-diff-tab"
            onClick={() => setTab('diff')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors',
              tab === 'diff' ? 'bg-zinc-800 text-white' : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
            )}
          >
            <GitCommit className="size-3.5" />
            <span>{tr('Diff & Verify', 'Diff & ตรวจงาน')}</span>
            {changedDiffFiles.length > 0 && (
              <span className="rounded bg-zinc-700/70 px-1 text-[11px] tabular-nums text-zinc-200">{changedDiffFiles.length}</span>
            )}
          </button>
          <button
            type="button"
            data-testid="inspector-files-tab"
            onClick={() => setTab('files')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors',
              tab === 'files' ? 'bg-zinc-800 text-white' : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
            )}
          >
            <FolderTree className="size-3.5" />
            <span>{tr('Files', 'ไฟล์ในคลัง')}</span>
          </button>
        </div>

        <button
          type="button"
          data-testid="inspector-close-btn"
          onClick={onClose}
          title={tr('Hide inspector (Ctrl+I)', 'ซ่อนแผงตรวจสอบ (Ctrl+I)')}
          className="grid size-7 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className={cn('min-h-0 flex-1', tab === 'diff' ? 'overflow-y-auto px-3.5 py-2' : 'flex flex-col overflow-hidden')}>
        {tab === 'diff' ? (
          <div className="divide-y divide-zinc-200/70 dark:divide-zinc-800/70">
            {/* Pending Tool Approvals (visually prominent) */}
            {pendingApprovals.length > 0 && (
              <div className="py-3 space-y-2">
                {pendingApprovals.map((app) => (
                  <div key={app.id} data-testid="approval-card" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
                    <div className="flex items-center gap-1.5 text-[12px] font-semibold text-amber-600 dark:text-amber-400">
                      <ShieldAlert className="size-4" />
                      <span>{tr('Command Approval Requested', 'ขออนุญาตรันคำสั่ง')}</span>
                    </div>
                    <pre className="rounded-lg bg-zinc-950 p-2 font-mono text-[11px] text-amber-200 overflow-x-auto">
                      {app.command || app.description}
                    </pre>
                    <div className="flex gap-1.5">
                      <Button size="sm" variant="accent" data-testid="approve-once-btn" onClick={() => void onDecideApproval(app.id, 'once')}>
                        {tr('Allow Once', 'อนุญาตครั้งนี้')}
                      </Button>
                      <Button size="sm" variant="secondary" data-testid="approve-always-btn" onClick={() => void onDecideApproval(app.id, 'always')}>
                        {tr('Always', 'อนุญาตเสมอ')}
                      </Button>
                      <Button size="sm" variant="danger" data-testid="approve-deny-btn" onClick={() => void onDecideApproval(app.id, 'deny')}>
                        {tr('Deny', 'ปฏิเสธ')}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Flat Section: ตรวจงาน / Verify */}
            <section className="py-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-zinc-800 dark:text-zinc-200">
                  {tr('Verify', 'ตรวจงาน')}
                </span>
                {status?.trusted ? (
                  <span className="inline-flex items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                    <ShieldCheck className="size-3.5 text-emerald-500 dark:text-emerald-400" />
                    <span>Trusted</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => void onTrustWorkspace()}
                    className="rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-600 hover:bg-amber-500/25 dark:text-amber-400"
                  >
                    {tr('Trust Repo', 'เชื่อถือ Repo')}
                  </button>
                )}
              </div>
              {job?.report?.reflex_attempts?.length ? (
                <div className="space-y-1">
                  {job.report.reflex_attempts.map((att) => (
                    <div key={att.Number} className="flex items-center justify-between text-[12px]">
                      <span className="tabular-nums text-zinc-500">Attempt #{att.Number}</span>
                      <span className={att.Result?.passed ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-rose-500 dark:text-rose-400 font-medium'}>
                        {att.Result?.passed ? 'Passed' : `Failed (${att.Result?.failed_stage || 'check'})`}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[12px] text-zinc-500 dark:text-zinc-400">
                  {tr('No verification runs recorded for this selection.', 'ยังไม่มีผลรัน Verify สำหรับงานนี้')}
                </p>
              )}
              {status?.trusted && (
                <Button size="sm" variant="secondary" className="w-full" onClick={() => void onVerifyProject()}>
                  <CheckCircle2 className="size-3.5 text-emerald-500 dark:text-emerald-400" />
                  <span>{tr('Run Project Verify', 'สั่ง Verify โปรเจกต์')}</span>
                </Button>
              )}
            </section>

            {/* Flat Section: Dev server */}
            {status?.trusted && terminalState && ((terminalState.scripts?.length || 0) > 0 || (terminalState.sessions?.length || 0) > 0) && (
              <section className="py-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-zinc-800 dark:text-zinc-200">
                    <Terminal className="size-3.5 text-zinc-500 dark:text-zinc-400" />
                    <span>Dev server</span>
                  </span>
                  {onRefreshTerminal && (
                    <button
                      type="button"
                      onClick={() => void onRefreshTerminal()}
                      className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <RefreshCw className="size-3" />
                    </button>
                  )}
                </div>

                {(terminalState.scripts?.length || 0) > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {(terminalState.scripts || []).slice(0, 6).map((sc) => {
                      const activeSess = (terminalState.sessions || []).find(
                        (s) => s.status === 'running' && s.command.startsWith(sc.command)
                      );
                      return activeSess ? (
                        <button
                          key={sc.id}
                          type="button"
                          disabled={terminalBusy}
                          onClick={() => void onStopTerminal?.(activeSess.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-500 hover:bg-rose-500/20 dark:text-rose-400"
                        >
                          <Square className="size-3" />
                          <span>{sc.label || sc.command}</span>
                        </button>
                      ) : (
                        <button
                          key={sc.id}
                          type="button"
                          disabled={terminalBusy}
                          onClick={() =>
                            void onStartTerminal?.({
                              command: sc.command,
                              port: sc.target_port || sc.default_port,
                              source: 'script',
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                        >
                          <Play className="size-3 text-sky-500" />
                          <span>{sc.label || sc.command}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {(terminalState.sessions || []).slice(0, 2).map((sess) => {
                  const primaryUrl = sess.urls?.[0] || (sess.port ? `http://localhost:${sess.port}` : '');
                  const tail = (sess.output || '').split(/\r?\n/).filter(Boolean).slice(-6).join('\n');
                  return (
                    <div key={sess.id} className="border-l-2 border-zinc-200 pl-2.5 space-y-1.5 dark:border-zinc-800">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="inline-flex items-center gap-1.5 truncate font-mono text-zinc-700 dark:text-zinc-200">
                          <span
                            className={cn(
                              'size-1.5 rounded-full shrink-0',
                              sess.status === 'running' ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-500'
                            )}
                          />
                          <span className="truncate">{sess.command}</span>
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {primaryUrl && (
                            <button
                              type="button"
                              onClick={() => onOpenURL?.(primaryUrl)}
                              className="inline-flex items-center gap-1 text-sky-600 hover:underline font-mono dark:text-sky-400"
                            >
                              <span>{primaryUrl}</span>
                              <ExternalLink className="size-2.5" />
                            </button>
                          )}
                          {sess.status === 'running' && onStopTerminal && (
                            <button
                              type="button"
                              onClick={() => void onStopTerminal(sess.id)}
                              className="rounded px-1.5 py-0.5 text-rose-500 hover:bg-rose-500/15 dark:text-rose-400"
                            >
                              {tr('Stop', 'หยุด')}
                            </button>
                          )}
                        </div>
                      </div>
                      {tail && (
                        <pre className="max-h-24 overflow-y-auto whitespace-pre-wrap break-all rounded-md bg-zinc-50 p-2 font-mono text-[11px] leading-relaxed text-zinc-600 dark:bg-zinc-900/60 dark:text-zinc-400">
                          {tail}
                        </pre>
                      )}
                    </div>
                  );
                })}
              </section>
            )}

            {/* Flat Section: Diff */}
            <section className="py-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold text-zinc-800 dark:text-zinc-200">Diff</span>
              </div>
              {isCancelledJob ? (
                <div data-testid="review-discarded-empty" className="space-y-1 py-6 text-center">
                  <p className="text-[12px] font-medium text-zinc-600 dark:text-zinc-300">
                    {tr('This task was discarded.', 'งานนี้ถูกทิ้งแล้ว')}
                  </p>
                  <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
                    {tr(
                      'Select another parallel task or start a new run to review changes.',
                      'เลือกงานขนานอื่นหรือสั่งงานใหม่เพื่อดู Diff'
                    )}
                  </p>
                </div>
              ) : diffFiles.length === 0 ? (
                <p className="py-6 text-center text-[12px] text-zinc-500 dark:text-zinc-400">
                  {tr('No changes in worktree yet.', 'ยังไม่มีการแก้ไขไฟล์ใน worktree')}
                </p>
              ) : (
                <div data-testid="diff-view" className="space-y-3">
                  {changedDiffFiles.map((df) => (
                    <div key={df.file} className="space-y-1.5">
                      <div className="flex items-center justify-between px-1 text-[12px]">
                        <button
                          type="button"
                          data-testid="changes-file-btn"
                          onClick={() => void onSelectFile(df.file)}
                          className="inline-flex items-center gap-1.5 truncate font-mono font-medium text-zinc-800 hover:text-sky-500 dark:text-zinc-200 dark:hover:text-sky-400"
                        >
                          <FileCode2 className="size-3.5 shrink-0 text-sky-500 dark:text-sky-400" />
                          <span className="truncate">{df.file}</span>
                        </button>
                        <span className="shrink-0 text-[11px] tabular-nums">
                          <span className="text-emerald-600 dark:text-emerald-400">+{df.added}</span>{' '}
                          <span className="text-rose-500 dark:text-rose-400">-{df.deleted}</span>
                        </span>
                      </div>
                      <CodeBlock
                        mode="diff"
                        filename={df.file}
                        showHeader={false}
                        code={df.lines.map((l) => l.text).join('\n') || '(file updated)'}
                      />
                    </div>
                  ))}
                  {unchangedDiffFiles.map((df) => (
                    <div
                      key={df.file}
                      data-testid="unchanged-file-row"
                      className="flex items-center justify-between gap-2 rounded-lg bg-zinc-50 px-2.5 py-1.5 text-[12px] text-zinc-500 dark:bg-zinc-900/50 dark:text-zinc-400"
                    >
                      <button
                        type="button"
                        data-testid="changes-file-btn"
                        onClick={() => void onSelectFile(df.file)}
                        className="inline-flex min-w-0 items-center gap-1.5 truncate font-mono font-medium text-zinc-600 hover:text-sky-500 dark:text-zinc-400 dark:hover:text-sky-300"
                      >
                        <FileCode2 className="size-3.5 shrink-0 text-zinc-400" />
                        <span className="truncate">{df.file}</span>
                      </button>
                      <span className="shrink-0 text-[11px] text-zinc-400 dark:text-zinc-500">
                        {tr('No net change (edited then restored)', 'ไม่มีการเปลี่ยนแปลงสุทธิ (แก้แล้วคืนค่าเดิม)')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        ) : (
          <div data-testid="files-tab-panel" className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div data-testid="file-tree-pane" className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <FileTree
                lang={lang}
                files={repoFiles}
                selectedFilePath={activeFilePath}
                openSeq={selectedFileOpenSeq}
                diffFiles={diffFiles}
                onSelectFile={onSelectFile}
                onRefreshFiles={onRefreshFiles}
              />
            </div>

            {effectiveFile && (
              <div
                data-testid="file-viewer-pane"
                className="flex min-h-0 flex-1 flex-col overflow-hidden border-t border-zinc-200 dark:border-zinc-800/80"
              >
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-200/70 bg-zinc-50/70 px-3.5 py-1.5 dark:border-zinc-800/70 dark:bg-zinc-900/40">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <FileCode2 className="size-3.5 shrink-0 text-sky-500 dark:text-sky-400" />
                    <span
                      title={effectiveFile.path}
                      className="truncate font-mono text-[11.5px] font-medium text-zinc-700 dark:text-zinc-200"
                    >
                      {effectiveFile.path}
                    </span>
                  </div>
                  {onCloseFile && (
                    <button
                      type="button"
                      data-testid="file-viewer-close-btn"
                      onClick={onCloseFile}
                      title={tr('Close file preview', 'ปิดหน้าต่างดูไฟล์')}
                      aria-label={tr('Close file preview', 'ปิดหน้าต่างดูไฟล์')}
                      className="grid size-6 shrink-0 place-items-center rounded-md text-zinc-400 transition-colors hover:bg-zinc-200/70 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </div>

                <div data-testid="file-viewer-scroll" className="min-h-0 flex-1 overflow-y-auto p-3">
                  {effectiveFile.loading ? (
                    <div
                      data-testid="file-viewer-loading"
                      role="status"
                      className="flex items-center gap-2 rounded-xl border border-zinc-200/80 bg-zinc-50 px-3.5 py-4 text-[12px] text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-300"
                    >
                      <Loader2 className="size-4 shrink-0 animate-spin text-sky-500" />
                      <span className="apw-shimmer-text">{tr('Loading file…', 'กำลังโหลดไฟล์…')}</span>
                    </div>
                  ) : effectiveFile.error ? (
                    <div
                      data-testid="file-viewer-error"
                      role="alert"
                      className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-3 text-[12px] text-rose-600 dark:text-rose-400"
                    >
                      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                      <div className="min-w-0 space-y-0.5">
                        <p className="font-medium">{tr('Failed to load file', 'โหลดไฟล์ไม่สำเร็จ')}</p>
                        <p className="break-words text-[11.5px] opacity-90">{effectiveFile.error}</p>
                      </div>
                    </div>
                  ) : effectiveFile.binary ? (
                    <div
                      data-testid="file-viewer-binary"
                      className="flex items-center gap-2 rounded-xl border border-zinc-200/80 bg-zinc-50 px-3.5 py-4 text-[12px] text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-300"
                    >
                      <Info className="size-4 shrink-0 text-zinc-400" />
                      <span>{tr('Binary file cannot be displayed as text.', 'ไฟล์ไบนารีไม่สามารถแสดงเป็นข้อความได้')}</span>
                    </div>
                  ) : !effectiveFile.content ? (
                    <div
                      data-testid="file-viewer-empty"
                      className="flex items-center gap-2 rounded-xl border border-zinc-200/80 bg-zinc-50 px-3.5 py-4 text-[12px] text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-400"
                    >
                      <Info className="size-4 shrink-0 text-zinc-400" />
                      <span>{tr('This file is empty.', 'ไฟล์นี้ไม่มีเนื้อหา')}</span>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {effectiveFile.truncated && (
                        <div
                          data-testid="file-viewer-truncated"
                          role="status"
                          className="flex items-center gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-[11.5px] text-amber-700 dark:text-amber-300"
                        >
                          <AlertTriangle className="size-3.5 shrink-0" />
                          <span>
                            {tr(
                              'Large file truncated for preview (showing first 256 KB).',
                              'ไฟล์มีขนาดใหญ่ แสดงตัวอย่างเฉพาะส่วนแรก (256 KB)'
                            )}
                          </span>
                        </div>
                      )}
                      <CodeBlock
                        key={effectiveFile.path}
                        filename={effectiveFile.path}
                        code={effectiveFile.content}
                      />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Explicit Apply / Discard Footer */}
      {(applyError || (job && (canApply || (canDiscard && onDiscardJob)))) && (
        <div className="border-t border-zinc-200 p-3 space-y-2 dark:border-zinc-800">
          {applyError && (
            <div
              data-testid="review-apply-error"
              role="alert"
              className="flex items-center justify-between gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[12px] text-rose-500 dark:text-rose-400"
            >
              <span className="min-w-0 break-words">{applyError}</span>
              {onClearApplyError && (
                <button
                  type="button"
                  aria-label="Dismiss apply error"
                  onClick={onClearApplyError}
                  className="shrink-0 rounded p-0.5 text-rose-400 hover:bg-rose-500/20"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          )}
          {job && (canApply || (canDiscard && onDiscardJob)) && (
            <div className="flex items-center gap-2">
              {canApply && (
                <Button
                  variant="accent"
                  className="flex-1"
                  data-testid="review-apply-btn"
                  disabled={applyBusy || discarding}
                  onClick={() => void onApplyJob(job.id)}
                >
                  {applyBusy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
                  <span>
                    {applyBusy
                      ? tr('Applying (awaiting approval)...', 'กำลัง Apply (รอการยืนยัน)...')
                      : tr('Apply Verified Changes to Repo', 'นำโค้ดที่ Verify แล้วลง Repo จริง')}
                  </span>
                </Button>
              )}
              {canDiscard && onDiscardJob && (
                <Button
                  variant="secondary"
                  className={canApply ? 'shrink-0' : 'w-full'}
                  data-testid="review-discard-btn"
                  disabled={discarding || applyBusy}
                  onClick={() => {
                    const title = job.instruction || job.id;
                    const ok = window.confirm(
                      tr(
                        `Discard "${title}"? Its changes will be deleted.`,
                        `ทิ้งงาน "${title}"? การแก้ไขในงานนี้จะถูกลบ`
                      )
                    );
                    if (ok) void onDiscardJob(job.id);
                  }}
                >
                  {discarding ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
                  <span>{tr('Discard task', 'ทิ้งงานนี้')}</span>
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
