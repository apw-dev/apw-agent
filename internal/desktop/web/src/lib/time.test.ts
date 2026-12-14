import { describe, expect, it } from 'vitest';
import { formatClock, formatLocalDate, formatRelativeShort } from './time';

describe('formatClock', () => {
  it('formats midnight as 00:00 and 00:00:00', () => {
    const midnight = new Date(2026, 0, 1, 0, 0, 0);
    expect(formatClock(midnight)).toBe('00:00');
    expect(formatClock(midnight, { seconds: true })).toBe('00:00:00');
  });

  it('formats afternoon time in 24-hour clock without AM/PM', () => {
    const afternoon = new Date(2026, 0, 1, 13, 5, 9);
    expect(formatClock(afternoon)).toBe('13:05');
    expect(formatClock(afternoon, { seconds: true })).toBe('13:05:09');
  });

  it('formats end-of-day 23:59:59 correctly', () => {
    const endOfDay = new Date(2026, 0, 1, 23, 59, 59);
    expect(formatClock(endOfDay)).toBe('23:59');
    expect(formatClock(endOfDay, { seconds: true })).toBe('23:59:59');
  });

  it('zero-pads single-digit hours, minutes, and seconds', () => {
    const morning = new Date(2026, 0, 1, 7, 4, 2);
    expect(formatClock(morning)).toBe('07:04');
    expect(formatClock(morning, { seconds: true })).toBe('07:04:02');
  });

  it('accepts ISO string inputs in local time', () => {
    const sample = new Date(2026, 0, 1, 13, 5, 9);
    expect(formatClock(sample.toISOString())).toBe('13:05');
    expect(formatClock(sample.toISOString(), { seconds: true })).toBe('13:05:09');
    expect(formatClock('2026-01-01T13:05:09')).toBe('13:05');
    expect(formatClock('2026-01-01T13:05:09', { seconds: true })).toBe('13:05:09');
  });

  it('accepts numeric epoch millisecond inputs including 0', () => {
    const ms = new Date(2026, 0, 1, 13, 5, 9).getTime();
    expect(formatClock(ms)).toBe('13:05');
    expect(formatClock(ms, { seconds: true })).toBe('13:05:09');
    expect(formatClock(0)).toMatch(/^\d{2}:\d{2}$/);
    expect(formatClock(0, { seconds: true })).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });

  it('returns empty string for null, undefined, empty, or invalid inputs', () => {
    expect(formatClock(null)).toBe('');
    expect(formatClock(undefined)).toBe('');
    expect(formatClock('')).toBe('');
    expect(formatClock('   ')).toBe('');
    expect(formatClock('not-a-date')).toBe('');
    expect(formatClock(Number.NaN)).toBe('');
    expect(formatClock(Number.POSITIVE_INFINITY)).toBe('');
    expect(formatClock(new Date('invalid'))).toBe('');
  });
});

describe('formatRelativeShort', () => {
  const baseNow = new Date('2026-04-06T12:00:00Z').getTime();

  it('returns "now" for timestamps within the last minute or in the future', () => {
    expect(formatRelativeShort(baseNow, baseNow)).toBe('now');
    expect(formatRelativeShort(baseNow - 45_000, baseNow)).toBe('now');
    expect(formatRelativeShort(baseNow + 30_000, baseNow)).toBe('now');
  });

  it('formats minutes, hours, and days compactly', () => {
    expect(formatRelativeShort(baseNow - 3 * 60_000, baseNow)).toBe('3m');
    expect(formatRelativeShort(baseNow - 2 * 3_600_000, baseNow)).toBe('2h');
    expect(formatRelativeShort(baseNow - 3 * 86_400_000, baseNow)).toBe('3d');
  });

  it('parses ISO strings and returns empty string for invalid or empty inputs', () => {
    expect(formatRelativeShort('2026-04-06T11:55:00Z', baseNow)).toBe('5m');
    expect(formatRelativeShort(null, baseNow)).toBe('');
    expect(formatRelativeShort(undefined, baseNow)).toBe('');
    expect(formatRelativeShort('', baseNow)).toBe('');
    expect(formatRelativeShort('   ', baseNow)).toBe('');
    expect(formatRelativeShort('invalid-date', baseNow)).toBe('');
    expect(formatRelativeShort(Number.NaN, baseNow)).toBe('');
  });
});

describe('formatLocalDate', () => {
  it('formats ISO timestamps in EN and TH using Intl.DateTimeFormat', () => {
    expect(formatLocalDate('2026-12-14T09:00:00Z', 'en')).toBe('14 Dec 2026');
    expect(formatLocalDate('2026-12-14T09:00:00Z', 'th')).toBe('14 ธ.ค. 2569');
  });

  it('returns empty string for empty or unparseable inputs', () => {
    expect(formatLocalDate(null, 'en')).toBe('');
    expect(formatLocalDate(undefined, 'th')).toBe('');
    expect(formatLocalDate('', 'en')).toBe('');
    expect(formatLocalDate('not-a-date', 'en')).toBe('');
    expect(formatLocalDate(Number.NaN, 'en')).toBe('');
  });
});
