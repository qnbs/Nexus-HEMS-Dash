import { describe, expect, it } from 'vitest';
import type { TimeRange } from '../components/historical-analytics/types';
import { formatTimestamp } from '../components/historical-analytics/utils';

// Fixed local timestamp: 2024-03-15 14:30:00.
const TS = new Date(2024, 2, 15, 14, 30, 0).getTime();

describe('formatTimestamp', () => {
  it('formats 24h as HH:MM', () => {
    expect(formatTimestamp(TS, '24h', 'de-DE')).toMatch(/^\d{1,2}:\d{2}$/);
  });

  it('formats 7d with a weekday and the hour', () => {
    const out = formatTimestamp(TS, '7d', 'de-DE');
    expect(out).toMatch(/[A-Za-z]/); // short weekday
    expect(out).toContain('14'); // 2-digit hour of the fixed 14:30 timestamp
  });

  it('formats 30d as DD.MM', () => {
    expect(formatTimestamp(TS, '30d', 'de-DE')).toMatch(/\d{2}\.\d{2}/);
  });

  it('formats 90d starting with a day', () => {
    expect(formatTimestamp(TS, '90d', 'de-DE')).toMatch(/^\d{2}\./);
  });

  it('formats 365d ending with a 2-digit year', () => {
    expect(formatTimestamp(TS, '365d', 'de-DE')).toMatch(/\d{2}$/);
  });

  it('follows the language of the app', () => {
    expect(formatTimestamp(TS, '30d', 'en-US')).toBe('03/15');
    expect(formatTimestamp(TS, '7d', 'en-US')).toMatch(/^Fri/);
    expect(formatTimestamp(TS, '7d', 'de-DE')).toMatch(/^Fr\b/);
  });

  it('produces distinct output across ranges', () => {
    const ranges: TimeRange[] = ['24h', '7d', '30d', '90d', '365d'];
    const outputs = new Set(ranges.map((r) => formatTimestamp(TS, r, 'de-DE')));
    expect(outputs.size).toBeGreaterThan(1);
  });
});
