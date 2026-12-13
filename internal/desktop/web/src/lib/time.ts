/**
 * Format a date/timestamp as a 24-hour local clock string (`HH:mm` or `HH:mm:ss`).
 * Returns `''` for null, undefined, empty strings, or invalid dates.
 */
export function formatClock(
  input: string | number | Date | null | undefined,
  opts?: { seconds?: boolean }
): string {
  if (input === null || input === undefined) return '';
  if (typeof input === 'string' && input.trim() === '') return '';
  if (typeof input === 'number' && !Number.isFinite(input)) return '';

  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return '';

  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  if (opts?.seconds) {
    const ss = String(date.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }
  return `${hh}:${mm}`;
}

/**
 * Format a date/timestamp as a compact relative time (`now`, `3m`, `2h`, `3d`).
 * Returns `''` for null, undefined, empty strings, or invalid dates.
 */
export function formatRelativeShort(
  input: string | number | Date | null | undefined,
  nowMs: number = Date.now()
): string {
  if (input === null || input === undefined) return '';
  if (typeof input === 'string' && input.trim() === '') return '';
  if (typeof input === 'number' && !Number.isFinite(input)) return '';

  const date = input instanceof Date ? input : new Date(input);
  const ts = date.getTime();
  if (Number.isNaN(ts)) return '';

  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return 'now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d`;
}
