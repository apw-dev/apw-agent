function parseValidDate(
  input: string | number | Date | null | undefined
): Date | null {
  if (input === null || input === undefined) return null;
  if (typeof input === 'string' && input.trim() === '') return null;
  if (typeof input === 'number' && !Number.isFinite(input)) return null;

  const date = input instanceof Date ? input : new Date(input);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Format a date/timestamp as a 24-hour local clock string (`HH:mm` or `HH:mm:ss`).
 * Returns `''` for null, undefined, empty strings, or invalid dates.
 */
export function formatClock(
  input: string | number | Date | null | undefined,
  opts?: { seconds?: boolean }
): string {
  const date = parseValidDate(input);
  if (!date) return '';

  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  if (opts?.seconds) {
    const ss = String(date.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }
  return `${hh}:${mm}`;
}

/**
 * Format a date/timestamp as a localized short date (e.g. `"14 Dec 2026"` or `"14 ธ.ค. 2569"`).
 * Returns `''` for null, undefined, empty strings, or invalid dates.
 */
export function formatLocalDate(
  input: string | number | Date | null | undefined,
  lang: 'en' | 'th' = 'en'
): string {
  const date = parseValidDate(input);
  if (!date) return '';

  const locale = lang === 'th' ? 'th-TH' : 'en-GB';
  try {
    return new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(date);
  } catch {
    return '';
  }
}

/**
 * Format a date/timestamp as a compact relative time (`now`, `3m`, `2h`, `3d`).
 * Returns `''` for null, undefined, empty strings, or invalid dates.
 */
export function formatRelativeShort(
  input: string | number | Date | null | undefined,
  nowMs: number = Date.now()
): string {
  const date = parseValidDate(input);
  if (!date) return '';
  const ts = date.getTime();

  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return 'now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d`;
}
