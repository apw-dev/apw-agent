import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { UpdateState } from '../lib/shell';
import { UpdateBanner, WhatsNewModal } from './UpdateBanner';

afterEach(() => {
  cleanup();
});

function makeUpdateState(overrides: Partial<UpdateState> = {}): UpdateState {
  return {
    supported: true,
    current_version: '0.1.1',
    auto_check: true,
    checking: false,
    last_checked_at: '2026-12-14T08:30:00Z',
    available: true,
    skipped: false,
    latest: {
      version: '0.1.2',
      tag: 'v0.1.2',
      published_at: '2026-12-14T09:00:00Z',
      html_url: 'https://github.com/apw-dev/apw-agent/releases/tag/v0.1.2',
      notes: '## Highlights\n- Faster startup\n- [Release notes](https://github.com/apw-dev/apw-agent/releases/tag/v0.1.2)\n- [Unsafe](javascript:alert(1))\n- <script>alert("xss")</script>',
      installer: {
        name: 'APW-Setup-0.1.2.exe',
        url: 'https://github.com/apw-dev/apw-agent/releases/download/v0.1.2/APW-Setup-0.1.2.exe',
        size: 41319824,
      },
    },
    phase: 'idle',
    ...overrides,
  };
}

describe('UpdateBanner', () => {
  it('hides when shell is absent, unsupported, or no update is available', () => {
    const noop = vi.fn();
    const { rerender } = render(
      <UpdateBanner lang="en" state={null} onOpenReleasePage={noop} onSkipVersion={noop} />
    );
    expect(screen.queryByTestId('update-banner')).not.toBeInTheDocument();

    rerender(
      <UpdateBanner
        lang="en"
        state={makeUpdateState({ supported: false, available: true })}
        onOpenReleasePage={noop}
        onSkipVersion={noop}
      />
    );
    expect(screen.queryByTestId('update-banner')).not.toBeInTheDocument();

    rerender(
      <UpdateBanner
        lang="en"
        state={makeUpdateState({ available: false })}
        onOpenReleasePage={noop}
        onSkipVersion={noop}
      />
    );
    expect(screen.queryByTestId('update-banner')).not.toBeInTheDocument();

    // Skipped version hides the banner even when available=true, and a newer unskipped version shows it again
    rerender(
      <UpdateBanner
        lang="en"
        state={makeUpdateState({ available: true, skipped: true })}
        onOpenReleasePage={noop}
        onSkipVersion={noop}
      />
    );
    expect(screen.queryByTestId('update-banner')).not.toBeInTheDocument();

    rerender(
      <UpdateBanner
        lang="en"
        state={makeUpdateState({
          available: true,
          skipped: false,
          latest: {
            ...makeUpdateState().latest!,
            version: '0.1.3',
            tag: 'v0.1.3',
          },
        })}
        onOpenReleasePage={noop}
        onSkipVersion={noop}
      />
    );
    expect(screen.getByTestId('update-banner')).toHaveTextContent('APW 0.1.3 is available');
  });

  it('shows in EN and TH when available and wires Update, Skip, and Dismiss', () => {
    const onOpenReleasePage = vi.fn();
    const onSkipVersion = vi.fn();

    const { rerender } = render(
      <UpdateBanner
        lang="en"
        state={makeUpdateState()}
        onOpenReleasePage={onOpenReleasePage}
        onSkipVersion={onSkipVersion}
      />
    );

    const banner = screen.getByTestId('update-banner');
    expect(banner).toHaveTextContent('APW 0.1.2 is available');

    fireEvent.click(screen.getByTestId('update-banner-open'));
    expect(onOpenReleasePage).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('update-banner-skip'));
    expect(onSkipVersion).toHaveBeenCalledWith('0.1.2');

    // Thai translation check
    rerender(
      <UpdateBanner
        lang="th"
        state={makeUpdateState()}
        onOpenReleasePage={onOpenReleasePage}
        onSkipVersion={onSkipVersion}
      />
    );
    expect(screen.getByTestId('update-banner')).toHaveTextContent('มี APW เวอร์ชัน 0.1.2');

    // Dismiss hides banner for this session version
    fireEvent.click(screen.getByTestId('update-banner-dismiss'));
    expect(screen.queryByTestId('update-banner')).not.toBeInTheDocument();

    // A newer version re-shows the banner
    rerender(
      <UpdateBanner
        lang="en"
        state={makeUpdateState({
          latest: {
            ...makeUpdateState().latest!,
            version: '0.1.3',
            tag: 'v0.1.3',
          },
        })}
        onOpenReleasePage={onOpenReleasePage}
        onSkipVersion={onSkipVersion}
      />
    );
    expect(screen.getByTestId('update-banner')).toHaveTextContent('APW 0.1.3 is available');
  });

  it('opens What\'s new modal and renders release notes safely without raw HTML or unsafe links', () => {
    const onOpenReleasePage = vi.fn();
    const onOpenURL = vi.fn();

    render(
      <UpdateBanner
        lang="en"
        state={makeUpdateState()}
        onOpenReleasePage={onOpenReleasePage}
        onSkipVersion={vi.fn()}
        onOpenURL={onOpenURL}
      />
    );

    expect(screen.queryByTestId('update-whats-new')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('update-banner-whats-new'));

    const modal = screen.getByTestId('update-whats-new');
    expect(modal).toBeInTheDocument();
    expect(modal).toHaveTextContent('Highlights');
    expect(modal).toHaveTextContent('Faster startup');

    // Raw HTML script tag is escaped as text, never injected into DOM as an executable element
    expect(modal.querySelector('script')).toBeNull();
    expect(modal).toHaveTextContent('<script>alert("xss")</script>');

    // Unsafe javascript: link is rendered as plain text, not an <a> tag
    const unsafeAnchor = Array.from(modal.querySelectorAll('a')).find((a) =>
      a.textContent?.includes('Unsafe')
    );
    expect(unsafeAnchor).toBeUndefined();
    expect(modal).toHaveTextContent('Unsafe');

    // Safe https link delegates to onOpenURL
    const safeLink = screen.getByRole('link', { name: 'Release notes' });
    expect(safeLink).toHaveAttribute(
      'href',
      'https://github.com/apw-dev/apw-agent/releases/tag/v0.1.2'
    );
    fireEvent.click(safeLink);
    expect(onOpenURL).toHaveBeenCalledWith(
      'https://github.com/apw-dev/apw-agent/releases/tag/v0.1.2'
    );

    // Escape closes the modal
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('update-whats-new')).not.toBeInTheDocument();
  });

  it('WhatsNewModal formats published_at locally in EN/TH and hides invalid dates', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <WhatsNewModal
        open={true}
        lang="en"
        release={{
          ...makeUpdateState().latest!,
          published_at: '2026-12-14T09:00:00Z',
        }}
        onClose={onClose}
        onOpenReleasePage={vi.fn()}
      />
    );
    const modal = screen.getByTestId('update-whats-new');
    expect(screen.getByTestId('update-whats-new-published')).toHaveTextContent('14 Dec 2026');
    expect(modal).not.toHaveTextContent('2026-12-14T09:00:00Z');

    rerender(
      <WhatsNewModal
        open={true}
        lang="th"
        release={{
          ...makeUpdateState().latest!,
          published_at: '2026-12-14T09:00:00Z',
        }}
        onClose={onClose}
        onOpenReleasePage={vi.fn()}
      />
    );
    expect(screen.getByTestId('update-whats-new-published')).toHaveTextContent('14 ธ.ค. 2569');
    expect(modal).not.toHaveTextContent('2026-12-14T09:00:00Z');

    rerender(
      <WhatsNewModal
        open={true}
        lang="en"
        release={{
          ...makeUpdateState().latest!,
          published_at: 'not-a-valid-date',
        }}
        onClose={onClose}
        onOpenReleasePage={vi.fn()}
      />
    );
    expect(screen.queryByTestId('update-whats-new-published')).not.toBeInTheDocument();
    expect(modal).not.toHaveTextContent('not-a-valid-date');
  });

  it('WhatsNewModal closes on backdrop click and handles empty notes', () => {
    const onClose = vi.fn();
    render(
      <WhatsNewModal
        open={true}
        lang="th"
        release={{
          ...makeUpdateState().latest!,
          notes: '',
        }}
        onClose={onClose}
        onOpenReleasePage={vi.fn()}
      />
    );
    const modal = screen.getByTestId('update-whats-new');
    expect(modal).toHaveTextContent('ไม่มีรายละเอียดการเปลี่ยนแปลง');
    fireEvent.click(modal.parentElement!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders Phase 2 downloading progress + cancel, ready install, and failed retry states with secondary release link', () => {
    const onDownloadUpdate = vi.fn();
    const onCancelDownload = vi.fn();
    const onInstallUpdate = vi.fn();
    const onOpenReleasePage = vi.fn();
    const onSkipVersion = vi.fn();

    const { rerender } = render(
      <UpdateBanner
        lang="en"
        state={makeUpdateState({ phase: 'idle' })}
        onOpenReleasePage={onOpenReleasePage}
        onDownloadUpdate={onDownloadUpdate}
        onCancelDownload={onCancelDownload}
        onInstallUpdate={onInstallUpdate}
        onSkipVersion={onSkipVersion}
      />
    );

    fireEvent.click(screen.getByTestId('update-banner-open'));
    expect(onDownloadUpdate).toHaveBeenCalledTimes(1);
    expect(onOpenReleasePage).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('update-banner-release-page'));
    expect(onOpenReleasePage).toHaveBeenCalledTimes(1);

    // Downloading state with progress bar and Cancel
    rerender(
      <UpdateBanner
        lang="en"
        state={makeUpdateState({
          phase: 'downloading',
          downloaded_bytes: 50,
          total_bytes: 100,
        })}
        onOpenReleasePage={onOpenReleasePage}
        onDownloadUpdate={onDownloadUpdate}
        onCancelDownload={onCancelDownload}
        onInstallUpdate={onInstallUpdate}
        onSkipVersion={onSkipVersion}
      />
    );

    const progress = screen.getByTestId('update-download-progress');
    expect(progress).toHaveTextContent('50%');
    fireEvent.click(screen.getByTestId('update-download-cancel'));
    expect(onCancelDownload).toHaveBeenCalledTimes(1);

    // Ready state shows Install and restart
    rerender(
      <UpdateBanner
        lang="en"
        state={makeUpdateState({
          phase: 'ready',
          downloaded_bytes: 100,
          total_bytes: 100,
        })}
        onOpenReleasePage={onOpenReleasePage}
        onDownloadUpdate={onDownloadUpdate}
        onCancelDownload={onCancelDownload}
        onInstallUpdate={onInstallUpdate}
        onSkipVersion={onSkipVersion}
      />
    );

    const installBtn = screen.getByTestId('update-install');
    expect(installBtn).toHaveTextContent('Install and restart');
    fireEvent.click(installBtn);
    expect(onInstallUpdate).toHaveBeenCalledTimes(1);

    // Failed state shows error and Try again
    rerender(
      <UpdateBanner
        lang="en"
        state={makeUpdateState({
          phase: 'failed',
          error: 'Download was damaged, try again',
        })}
        onOpenReleasePage={onOpenReleasePage}
        onDownloadUpdate={onDownloadUpdate}
        onCancelDownload={onCancelDownload}
        onInstallUpdate={onInstallUpdate}
        onSkipVersion={onSkipVersion}
      />
    );

    expect(screen.getByTestId('update-banner')).toHaveTextContent('Download was damaged, try again');
    const retryBtn = screen.getByTestId('update-retry');
    expect(retryBtn).toHaveTextContent('Try again');
    fireEvent.click(retryBtn);
    expect(onDownloadUpdate).toHaveBeenCalledTimes(2);
  });

  it('renders localized Thai/English error text for error_code and falls back on unknown', () => {
    const noop = vi.fn();
    const { rerender } = render(
      <UpdateBanner
        lang="th"
        state={makeUpdateState({
          phase: 'failed',
          error_code: 'download_damaged',
          error: 'download was damaged, try again',
        })}
        onOpenReleasePage={noop}
        onDownloadUpdate={noop}
        onSkipVersion={noop}
      />
    );

    expect(screen.getByTestId('update-banner')).toHaveTextContent(
      'ไฟล์ที่ดาวน์โหลดเสียหาย ลองใหม่อีกครั้ง'
    );

    rerender(
      <UpdateBanner
        lang="en"
        state={makeUpdateState({
          phase: 'failed',
          error_code: 'download_damaged',
          error: 'raw internal error',
        })}
        onOpenReleasePage={noop}
        onDownloadUpdate={noop}
        onSkipVersion={noop}
      />
    );
    expect(screen.getByTestId('update-banner')).toHaveTextContent('Download was damaged, try again');

    rerender(
      <UpdateBanner
        lang="th"
        state={makeUpdateState({
          phase: 'failed',
          error_code: 'unknown',
          error: 'Raw backend failure',
        })}
        onOpenReleasePage={noop}
        onDownloadUpdate={noop}
        onSkipVersion={noop}
      />
    );
    expect(screen.getByTestId('update-banner')).toHaveTextContent('Raw backend failure');
  });
});
