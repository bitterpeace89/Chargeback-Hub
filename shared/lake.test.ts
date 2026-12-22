import { describe, expect, it } from 'vitest';
import { lakeDailyQuery, lakeDayKey, lakeDays, lakeGroupTotals, lakeSingleDayQuery, type LakeRow } from './lake';

// Row shapes taken from a real cribl_metrics summary (2026-12-21).
const D1 = Date.parse('2026-12-21T00:00:00Z') / 1000;
const D2 = D1 + 86400;
const rows: LakeRow[] = [
  { day: D1, metric: 'total.in_bytes', worker_group: 'default', s: 1839052833 }, // unlabeled rollup: ignored
  { day: D1, metric: 'total.in_bytes', worker_group: 'default', input: 'cribl_http:in_cribl_http', s: 1000 },
  { day: D1, metric: 'total.in_events', worker_group: 'default', input: 'cribl_http:in_cribl_http', s: 10 },
  { day: D1, metric: 'total.in_bytes', worker_group: 'default', input: 'syslog:in_syslog', s: 500 },
  { day: D1, metric: 'total.in_bytes', worker_group: 'default', input: 'syslog:in_syslog:udp', s: 500 }, // child of in_syslog: not counted again
  { day: D1, metric: 'total.out_bytes', worker_group: 'default', output: 'cribl_lake:plake', s: 4000 },
  { day: D1, metric: 'total.out_events', worker_group: 'default', output: 'cribl_lake:plake', s: 40 },
  { day: D1, metric: 'total.in_bytes', worker_group: 'search', s: 129427280 },
  { day: D2, metric: 'total.in_bytes', worker_group: 'Mactastic', input: 'cribl_http:edge', s: 70 },
];

describe('lakeGroupTotals', () => {
  it('uses labeled inputs/outputs only and drops child inputs', () => {
    expect(lakeGroupTotals(rows.filter((r) => r.day === D1), 'default')).toEqual([1500, 4000, 10, 40]);
  });
  it('returns undefined for a group with no labeled traffic', () => {
    expect(lakeGroupTotals(rows, 'search')).toBeUndefined();
  });
});

describe('lakeDays', () => {
  it('splits by UTC day, maps group ids case-insensitively, and finds the first day', () => {
    const { days, firstDay } = lakeDays(rows, ['default', 'mactastic', 'Idle']);
    expect(firstDay).toBe('2026-12-21');
    expect(days.get('2026-12-21')).toEqual({ default: [1500, 4000, 10, 40] });
    expect(days.get('2026-12-22')).toEqual({ mactastic: [70, 0, 0, 0] });
  });
  it('keeps a day with rows but no group traffic (a real, quiet day)', () => {
    const { days } = lakeDays([{ day: D1, metric: 'total.in_bytes', worker_group: 'search', s: 5 }], ['default']);
    expect(days.get('2026-12-21')).toEqual({});
  });
});

describe('lakeDayKey', () => {
  it('reads seconds, milliseconds and ISO strings', () => {
    expect(lakeDayKey(D1)).toBe('2026-12-21');
    expect(lakeDayKey(D1 * 1000)).toBe('2026-12-21');
    expect(lakeDayKey('2026-12-21T00:00:00Z')).toBe('2026-12-21');
    expect(lakeDayKey('nope')).toBeUndefined();
    expect(lakeDayKey(undefined)).toBeUndefined();
  });
});

describe('queries', () => {
  it('builds the fixed daily query with the time bounds', () => {
    const q = lakeDailyQuery(100, 200);
    expect(q).toContain('dataset="cribl_metrics"');
    expect(q).toContain('_time>=100 and _time<200');
    expect(q).toContain('by day=bin(_time, 1d), metric, worker_group, input, output');
  });
  it('builds a one-day fallback query', () => {
    expect(lakeSingleDayQuery('2026-12-21')).toContain(`_time>=${D1} and _time<${D2}`);
  });
});
