import * as React from 'react';
import {
  Check,
  CheckCircle2,
  ExternalLink,
  FileCode2,
  FolderTree,
  GitCommit,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Square,
  Terminal,
  X,
} from 'lucide-react';
import { Button, CodeBlock, cn } from '../framework/primitives';
import { isReadyStatus, type ApprovalsPayload, type StatusPayload, type TaskJob, type TerminalStatePayload } from '../lib/api';
import { parseUnifiedDiff } from '../lib/diff';
import type { LangMode } from '../types/workspace';

export function ReviewPanel({
  lang,
  status,
  job,
  approvals,
  repoFiles,
  selectedFilePath,
  selectedFileContent,
  onSelectFile,
  onRefreshFiles,
  onApplyJob,
  applying = false,
  applyError = '',
  onClearApplyError,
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
  onSelectFile: (path: string) => Promise<void>;
  onRefreshFiles: () => Promise<void>;
  onApplyJob: (taskId: string) => Promise<void>;
  applying?: boolean;
  applyError?: string;
  onClearApplyError?: () => void;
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
  const [tab, setTab] = React.useState<'diff' | 'files'>('diff');

  const diffFiles = React.useMemo(
    () => parseUnifiedDiff(job?.report?.diff || '', job?.report?.modified_files || []),
    [job?.report?.diff, job?.report?.modified_files]
  );
  const changedDiffFiles = React.useMemo(
    () => diffFiles.filter((df) => !df.unchanged),
    [diffFiles]
  );
  const unchangedDiffFiles = React.useMemo(
    () => diffFiles.filter((df) => df.unchanged),
    [diffFiles]
  );

  React.useEffect(() => {
    if (selectedFilePath) setTab('files');
  }, [selectedFilePath]);

  const canApply = Boolean(job && isReadyStatus(job.status) && !job.report?.applied && (job.report?.modified_files?.length || 0) > 0);
  const pendingApprovals = approvals?.pending || [];

  return (
    <aside data-testid="review-panel" className="flex h-full flex-col border-l border-zinc-200 bg-white dark:border-zinc-800/90 dark:bg-[#0d0d11]">
      <div className="flex items-center justify-between border-b border-zinc-200/80 px-3.5 py-2.5 dark:border-zinc-800/80">
        <div className="inline-flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-800 dark:bg-zinc-900">
          <button
            type="button"
            data-testid="inspector-diff-tab"
            onClick={() => setTab('diff')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium',
              tab === 'diff' ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white' : 'text-zinc-500'
            )}
          >
            <GitCommit className="size-3.5" />
            <span>{tr('Diff & Verify', 'Diff & ตรวจงาน')}</span>
            {changedDiffFiles.length > 0 && (
              <span className="rounded bg-blue-500/20 px-1 font-mono text-[10px] tabular-nums text-blue-400">{changedDiffFiles.length}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setTab('files')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium',
              tab === 'files' ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-white' : 'text-zinc-500'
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

      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {tab === 'diff' ? (
          <>
            {/* Pending Tool Approvals */}
            {pendingApprovals.length > 0 && (
              <div className="space-y-2">
                {pendingApprovals.map((app) => (
                  <div key={app.id} data-testid="approval-card" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-400">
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

            {/* Trust / Quick Verify Card */}
            <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-3 space-y-2 dark:border-zinc-800 dark:bg-zinc-900/50">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  {tr('Verification Gate', 'สถานะการ Verify')}
                </span>
                {status?.trusted ? (
                  <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
                    <ShieldCheck className="size-3.5" /> Trusted
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => void onTrustWorkspace()}
                    className="rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-400 hover:bg-amber-500/25"
                  >
                    {tr('Trust Repo', 'เชื่อถือ Repo')}
                  </button>
                )}
              </div>
              {job?.report?.reflex_attempts?.length ? (
                <div className="space-y-1">
                  {job.report.reflex_attempts.map((att) => (
                    <div key={att.Number} className="flex items-center justify-between text-xs">
                      <span className="font-mono tabular-nums text-zinc-500">Attempt #{att.Number}</span>
                      <span className={att.Result?.passed ? 'text-emerald-400 font-medium' : 'text-rose-400 font-medium'}>
                        {att.Result?.passed ? 'Passed' : `Failed (${att.Result?.failed_stage || 'check'})`}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-zinc-500">
                  {tr('No verification runs recorded for this selection.', 'ยังไม่มีผลรัน Verify สำหรับงานนี้')}
                </p>
              )}
              {status?.trusted && (
                <Button size="sm" variant="secondary" className="w-full" onClick={() => void onVerifyProject()}>
                  <CheckCircle2 className="size-3.5" />
                  <span>{tr('Run Project Verify', 'สั่ง Verify โปรเจกต์')}</span>
                </Button>
              )}
            </div>

            {/* Managed Dev / App Terminal Runner */}
            {status?.trusted && terminalState && ((terminalState.scripts?.length || 0) > 0 || (terminalState.sessions?.length || 0) > 0) && (
              <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-3 space-y-2.5 dark:border-zinc-800 dark:bg-zinc-900/50">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                    <Terminal className="size-3.5 text-sky-400" />
                    <span>{tr('App & Dev Runner', 'รัน Dev Server / แอป')}</span>
                  </span>
                  {onRefreshTerminal && (
                    <button
                      type="button"
                      onClick={() => void onRefreshTerminal()}
                      className="rounded-md p-1 text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-800"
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
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/15 px-2.5 py-1 text-[11px] font-medium text-rose-400 hover:bg-rose-500/25"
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
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-400 hover:bg-emerald-500/25"
                        >
                          <Play className="size-3" />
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
                    <div key={sess.id} className="rounded-lg border border-zinc-200 bg-white p-2 space-y-1.5 dark:border-zinc-800 dark:bg-zinc-950">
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
                              className="inline-flex items-center gap-1 text-emerald-400 hover:underline font-mono"
                            >
                              <span>{primaryUrl}</span>
                              <ExternalLink className="size-2.5" />
                            </button>
                          )}
                          {sess.status === 'running' && onStopTerminal && (
                            <button
                              type="button"
                              onClick={() => void onStopTerminal(sess.id)}
                              className="rounded px-1.5 py-0.5 text-rose-400 hover:bg-rose-500/15"
                            >
                              {tr('Stop', 'หยุด')}
                            </button>
                          )}
                        </div>
                      </div>
                      {tail && (
                        <pre className="max-h-24 overflow-y-auto whitespace-pre-wrap break-all font-mono text-[10.5px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                          {tail}
                        </pre>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Diffs */}
            {diffFiles.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-200 p-6 text-center text-xs text-zinc-500 dark:border-zinc-800">
                {tr('When the CEO & team modify files in a worktree, the unified diff appears here.', 'เมื่อทีมแก้โค้ดใน worktree จะเห็น Diff ทุกไฟล์ที่นี่เพื่อตรวจก่อน Apply')}
              </div>
            ) : (
              <div data-testid="diff-view" className="space-y-3">
                {changedDiffFiles.map((df) => (
                  <div key={df.file} className="space-y-1.5">
                    <div className="flex items-center justify-between px-1 text-xs">
                      <button
                        type="button"
                        data-testid="changes-file-btn"
                        onClick={() => void onSelectFile(df.file)}
                        className="inline-flex items-center gap-1.5 truncate font-mono font-medium text-zinc-800 hover:text-blue-400 dark:text-zinc-200"
                      >
                        <FileCode2 className="size-3.5 shrink-0 text-blue-400" />
                        <span className="truncate">{df.file}</span>
                      </button>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums">
                        <span className="text-emerald-400">+{df.added}</span>{' '}
                        <span className="text-rose-400">-{df.deleted}</span>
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
                    className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200/80 bg-zinc-50/60 px-2.5 py-1.5 text-xs text-zinc-500 dark:border-zinc-800/80 dark:bg-zinc-900/40 dark:text-zinc-400"
                  >
                    <button
                      type="button"
                      data-testid="changes-file-btn"
                      onClick={() => void onSelectFile(df.file)}
                      className="inline-flex min-w-0 items-center gap-1.5 truncate font-mono font-medium text-zinc-600 hover:text-blue-400 dark:text-zinc-400 dark:hover:text-blue-300"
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
          </>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">
                {tr('Repository Files', 'ไฟล์ในโปรเจกต์')} ({repoFiles.length})
              </span>
              <button type="button" onClick={() => void onRefreshFiles()} className="rounded-md p-1 text-zinc-400 hover:bg-zinc-800">
                <RefreshCw className="size-3.5" />
              </button>
            </div>
            <div className="max-h-52 overflow-y-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
              {repoFiles.slice(0, 120).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => void onSelectFile(f)}
                  className={cn(
                    'block w-full truncate px-3 py-1.5 text-left font-mono text-[11.5px]',
                    selectedFilePath === f
                      ? 'bg-blue-500/15 text-blue-400'
                      : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800/60'
                  )}
                >
                  {f}
                </button>
              ))}
            </div>
            {selectedFilePath && (
              <CodeBlock
                filename={selectedFilePath}
                code={selectedFileContent || '(empty file)'}
              />
            )}
          </div>
        )}
      </div>

      {/* Explicit Apply Footer */}
      {(applyError || (canApply && job)) && (
        <div className="border-t border-zinc-200 bg-emerald-500/5 p-3 space-y-2 dark:border-zinc-800">
          {applyError && (
            <div
              data-testid="review-apply-error"
              role="alert"
              className="flex items-center justify-between gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-400"
            >
              <span className="min-w-0 break-words">{applyError}</span>
              {onClearApplyError && (
                <button
                  type="button"
                  aria-label="Dismiss apply error"
                  onClick={onClearApplyError}
                  className="shrink-0 rounded p-0.5 text-rose-300 hover:bg-rose-500/20"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          )}
          {canApply && job && (
            <Button
              variant="accent"
              className="w-full"
              data-testid="review-apply-btn"
              disabled={applying}
              onClick={() => void onApplyJob(job.id)}
            >
              {applying ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
              <span>
                {applying
                  ? tr('Applying (awaiting approval)...', 'กำลัง Apply (รอการยืนยัน)...')
                  : tr('Apply Verified Changes to Repo', 'นำโค้ดที่ Verify แล้วลง Repo จริง')}
              </span>
            </Button>
          )}
        </div>
      )}
    </aside>
  );
}
