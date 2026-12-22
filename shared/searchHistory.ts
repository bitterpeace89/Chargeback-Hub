import { dayKey, dayStartMs, DAY_MS, HISTORY_RETENTION_DAYS } from './history';

/**
 * Saved Search usage: one record per UTC day with, for each user, how many jobs they ran, the CPU seconds
 * and the bytes scanned. Kept for up to a year in KV documents `history-search/YYYY-MM`.
 *
 * User ids and display names (usually emails) are stored because per-user usage is what gets charged back;
 * nothing about the queries themselves (text, datasets, results) is kept.
 */

export const SEARCH_KEY_PREFIX = 'history-search/';
export const SEARCH_META_KEY = 'history-search/meta';
/** A day is final once this long has passed after it ended, so late-finishing jobs are included. */
export const SEARCH_GRACE_MS = DAY_MS;

/** [jobs, cpuSeconds, bytesScanned] */
export type SearchUserTotals = [number, number, number];

export interface SearchDayRecord {
  done: boolean;
  u: Record<string, SearchUserTotals>;
}

export interface SearchMonthDoc {
  days: Record<string, SearchDayRecord>;
  /** User id -> display name or email. */
  names: Record<string, string>;
}

export interface SearchHistoryMeta {
  lastRun: number;
  /** Jobs read in the last run. */
  jobs?: number;
  /** True when the job list hit the page cap, so the newest days may be incomplete. */
  truncated?: boolean;
  error?: string;
}

/** The parts of a Search job this module reads. */
export interface JobLike {
  user: string;
  displayUsername?: string;
  timeCreated?: number;
  timeStarted?: number;
  timeCompleted?: number;
  cpuMetrics?: { totalCPUSeconds?: number; billableCPUSeconds?: number };
  totalBytesScanned?: number;
}

/** CPU seconds Cribl reports for a job (billable if present), else its wall-clock duration; undefined if neither is known yet. */
export function cpuSecondsOf(job: JobLike): number | undefined {
  const cpu = job.cpuMetrics?.billableCPUSeconds ?? job.cpuMetrics?.totalCPUSeconds;
  if (cpu !== undefined) return cpu;
  if (job.timeStarted && job.timeCompleted) return (job.timeCompleted - job.timeStarted) / 1000;
  return undefined;
}

export function searchMonthKeyOf(day: string): string {
  return `${SEARCH_KEY_PREFIX}${day.slice(0, 7)}`;
}

export function searchMonthKeysBetween(from: number, to: number): string[] {
  const keys: string[] = [];
  const cursor = new Date(dayStartMs(dayKey(from)));
  cursor.setUTCDate(1);
  while (cursor.getTime() <= to) {
    keys.push(searchMonthKeyOf(dayKey(cursor.getTime())));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return keys;
}

/** Group jobs by the UTC day they were created. Jobs without a creation time are skipped. */
export function aggregateJobsByDay(jobs: JobLike[], now: number): { days: Map<string, SearchDayRecord>; names: Record<string, string> } {
  const days = new Map<string, SearchDayRecord>();
  const names: Record<string, string> = {};
  const oldest = now - HISTORY_RETENTION_DAYS * DAY_MS;
  for (const job of jobs) {
    if (!job.timeCreated || !job.user || job.timeCreated < oldest) continue;
    const day = dayKey(job.timeCreated);
    const rec = days.get(day) ?? { done: dayStartMs(day) + DAY_MS + SEARCH_GRACE_MS <= now, u: {} };
    const t = rec.u[job.user] ?? [0, 0, 0];
    t[0] += 1;
    t[1] += cpuSecondsOf(job) ?? 0;
    t[2] += job.totalBytesScanned ?? 0;
    rec.u[job.user] = t;
    days.set(day, rec);
    if (job.displayUsername) names[job.user] = job.displayUsername;
  }
  for (const rec of days.values()) {
    for (const t of Object.values(rec.u)) t[1] = Math.round(t[1] * 1000) / 1000;
  }
  return { days, names };
}

/**
 * Merge freshly aggregated days into the stored ones. A stored day that is already final is never overwritten.
 * When the job list was cut short, nothing is marked final, because newer days may be missing jobs.
 */
export function mergeDays(
  existing: Record<string, SearchDayRecord>,
  fresh: Map<string, SearchDayRecord>,
  truncated: boolean,
): Record<string, SearchDayRecord> {
  const out = { ...existing };
  for (const [day, rec] of fresh) {
    if (out[day]?.done) continue;
    out[day] = truncated ? { ...rec, done: false } : rec;
  }
  return out;
}

/** Drop days older than the retention window. */
export function pruneSearchMonth(doc: SearchMonthDoc, now: number): SearchMonthDoc {
  const cutoff = dayKey(now - HISTORY_RETENTION_DAYS * DAY_MS);
  const days = Object.fromEntries(Object.entries(doc.days).filter(([day]) => day >= cutoff));
  const users = new Set(Object.values(days).flatMap((d) => Object.keys(d.u)));
  const names = Object.fromEntries(Object.entries(doc.names).filter(([id]) => users.has(id)));
  return { days, names };
}

export interface SavedSearchDay {
  day: string;
  user: string;
  name?: string;
  totals: SearchUserTotals;
}

/** Final saved days that lie entirely inside [from, to], flattened to one row per user per day. */
export function finalDaysInRange(months: Array<SearchMonthDoc | undefined>, from: number, to: number): { rows: SavedSearchDay[]; days: Set<string> } {
  const rows: SavedSearchDay[] = [];
  const days = new Set<string>();
  for (const doc of months) {
    for (const [day, rec] of Object.entries(doc?.days ?? {})) {
      const start = dayStartMs(day);
      if (!rec.done || !Number.isFinite(start) || start < from || start + DAY_MS > to) continue;
      days.add(day);
      for (const [user, totals] of Object.entries(rec.u)) rows.push({ day, user, name: doc?.names[user], totals });
    }
  }
  return { rows, days };
}

export function earliestSearchDay(months: Array<SearchMonthDoc | undefined>): string | undefined {
  let min: string | undefined;
  for (const doc of months) for (const day of Object.keys(doc?.days ?? {})) if (!min || day < min) min = day;
  return min;
}
