import { dayKey, expiredMonthKeys, HISTORY_KEY_PREFIX } from '../shared/history';
import {
  aggregateJobsByDay, mergeDays, pruneSearchMonth, searchMonthKeyOf, SEARCH_KEY_PREFIX, SEARCH_META_KEY,
  type JobLike, type SearchHistoryMeta, type SearchMonthDoc,
} from '../shared/searchHistory';

/**
 * Backend endpoint: save daily per-user Search usage (jobs, CPU seconds, bytes scanned) so it outlives the
 * Search job list's own retention.
 *
 * Invoked by the schedule in config/schedules.yml (every 6 hours) and by the "Capture history now" button.
 * It pages through the whole Search job list (the list's default order is oldest-first and its time filters
 * are loosely documented, so it does not rely on either), groups the jobs by UTC day and user, and merges
 * the days into per-month KV documents (`history-search/YYYY-MM`). Days already final are left alone.
 *
 * Only counts and totals per user per day are saved: no query text, datasets or results.
 */

const SEARCH_GROUP_ID = 'default_search';
const SHORT_PAGE = 500;
const FULL_PAGE = 200;
const MAX_PAGES = 12;

interface Context {
  appId: string;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const kvPath = (appId: string, key: string) => `/api/v1/a/${encodeURIComponent(appId)}/kvstore/${key}`;

async function kvRead<T>(appId: string, key: string): Promise<T | undefined> {
  const res = await fetch(kvPath(appId, key), { cache: 'no-store' });
  if (!res.ok) return undefined;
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

async function listPages(short: boolean): Promise<{ jobs: JobLike[]; truncated: boolean }> {
  const pageSize = short ? SHORT_PAGE : FULL_PAGE;
  const jobs: JobLike[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const params = new URLSearchParams({ ...(short ? { output: 'short' } : {}), limit: String(pageSize), offset: String(page * pageSize) });
    const res = await fetch(`/api/v1/m/${SEARCH_GROUP_ID}/search/jobs?${params}`);
    if (!res.ok) throw new Error(`listing search jobs failed: HTTP ${res.status}`);
    const items = ((await res.json()) as { items?: JobLike[] }).items ?? [];
    jobs.push(...items);
    if (items.length < pageSize) return { jobs, truncated: false };
  }
  return { jobs, truncated: true };
}

const hasMetrics = (j: JobLike) => j.cpuMetrics !== undefined || j.totalBytesScanned !== undefined;

export async function onRequest(_request: Request, context: Context): Promise<Response> {
  const now = Date.now();
  const appId = context.appId;
  try {
    let { jobs, truncated } = await listPages(true);
    // The short form may leave out per-job CPU and bytes scanned; if so, read the full records instead.
    if (jobs.length > 0 && !jobs.some(hasMetrics)) ({ jobs, truncated } = await listPages(false));

    const { days, names } = aggregateJobsByDay(jobs, now);
    const byMonth = new Map<string, Array<[string, ReturnType<typeof days.get>]>>();
    for (const [day, rec] of days) {
      const key = searchMonthKeyOf(day);
      byMonth.set(key, [...(byMonth.get(key) ?? []), [day, rec]]);
    }

    let captured = 0;
    for (const [key, entries] of byMonth) {
      const doc = (await kvRead<SearchMonthDoc>(appId, key)) ?? { days: {}, names: {} };
      const merged = mergeDays(doc.days, new Map(entries.map(([d, r]) => [d, r!])), truncated);
      const userIds = new Set(entries.flatMap(([, r]) => Object.keys(r!.u)));
      const nextNames = { ...doc.names, ...Object.fromEntries(Object.entries(names).filter(([id]) => userIds.has(id))) };
      await kvWrite(appId, key, pruneSearchMonth({ days: merged, names: nextNames }, now));
      captured += entries.length;
    }
    for (const key of expiredMonthKeys(now)) await fetch(kvPath(appId, key.replace(HISTORY_KEY_PREFIX, SEARCH_KEY_PREFIX)), { method: 'DELETE' });

    const meta: SearchHistoryMeta = { lastRun: now, jobs: jobs.length, truncated };
    await kvWrite(appId, SEARCH_META_KEY, meta);
    return json(200, { ok: true, jobs: jobs.length, days: captured, truncated, newest: days.size ? [...days.keys()].sort().pop() : null, today: dayKey(now) });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`search-history-snapshot: ${message}`);
    try {
      await kvWrite(appId, SEARCH_META_KEY, { lastRun: now, error: message } satisfies SearchHistoryMeta);
    } catch {
      // nothing more to do
    }
    return json(502, { ok: false, error: message });
  }
}
