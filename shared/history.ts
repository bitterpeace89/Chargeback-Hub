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
  /** True once the day was complete when it was captured, so the record is final. */
  done: boolean;
  /** Where the totals came from. Records without this (saved by versions before 1.0.24) are not trusted: they were
   *  pulled from a live store that keeps only about a day of full data, so older days came out empty or low. */
  src?: 'lake' | 'live';
  /** Totals by group id; groups with no traffic are omitted. */
  g: Record<string, DayTotals>;
}

export interface MonthDoc {
  days: Record<string, DayRecord>;
}

export interface HistoryMeta {
  lastRun: number;
  /** Days written by the last run. */
  captured?: number;
  /** First UTC day Cribl Lake has data for (Lake keeps about a month). */
  lakeFirstDay?: string;
  /** Days in the last 45 still waiting to be filled from Lake. */
  remaining?: number;
  /** Why Lake could not be used on the last run, if so. */
  lakeError?: string;
  /** Lake vs live comparison over the last overlapping window. */
  selfCheck?: { at: number; ok: boolean; worst?: { group: string; ratio: number }; note?: string };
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
  /** UTC days (YYYY-MM-DD) that were counted. */
  days: Set<string>;
  /** End of the most recent counted day (epoch ms), if any. */
  lastEnd?: number;
}

/** A saved day can be trusted when it was final at capture time and came from a source known to be complete. */
export function isTrusted(rec: DayRecord | undefined): rec is DayRecord {
  return !!rec && rec.done && (rec.src === 'lake' || rec.src === 'live');
}

/**
 * Sum trusted, final saved days that lie entirely inside [from, to]. Only whole UTC days count, so a range edge that
 * falls mid-day loses at most that partial day.
 */
export function sumHistory(months: Array<MonthDoc | undefined>, from: number, to: number): HistorySums {
  const totals = new Map<string, DayTotals>();
  const days = new Set<string>();
  let lastEnd: number | undefined;
  for (const doc of months) {
    for (const [day, rec] of Object.entries(doc?.days ?? {})) {
      const start = dayStartMs(day);
      if (!isTrusted(rec) || !Number.isFinite(start) || start < from || start + DAY_MS > to) continue;
      days.add(day);
      lastEnd = Math.max(lastEnd ?? 0, start + DAY_MS);
      for (const [group, t] of Object.entries(rec.g)) {
        const sum = totals.get(group) ?? [0, 0, 0, 0];
        totals.set(group, [sum[0] + t[0], sum[1] + t[1], sum[2] + t[2], sum[3] + t[3]]);
      }
    }
  }
  return { totals, days, lastEnd };
}

/** Whole UTC days inside [from, to) that are not in `have`, as YYYY-MM-DD. */
export function missingDays(from: number, to: number, have: Set<string>): string[] {
  const out: string[] = [];
  for (let t = dayStartMs(dayKey(from)); t < to; t += DAY_MS) {
    if (t < from) continue; // partial first day
    if (!have.has(dayKey(t))) out.push(dayKey(t));
  }
  return out;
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

/**
 * Days that still need filling from Lake, oldest first: every day from the first day Lake has (or `lookbackDays` ago)
 * through today that has no trusted final record from Lake. Today always counts.
 */
export function lakeDaysNeeded(now: number, existing: Map<string, DayRecord>, lakeFirstDay: string | undefined, lookbackDays = 45): string[] {
  const today = dayKey(now);
  const floor = lakeFirstDay && lakeFirstDay > dayKey(now - lookbackDays * DAY_MS) ? lakeFirstDay : dayKey(now - lookbackDays * DAY_MS);
  const needed: string[] = [];
  for (let t = dayStartMs(floor); t <= dayStartMs(today); t += DAY_MS) {
    const day = dayKey(t);
    const rec = existing.get(day);
    if (day === today || !(rec?.src === 'lake' && rec.done)) needed.push(day);
  }
  return needed;
}

/** One contiguous run of at most `max` days starting at the oldest needed day, and how many needed days are left after it. */
export function lakeWindow(needed: string[], max: number): { from: string; to: string; remaining: number } | undefined {
  if (needed.length === 0) return undefined;
  const from = needed[0];
  const lastAllowed = dayKey(dayStartMs(from) + (max - 1) * DAY_MS);
  const inWindow = needed.filter((d) => d <= lastAllowed);
  return { from, to: inWindow[inWindow.length - 1], remaining: needed.length - inWindow.length };
}

/** The days the live store can still supply on its own (today and yesterday), if Lake is unavailable and they aren't already final from Lake. */
export function liveFallbackDays(now: number, existing: Map<string, DayRecord>): string[] {
  return [dayKey(now), dayKey(now - DAY_MS)].filter((d) => !(existing.get(d)?.src === 'lake' && existing.get(d)?.done));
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
