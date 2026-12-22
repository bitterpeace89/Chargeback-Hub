import { describe, expect, it } from 'vitest';
import { daysToCapture, DAY_MS, dayKey, earliestSavedDay, expiredMonthKeys, monthKeysBetween, pruneMonth, sumHistory, type DayRecord, type MonthDoc } from './history';

const rec = (a: number): DayRecord => ({ done: true, g: { prod: [a, a * 2, a * 3, a * 4] } });
const t = (day: string) => Date.parse(`${day}T00:00:00Z`);

describe('sumHistory', () => {
  const doc: MonthDoc = { days: { '2026-12-01': rec(1), '2026-12-02': rec(2), '2026-12-03': rec(4) } };
  it('sums whole days inside the range and before the live store', () => {
    const r = sumHistory([doc], t('2026-12-01'), t('2026-12-10'), t('2026-12-03'));
    expect(r.daysCounted).toBe(2);
    expect(r.totals.get('prod')).toEqual([3, 6, 9, 12]);
  });
  it('skips days the live store already covers', () => {
    expect(sumHistory([doc], t('2026-12-01'), t('2026-12-10'), t('2026-12-01')).daysCounted).toBe(0);
  });
  it('skips days before the range start (partial first day is dropped)', () => {
    expect(sumHistory([doc], t('2026-12-01') + 1000, t('2026-12-10'), t('2026-12-10')).daysCounted).toBe(2);
  });
  it('tolerates missing months', () => {
    expect(sumHistory([undefined], 0, Date.now(), Date.now()).daysCounted).toBe(0);
  });
});

describe('monthKeysBetween', () => {
  it('lists each month once', () => {
    expect(monthKeysBetween(t('2026-11-20'), t('2027-01-05'))).toEqual(['history/2026-11', 'history/2026-12', 'history/2027-01']);
  });
});

describe('daysToCapture', () => {
  const now = t('2026-12-22') + 5 * 60 * 60 * 1000;
  it('puts today first, then unfinished days oldest first, within the live window', () => {
    const existing = new Map<string, DayRecord>([['2026-12-20', rec(1)]]);
    expect(daysToCapture(now, t('2026-12-18'), existing, 10)).toEqual(['2026-12-22', '2026-12-18', '2026-12-19', '2026-12-21']);
  });
  it('caps the number of days per run', () => {
    expect(daysToCapture(now, t('2026-11-01'), new Map(), 3)).toHaveLength(3);
  });
  it('never reaches past one year', () => {
    const days = daysToCapture(now, t('2020-01-01'), new Map(), 1000);
    expect(days.length).toBeLessThanOrEqual(366);
  });
});

describe('retention', () => {
  const now = t('2026-12-22');
  it('prunes days older than a year', () => {
    const old = dayKey(now - 400 * DAY_MS);
    const pruned = pruneMonth({ days: { [old]: rec(1), '2026-12-01': rec(1) } }, now);
    expect(Object.keys(pruned.days)).toEqual(['2026-12-01']);
  });
  it('names the two months just before the retention window', () => {
    expect(expiredMonthKeys(now)).toEqual(['history/2025-11', 'history/2025-10']);
  });
  it('finds the earliest saved day', () => {
    expect(earliestSavedDay([{ days: { '2026-12-03': rec(1) } }, undefined, { days: { '2026-11-30': rec(1) } }])).toBe('2026-11-30');
  });
});
