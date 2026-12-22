/**
 * Saved usage history: one small record per UTC day per Worker Group / Edge Fleet, kept for up to a year.
 *
 * Why: Cribl's metrics store keeps only a short window (about a week in the environments checked), so
 * ranges longer than that would silently show the same totals. A scheduled backend endpoint saves the
 * daily totals, and the UI adds them back for the part of a range the live store no longer covers.
 *
 * Only the four totals per group per day are kept (no sources, hosts, users or hostnames).
 * Stored in the app's KV store, one document per month at `history/YYYY-MM`.
 */

export const HISTORY_RETENTION_DAYS = 365;
export const HISTORY_KEY_PREFIX = 'history/';
export const HISTORY_META_KEY = 'history/meta';
export const DAY_MS = 24 * 60 * 60 * 1000;

/** [inBytes, outBytes, inEvents, outEvents] */
export type DayTotals = [number, number, number, number];

export interface DayRecord {
  /** True once the day had ended when it was captured, so the record is final. */
  done: boolean;
  /** Totals by group id; groups with no traffic are omitted. */
  g: Record<string, DayTotals>;
}

export interface MonthDoc {
  days: Record<string, DayRecord>;
}

export interface HistoryMeta {
  lastRun: number;
  /** Oldest sample the live metrics store held at the last run. */
  liveStart?: number;
  /** Days captured by the last run. */
  captured?: number;
  error?: string;
}

/** `YYYY-MM-DD` (UTC). */
export function dayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function monthKeyOf(day: string): string {
  return `${HISTORY_KEY_PREFIX}${day.slice(0, 7)}`;
}

export function dayStartMs(day: string): number {
  return Date.parse(`${day}T00:00:00.000Z`);
}

/** Month keys (`history/YYYY-MM`) that overlap [from, to]. */
export function monthKeysBetween(from: number, to: number): string[] {
  const keys: string[] = [];
  const cursor = new Date(dayStartMs(dayKey(from)));
  cursor.setUTCDate(1);
  while (cursor.getTime() <= to) {
    keys.push(monthKeyOf(dayKey(cursor.getTime())));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return keys;
}

export interface HistorySums {
  /** Group id -> summed totals for the whole days counted. */
  totals: Map<string, DayTotals>;
  daysCounted: number;
}

/**
 * Sum saved days that lie entirely inside [from, min(to, before)]. `before` is where the live metrics
 * store starts: days from there on are already in the live query, so counting them again would double up.
 * Only whole UTC days count, so a range edge that falls mid-day loses at most that partial day.
 */
export function sumHistory(months: Array<MonthDoc | undefined>, from: number, to: number, before: number): HistorySums {
  const totals = new Map<string, DayTotals>();
  let daysCounted = 0;
  const limit = Math.min(to, before);
  for (const doc of months) {
    for (const [day, rec] of Object.entries(doc?.days ?? {})) {
      const start = dayStartMs(day);
      if (!Number.isFinite(start) || start < from || start + DAY_MS > limit) continue;
      daysCounted++;
      for (const [group, t] of Object.entries(rec.g)) {
        const sum = totals.get(group) ?? [0, 0, 0, 0];
        totals.set(group, [sum[0] + t[0], sum[1] + t[1], sum[2] + t[2], sum[3] + t[3]]);
      }
    }
  }
  return { totals, daysCounted };
}

/** Oldest saved day (`YYYY-MM-DD`), if any. */
export function earliestSavedDay(months: Array<MonthDoc | undefined>): string | undefined {
  let min: string | undefined;
  for (const doc of months) {
    for (const day of Object.keys(doc?.days ?? {})) {
      if (!min || day < min) min = day;
    }
  }
  return min;
}

/** Days still to capture, most useful first: today (always refreshed), then missing/unfinished days, oldest first. */
export function daysToCapture(now: number, liveStart: number | undefined, existing: Map<string, DayRecord>, max: number): string[] {
  const today = dayKey(now);
  const floor = Math.max(now - HISTORY_RETENTION_DAYS * DAY_MS, liveStart ?? now - 7 * DAY_MS);
  const missing: string[] = [];
  for (let t = dayStartMs(dayKey(floor)); t < dayStartMs(today); t += DAY_MS) {
    const day = dayKey(t);
    if (!existing.get(day)?.done) missing.push(day);
  }
  return [today, ...missing].slice(0, max);
}

/** Drop days older than the retention window. Returns the same object when nothing was removed. */
export function pruneMonth(doc: MonthDoc, now: number): MonthDoc {
  const cutoff = dayKey(now - HISTORY_RETENTION_DAYS * DAY_MS);
  const kept = Object.entries(doc.days).filter(([day]) => day >= cutoff);
  return kept.length === Object.keys(doc.days).length ? doc : { days: Object.fromEntries(kept) };
}

/** The two month documents just before the retention window; deleting them each run keeps storage capped without listing keys. */
export function expiredMonthKeys(now: number): string[] {
  const cutoff = new Date(dayStartMs(dayKey(now - HISTORY_RETENTION_DAYS * DAY_MS)));
  cutoff.setUTCDate(1);
  return [1, 2].map((back) => {
    const d = new Date(cutoff);
    d.setUTCMonth(d.getUTCMonth() - back);
    return monthKeyOf(dayKey(d.getTime()));
  });
}
