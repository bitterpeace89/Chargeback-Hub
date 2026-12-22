var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// backend/searchHistorySnapshot.ts
var searchHistorySnapshot_exports = {};
__export(searchHistorySnapshot_exports, {
  onRequest: () => onRequest
});
module.exports = __toCommonJS(searchHistorySnapshot_exports);

// shared/history.ts
var HISTORY_RETENTION_DAYS = 365;
var HISTORY_KEY_PREFIX = "history/";
var DAY_MS = 24 * 60 * 60 * 1e3;
function dayKey(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}
function monthKeyOf(day) {
  return `${HISTORY_KEY_PREFIX}${day.slice(0, 7)}`;
}
function dayStartMs(day) {
  return Date.parse(`${day}T00:00:00.000Z`);
}
function expiredMonthKeys(now) {
  const cutoff = new Date(dayStartMs(dayKey(now - HISTORY_RETENTION_DAYS * DAY_MS)));
  cutoff.setUTCDate(1);
  return [1, 2].map((back) => {
    const d = new Date(cutoff);
    d.setUTCMonth(d.getUTCMonth() - back);
    return monthKeyOf(dayKey(d.getTime()));
  });
}

// shared/searchHistory.ts
var SEARCH_KEY_PREFIX = "history-search/";
var SEARCH_META_KEY = "history-search/meta";
var SEARCH_GRACE_MS = DAY_MS;
function cpuSecondsOf(job) {
  const cpu = job.cpuMetrics?.billableCPUSeconds ?? job.cpuMetrics?.totalCPUSeconds;
  if (cpu !== void 0)
    return cpu;
  if (job.timeStarted && job.timeCompleted)
    return (job.timeCompleted - job.timeStarted) / 1e3;
  return void 0;
}
function searchMonthKeyOf(day) {
  return `${SEARCH_KEY_PREFIX}${day.slice(0, 7)}`;
}
function aggregateJobsByDay(jobs, now) {
  const days = /* @__PURE__ */ new Map();
  const names = {};
  const oldest = now - HISTORY_RETENTION_DAYS * DAY_MS;
  for (const job of jobs) {
    if (!job.timeCreated || !job.user || job.timeCreated < oldest)
      continue;
    const day = dayKey(job.timeCreated);
    const rec = days.get(day) ?? { done: dayStartMs(day) + DAY_MS + SEARCH_GRACE_MS <= now, u: {} };
    const t = rec.u[job.user] ?? [0, 0, 0];
    t[0] += 1;
    t[1] += cpuSecondsOf(job) ?? 0;
    t[2] += job.totalBytesScanned ?? 0;
    rec.u[job.user] = t;
    days.set(day, rec);
    if (job.displayUsername)
      names[job.user] = job.displayUsername;
  }
  for (const rec of days.values()) {
    for (const t of Object.values(rec.u))
      t[1] = Math.round(t[1] * 1e3) / 1e3;
  }
  return { days, names };
}
function mergeDays(existing, fresh, truncated) {
  const out = { ...existing };
  for (const [day, rec] of fresh) {
    if (out[day]?.done)
      continue;
    out[day] = truncated ? { ...rec, done: false } : rec;
  }
  return out;
}
function pruneSearchMonth(doc, now) {
  const cutoff = dayKey(now - HISTORY_RETENTION_DAYS * DAY_MS);
  const days = Object.fromEntries(Object.entries(doc.days).filter(([day]) => day >= cutoff));
  const users = new Set(Object.values(days).flatMap((d) => Object.keys(d.u)));
  const names = Object.fromEntries(Object.entries(doc.names).filter(([id]) => users.has(id)));
  return { days, names };
}

// backend/searchHistorySnapshot.ts
var SEARCH_GROUP_ID = "default_search";
var SHORT_PAGE = 500;
var FULL_PAGE = 200;
var MAX_PAGES = 12;
function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
var kvPath = (appId, key) => `/api/v1/a/${encodeURIComponent(appId)}/kvstore/${key}`;
async function kvRead(appId, key) {
  const res = await fetch(kvPath(appId, key), { cache: "no-store" });
  if (!res.ok)
    return void 0;
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : void 0;
  } catch {
    return void 0;
  }
}
async function kvWrite(appId, key, value) {
  const res = await fetch(kvPath(appId, key), { method: "PUT", headers: { "Content-Type": "text/plain;charset=UTF-8" }, body: JSON.stringify(value) });
  if (!res.ok)
    throw new Error(`saving ${key} failed: HTTP ${res.status}`);
}
async function listPages(short) {
  const pageSize = short ? SHORT_PAGE : FULL_PAGE;
  const jobs = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const params = new URLSearchParams({ ...short ? { output: "short" } : {}, limit: String(pageSize), offset: String(page * pageSize) });
    const res = await fetch(`/api/v1/m/${SEARCH_GROUP_ID}/search/jobs?${params}`);
    if (!res.ok)
      throw new Error(`listing search jobs failed: HTTP ${res.status}`);
    const items = (await res.json()).items ?? [];
    jobs.push(...items);
    if (items.length < pageSize)
      return { jobs, truncated: false };
  }
  return { jobs, truncated: true };
}
var hasMetrics = (j) => j.cpuMetrics !== void 0 || j.totalBytesScanned !== void 0;
async function onRequest(_request, context) {
  const now = Date.now();
  const appId = context.appId;
  try {
    let { jobs, truncated } = await listPages(true);
    if (jobs.length > 0 && !jobs.some(hasMetrics))
      ({ jobs, truncated } = await listPages(false));
    const { days, names } = aggregateJobsByDay(jobs, now);
    const byMonth = /* @__PURE__ */ new Map();
    for (const [day, rec] of days) {
      const key = searchMonthKeyOf(day);
      byMonth.set(key, [...byMonth.get(key) ?? [], [day, rec]]);
    }
    let captured = 0;
    for (const [key, entries] of byMonth) {
      const doc = await kvRead(appId, key) ?? { days: {}, names: {} };
      const merged = mergeDays(doc.days, new Map(entries.map(([d, r]) => [d, r])), truncated);
      const userIds = new Set(entries.flatMap(([, r]) => Object.keys(r.u)));
      const nextNames = { ...doc.names, ...Object.fromEntries(Object.entries(names).filter(([id]) => userIds.has(id))) };
      await kvWrite(appId, key, pruneSearchMonth({ days: merged, names: nextNames }, now));
      captured += entries.length;
    }
    for (const key of expiredMonthKeys(now))
      await fetch(kvPath(appId, key.replace(HISTORY_KEY_PREFIX, SEARCH_KEY_PREFIX)), { method: "DELETE" });
    const meta = { lastRun: now, jobs: jobs.length, truncated };
    await kvWrite(appId, SEARCH_META_KEY, meta);
    return json(200, { ok: true, jobs: jobs.length, days: captured, truncated, newest: days.size ? [...days.keys()].sort().pop() : null, today: dayKey(now) });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`search-history-snapshot: ${message}`);
    try {
      await kvWrite(appId, SEARCH_META_KEY, { lastRun: now, error: message });
    } catch {
    }
    return json(502, { ok: false, error: message });
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  onRequest
});
//# sourceMappingURL=searchHistorySnapshot.js.map
