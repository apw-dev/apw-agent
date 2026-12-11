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
