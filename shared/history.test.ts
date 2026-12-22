import { describe, expect, it } from 'vitest';
import { DAY_MS, dayKey, earliestSavedDay, expiredMonthKeys, isTrusted, lakeDaysNeeded, lakeWindow, liveFallbackDays, missingDays, monthKeysBetween, pruneMonth, sumHistory, type DayRecord, type MonthDoc } from './history';

const lake = (a: number, done = true): DayRecord => ({ done, src: 'lake', g: { prod: [a, a * 2, a * 3, a * 4] } });
const t = (day: string) => Date.parse(`${day}T00:00:00Z`);

describe('isTrusted', () => {
  it('trusts only final records with a known source', () => {
    expect(isTrusted(lake(1))).toBe(true);
    expect(isTrusted({ done: true, src: 'live', g: {} })).toBe(true);
    expect(isTrusted({ done: true, g: {} })).toBe(false); // saved before 1.0.24
    expect(isTrusted(lake(1, false))).toBe(false);
    expect(isTrusted(undefined)).toBe(false);
  });
});

describe('sumHistory', () => {
  const doc: MonthDoc = { days: { '2026-12-01': lake(1), '2026-12-02': lake(2), '2026-12-03': lake(4), '2026-12-04': { done: true, g: { prod: [99, 99, 99, 99] } } } };
  it('sums trusted whole days inside the range', () => {
    const r = sumHistory([doc], t('2026-12-01'), t('2026-12-04'));
    expect([...r.days]).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    expect(r.totals.get('prod')).toEqual([7, 14, 21, 28]);
    expect(r.lastEnd).toBe(t('2026-12-04'));
  });
  it('ignores untrusted days and a partial first day', () => {
    expect(sumHistory([doc], t('2026-12-01') + 1000, t('2026-12-10')).days.has('2026-12-01')).toBe(false);
    expect(sumHistory([doc], t('2026-12-04'), t('2026-12-10')).days.size).toBe(0);
  });
  it('tolerates missing months', () => {
    expect(sumHistory([undefined], 0, Date.now()).days.size).toBe(0);
  });
});

describe('missingDays', () => {
  it('lists whole days with no record and skips a partial first day', () => {
    expect(missingDays(t('2026-12-01') + 5, t('2026-12-05'), new Set(['2026-12-03']))).toEqual(['2026-12-02', '2026-12-04']);
  });
});

describe('monthKeysBetween', () => {
  it('lists each month once', () => {
    expect(monthKeysBetween(t('2026-11-20'), t('2027-01-05'))).toEqual(['history/2026-11', 'history/2026-12', 'history/2027-01']);
  });
});

describe('lake planning', () => {
  const now = t('2026-12-22') + 5 * 3600_000;
  it('needs every day from the first Lake day without a final Lake record, and always today', () => {
    const existing = new Map<string, DayRecord>([['2026-12-20', lake(1)], ['2026-12-21', { done: true, g: {} }]]);
    expect(lakeDaysNeeded(now, existing, '2026-12-18')).toEqual(['2026-12-18', '2026-12-19', '2026-12-21', '2026-12-22']);
  });
  it('never reaches back more than the lookback', () => {
    expect(lakeDaysNeeded(now, new Map(), undefined, 5).length).toBe(6);
    expect(lakeDaysNeeded(now, new Map(), '2020-01-01', 5).length).toBe(6);
  });
  it('cuts the work into windows and reports what is left', () => {
    const needed = lakeDaysNeeded(now, new Map(), '2026-12-01');
    expect(lakeWindow(needed, 16)).toEqual({ from: '2026-12-01', to: '2026-12-16', remaining: 6 });
    expect(lakeWindow(needed, 50)).toEqual({ from: '2026-12-01', to: '2026-12-22', remaining: 0 });
    expect(lakeWindow([], 16)).toBeUndefined();
  });
  it('falls back to today and yesterday only when they are not final from Lake', () => {
    expect(liveFallbackDays(now, new Map())).toEqual(['2026-12-22', '2026-12-21']);
    expect(liveFallbackDays(now, new Map([['2026-12-21', lake(1)]]))).toEqual(['2026-12-22']);
  });
});

describe('retention', () => {
  const now = t('2026-12-22');
  it('prunes days older than a year', () => {
    const old = dayKey(now - 400 * DAY_MS);
    const pruned = pruneMonth({ days: { [old]: lake(1), '2026-12-01': lake(1) } }, now);
    expect(Object.keys(pruned.days)).toEqual(['2026-12-01']);
  });
  it('names the two months just before the retention window', () => {
    expect(expiredMonthKeys(now)).toEqual(['history/2025-11', 'history/2025-10']);
  });
  it('finds the earliest saved day', () => {
    expect(earliestSavedDay([{ days: { '2026-12-03': lake(1) } }, undefined, { days: { '2026-11-30': lake(1) } }])).toBe('2026-11-30');
  });
});
