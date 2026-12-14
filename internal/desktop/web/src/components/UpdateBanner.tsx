import * as React from 'react';
import { ArrowUpRight, Sparkles, X } from 'lucide-react';
import { Button } from '../framework/primitives';
import { openExternalURL, type ReleaseInfo, type UpdateState } from '../lib/shell';
import { formatLocalDate } from '../lib/time';
import type { LangMode } from '../types/workspace';
import { MarkdownContent } from './MarkdownMessage';

export interface WhatsNewModalProps {
  open: boolean;
  lang: LangMode;
  release: ReleaseInfo | null | undefined;
  onClose: () => void;
  onOpenReleasePage: () => Promise<void> | void;
  onOpenURL?: (url: string) => void;
}

export function WhatsNewModal({
  open,
  lang,
  release,
  onClose,
  onOpenReleasePage,
  onOpenURL,
}: WhatsNewModalProps) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);

  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || !release) {
    return null;
  }

  const notes = (release.notes || '').trim();
  const publishedLabel = formatLocalDate(release.published_at, lang);
  const handleExternalURL = onOpenURL || openExternalURL;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-whats-new-title"
        data-testid="update-whats-new"
        className="flex max-h-[82vh] w-[min(600px,100%)] flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-[#121318]"
      >
        <div className="flex items-center justify-between gap-3 border-b border-zinc-200/80 px-5 py-4 dark:border-zinc-800/80">
          <div className="min-w-0">
            <h2
              id="update-whats-new-title"
              className="truncate text-[1.0625rem] font-semibold text-zinc-950 dark:text-zinc-50"
            >
              {tr(`What's new in APW v${release.version}`, `มีอะไรใหม่ใน APW v${release.version}`)}
            </h2>
            {publishedLabel && (
              <p
                data-testid="update-whats-new-published"
                title={release.published_at}
                className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400"
              >
                {publishedLabel}
              </p>
            )}
          </div>
          <button
            type="button"
            data-testid="update-whats-new-close"
            aria-label={tr('Close', 'ปิด')}
            onClick={onClose}
            className="grid size-8 shrink-0 place-items-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {notes ? (
            <MarkdownContent
              content={notes}
              httpLinksOnly
              onOpenURL={handleExternalURL}
            />
          ) : (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              {tr('No release notes provided.', 'ไม่มีรายละเอียดการเปลี่ยนแปลง')}
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-zinc-200/80 px-5 py-3.5 dark:border-zinc-800/80">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            {tr('Close', 'ปิด')}
          </Button>
          <Button
            type="button"
            variant="accent"
            size="sm"
            data-testid="update-whats-new-open"
            onClick={() => void onOpenReleasePage()}
          >
            <span>{tr('Update', 'อัปเดต')}</span>
            <ArrowUpRight className="size-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );
}

export interface UpdateBannerProps {
  lang: LangMode;
  state: UpdateState | null;
  dismissed?: boolean;
  onOpenReleasePage: () => Promise<void> | void;
  onSkipVersion: (version: string) => Promise<void> | void;
  onDismiss?: () => void;
  onOpenWhatsNew?: () => void;
  onOpenURL?: (url: string) => void;
}

export function UpdateBanner({
  lang,
  state,
  dismissed,
  onOpenReleasePage,
  onSkipVersion,
  onDismiss,
  onOpenWhatsNew,
  onOpenURL,
}: UpdateBannerProps) {
  const tr = (en: string, th: string) => (lang === 'th' ? th : en);
  const [localDismissedVersion, setLocalDismissedVersion] = React.useState('');
  const [localWhatsNewOpen, setLocalWhatsNewOpen] = React.useState(false);

  const latest = state?.latest;
  const available = Boolean(state?.supported && state.available && !state.skipped && latest);
  const isDismissed =
    dismissed !== undefined
      ? dismissed
      : Boolean(latest?.version && localDismissedVersion === latest.version);

  if (!available || !latest || isDismissed) {
    return null;
  }

  const handleOpenWhatsNew = () => {
    if (onOpenWhatsNew) {
      onOpenWhatsNew();
    } else {
      setLocalWhatsNewOpen(true);
    }
  };

  const handleDismiss = () => {
    setLocalDismissedVersion(latest.version);
    onDismiss?.();
  };

  return (
    <>
      <div
        role="region"
        aria-label={tr('Software update available', 'มีอัปเดตใหม่')}
        data-testid="update-banner"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-sky-500/25 bg-sky-500/[0.08] px-4 py-1.5 text-[0.8125rem] text-zinc-900 dark:border-sky-400/20 dark:bg-sky-500/[0.11] dark:text-zinc-100"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles className="size-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
          <span className="truncate font-medium">
            {tr(
              `APW ${latest.version} is available`,
              `มี APW เวอร์ชัน ${latest.version} พร้อมให้อัปเดต`
            )}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            data-testid="update-banner-whats-new"
            onClick={handleOpenWhatsNew}
            className="rounded-md px-2 py-1 text-xs font-medium text-sky-700 transition-colors hover:bg-sky-500/15 dark:text-sky-300 dark:hover:bg-sky-400/15"
          >
            {tr("What's new", 'มีอะไรใหม่')}
          </button>

          <button
            type="button"
            data-testid="update-banner-open"
            onClick={() => void onOpenReleasePage()}
            className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400"
          >
            <span>{tr('Update', 'อัปเดต')}</span>
            <ArrowUpRight className="size-3" />
          </button>

          <button
            type="button"
            data-testid="update-banner-skip"
            onClick={() => void onSkipVersion(latest.version)}
            className="rounded-md px-2 py-1 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            {tr('Skip this version', 'ข้ามเวอร์ชันนี้')}
          </button>

          <button
            type="button"
            data-testid="update-banner-dismiss"
            aria-label={tr('Dismiss', 'ปิดการแจ้งเตือน')}
            title={tr('Dismiss', 'ปิดการแจ้งเตือน')}
            onClick={handleDismiss}
            className="grid size-6 place-items-center rounded-md text-zinc-500 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>

      {!onOpenWhatsNew && (
        <WhatsNewModal
          open={localWhatsNewOpen}
          lang={lang}
          release={latest}
          onClose={() => setLocalWhatsNewOpen(false)}
          onOpenReleasePage={onOpenReleasePage}
          onOpenURL={onOpenURL}
        />
      )}
    </>
  );
}
