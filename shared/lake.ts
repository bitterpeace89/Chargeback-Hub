import { dayKey, DAY_MS, type DayTotals } from './history';
import { totalsForWorkerGroup } from './metricsRows';

/**
 * Cribl Lake's `cribl_metrics` dataset keeps about a month of the same internal metrics the live metrics store
 * holds, but the live store keeps full data for only about a day. This module builds the one fixed query the
 * backend runs against it and turns the resulting rows into daily totals per Worker Group / Edge Fleet, using the
 * same rules as live data (labeled inputs/outputs only, `type:name:protocol` child inputs dropped).
 */

export const LAKE_DATASET = 'cribl_metrics';
const METRICS = ['total.in_bytes', 'total.out_bytes', 'total.in_events', 'total.out_events'] as const;

/** A row of the Lake summary query. `day` is the UTC day (epoch seconds, or an ISO string). */
export interface LakeRow {
  day?: number | string;
  metric?: string;
  worker_group?: string | null;
  input?: string | null;
  output?: string | null;
  s?: number;
}

const WHERE_METRIC = `(${METRICS.map((m) => `metric=="${m}"`).join(' or ')})`;

/** One query for a range of whole UTC days: sums per day, metric, group, input and output. */
export function lakeDailyQuery(fromSec: number, toSec: number): string {
  return `dataset="${LAKE_DATASET}" | where ${WHERE_METRIC} and _time>=${fromSec} and _time<${toSec} | summarize s=sum(value) by day=bin(_time, 1d), metric, worker_group, input, output`;
}

/** The same sums for one window, with no day split (used for the Lake vs live self-check). */
export function lakeWindowQuery(fromSec: number, toSec: number): string {
  return `dataset="${LAKE_DATASET}" | where ${WHERE_METRIC} and _time>=${fromSec} and _time<${toSec} | summarize s=sum(value) by metric, worker_group, input, output`;
}

/** The single-day form, used if the `bin()` form is rejected. */
export function lakeSingleDayQuery(day: string): string {
  const from = Date.parse(`${day}T00:00:00.000Z`) / 1000;
  return lakeWindowQuery(from, from + DAY_MS / 1000);
}

/** UTC day key for a Lake `day` value, or undefined if it can't be read. */
export function lakeDayKey(value: number | string | undefined): string | undefined {
  if (value === undefined || value === null) return undefined;
  const n = typeof value === 'number' ? value : Number(value);
  if (Number.isFinite(n)) return dayKey(n < 1e12 ? n * 1000 : n);
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? dayKey(parsed) : undefined;
}

type Row = Record<string, unknown>;
const FIELD: Record<string, string> = {
  'total.in_bytes': 'total.in_bytes', 'total.in_events': 'total.in_events',
  'total.out_bytes': 'total.out_bytes', 'total.out_events': 'total.out_events',
};

/** Turn summary rows into the per-input / per-output rows `totalsForWorkerGroup` expects. */
export function toMetricRows(rows: LakeRow[]): { inputRows: Row[]; outputRows: Row[] } {
  const inputs = new Map<string, Row>();
  const outputs = new Map<string, Row>();
  for (const r of rows) {
    if (!r.worker_group || !r.metric || !FIELD[r.metric] || typeof r.s !== 'number') continue;
    const isIn = r.metric.startsWith('total.in_');
    const label = isIn ? r.input : r.output;
    if (typeof label !== 'string') continue;
    const map = isIn ? inputs : outputs;
    const key = `${r.worker_group}|${label}`;
    const row = map.get(key) ?? { __worker_group: r.worker_group, [isIn ? 'input' : 'output']: label };
    row[FIELD[r.metric]] = r.s;
    map.set(key, row);
  }
  return { inputRows: [...inputs.values()], outputRows: [...outputs.values()] };
}

/** [inBytes, outBytes, inEvents, outEvents] for one group from Lake rows, or undefined when all zero. */
export function lakeGroupTotals(rows: LakeRow[], groupId: string): DayTotals | undefined {
  const { inputRows, outputRows } = toMetricRows(rows);
  const t = totalsForWorkerGroup(groupId, inputRows, outputRows);
  return t.inBytes || t.outBytes || t.inEvents || t.outEvents ? [t.inBytes, t.outBytes, t.inEvents, t.outEvents] : undefined;
}

/**
 * Daily totals per group from a multi-day query. Returns, for each UTC day that has any rows, the groups with traffic
 * (keyed by the ids in `groupIds`, matched case-insensitively), plus the first day Lake had any data.
 */
export function lakeDays(rows: LakeRow[], groupIds: string[]): { days: Map<string, Record<string, DayTotals>>; firstDay?: string } {
  const byDay = new Map<string, LakeRow[]>();
  for (const r of rows) {
    const day = lakeDayKey(r.day);
    if (day) byDay.set(day, [...(byDay.get(day) ?? []), r]);
  }
  const days = new Map<string, Record<string, DayTotals>>();
  for (const [day, dayRows] of byDay) {
    const g: Record<string, DayTotals> = {};
    for (const id of groupIds) {
      const t = lakeGroupTotals(dayRows, id);
      if (t) g[id] = t;
    }
    days.set(day, g);
  }
  return { days, firstDay: [...days.keys()].sort()[0] };
}
