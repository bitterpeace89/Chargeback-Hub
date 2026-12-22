import {
  dayKey, dayStartMs, DAY_MS, expiredMonthKeys, HISTORY_META_KEY, lakeDaysNeeded, lakeWindow, liveFallbackDays, monthKeyOf,
  monthKeysBetween, pruneMonth, type DayRecord, type DayTotals, type HistoryMeta, type MonthDoc,
} from '../shared/history';
import { lakeDailyQuery, lakeDays, lakeGroupTotals, lakeSingleDayQuery, lakeWindowQuery, type LakeRow } from '../shared/lake';
import { totalsForWorkerGroup } from '../shared/metricsRows';

/**
 * Backend endpoint: save daily Worker Group / Edge Fleet totals so usage history outlives the live metrics store.
 *
 * Why Lake: the live metrics store keeps full data for only about a day, while Cribl Lake's `cribl_metrics` dataset keeps
 * about a month of the same metrics. Each run:
 *   1. lists Worker Groups and Edge Fleets,
 *   2. finds the days (from the first day Lake has through today) that have no final record from Lake,
 *   3. runs ONE fixed, read-only Lake query for up to 16 of those days and writes a record per day (`src: 'lake'`),
 *   4. if Lake can't be used, falls back to the live store for today and yesterday only,
 *   5. compares Lake with live over the last overlapping hours as a self-check.
 * Records are kept per month in KV (`history/YYYY-MM`) for at most one year. Only four totals per group per day are saved.
 *
 * Invoked by the schedule in config/schedules.yml (every 6 hours) and by the "Capture history now" button.
 */

const MAX_LAKE_DAYS = 16;
const LOOKBACK_DAYS = 45;
const LAKE_WAIT_MS = 200_000;
const SELF_CHECK_BUDGET_MS = 100_000;
/** Lake lags real time a little; a day counts as final this long after it ends. */
const LAKE_LAG_MS = 60 * 60 * 1000;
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

class LakeRejected extends Error {}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const kvPath = (appId: string, key: string) => `/api/v1/a/${encodeURIComponent(appId)}/kvstore/${key}`;

async function kvRead<T>(appId: string, key: string): Promise<T | undefined> {
  const res = await fetch(kvPath(appId, key), { cache: 'no-store' });
  if (!res.ok) return undefined; // nothing saved yet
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

/**
 * Runs one fixed, read-only Search job and returns its summary rows. The query text comes only from shared/lake.ts;
 * nothing from a request is ever put into it. The job is private to the app's caller.
 */
async function lakeRows(query: string, earliest: string, waitMs: number): Promise<LakeRow[]> {
  const created = await fetch(`/api/v1/m/${SEARCH_GROUP_ID}/search/jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, earliest, latest: 'now', isPrivate: true }),
  });
  if (!created.ok) {
    const text = (await created.text()).slice(0, 200);
    if (created.status === 400) throw new LakeRejected(`the Lake query was rejected: ${text}`);
    throw new Error(`could not start the Lake query: HTTP ${created.status} ${text}`);
  }
  const id = ((await created.json()) as { items?: Array<{ id?: string }> }).items?.[0]?.id;
  if (!id) throw new Error('the Lake query returned no job id');
  const results = (limit: number, offset: number) => fetch(`/api/v1/m/${SEARCH_GROUP_ID}/search/jobs/${encodeURIComponent(id)}/results?limit=${limit}&offset=${offset}`);
  const deadline = Date.now() + waitMs;
  for (;;) {
    const res = await results(1, 0);
    if (!res.ok) throw new Error(`reading the Lake query failed: HTTP ${res.status}`);
    const header = JSON.parse((await res.text()).split('\n')[0] || '{}') as { isFinished?: boolean };
    if (header.isFinished) break;
    if (Date.now() > deadline) throw new Error('the Lake query did not finish in time');
    await sleep(5000);
  }
  const rows: LakeRow[] = [];
  const PAGE = 1000;
  for (let offset = 0; ; offset += PAGE) {
    const res = await results(PAGE, offset);
    if (!res.ok) throw new Error(`reading Lake results failed: HTTP ${res.status}`);
    const lines = (await res.text()).split('\n').filter((l) => l.trim());
    const page = lines.slice(1).map((l) => JSON.parse(l) as LakeRow);
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

/** The day's totals from the live store (used only when Lake can't be). */
async function liveDay(day: string, now: number, groupIds: string[]): Promise<DayRecord> {
  const dayEnd = dayStartMs(day) + DAY_MS;
  const [inputRows, outputRows] = await Promise.all([
    queryRows(dayStartMs(day), Math.min(dayEnd, now), ['__worker_group', 'input']),
    queryRows(dayStartMs(day), Math.min(dayEnd, now), ['__worker_group', 'output']),
  ]);
  const g: Record<string, DayTotals> = {};
  for (const id of groupIds) {
    const t = totalsForWorkerGroup(id, inputRows, outputRows);
    if (t.inBytes || t.outBytes || t.inEvents || t.outEvents) g[id] = [t.inBytes, t.outBytes, t.inEvents, t.outEvents];
  }
  // The live store holds only about a day, so a day is only complete if this ran right after it ended.
  return { done: dayEnd <= now && now - dayEnd <= 45 * 60 * 1000, src: 'live', g };
}

/** Compare Lake with live over the last overlapping hours. Best effort: a failure here never fails the run. */
async function selfCheck(now: number, groupIds: string[]): Promise<NonNullable<HistoryMeta['selfCheck']>> {
  const to = Math.floor((now - 60 * 60 * 1000) / 60000) * 60000;
  const from = to - 2 * 60 * 60 * 1000;
  try {
    const [rows, liveIn, liveOut] = await Promise.all([
      lakeRows(lakeWindowQuery(from / 1000, to / 1000), '-1d', SELF_CHECK_BUDGET_MS),
      queryRows(from, to, ['__worker_group', 'input']),
      queryRows(from, to, ['__worker_group', 'output']),
    ]);
    let worst: { group: string; ratio: number } | undefined;
    for (const id of groupIds) {
      const live = totalsForWorkerGroup(id, liveIn, liveOut);
      if (live.inBytes < 1_000_000) continue; // too little traffic to compare
      const lake = lakeGroupTotals(rows, id)?.[0] ?? 0;
      const ratio = lake / live.inBytes;
      if (!worst || Math.abs(ratio - 1) > Math.abs(worst.ratio - 1)) worst = { group: id, ratio: Math.round(ratio * 1000) / 1000 };
    }
    if (!worst) return { at: now, ok: true, note: 'not enough traffic in the last hours to compare' };
    return { at: now, ok: Math.abs(worst.ratio - 1) <= 0.05, worst };
  } catch (err) {
    return { at: now, ok: true, note: `not run: ${err instanceof Error ? err.message : String(err)}` };
  }
}

export async function onRequest(_request: Request, context: Context): Promise<Response> {
  const started = Date.now();
  const now = started;
  const appId = context.appId;
  try {
    const [stream, edge] = await Promise.allSettled([listGroupIds('/products/stream/groups'), listGroupIds('/products/edge/groups')]);
    if (stream.status === 'rejected' && edge.status === 'rejected') throw new Error(`could not list groups: ${stream.reason}`);
    const groupIds = [...new Set([...(stream.status === 'fulfilled' ? stream.value : []), ...(edge.status === 'fulfilled' ? edge.value : [])])];

    const horizon = now - (LOOKBACK_DAYS + 1) * DAY_MS;
    const docs = new Map<string, MonthDoc>();
    for (const key of monthKeysBetween(horizon, now)) docs.set(key, (await kvRead<MonthDoc>(appId, key)) ?? { days: {} });
    const existing = new Map<string, DayRecord>();
    for (const doc of docs.values()) for (const [d, r] of Object.entries(doc.days)) existing.set(d, r);
    const previous = await kvRead<HistoryMeta>(appId, HISTORY_META_KEY);

    const touched = new Set<string>();
    const put = (day: string, rec: DayRecord) => {
      const key = monthKeyOf(day);
      if (!docs.has(key)) docs.set(key, { days: {} });
      docs.get(key)!.days[day] = rec;
      touched.add(key);
    };

    // --- Lake: fill every day from the first Lake day through today.
    let lakeFirstDay = previous?.lakeFirstDay;
    let lakeError: string | undefined;
    let remaining = 0;
    const written: string[] = [];
    const needed = lakeDaysNeeded(now, existing, lakeFirstDay, LOOKBACK_DAYS);
    const win = lakeWindow(needed, MAX_LAKE_DAYS);
    if (win) {
      remaining = win.remaining;
      try {
        const fromSec = dayStartMs(win.from) / 1000;
        const toSec = (dayStartMs(win.to) + DAY_MS) / 1000;
        const earliest = `-${Math.ceil((now - dayStartMs(win.from)) / DAY_MS) + 2}d`;
        let rows: LakeRow[];
        try {
          rows = await lakeRows(lakeDailyQuery(fromSec, toSec), earliest, LAKE_WAIT_MS);
        } catch (err) {
          if (!(err instanceof LakeRejected)) throw err;
          // The multi-day form was rejected: fall back to one fixed single-day query per day (a few per run).
          rows = [];
          const days = needed.filter((d) => d >= win.from && d <= win.to).slice(0, 3);
          for (const d of days) rows.push(...(await lakeRows(lakeSingleDayQuery(d), earliest, 80_000)).map((r) => ({ ...r, day: dayStartMs(d) / 1000 })));
          remaining += needed.filter((d) => d >= win.from && d <= win.to).length - days.length;
        }
        const { days: byDay, firstDay } = lakeDays(rows, groupIds);
        if (byDay.size === 0) throw new Error('Lake returned no rows for cribl_metrics');
        if (firstDay && (!lakeFirstDay || firstDay < lakeFirstDay)) lakeFirstDay = firstDay;
        for (let t = dayStartMs(win.from); t <= dayStartMs(win.to); t += DAY_MS) {
          const day = dayKey(t);
          if (lakeFirstDay && day < lakeFirstDay) continue; // before Lake has data
          if (existing.get(day)?.src === 'lake' && existing.get(day)?.done) continue;
          if (!byDay.has(day) && !(rows.length > 0 && lakeFirstDay && day >= lakeFirstDay && t <= now)) continue;
          put(day, { done: t + DAY_MS + LAKE_LAG_MS <= now, src: 'lake', g: byDay.get(day) ?? {} });
          written.push(day);
        }
      } catch (err) {
        lakeError = err instanceof Error ? err.message : String(err);
        console.error(`history-snapshot: Lake unavailable: ${lakeError}`);
      }
    }

    // --- Lake unavailable: the live store can still supply today and yesterday (and nothing older).
    if (lakeError) {
      for (const day of liveFallbackDays(now, existing)) {
        try {
          put(day, await liveDay(day, now, groupIds));
          written.push(day);
        } catch (err) {
          console.error(`history-snapshot: live capture of ${day} failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }

    for (const key of touched) await kvWrite(appId, key, pruneMonth(docs.get(key)!, now));
    for (const key of expiredMonthKeys(now)) await fetch(kvPath(appId, key), { method: 'DELETE' });

    const check = !lakeError && Date.now() - started < 150_000 ? await selfCheck(now, groupIds) : previous?.selfCheck;
    const meta: HistoryMeta = { lastRun: now, captured: written.length, lakeFirstDay, remaining, ...(lakeError ? { lakeError } : {}), ...(check ? { selfCheck: check } : {}) };
    await kvWrite(appId, HISTORY_META_KEY, meta);
    return json(200, { ok: true, captured: written, remaining, groups: groupIds.length, lakeFirstDay: lakeFirstDay ?? null, lakeError: lakeError ?? null, selfCheck: check ?? null });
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
