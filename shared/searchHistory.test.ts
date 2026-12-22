import { describe, expect, it } from 'vitest';
import { DAY_MS } from './history';
import { aggregateJobsByDay, cpuSecondsOf, earliestSearchDay, finalDaysInRange, mergeDays, pruneSearchMonth, searchMonthKeysBetween, type SearchDayRecord, type SearchMonthDoc } from './searchHistory';

const t = (day: string, h = 12) => Date.parse(`${day}T00:00:00Z`) + h * 3600_000;
const now = t('2026-12-22', 10);

describe('cpuSecondsOf', () => {
  it('prefers billable, then total, then wall-clock', () => {
    expect(cpuSecondsOf({ user: 'u', cpuMetrics: { billableCPUSeconds: 3, totalCPUSeconds: 9 } })).toBe(3);
    expect(cpuSecondsOf({ user: 'u', cpuMetrics: { totalCPUSeconds: 9 } })).toBe(9);
    expect(cpuSecondsOf({ user: 'u', timeStarted: 1000, timeCompleted: 3500 })).toBe(2.5);
    expect(cpuSecondsOf({ user: 'u' })).toBeUndefined();
  });
});

describe('aggregateJobsByDay', () => {
  const jobs = [
    { user: 'a', displayUsername: 'a@x.com', timeCreated: t('2026-12-20'), cpuMetrics: { billableCPUSeconds: 2 }, totalBytesScanned: 100 },
    { user: 'a', timeCreated: t('2026-12-20', 14), cpuMetrics: { billableCPUSeconds: 3 }, totalBytesScanned: 50 },
    { user: 'b', timeCreated: t('2026-12-20', 1) },
    { user: 'a', timeCreated: t('2026-12-22', 5) },
    { user: 'c' },
  ];
  it('sums per user per UTC day and skips jobs without a time', () => {
    const { days, names } = aggregateJobsByDay(jobs, now);
    expect(days.get('2026-12-20')?.u).toEqual({ a: [2, 5, 150], b: [1, 0, 0] });
    expect([...days.keys()].sort()).toEqual(['2026-12-20', '2026-12-22']);
    expect(names).toEqual({ a: 'a@x.com' });
  });
  it('marks a day final only after a full day of grace', () => {
    const { days } = aggregateJobsByDay(jobs, now);
    expect(days.get('2026-12-20')?.done).toBe(true);
    expect(days.get('2026-12-22')?.done).toBe(false);
    expect(aggregateJobsByDay([{ user: 'a', timeCreated: t('2026-12-21') }], now).days.get('2026-12-21')?.done).toBe(false);
  });
  it('ignores jobs older than a year', () => {
    expect(aggregateJobsByDay([{ user: 'a', timeCreated: now - 400 * DAY_MS }], now).days.size).toBe(0);
  });
});

describe('mergeDays', () => {
  const rec = (n: number, done: boolean): SearchDayRecord => ({ done, u: { a: [n, 0, 0] } });
  it('never overwrites a final day', () => {
    expect(mergeDays({ d1: rec(1, true) }, new Map([['d1', rec(9, true)]]), false).d1.u.a[0]).toBe(1);
  });
  it('replaces unfinished days and adds new ones', () => {
    const out = mergeDays({ d1: rec(1, false) }, new Map([['d1', rec(2, true)], ['d2', rec(3, true)]]), false);
    expect(out.d1.u.a[0]).toBe(2);
    expect(out.d2.done).toBe(true);
  });
  it('marks nothing final when the job list was truncated', () => {
    expect(mergeDays({}, new Map([['d2', rec(3, true)]]), true).d2.done).toBe(false);
  });
});

describe('finalDaysInRange', () => {
  const doc: SearchMonthDoc = {
    days: { '2026-12-10': { done: true, u: { a: [1, 2, 3] } }, '2026-12-11': { done: false, u: { a: [9, 9, 9] } }, '2026-12-12': { done: true, u: { b: [1, 1, 1] } } },
    names: { a: 'a@x.com' },
  };
  it('returns only final whole days inside the range, with names', () => {
    const { rows, days } = finalDaysInRange([doc, undefined], t('2026-12-10', 0), t('2026-12-13', 0));
    expect([...days].sort()).toEqual(['2026-12-10', '2026-12-12']);
    expect(rows[0]).toEqual({ day: '2026-12-10', user: 'a', name: 'a@x.com', totals: [1, 2, 3] });
  });
  it('drops a partial first day', () => {
    expect(finalDaysInRange([doc], t('2026-12-10', 5), t('2026-12-13', 0)).days.has('2026-12-10')).toBe(false);
  });
});

describe('housekeeping', () => {
  it('prunes old days and orphaned names', () => {
    const doc: SearchMonthDoc = { days: { '2025-01-01': { done: true, u: { old: [1, 1, 1] } }, '2026-12-01': { done: true, u: { a: [1, 1, 1] } } }, names: { old: 'o', a: 'a' } };
    const out = pruneSearchMonth(doc, now);
    expect(Object.keys(out.days)).toEqual(['2026-12-01']);
    expect(out.names).toEqual({ a: 'a' });
  });
  it('lists months and finds the earliest day', () => {
    expect(searchMonthKeysBetween(t('2026-11-20'), t('2026-12-05'))).toEqual(['history-search/2026-11', 'history-search/2026-12']);
    expect(earliestSearchDay([{ days: { '2026-12-03': { done: true, u: {} } }, names: {} }])).toBe('2026-12-03');
  });
});
