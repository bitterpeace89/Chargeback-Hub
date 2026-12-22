import {
  dayKey, dayStartMs, DAY_MS, daysToCapture, expiredMonthKeys, HISTORY_META_KEY, monthKeyOf, monthKeysBetween,
  pruneMonth, HISTORY_RETENTION_DAYS, type DayRecord, type DayTotals, type HistoryMeta, type MonthDoc,
} from '../shared/history';
import { totalsForWorkerGroup } from '../shared/metricsRows';

/**
 * Backend endpoint: save daily Worker Group / Edge Fleet totals so usage history outlives the metrics
 * store's short retention.
 *
 * Invoked by the schedule in config/schedules.yml (every 6 hours) and by the "Capture history now"
 * button. Each run:
 *   1. lists Worker Groups and Edge Fleets,
 *   2. finds the oldest sample the metrics store still holds (nothing older can be captured),
 *   3. captures today plus up to MAX_DAYS_PER_RUN missing or unfinished days, two metrics queries each,
 *   4. writes the totals into per-month KV documents (`history/YYYY-MM`), keeping at most one year.
 *
 * Only in/out bytes and events per group per day are saved. Responds with `{ ok, captured, ... }`.
 */

const MAX_DAYS_PER_RUN = 10;
const SEARCH_GROUP_ID = 'default_search';
const AGGREGATIONS = [
  'sum("total.in_bytes").as("total.in_bytes")',
  'sum("total.out_bytes").as("total.out_bytes")',
  'sum("total.in_events").as("total.in_events")',
  'sum("total.out_events").as("total.out_events")',
];

interface Context {
  appId: string;
}

type Row = Record<string, unknown>;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const kvPath = (appId: string, key: string) => `/api/v1/a/${encodeURIComponent(appId)}/kvstore/${key}`;

async function kvRead<T>(appId: string, key: string): Promise<T | undefined> {
  const res = await fetch(kvPath(appId, key), { cache: 'no-store' });
  if (!res.ok) return undefined; // a month with nothing saved yet
  const text = await res.text();
  try {
    return text ? (JSON.parse(text) as T) : undefined;
  } catch {
    return undefined;
  }
}

async function kvWrite(appId: string, key: string, value: unknown): Promise<void> {
  const res = await fetch(kvPath(appId, key), { method: 'PUT', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(value) });
  if (!res.ok) throw new Error(`saving ${key} failed: HTTP ${res.status}`);
}

async function listGroupIds(path: string): Promise<string[]> {
  const res = await fetch(`/api/v1${path}`);
  if (!res.ok) throw new Error(`${path} failed: HTTP ${res.status}`);
  const body = (await res.json()) as { items?: Array<{ id: string }> };
  return (body.items ?? []).map((g) => g.id).filter((id) => id !== SEARCH_GROUP_ID);
}

async function queryRows(earliest: number, latest: number, splitBys: string[]): Promise<Row[]> {
  const res = await fetch('/api/v1/system/metrics/query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ aggs: { aggregations: AGGREGATIONS, cumulative: true, splitBys }, earliest, latest }),
  });
  if (!res.ok) throw new Error(`metrics query failed: HTTP ${res.status}`);
  return ((await res.json()) as { results?: Row[] }).results ?? [];
}

/** Epoch ms of the oldest metrics sample, or undefined when it can't be determined. */
async function liveStartOf(now: number): Promise<number | undefined> {
  const res = await fetch('/api/v1/system/metrics/query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ aggs: { aggregations: ['min(_time).as(first)'], cumulative: true }, earliest: now - 400 * DAY_MS, latest: now }),
  });
  if (!res.ok) return undefined;
  const first = ((await res.json()) as { results?: Array<{ first?: number }> }).results?.[0]?.first;
  if (typeof first !== 'number' || !Number.isFinite(first) || first <= 0) return undefined;
  return first < 1e12 ? first * 1000 : first;
}

async function captureDay(day: string, now: number, liveStart: number | undefined, groupIds: string[]): Promise<DayRecord> {
  const dayEnd = dayStartMs(day) + DAY_MS;
  const start = Math.max(dayStartMs(day), liveStart ?? 0);
  const end = Math.min(dayEnd, now);
  const [inputRows, outputRows] = await Promise.all([
    queryRows(start, end, ['__worker_group', 'input']),
    queryRows(start, end, ['__worker_group', 'output']),
  ]);
  const g: Record<string, DayTotals> = {};
  for (const id of groupIds) {
    const t = totalsForWorkerGroup(id, inputRows, outputRows);
    if (t.inBytes || t.outBytes || t.inEvents || t.outEvents) g[id] = [t.inBytes, t.outBytes, t.inEvents, t.outEvents];
  }
  return { done: dayEnd <= now, g };
}

export async function onRequest(_request: Request, context: Context): Promise<Response> {
  const now = Date.now();
  const appId = context.appId;
  try {
    const [stream, edge] = await Promise.allSettled([listGroupIds('/products/stream/groups'), listGroupIds('/products/edge/groups')]);
    if (stream.status === 'rejected' && edge.status === 'rejected') throw new Error(`could not list groups: ${stream.reason}`);
    const groupIds = [...new Set([...(stream.status === 'fulfilled' ? stream.value : []), ...(edge.status === 'fulfilled' ? edge.value : [])])];

    const liveStart = await liveStartOf(now);
    const floor = Math.max(now - HISTORY_RETENTION_DAYS * DAY_MS, liveStart ?? now - 7 * DAY_MS);

    // Existing months touched by this run (read once, written once).
    const docs = new Map<string, MonthDoc>();
    for (const key of monthKeysBetween(floor, now)) docs.set(key, (await kvRead<MonthDoc>(appId, key)) ?? { days: {} });
    const existing = new Map<string, DayRecord>();
    for (const doc of docs.values()) for (const [d, r] of Object.entries(doc.days)) existing.set(d, r);

    const days = daysToCapture(now, liveStart, existing, MAX_DAYS_PER_RUN);
    const touched = new Set<string>();
    for (const day of days) {
      const record = await captureDay(day, now, liveStart, groupIds);
      const key = monthKeyOf(day);
      docs.get(key)!.days[day] = record;
      touched.add(key);
    }
    for (const key of touched) await kvWrite(appId, key, pruneMonth(docs.get(key)!, now));
    for (const key of expiredMonthKeys(now)) await fetch(kvPath(appId, key), { method: 'DELETE' });

    const meta: HistoryMeta = { lastRun: now, liveStart, captured: days.length };
    await kvWrite(appId, HISTORY_META_KEY, meta);
    return json(200, { ok: true, captured: days, groups: groupIds.length, liveStart: liveStart ? dayKey(liveStart) : null });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`history-snapshot: ${message}`);
    try {
      await kvWrite(appId, HISTORY_META_KEY, { lastRun: now, error: message } satisfies HistoryMeta);
    } catch {
      // nothing more to do
    }
    return json(502, { ok: false, error: message });
  }
}
