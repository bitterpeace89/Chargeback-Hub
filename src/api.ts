import type { ConfigGroup, CostCenter, DatasetUsageStats, SearchDataset, SearchJob, SearchUsageGroup, Source, Team, User } from './types';
import { getCriblApiUrl, getCriblUser } from './lib/env';
import { stampCostCenter } from './lib/audit';
import { errorMessage, setIssue } from './lib/diagnostics';
import { deploymentTotals, groupsWithIdenticalTotals, rowsForGroup, totalsForWorkerGroup, withoutChildInputs } from './lib/metricsRows';
import { formatBytes, formatNumber } from './utils';
import { finalDaysInRange, earliestSearchDay, searchMonthKeysBetween, SEARCH_META_KEY, type SearchHistoryMeta, type SearchMonthDoc } from '../shared/searchHistory';
import { DAY_MS, dayKey, dayStartMs, earliestSavedDay, monthKeysBetween, sumHistory, HISTORY_META_KEY, type HistoryMeta, type MonthDoc } from '../shared/history';
import {
  isDemoMode, demoWorkerGroups, demoEdgeFleets, demoSources, demoTeams, demoUsers, demoSearchUsageGroups,
  demoSearchJobs, demoDatasets, demoDatasetUsage, demoGroupMetrics, demoSourceMetrics,
  demoListCostCenters, demoSaveCostCenter, demoDeleteCostCenter,
} from './lib/demo';

const API_URL = () => getCriblApiUrl() || '/api/v1';

async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const url = `${API_URL()}${path}`;

  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options?.headers,
    },
  });

  if (!response.ok) {
    let errorMsg = `API error: ${response.status} ${response.statusText}`;
    try {
      const errorText = await response.text();
      errorMsg += ` - ${errorText}`;
    } catch {
      // ignore
    }
    throw new Error(errorMsg);
  }

  if (options?.method === 'PUT' || options?.method === 'DELETE') {
    return undefined as T;
  }

  try {
    const text = await response.text();

    if (!text) {
      return undefined as T;
    }

    const data = JSON.parse(text);
    return data;
  } catch (err) {
    console.error('API Response parse error:', err);
    return undefined as T;
  }
}

async function kvGet<T>(key: string): Promise<T | undefined> {
  const url = `${API_URL()}/kvstore/${key}`;
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`KV error: ${response.status}`);
  const text = await response.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function kvPut(key: string, value: unknown): Promise<void> {
  const url = `${API_URL()}/kvstore/${key}`;
  const body = JSON.stringify(value);
  const response = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'text/plain' },
    body,
  });
  if (!response.ok) throw new Error(`KV PUT error: ${response.status}`);
}

async function kvDelete(key: string): Promise<void> {
  const url = `${API_URL()}/kvstore/${key}`;
  const response = await fetch(url, { method: 'DELETE' });
  if (!response.ok) throw new Error(`KV DELETE error: ${response.status}`);
}

/** The config group backing Cribl Search's query execution — not a real Worker Group. Its own
 *  usage belongs on the Search Usage tab (see fetchSearchUsageGroups), not in byte/event throughput views. */
export const SEARCH_GROUP_ID = 'default_search';

export async function fetchWorkerGroups(): Promise<ConfigGroup[]> {
  if (isDemoMode()) return demoWorkerGroups();
  const result = await apiFetch<{ items: ConfigGroup[] }>('/products/stream/groups');
  return result.items
    .filter(g => g.id !== SEARCH_GROUP_ID)
    .map(g => ({ ...g, product: 'stream' as const }));
}

/** Node counts by lower-cased fleet id. Uses the node list when it has data; otherwise the node summary, filtered per fleet. */
async function fetchEdgeNodeCounts(fleetIds: string[]): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  try {
    const result = await apiFetch<{ items: Array<{ group: string }> }>('/products/edge/workers');
    for (const node of result.items) {
      const key = node.group.toLowerCase();
      counts[key] = (counts[key] || 0) + 1;
    }
    setIssue('edge-nodes', null);
  } catch (err) {
    console.error('Failed to fetch edge node counts:', err);
    setIssue('edge-nodes', `Edge node list (GET /products/edge/workers) failed: ${errorMessage(err)}`, ['edge-fleets']);
  }
  if (Object.keys(counts).length > 0) return counts;
  // The list can come back empty while the summary still reports nodes. Count per fleet with a filter, and only trust the
  // result when the per-fleet counts add up to the overall total (a filter that is ignored would report the total for every fleet).
  try {
    const summary = async (filterExp?: string) => {
      const r = await apiFetch<{ items?: number[] }>(`/products/edge/summary/workers${filterExp ? `?filterExp=${encodeURIComponent(filterExp)}` : ''}`);
      return r?.items?.[0] ?? 0;
    };
    const total = await summary();
    if (total > 0) {
      const perFleet = await Promise.all(fleetIds.map(async id => [id.toLowerCase(), await summary(`group=='${id.replace(/'/g, "\\'")}'`)] as const));
      if (perFleet.reduce((sum, [, n]) => sum + n, 0) === total) return Object.fromEntries(perFleet);
    }
  } catch (err) {
    console.error('Failed to count edge nodes from the summary:', err);
  }
  return counts;
}

export async function fetchEdgeFleets(): Promise<ConfigGroup[]> {
  if (isDemoMode()) return demoEdgeFleets();
  const result = await apiFetch<{ items: Array<ConfigGroup & { parent?: string }> }>('/products/edge/groups');
  const nodeCounts = await fetchEdgeNodeCounts(result.items.map(g => g.id));
  return result.items.map(g => {
    const hasParent = !!(g.parent || g.id.includes(':'));
    const parentId = g.parent || (g.id.includes(':') ? g.id.split(':')[0] : undefined);
    return {
      ...g,
      product: 'edge' as const,
      isFleet: true,
      isSubfleet: hasParent,
      parentId,
      nodeCount: Object.keys(nodeCounts).length > 0 ? (nodeCounts[g.id.toLowerCase()] ?? 0) : undefined,
    };
  });
}

export async function fetchSourcesForGroup(groupId: string, groupName: string, product: 'stream' | 'edge'): Promise<Source[]> {
  const result = await apiFetch<{ items: Array<{ id: string; type?: string; description?: string; disabled?: boolean }> }>(`/m/${encodeURIComponent(groupId)}/system/inputs`);
  return (result.items || []).map(s => ({
    id: `${groupId}:${s.id}`,
    groupId,
    groupName,
    type: s.type || 'unknown',
    description: s.description,
    disabled: s.disabled,
    product,
  }));
}

export async function fetchAllSources(groups: ConfigGroup[]): Promise<Source[]> {
  if (isDemoMode()) return demoSources();
  const streamGroups = groups.filter(g => g.product === 'stream');
  const results = await Promise.allSettled(
    streamGroups.map(g => fetchSourcesForGroup(g.id, g.name || g.id, 'stream'))
  );
  const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failures.length > 0) {
    console.error(`Failed to fetch sources for ${failures.length}/${streamGroups.length} group(s):`, failures.map(f => f.reason));
  }
  if (streamGroups.length > 0 && failures.length === streamGroups.length) {
    const reason = failures[0].reason;
    throw reason instanceof Error ? reason : new Error('Failed to fetch sources for all groups');
  }
  return results.flatMap(r => r.status === 'fulfilled' ? r.value : []);
}

export async function fetchTeams(): Promise<Team[]> {
  if (isDemoMode()) return demoTeams();
  try {
    const result = await apiFetch<{ items: Array<{ id: string; name: string; description?: string; roles?: string[] }> }>('/system/teams');
    return (result.items || []).map(t => ({
      id: t.id,
      name: t.name,
      description: t.description,
      roles: t.roles,
    }));
  } catch {
    return [];
  }
}

export async function fetchTeamUsers(teamId: string): Promise<string[]> {
  try {
    const result = await apiFetch<{ items: string[] }>(`/system/teams/${teamId}/users`);
    return result.items || [];
  } catch {
    return [];
  }
}

export async function fetchUsers(): Promise<User[]> {
  if (isDemoMode()) return demoUsers();
  try {
    const result = await apiFetch<{ items: Array<{ id: string; username: string; email?: string; first?: string; last?: string; disabled?: boolean }> }>('/system/users');
    return (result.items || []).map(u => ({
      id: u.id,
      username: u.username,
      email: u.email,
      firstName: u.first,
      lastName: u.last,
      disabled: u.disabled,
    }));
  } catch {
    return [];
  }
}

export async function fetchSearchUsageGroups(): Promise<SearchUsageGroup[]> {
  if (isDemoMode()) return demoSearchUsageGroups();
  try {
    const result = await apiFetch<{ items: SearchUsageGroup[] }>(`/m/${SEARCH_GROUP_ID}/search/usage-groups`);
    return result.items || [];
  } catch {
    // Search usage groups is Cribl.Cloud only - return empty array for on-prem
    return [];
  }
}

/** Real per-job search activity: GET /search/jobs. No CPU-seconds/cost field exists — only
 *  timeStarted/timeCompleted (wall-clock job duration) and the owning user. */
const MAX_JOB_PAGES = 6;

export async function fetchSearchJobs(startTime?: number, endTime?: number, limit = 500, tab: 'search-usage' | 'summary' = 'search-usage'): Promise<SearchJob[]> {
  if (isDemoMode()) return demoSearchJobs(startTime, endTime);
  const hasMetrics = (j: SearchJob) => j.cpuMetrics !== undefined || j.totalBytesScanned !== undefined;
  // The job list defaults to oldest-first, so a single page can miss the newest jobs. Read pages until one comes back short.
  const load = async (pageSize: number, short: boolean) => {
    const items: SearchJob[] = [];
    for (let page = 0; page < MAX_JOB_PAGES; page++) {
      const params = new URLSearchParams({
        ...(short ? { output: 'short' } : {}),
        limit: String(pageSize),
        offset: String(page * pageSize),
        ...(startTime ? { earliest: String(startTime) } : {}),
        ...(endTime ? { latest: String(endTime) } : {}),
      });
      const result = await apiFetch<{ items: SearchJob[]; count?: number }>(`/m/${SEARCH_GROUP_ID}/search/jobs?${params}`);
      const got = result?.items || [];
      items.push(...got);
      if (got.length < pageSize) return { items, truncated: false };
    }
    return { items, truncated: true };
  };
  try {
    let { items, truncated } = await load(limit, true);
    // `output=short` may omit per-job CPU/bytes-scanned metrics; if so, ask for full job records.
    if (items.length > 0 && !items.some(hasMetrics)) ({ items, truncated } = await load(Math.min(limit, 200), false));
    setIssue('search-jobs', items.length > 0 && !items.some(hasMetrics)
      ? 'Search jobs were returned without CPU or bytes-scanned metrics, so search time falls back to each job\'s wall-clock duration.'
      : null, ['search-usage']);
    return await addSavedSearchHistory(items, startTime, endTime, truncated, tab);
  } catch (err) {
    console.error('Failed to fetch search jobs:', err);
    setIssue('search-jobs', `Search jobs (GET /m/default_search/search/jobs) failed: ${errorMessage(err)}`, ['search-usage']);
    return [];
  }
}

/**
 * Replace live jobs on days the app has saved (final, whole UTC days inside the range) with the saved per-user totals, so
 * ranges longer than Cribl's job list still add up and a long job list can't be cut short. Other days stay live.
 */
async function addSavedSearchHistory(live: SearchJob[], startTime: number | undefined, endTime: number | undefined, truncated: boolean, tab: string): Promise<SearchJob[]> {
  const noticeKey = `search-history:${tab}`;
  const now = Math.min(endTime || Date.now(), Date.now());
  if (!startTime) {
    setIssue(noticeKey, null);
    return live;
  }
  let months: Array<SearchMonthDoc | undefined> = [];
  try {
    months = await readDocs<SearchMonthDoc>(searchMonthKeysBetween(startTime, now));
  } catch {
    // saved history is optional
  }
  const { rows, days } = finalDaysInRange(months, startTime, now);
  const kept = days.size > 0 ? live.filter(j => !j.timeCreated || !days.has(dayKey(j.timeCreated))) : live;
  const saved: SearchJob[] = rows.map(r => ({
    id: `saved:${r.day}:${r.user}`, user: r.user, displayUsername: r.name, status: 'saved',
    timeCreated: dayStartMs(r.day) + 12 * 60 * 60 * 1000, jobCount: r.totals[0],
    cpuMetrics: { billableCPUSeconds: r.totals[1] }, totalBytesScanned: r.totals[2],
  }));

  const liveStarts = live.map(j => j.timeCreated).filter((t): t is number => typeof t === 'number');
  const liveFirst = liveStarts.length ? Math.min(...liveStarts) : undefined;
  const savedDay = earliestSearchDay(months);
  const savedFirst = savedDay ? dayStartMs(savedDay) : undefined;
  const earliest = Math.min(liveFirst ?? Infinity, savedFirst ?? Infinity);
  if (truncated) {
    setIssue(noticeKey, `This range has more Search jobs than the app reads at once (${MAX_JOB_PAGES * 500}), so some are not counted. Saved daily history fills in days it has already finalized.`, [tab]);
  } else if (Number.isFinite(earliest) && earliest > startTime + DAY_MS) {
    setIssue(noticeKey, `No Search jobs were found before ${shortDate(earliest)} (none ran, or Cribl no longer keeps them). `
      + (savedFirst ? `Chargeback Hub's saved Search history goes back to ${shortDate(savedFirst)}.` : 'Chargeback Hub has not saved any Search history yet; it saves daily per-user totals on a schedule, so longer ranges fill in over time.'), [tab]);
  } else {
    setIssue(noticeKey, null);
  }
  return [...kept, ...saved];
}

export async function fetchDatasets(): Promise<SearchDataset[]> {
  if (isDemoMode()) return demoDatasets();
  try {
    const result = await apiFetch<{ items: SearchDataset[] }>(`/m/${SEARCH_GROUP_ID}/search/datasets`);
    setIssue('datasets', null);
    return result.items || [];
  } catch (err) {
    console.error('Failed to fetch datasets:', err);
    setIssue('datasets', `Search datasets (GET /m/default_search/search/datasets) failed: ${errorMessage(err)}`, ['search-usage']);
    return [];
  }
}

export async function fetchDatasetUsageStats(datasetId: string, startTime?: number, endTime?: number): Promise<DatasetUsageStats> {
  if (isDemoMode()) return demoDatasetUsage(datasetId, startTime, endTime);
  const now = endTime || Date.now();
  const windowMs = now - (startTime || now - 7 * 24 * 60 * 60 * 1000);
  const params = new URLSearchParams({ endTime: String(now), timeWindow: String(windowMs) });
  const result = await apiFetch<{
    queryCounts?: Array<{ startTime: number; counts: Array<{ type: string; count: number }> }>;
    topUsers?: Array<{ user: string; userDisplayName?: string; queryCount: number }>;
    lastQueryTime?: number;
  }>(`/m/${SEARCH_GROUP_ID}/search/datasets/${encodeURIComponent(datasetId)}/usage-stats?${params}`);
  const queryCount = (result.queryCounts || [])
    .flatMap(bucket => bucket.counts)
    .reduce((sum, c) => sum + c.count, 0);
  return {
    datasetId,
    queryCount,
    topUsers: result.topUsers || [],
    lastQueryTime: result.lastQueryTime,
  };
}

export async function fetchAllDatasetUsageStats(datasets: SearchDataset[], startTime?: number, endTime?: number): Promise<DatasetUsageStats[]> {
  const results = await Promise.allSettled(
    datasets.map(d => fetchDatasetUsageStats(d.id, startTime, endTime))
  );
  const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failures.length > 0) {
    console.error(`Failed to fetch usage stats for ${failures.length}/${datasets.length} dataset(s):`, failures.map(f => f.reason));
    setIssue('dataset-usage', `Dataset usage stats failed for ${failures.length} of ${datasets.length} dataset(s): ${errorMessage(failures[0].reason)}`, ['search-usage']);
  } else {
    setIssue('dataset-usage', null);
  }
  return results.flatMap(r => r.status === 'fulfilled' ? [r.value] : []);
}

export interface GroupMetrics {
  group: string;
  inBytes: number;
  outBytes: number;
  inEvents: number;
  outEvents: number;
  /** Diagnostics: how many rows the metrics API returned and the column names of the first one. */
  rowCount?: number;
  columns?: string[];
}

type MetricRow = { group?: string; __worker_group?: string; __worker_node?: string; input?: string; output?: string; 'total.in_bytes'?: number; 'total.out_bytes'?: number; 'total.in_events'?: number; 'total.out_events'?: number };

const METRIC_AGGREGATIONS = [
  'sum("total.in_bytes").as("total.in_bytes")',
  'sum("total.out_bytes").as("total.out_bytes")',
  'sum("total.in_events").as("total.in_events")',
  'sum("total.out_events").as("total.out_events")',
];

function toGroupMetrics(groupId: string, rows: MetricRow[]): GroupMetrics {
  return rows.reduce<GroupMetrics>((acc, item) => ({
    ...acc,
    inBytes: acc.inBytes + (item['total.in_bytes'] || 0),
    outBytes: acc.outBytes + (item['total.out_bytes'] || 0),
    inEvents: acc.inEvents + (item['total.in_events'] || 0),
    outEvents: acc.outEvents + (item['total.out_events'] || 0),
  }), { group: groupId, inBytes: 0, outBytes: 0, inEvents: 0, outEvents: 0, rowCount: rows.length, columns: rows[0] ? Object.keys(rows[0]) : [] });
}

async function queryMetricRows(earliest: number, latest: number, splitBys: string[] = ['group']): Promise<MetricRow[]> {
  const result = await apiFetch<{ results?: MetricRow[] }>('/system/metrics/query', {
    method: 'POST',
    body: JSON.stringify({ aggs: { aggregations: METRIC_AGGREGATIONS, cumulative: true, splitBys }, earliest, latest }),
  });
  return result?.results || [];
}

/** The per-group filtered query returned nothing. Retry unfiltered (split by group) and match rows to groups by id or name; otherwise explain what the metrics store holds. */
async function recoverGroupMetrics(groups: ConfigGroup[], startTime?: number, endTime?: number): Promise<{ metrics?: GroupMetrics[]; message: string }> {
  const now = endTime || Date.now();
  const start = startTime || (now - 24 * 60 * 60 * 1000);
  const groupValues = (rows: MetricRow[]) => [...new Set(rows.map(r => r.group).filter(Boolean))].slice(0, 12).join(', ');
  try {
    const rows = await queryMetricRows(start, now);
    if (rows.length > 0) {
      const byKey = new Map<string, MetricRow[]>();
      for (const r of rows) {
        const key = (r.group ?? '').toLowerCase();
        byKey.set(key, [...(byKey.get(key) ?? []), r]);
      }
      let matched = 0;
      const metrics = groups.map(g => {
        const found = byKey.get(g.id.toLowerCase()) ?? byKey.get((g.name || '').toLowerCase()) ?? [];
        if (found.length > 0) matched++;
        return toGroupMetrics(g.id, found);
      });
      if (matched > 0) return { metrics, message: '' };
      if (!rows.some(r => r.group)) {
        const [inputRows, outputRows] = await Promise.all([queryMetricRows(start, now, ['input']), queryMetricRows(start, now, ['output'])]);
        const t = deploymentTotals(inputRows, outputRows);
        return { message: `This environment's metrics carry no group label, so totals cannot be split by Worker Group or Edge Fleet from this API. Deployment-wide totals for the selected range (all groups combined): ${formatBytes(t.inBytes)} in / ${formatBytes(t.outBytes)} out, ${formatNumber(t.inEvents)} events in / ${formatNumber(t.outEvents)} events out.` };
      }
      return { message: `The metrics store has data for group value(s) [${groupValues(rows) || 'none named'}] (columns: ${Object.keys(rows[0]).join(', ')}) but none match this app's group IDs [${groups.map(g => g.id).join(', ')}].` };
    }
    const wide = await queryMetricRows(now - 30 * 24 * 60 * 60 * 1000, now);
    return {
      message: wide.length > 0
        ? `No metrics for the selected time range, but the last 30 days have data for group(s) [${groupValues(wide)}]. Try a longer time range.`
        : 'The metrics store returned no rows for these groups, filtered or unfiltered, even over the last 30 days. Metrics may not be collected or this app may not have access to them.',
    };
  } catch (err) {
    return { message: `The fallback metrics query failed: ${errorMessage(err)}` };
  }
}

let historyStartPromise: Promise<number | undefined> | undefined;

/** Epoch ms of the oldest metrics sample in the store (undefined if it can't be determined). Cached for the session. */
function metricsHistoryStart(): Promise<number | undefined> {
  historyStartPromise ??= (async () => {
    try {
      const now = Date.now();
      const result = await apiFetch<{ results?: Array<{ first?: number }> }>('/system/metrics/query', {
        method: 'POST',
        body: JSON.stringify({ aggs: { aggregations: ['min(_time).as(first)'], cumulative: true }, earliest: now - 400 * 24 * 60 * 60 * 1000, latest: now }),
      });
      const first = result?.results?.[0]?.first;
      if (typeof first !== 'number' || !Number.isFinite(first) || first <= 0) return undefined;
      return first < 1e12 ? first * 1000 : first;
    } catch {
      return undefined;
    }
  })();
  return historyStartPromise;
}

/** Warn when the selected range starts before the metrics store's history, since longer ranges then show identical totals. */
async function noteMetricsHistory(key: string, startTime: number | undefined, tabs: string[]): Promise<void> {
  const first = startTime ? await metricsHistoryStart() : undefined;
  const day = 24 * 60 * 60 * 1000;
  setIssue(key, first && startTime && first > startTime + day
    ? `Metrics in this environment only go back to ${new Date(first).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}. Ranges that start earlier show the same data as a range starting then.`
    : null, tabs);
}

const shortDate = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

const historyCache = new Map<string, { at: number; doc: unknown }>();
const HISTORY_CACHE_MS = 5 * 60 * 1000;

/** Saved-history documents by key, cached briefly so changing the time range doesn't re-read the same ones. */
async function readDocs<T>(keys: string[]): Promise<Array<T | undefined>> {
  return Promise.all(keys.map(async key => {
    const hit = historyCache.get(key);
    if (hit && Date.now() - hit.at < HISTORY_CACHE_MS) return hit.doc as T | undefined;
    const doc = await kvGet<T>(key).catch(() => undefined);
    historyCache.set(key, { at: Date.now(), doc });
    return doc;
  }));
}

const readHistoryMonths = (from: number, to: number) => readDocs<MonthDoc>(monthKeysBetween(from, to));

export async function fetchHistoryMeta(): Promise<HistoryMeta | undefined> {
  if (isDemoMode()) return undefined;
  return kvGet<HistoryMeta>(HISTORY_META_KEY).catch(() => undefined);
}

export interface HistoryStatus {
  meta?: HistoryMeta;
  days: number;
  earliest?: string;
  latest?: string;
  search: { meta?: SearchHistoryMeta; days: number; earliest?: string; latest?: string };
}

/** What the app has saved so far (read-only). */
export async function fetchHistoryStatus(): Promise<HistoryStatus> {
  const now = Date.now();
  const from = now - 366 * DAY_MS;
  const [months, searchMonths, meta, searchMeta] = await Promise.all([
    readHistoryMonths(from, now),
    readDocs<SearchMonthDoc>(searchMonthKeysBetween(from, now)),
    fetchHistoryMeta(),
    kvGet<SearchHistoryMeta>(SEARCH_META_KEY).catch(() => undefined),
  ]);
  const days = months.flatMap(m => Object.keys(m?.days ?? {})).sort();
  const searchDays = searchMonths.flatMap(m => Object.keys(m?.days ?? {})).sort();
  return {
    meta, days: days.length, earliest: days[0], latest: days[days.length - 1],
    search: { meta: searchMeta, days: searchDays.length, earliest: searchDays[0], latest: searchDays[searchDays.length - 1] },
  };
}

/** Run both history captures now (the same endpoints the schedules call). Resolves with a one-line result. */
export async function captureHistoryNow(): Promise<string> {
  const call = async (name: string) => {
    const res = await fetch(`${API_URL()}/endpoints/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: '{}' });
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean; captured?: string[]; groups?: number; jobs?: number; days?: number; truncated?: boolean; error?: string };
    if (!res.ok || !body.ok) throw new Error(`${name}: ${body.error ?? `HTTP ${res.status}`}`);
    return body;
  };
  const usage = await call('history-snapshot');
  const search = await call('search-history-snapshot');
  historyCache.clear();
  return `Captured ${usage.captured?.length ?? 0} day(s) of usage for ${usage.groups ?? 0} group(s), and ${search.days ?? 0} day(s) of Search usage from ${search.jobs ?? 0} job(s)${search.truncated ? ' (job list was cut short)' : ''}.`;
}

/**
 * Add the app's saved daily totals for the part of the range the live metrics store no longer holds, and
 * report how far back data of any kind goes. Saved days are whole UTC days that end before the live store starts.
 */
async function addSavedHistory(metrics: GroupMetrics[], startTime: number | undefined, endTime: number | undefined, scope: string[], noticeKey: string): Promise<GroupMetrics[]> {
  const now = endTime || Date.now();
  const start = startTime || (now - DAY_MS);
  const live = await metricsHistoryStart();
  if (!live || start >= live - DAY_MS) {
    setIssue(noticeKey, null, scope);
    return metrics;
  }
  const months = await readHistoryMonths(start, live);
  const saved = earliestSavedDay(months);
  const savedStart = saved ? dayStartMs(saved) : undefined;
  const { totals } = sumHistory(months, start, now, live);
  const merged = metrics.map(m => {
    const t = totals.get(m.group) ?? [...totals.entries()].find(([id]) => id.toLowerCase() === m.group.toLowerCase())?.[1];
    return t ? { ...m, inBytes: m.inBytes + t[0], outBytes: m.outBytes + t[1], inEvents: m.inEvents + t[2], outEvents: m.outEvents + t[3] } : m;
  });
  const earliest = Math.min(live, savedStart ?? live);
  setIssue(noticeKey, earliest > start + DAY_MS
    ? `No data is available before ${shortDate(earliest)}, so totals cover ${shortDate(earliest)} onward even though the range starts ${shortDate(start)}. `
      + `The live metrics store goes back to ${shortDate(live)}; ${savedStart
        ? `Chargeback Hub's saved daily history (kept up to 1 year) goes back to ${shortDate(savedStart)}.`
        : "Chargeback Hub has not saved any history yet. It saves daily totals on a schedule (or use Capture history now under Setup > Troubleshooting), so longer ranges fill in over time."}`
    : null, scope);
  return merged;
}

/**
 * Cribl.Cloud labels worker metrics with `__worker_group` (there is no `group` dimension). Input-labeled series carry only "in"
 * figures and output-labeled series only "out" figures, so each is queried on its own and summed per group. Returns null when
 * the metrics store has no `__worker_group` label (callers fall back to the legacy per-group query).
 */
async function fetchMetricsByWorkerGroup(groups: ConfigGroup[], startTime?: number, endTime?: number): Promise<GroupMetrics[] | null> {
  const now = endTime || Date.now();
  const start = startTime || (now - 24 * 60 * 60 * 1000);
  const [inputRows, outputRows] = await Promise.all([
    queryMetricRows(start, now, ['__worker_group', 'input']),
    queryMetricRows(start, now, ['__worker_group', 'output']),
  ]);
  if (![...inputRows, ...outputRows].some(r => r.__worker_group)) return null;
  return groups.map(g => ({
    group: g.id,
    ...totalsForWorkerGroup(g.id, inputRows, outputRows),
    rowCount: inputRows.length + outputRows.length,
    columns: ['__worker_group', 'input', 'output'],
  }));
}

async function fetchSourceMetricsByWorkerGroup(groups: ConfigGroup[], startTime?: number, endTime?: number): Promise<SourceMetrics[] | null> {
  const now = endTime || Date.now();
  const start = startTime || (now - 24 * 60 * 60 * 1000);
  const rows = await queryMetricRows(start, now, ['__worker_group', 'input']);
  if (!rows.some(r => r.__worker_group)) return null;
  const ids = new Map(groups.map(g => [g.id.toLowerCase(), g.id]));
  const labeled = rows.filter((r): r is MetricRow & { input: string; __worker_group: string } => typeof r.input === 'string' && typeof r.__worker_group === 'string');
  const deduped = [...new Set(labeled.map(r => r.__worker_group))].flatMap(wg => withoutChildInputs(labeled.filter(r => r.__worker_group === wg)));
  return deduped.flatMap(r => {
    const groupId = ids.get(r.__worker_group.toLowerCase());
    if (!groupId) return [];
    return [{ input: r.input, group: groupId, inBytes: r['total.in_bytes'] || 0, outBytes: 0, inEvents: r['total.in_events'] || 0, outEvents: 0 }];
  });
}

/** Raw metrics-API responses for troubleshooting inaccurate or empty totals. Contains only metric values and group names. */
export async function collectMetricsDiagnostics(workerGroups: ConfigGroup[], edgeFleets: ConfigGroup[], earliest: number, latest: number): Promise<string> {
  const run = async (label: string, path: string, body: object) => {
    try {
      const result = await apiFetch<{ results?: unknown[]; items?: unknown[]; timeSeries?: unknown[] }>(path, { method: 'POST', body: JSON.stringify(body) });
      const rows = result?.results ?? result?.items ?? result?.timeSeries ?? (result ? [result] : []);
      return { label, path, request: body, rowCount: rows.length, rows: rows.slice(0, 15) };
    } catch (err) {
      return { label, path, request: body, error: errorMessage(err) };
    }
  };
  const aggs = (splitBys?: string[]) => ({ aggregations: METRIC_AGGREGATIONS, cumulative: true, ...(splitBys ? { splitBys } : {}) });
  const sysPath = '/system/metrics/query';
  const w = workerGroups[0];
  const e = edgeFleets[0];
  const hour = 60 * 60 * 1000;
  const day = 24 * hour;
  const queries = [
    await run('system: split by __worker_group and input', sysPath, { aggs: aggs(['__worker_group', 'input']), earliest, latest }),
    await run('system: split by __worker_group and output', sysPath, { aggs: aggs(['__worker_group', 'output']), earliest, latest }),
    await run('system: split by __worker_group only', sysPath, { aggs: aggs(['__worker_group']), earliest, latest }),
    await run('system: dimensions of total.in_bytes / total.out_bytes', '/system/metrics/enum', { metricNameFilter: ['total.in_bytes', 'total.out_bytes'], maxValues: 60 }),
  ];
  for (const g of [w, e]) {
    if (g) queries.push(await run(`system: filtered to __worker_group "${g.id}"`, sysPath, { where: `__worker_group=="${g.id}"`, aggs: aggs(['__worker_group']), earliest, latest }));
  }
  queries.push(await run('first/last sample time per group (last 400 days, seconds since epoch)', sysPath, {
    aggs: { aggregations: ['min(_time).as(first)', 'max(_time).as(last)'], cumulative: true, splitBys: ['__worker_group'] },
    earliest: latest - 400 * day,
    latest,
  }));
  for (const [label, ms] of [['1 hour', hour], ['1 day', day], ['7 days', 7 * day], ['30 days', 30 * day], ['90 days', 90 * day]] as const) {
    queries.push(await run(`window check: last ${label}, split by __worker_group`, sysPath, { aggs: aggs(['__worker_group']), earliest: latest - ms, latest }));
  }
  try {
    const nodes = await apiFetch<{ items?: Array<{ group?: string; status?: string; connectionStatus?: string; disconnected?: boolean }>; count?: number; totalCount?: number }>('/products/edge/workers');
    const byGroup: Record<string, { nodes: number; disconnected: number; statuses: Record<string, number> }> = {};
    for (const n of nodes?.items ?? []) {
      const key = n.group ?? '(none)';
      const entry = byGroup[key] ?? { nodes: 0, disconnected: 0, statuses: {} };
      entry.nodes += 1;
      if (n.disconnected) entry.disconnected += 1;
      const status = n.connectionStatus ?? n.status ?? 'unknown';
      entry.statuses[status] = (entry.statuses[status] ?? 0) + 1;
      byGroup[key] = entry;
    }
    queries.push({ label: 'edge nodes (counts only)', path: '/products/edge/workers', request: {}, rowCount: nodes?.items?.length ?? 0, rows: [{ count: nodes?.count, totalCount: nodes?.totalCount, byGroup }] });
  } catch (err) {
    queries.push({ label: 'edge nodes (counts only)', path: '/products/edge/workers', request: {}, error: errorMessage(err) });
  }
  const probeGet = async (label: string, path: string) => {
    try {
      const r = await apiFetch<{ items?: unknown[]; count?: number }>(path);
      queries.push({ label, path, request: {}, rowCount: r?.items?.length ?? 0, rows: [JSON.parse(JSON.stringify(r ?? null, (_k, v) => (Array.isArray(v) && v.length > 25 ? [...v.slice(0, 25), `…${v.length - 25} more`] : v)))] });
    } catch (err) {
      queries.push({ label, path, request: {}, error: errorMessage(err) });
    }
  };
  await probeGet('insights retention (days)', '/system-insights/ttl');
  await probeGet('insights collection settings', '/system/settings/insights');
  await probeGet('insights metric names', '/system-insights/metrics');
  await probeGet('insights health', '/system-insights/healthcheck');
  type InsightsSeries = { timeSeries?: Array<{ name?: string; dimensions?: Record<string, string>; points?: Array<{ startTime?: number; value?: number }> }> };
  const insightsProbe = async (label: string, request: Record<string, unknown>) => {
    try {
      const r = await apiFetch<InsightsSeries>('/insights/metrics/query', { method: 'POST', body: JSON.stringify(request) });
      const series = r?.timeSeries ?? [];
      queries.push({
        label, path: '/insights/metrics/query', request, rowCount: series.length,
        rows: series.slice(0, 15).map(t => {
          const nonEmpty = (t.points ?? []).filter(pt => pt.value);
          return { name: t.name, dimensions: t.dimensions, points: t.points?.length ?? 0, firstNonEmptyDay: nonEmpty[0]?.startTime ? new Date(nonEmpty[0].startTime).toISOString().slice(0, 10) : null, total: nonEmpty.reduce((sum, pt) => sum + (pt.value ?? 0), 0) };
        }),
      });
    } catch (err) {
      queries.push({ label, path: '/insights/metrics/query', request, error: errorMessage(err) });
    }
  };
  const ns = { name: 'namespace', operator: 'eq', value: 'data_insights' };
  const span = { startTime: latest - 7 * DAY_MS, endTime: latest };
  await insightsProbe('insights A: cribl.in_bytes_total, 7 days, no filters, no split, daily buckets', { metricExpressions: ['sum("cribl.in_bytes_total").as("v")'], ...span, bucketSize: DAY_MS });
  await insightsProbe('insights B: cribl.in_bytes_total, 7 days, namespace filter, automatic bucket, split by __worker_group', { metricExpressions: ['sum("cribl.in_bytes_total").as("v")'], dimensionFilters: [ns], dimensionSplits: ['__worker_group'], ...span });
  await insightsProbe(`insights C: spec example, cribl.events_in_total filtered to group "${w?.id ?? 'default'}"`, { metricExpressions: ['sum("cribl.events_in_total").as("v")'], dimensionFilters: [ns, { name: 'group', operator: 'eq', value: w?.id ?? 'default' }], ...span, bucketSize: DAY_MS });
  await insightsProbe('insights D: cribl.events_in_total, 7 days, no filters, split by __worker_group', { metricExpressions: ['sum("cribl.events_in_total").as("v")'], dimensionSplits: ['__worker_group'], ...span, bucketSize: DAY_MS });
  try {
    const r = await apiFetch<{ items?: Array<Record<string, unknown>> }>('/products/edge/groups');
    queries.push({
      label: 'edge fleets: node-count fields from the fleet records', path: '/products/edge/groups', request: {}, rowCount: r?.items?.length ?? 0,
      rows: (r?.items ?? []).map(g => ({ id: g.id, workerCount: g.workerCount, ephemeralCount: g.ephemeralCount, deployingWorkerCount: g.deployingWorkerCount, fields: Object.keys(g).filter(k => /count|worker|node/i.test(k)) })),
    });
  } catch (err) {
    queries.push({ label: 'edge fleets: node-count fields', path: '/products/edge/groups', request: {}, error: errorMessage(err) });
  }
  await probeGet('edge node count (summary)', '/products/edge/summary/workers');
  for (const g of edgeFleets.slice(0, 8)) {
    await probeGet(`edge node count for fleet "${g.id}" (summary, filtered)`, `/products/edge/summary/workers?filterExp=${encodeURIComponent(`group=='${g.id}'`)}`);
  }
  for (const g of edgeFleets.slice(0, 5)) {
    queries.push(await run(`metrics for fleet "${g.id}" split by __worker_node (last 24h)`, sysPath, { where: `__worker_group=="${g.id}"`, aggs: aggs(['__worker_group', '__worker_node']), earliest: latest - day, latest }));
  }
  try {
    const r = await apiFetch<{ items?: Array<{ id?: string; type?: string }> }>(`/m/${SEARCH_GROUP_ID}/search/datasets`);
    queries.push({ label: 'search datasets (ids and types only)', path: `/m/${SEARCH_GROUP_ID}/search/datasets`, request: {}, rowCount: r?.items?.length ?? 0, rows: (r?.items ?? []).slice(0, 60).map(d => ({ id: d.id, type: d.type })) });
  } catch (err) {
    queries.push({ label: 'search datasets', path: `/m/${SEARCH_GROUP_ID}/search/datasets`, request: {}, error: errorMessage(err) });
  }
  try {
    queries.push({ label: 'saved history (this app)', path: 'kvstore history/*', request: {}, rowCount: 1, rows: [await fetchHistoryStatus()] });
  } catch (err) {
    queries.push({ label: 'saved history (this app)', path: 'kvstore history/*', request: {}, error: errorMessage(err) });
  }
  if (edgeFleets.length > 0) {
    queries.push(await run('metrics labeled with an Edge Fleet name', '/system/metrics/enum', { dimValueFilter: edgeFleets.map(f => f.id), maxValues: 10 }));
  }
  return JSON.stringify({
    window: { earliest: new Date(earliest).toISOString(), latest: new Date(latest).toISOString() },
    workerGroups: workerGroups.map(g => g.id),
    edgeFleets: edgeFleets.map(g => g.id),
    queries,
  }, null, 2);
}

/** Safe preview of a search result event: field names plus long values cut to `maxLen` characters. */
function previewEvent(event: Record<string, unknown>, maxLen: number): Record<string, unknown> {
  return Object.fromEntries(Object.entries(event).slice(0, 25).map(([k, v]) => [k, typeof v === 'string' && v.length > maxLen ? `${v.slice(0, maxLen)}…` : v]));
}

/**
 * Runs one small read-only Cribl Search job and returns its status plus a few events. Waits up to `waitMs` for it to
 * finish; if it doesn't, the result is flagged INCOMPLETE so partial numbers can't be mistaken for final ones.
 */
async function runSearchProbe(label: string, query: string, earliest: string, opts: { maxLen?: number; waitMs?: number; maxEvents?: number } = {}) {
  const { maxLen = 80, waitMs = 150_000, maxEvents = 5 } = opts;
  try {
    const created = await apiFetch<{ items?: Array<{ id?: string }> }>(`/m/${SEARCH_GROUP_ID}/search/jobs`, {
      method: 'POST',
      body: JSON.stringify({ query, earliest, latest: 'now', isPrivate: true }),
    });
    const id = created?.items?.[0]?.id;
    if (!id) return { label, query, earliest, complete: false, error: 'no job id returned' };
    const deadline = Date.now() + waitMs;
    for (;;) {
      const res = await fetch(`${API_URL()}/m/${SEARCH_GROUP_ID}/search/jobs/${encodeURIComponent(id)}/results?limit=${maxEvents}&offset=0`);
      if (!res.ok) return { label, query, earliest, complete: false, error: `results HTTP ${res.status}: ${(await res.text()).slice(0, 200)}` };
      const lines = (await res.text()).split('\n').filter(l => l.trim()).map(l => JSON.parse(l) as Record<string, unknown>);
      const header = lines[0] as { isFinished?: boolean; totalEventCount?: number; job?: { status?: string } } | undefined;
      const finished = !!header?.isFinished;
      if (finished || Date.now() > deadline) {
        return {
          ...(finished ? {} : { INCOMPLETE: `Did not finish within ${Math.round(waitMs / 1000)} seconds (status: ${header?.job?.status ?? 'unknown'}). Any numbers below are partial. Run the check again.` }),
          label, query, earliest, complete: finished, status: header?.job?.status, totalEventCount: header?.totalEventCount,
          events: lines.slice(1, maxEvents + 1).map(e => previewEvent(e, maxLen)),
        };
      }
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
  } catch (err) {
    return { label, query, earliest, complete: false, error: errorMessage(err) };
  }
}

type LakeRow = { metric?: string; worker_group?: string | null; input?: string | null; output?: string | null; s?: number };

/**
 * Checks whether the Lake dataset `cribl_metrics` matches the live metrics store, group by group, for yesterday (UTC):
 * Lake's per-group, per-input / per-output sums are reduced with the same rules the app uses on live data
 * (labeled rows only, child inputs dropped) and compared with the live numbers. A match means Lake can backfill older days.
 * `onProgress` receives the report as soon as the Lake query finishes.
 */
export async function collectSearchHistoryProbe(onProgress?: (report: string) => void): Promise<string> {
  const dayStart = dayStartMs(dayKey(Date.now() - DAY_MS));
  const day = dayKey(dayStart);
  const results: Array<Record<string, unknown>> = [];
  let comparison: Record<string, unknown> | undefined;
  const report = () => JSON.stringify({
    note: `Compares Lake (cribl_metrics) with the live metrics store for ${day} (UTC). If the query shows INCOMPLETE, its numbers are partial: run the check again.`,
    finished: `${results.filter(r => r.complete === true).length} of 1 queries finished`,
    ...(comparison ? { comparison } : {}),
    results: results.map(r => ({ ...r, events: Array.isArray(r.events) ? [`${r.events.length} rows (first 12 shown)`, ...r.events.slice(0, 12)] : r.events })),
  }, null, 2);

  const lake = await runSearchProbe(
    `cribl_metrics: ${day} sums by metric, group, input, output`,
    `dataset="cribl_metrics" | where (metric=="total.in_bytes" or metric=="total.out_bytes" or metric=="total.in_events" or metric=="total.out_events") and _time>=${dayStart / 1000} and _time<${(dayStart + DAY_MS) / 1000} | summarize s=sum(value) by metric, worker_group, input, output`,
    '-3d', { maxEvents: 3000, waitMs: 240_000 });
  results.push(lake);
  onProgress?.(report());

  const lakeRows = (lake as { events?: LakeRow[] }).events;
  if (lake.complete && lakeRows) {
    try {
      const [liveIn, liveOut] = await Promise.all([
        queryMetricRows(dayStart, dayStart + DAY_MS, ['__worker_group', 'input']),
        queryMetricRows(dayStart, dayStart + DAY_MS, ['__worker_group', 'output']),
      ]);
      const FIELD: Record<string, string> = { 'total.in_bytes': 'total.in_bytes', 'total.in_events': 'total.in_events', 'total.out_bytes': 'total.out_bytes', 'total.out_events': 'total.out_events' };
      const lakeIn = new Map<string, Record<string, unknown>>();
      const lakeOut = new Map<string, Record<string, unknown>>();
      for (const r of lakeRows) {
        if (!r.worker_group || !r.metric || !FIELD[r.metric] || typeof r.s !== 'number') continue;
        const isIn = r.metric.startsWith('total.in_');
        const label = isIn ? r.input : r.output;
        if (typeof label !== 'string') continue;
        const map = isIn ? lakeIn : lakeOut;
        const key = `${r.worker_group}|${label}`;
        const row = map.get(key) ?? { __worker_group: r.worker_group, [isIn ? 'input' : 'output']: label };
        row[FIELD[r.metric]] = r.s;
        map.set(key, row);
      }
      const groupNames = new Map<string, string>();
      for (const r of [...liveIn, ...liveOut, ...lakeIn.values(), ...lakeOut.values()]) {
        const g = (r as { __worker_group?: string }).__worker_group;
        if (g) groupNames.set(g.toLowerCase(), g);
      }
      const ratio = (lakeValue: number, liveValue: number) => (liveValue > 0 ? Math.round((lakeValue / liveValue) * 10000) / 10000 : lakeValue === 0 ? 1 : null);
      const perGroup = [...groupNames.values()].map(g => {
        const live = totalsForWorkerGroup(g, liveIn, liveOut);
        const lakeT = totalsForWorkerGroup(g, [...lakeIn.values()], [...lakeOut.values()]);
        const ratios = { inBytes: ratio(lakeT.inBytes, live.inBytes), outBytes: ratio(lakeT.outBytes, live.outBytes), inEvents: ratio(lakeT.inEvents, live.inEvents), outEvents: ratio(lakeT.outEvents, live.outEvents) };
        const ok = Object.values(ratios).every(v => v !== null && Math.abs(v - 1) <= 0.01);
        return { group: g, matchWithin1Percent: ok, live, lake: lakeT, ratioLakeToLive: ratios };
      });
      const bad = perGroup.filter(g => !g.matchWithin1Percent).map(g => g.group);
      comparison = {
        day,
        verdict: perGroup.length === 0 ? 'no rows to compare' : bad.length === 0 ? 'Lake matches live metrics for every group (within 1%)' : `Lake differs from live metrics for: ${bad.join(', ')}`,
        perGroup,
      };
    } catch (err) {
      comparison = { day, error: errorMessage(err) };
    }
  }
  onProgress?.(report());
  return report();
}

export async function fetchGroupMetrics(groupId: string, startTime?: number, endTime?: number): Promise<GroupMetrics> {
  if (isDemoMode()) return demoGroupMetrics(groupId, startTime, endTime);
  const now = endTime || Date.now();
  const start = startTime || (now - 24 * 60 * 60 * 1000);

  const result = await apiFetch<{ results: Array<{ group?: string; 'total.in_bytes'?: number; 'total.out_bytes'?: number; 'total.in_events'?: number; 'total.out_events'?: number }> }>('/system/metrics/query', {
    method: 'POST',
    body: JSON.stringify({
      where: `group=="${groupId}"`,
      aggs: {
        aggregations: [
          'sum("total.in_bytes").as("total.in_bytes")',
          'sum("total.out_bytes").as("total.out_bytes")',
          'sum("total.in_events").as("total.in_events")',
          'sum("total.out_events").as("total.out_events")',
        ],
        cumulative: true,
        splitBys: ['group'],
      },
      earliest: start,
      latest: now,
    }),
  });
  // The API can return multiple rows for the same group (observed even with cumulative:true) —
  // sum them, matching the proven-correct pattern in fetchSourceMetrics/SourcesView below.
  return toGroupMetrics(groupId, rowsForGroup(groupId, result?.results || []));
}

export async function fetchAllGroupMetrics(groups: ConfigGroup[], startTime?: number, endTime?: number): Promise<GroupMetrics[]> {
  const issueKey = `group-metrics:${groups.map(g => g.id).sort().join(',')}`;
  const scope = [...new Set(groups.map(g => (g.product === 'edge' ? 'edge-fleets' : 'worker-groups')))];
  const note = (message: string | null) => setIssue(issueKey, message, scope);
  if (groups.length > 0 && !isDemoMode()) {
    try {
      let byGroup = await fetchMetricsByWorkerGroup(groups, startTime, endTime);
      if (byGroup) {
        byGroup = await addSavedHistory(byGroup, startTime, endTime, scope, `metrics-history:${scope.join()}`);
        const identical = groupsWithIdenticalTotals(byGroup);
        note(identical.length > 0
          ? `These groups report exactly the same totals, which should not happen: [${identical.join(', ')}]. These numbers may be inaccurate.`
          : null);
        for (const m of byGroup) {
          const g = groups.find(x => x.id === m.group);
          const silent = !m.inBytes && !m.outBytes && !m.inEvents && !m.outEvents;
          setIssue(`group-metrics:${m.group}`, silent
            ? `${m.group}: no traffic reported in the selected range (no data, or this group's metrics are not in this metrics store).`
            : null, [g?.product === 'edge' ? 'edge-fleets' : 'worker-groups']);
        }
        return byGroup;
      }
    } catch (err) {
      console.error('Per-worker-group metrics query failed, falling back:', err);
    }
  }
  const results = await Promise.allSettled(
    groups.map(g => fetchGroupMetrics(g.id, startTime, endTime))
  );
  const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failures.length > 0) {
    console.error(`Failed to fetch group metrics for ${failures.length}/${groups.length} group(s):`, failures.map(f => f.reason));
    note(`Data/event metrics (POST /system/metrics/query) failed for ${failures.length} of ${groups.length} group(s): ${errorMessage(failures[0].reason)}`);
  }
  if (groups.length > 0 && failures.length === groups.length) {
    const reason = failures[0].reason;
    throw reason instanceof Error ? reason : new Error('Failed to fetch group metrics for all groups');
  }
  const metrics = results.flatMap(r => r.status === 'fulfilled' ? [r.value] : []);
  if (failures.length === 0) {
    const identical = groupsWithIdenticalTotals(metrics);
    if (identical.length > 0) {
      note(`These groups report exactly the same totals, which should not happen: [${identical.join(', ')}]. The metrics API may not be separating data by group, so these numbers may be inaccurate.`);
      return metrics;
    }
    const anyTraffic = metrics.some(m => m.inBytes || m.outBytes || m.inEvents || m.outEvents);
    const totalRows = metrics.reduce((sum, m) => sum + (m.rowCount ?? 0), 0);
    if (groups.length > 0 && totalRows === 0) {
      const recovered = await recoverGroupMetrics(groups, startTime, endTime);
      if (recovered.metrics) {
        note(null);
        return recovered.metrics;
      }
      note(`The per-group metrics query returned 0 rows for the ${groups.length} group(s) in the selected range. ${recovered.message}`);
      return metrics;
    }
    const columns = metrics.find(m => m.columns?.length)?.columns?.join(', ');
    note(groups.length > 0 && !anyTraffic
      ? `The metrics query succeeded but reported no events or bytes for any of the ${groups.length} group(s) in the selected time range (the API returned ${totalRows} row(s)${columns ? `; columns: ${columns}` : ''}). If traffic is expected, send this message to the app developer.`
      : null);
  }
  return metrics;
}

export interface SourceMetrics {
  input: string;
  group: string;
  inBytes: number;
  outBytes: number;
  inEvents: number;
  outEvents: number;
}

export async function fetchSourceMetrics(groupId: string, startTime?: number, endTime?: number): Promise<SourceMetrics[]> {
  if (isDemoMode()) return demoSourceMetrics(groupId, startTime, endTime);
  const now = endTime || Date.now();
  const start = startTime || (now - 24 * 60 * 60 * 1000);

  const result = await apiFetch<{ results: Array<{ input?: string; group?: string; 'total.in_bytes'?: number; 'total.out_bytes'?: number; 'total.in_events'?: number; 'total.out_events'?: number }> }>('/system/metrics/query', {
    method: 'POST',
    body: JSON.stringify({
      where: `group=="${groupId}"`,
      aggs: {
        aggregations: [
          'sum("total.in_bytes").as("total.in_bytes")',
          'sum("total.out_bytes").as("total.out_bytes")',
          'sum("total.in_events").as("total.in_events")',
          'sum("total.out_events").as("total.out_events")',
        ],
        cumulative: true,
        splitBys: ['input', 'group'],
      },
      earliest: start,
      latest: now,
    }),
  });
  return rowsForGroup(groupId, result.results || [])
    .filter(item => item.input)
    .map(item => ({
      input: item.input!,
      group: item.group || groupId,
      inBytes: item['total.in_bytes'] || 0,
      outBytes: item['total.out_bytes'] || 0,
      inEvents: item['total.in_events'] || 0,
      outEvents: item['total.out_events'] || 0,
    }));
}

export async function fetchAllSourceMetrics(groups: ConfigGroup[], startTime?: number, endTime?: number): Promise<SourceMetrics[]> {
  const streamGroups = groups.filter(g => g.product === 'stream');
  if (streamGroups.length > 0 && !isDemoMode()) {
    try {
      const byGroup = await fetchSourceMetricsByWorkerGroup(streamGroups, startTime, endTime);
      if (byGroup) {
        await noteMetricsHistory('metrics-history:sources', startTime, ['sources']);
        setIssue('source-metrics', null);
        return byGroup;
      }
    } catch (err) {
      console.error('Per-worker-group source metrics query failed, falling back:', err);
    }
  }
  const results = await Promise.allSettled(
    streamGroups.map(g => fetchSourceMetrics(g.id, startTime, endTime))
  );
  const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failures.length > 0) {
    console.error(`Failed to fetch source metrics for ${failures.length}/${streamGroups.length} group(s):`, failures.map(f => f.reason));
    setIssue('source-metrics', `Source metrics (POST /system/metrics/query) failed for ${failures.length} of ${streamGroups.length} group(s): ${errorMessage(failures[0].reason)}`, ['sources']);
  } else {
    setIssue('source-metrics', null);
  }
  if (streamGroups.length > 0 && failures.length === streamGroups.length) {
    const reason = failures[0].reason;
    throw reason instanceof Error ? reason : new Error('Failed to fetch source metrics for all groups');
  }
  return results.flatMap(r => r.status === 'fulfilled' ? r.value : []);
}

export async function fetchCostCenters(): Promise<CostCenter[]> {
  if (isDemoMode()) return demoListCostCenters();
  try {
    const keys = await apiFetch<string[]>('/kvstore/keys', {
      method: 'POST',
      body: JSON.stringify({ prefix: 'cost-centers/' }),
    });

    // Read in small parallel batches (one request per cost center) instead of one at a time. Order is preserved.
    const costCenters: CostCenter[] = [];
    const all = keys || [];
    for (let i = 0; i < all.length; i += 8) {
      const batch = await Promise.all(all.slice(i, i + 8).map(async key => {
        try {
          return await kvGet<CostCenter>(key);
        } catch (err) {
          console.error(`Failed to fetch cost center ${key}:`, err);
          return undefined;
        }
      }));
      for (const cc of batch) {
        if (cc && typeof cc === 'object' && cc.id && cc.name) {
          costCenters.push({ ...cc, groupIds: Array.isArray(cc.groupIds) ? cc.groupIds : [] });
        }
      }
    }
    setIssue('cost-centers', null);
    return costCenters;
  } catch (err) {
    console.error('Failed to fetch cost centers:', err);
    setIssue('cost-centers', `Cost centers could not be loaded from the KV store: ${errorMessage(err)}`);
    return [];
  }
}

export interface AuditEntry {
  at: number;
  by: string;
  action: 'create' | 'update' | 'delete' | 'reset';
  id?: string;
  name?: string;
}

const AUDIT_KEY = 'audit/cost-centers';
const AUDIT_MAX = 200;

async function currentUserName(): Promise<string> {
  const user = await getCriblUser();
  return user?.username ?? user?.email ?? 'unknown';
}

/** Best-effort change log (newest first, capped). A failure here never blocks the change itself. */
async function recordAudit(entry: Omit<AuditEntry, 'at' | 'by'>): Promise<void> {
  try {
    const log = (await kvGet<AuditEntry[]>(AUDIT_KEY).catch(() => undefined)) ?? [];
    await kvPut(AUDIT_KEY, [{ ...entry, at: Date.now(), by: await currentUserName() }, ...log].slice(0, AUDIT_MAX));
  } catch (err) {
    console.error('Could not record the change log entry:', err);
  }
}

export async function fetchAuditLog(): Promise<AuditEntry[]> {
  if (isDemoMode()) return [];
  return (await kvGet<AuditEntry[]>(AUDIT_KEY).catch(() => undefined)) ?? [];
}

export async function recordResetAudit(): Promise<void> {
  await recordAudit({ action: 'reset' });
}

export async function saveCostCenter(costCenter: CostCenter): Promise<void> {
  if (isDemoMode()) return demoSaveCostCenter(costCenter);
  const key = `cost-centers/${costCenter.id}`;
  const [by, existing] = await Promise.all([currentUserName(), kvGet<CostCenter>(key).catch(() => undefined)]);
  await kvPut(key, stampCostCenter(costCenter, existing, by, Date.now()));
  await recordAudit({ action: existing ? 'update' : 'create', id: costCenter.id, name: costCenter.name });
}

export async function deleteCostCenter(id: string): Promise<void> {
  if (isDemoMode()) return demoDeleteCostCenter(id);
  const existing = await kvGet<CostCenter>(`cost-centers/${id}`).catch(() => undefined);
  await kvDelete(`cost-centers/${id}`);
  await recordAudit({ action: 'delete', id, name: existing?.name });
}

/** Delete everything saved under `history/` and `history-search/` (used by Reset app). */
export async function deleteSavedHistory(): Promise<void> {
  for (const prefix of ['history/', 'history-search/']) {
    const keys = (await apiFetch<string[]>('/kvstore/keys', { method: 'POST', body: JSON.stringify({ prefix }) })) ?? [];
    await Promise.all(keys.map(key => kvDelete(key)));
  }
  historyCache.clear();
}
