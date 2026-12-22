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

// backend/historySnapshot.ts
var historySnapshot_exports = {};
__export(historySnapshot_exports, {
  onRequest: () => onRequest
});
module.exports = __toCommonJS(historySnapshot_exports);

// shared/history.ts
var HISTORY_RETENTION_DAYS = 365;
var HISTORY_KEY_PREFIX = "history/";
var HISTORY_META_KEY = "history/meta";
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
function monthKeysBetween(from, to) {
  const keys = [];
  const cursor = new Date(dayStartMs(dayKey(from)));
  cursor.setUTCDate(1);
  while (cursor.getTime() <= to) {
    keys.push(monthKeyOf(dayKey(cursor.getTime())));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return keys;
}
function daysToCapture(now, liveStart, existing, max) {
  const today = dayKey(now);
  const floor = Math.max(now - HISTORY_RETENTION_DAYS * DAY_MS, liveStart ?? now - 7 * DAY_MS);
  const missing = [];
  for (let t = dayStartMs(dayKey(floor)); t < dayStartMs(today); t += DAY_MS) {
    const day = dayKey(t);
    if (!existing.get(day)?.done)
      missing.push(day);
  }
  return [today, ...missing].slice(0, max);
}
function pruneMonth(doc, now) {
  const cutoff = dayKey(now - HISTORY_RETENTION_DAYS * DAY_MS);
  const kept = Object.entries(doc.days).filter(([day]) => day >= cutoff);
  return kept.length === Object.keys(doc.days).length ? doc : { days: Object.fromEntries(kept) };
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

// shared/metricsRows.ts
var num = (v) => typeof v === "number" ? v : 0;
function deploymentTotals(inputRows, outputRows) {
  const inputs = inputRows.filter((r) => typeof r.input === "string");
  const ids = new Set(inputs.map((r) => r.input));
  const isChild = (id) => {
    const parts = id.split(":");
    return parts.length >= 3 && ids.has(parts.slice(0, 2).join(":"));
  };
  const counted = inputs.filter((r) => !isChild(r.input));
  const outputs = outputRows.filter((r) => typeof r.output === "string");
  return {
    inBytes: counted.reduce((s, r) => s + num(r["total.in_bytes"]), 0),
    inEvents: counted.reduce((s, r) => s + num(r["total.in_events"]), 0),
    outBytes: outputs.reduce((s, r) => s + num(r["total.out_bytes"]), 0),
    outEvents: outputs.reduce((s, r) => s + num(r["total.out_events"]), 0)
  };
}
function totalsForWorkerGroup(groupId, inputRows, outputRows) {
  const id = groupId.toLowerCase();
  const mine = (rows) => rows.filter((r) => typeof r.__worker_group === "string" && r.__worker_group.toLowerCase() === id);
  return deploymentTotals(mine(inputRows), mine(outputRows));
}

// backend/historySnapshot.ts
var MAX_DAYS_PER_RUN = 10;
var SEARCH_GROUP_ID = "default_search";
var AGGREGATIONS = [
  'sum("total.in_bytes").as("total.in_bytes")',
  'sum("total.out_bytes").as("total.out_bytes")',
  'sum("total.in_events").as("total.in_events")',
  'sum("total.out_events").as("total.out_events")'
];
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
async function listGroupIds(path) {
  const res = await fetch(`/api/v1${path}`);
  if (!res.ok)
    throw new Error(`${path} failed: HTTP ${res.status}`);
  const body = await res.json();
  return (body.items ?? []).map((g) => g.id).filter((id) => id !== SEARCH_GROUP_ID);
}
async function queryRows(earliest, latest, splitBys) {
  const res = await fetch("/api/v1/system/metrics/query", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ aggs: { aggregations: AGGREGATIONS, cumulative: true, splitBys }, earliest, latest })
  });
  if (!res.ok)
    throw new Error(`metrics query failed: HTTP ${res.status}`);
  return (await res.json()).results ?? [];
}
async function liveStartOf(now) {
  const res = await fetch("/api/v1/system/metrics/query", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ aggs: { aggregations: ["min(_time).as(first)"], cumulative: true }, earliest: now - 400 * DAY_MS, latest: now })
  });
  if (!res.ok)
    return void 0;
  const first = (await res.json()).results?.[0]?.first;
  if (typeof first !== "number" || !Number.isFinite(first) || first <= 0)
    return void 0;
  return first < 1e12 ? first * 1e3 : first;
}
async function captureDay(day, now, liveStart, groupIds) {
  const dayEnd = dayStartMs(day) + DAY_MS;
  const start = Math.max(dayStartMs(day), liveStart ?? 0);
  const end = Math.min(dayEnd, now);
  const [inputRows, outputRows] = await Promise.all([
    queryRows(start, end, ["__worker_group", "input"]),
    queryRows(start, end, ["__worker_group", "output"])
  ]);
  const g = {};
  for (const id of groupIds) {
    const t = totalsForWorkerGroup(id, inputRows, outputRows);
    if (t.inBytes || t.outBytes || t.inEvents || t.outEvents)
      g[id] = [t.inBytes, t.outBytes, t.inEvents, t.outEvents];
  }
  return { done: dayEnd <= now, g };
}
async function onRequest(_request, context) {
  const now = Date.now();
  const appId = context.appId;
  try {
    const [stream, edge] = await Promise.allSettled([listGroupIds("/products/stream/groups"), listGroupIds("/products/edge/groups")]);
    if (stream.status === "rejected" && edge.status === "rejected")
      throw new Error(`could not list groups: ${stream.reason}`);
    const groupIds = [.../* @__PURE__ */ new Set([...stream.status === "fulfilled" ? stream.value : [], ...edge.status === "fulfilled" ? edge.value : []])];
    const liveStart = await liveStartOf(now);
    const floor = Math.max(now - HISTORY_RETENTION_DAYS * DAY_MS, liveStart ?? now - 7 * DAY_MS);
    const docs = /* @__PURE__ */ new Map();
    for (const key of monthKeysBetween(floor, now))
      docs.set(key, await kvRead(appId, key) ?? { days: {} });
    const existing = /* @__PURE__ */ new Map();
    for (const doc of docs.values())
      for (const [d, r] of Object.entries(doc.days))
        existing.set(d, r);
    const days = daysToCapture(now, liveStart, existing, MAX_DAYS_PER_RUN);
    const touched = /* @__PURE__ */ new Set();
    for (const day of days) {
      const record = await captureDay(day, now, liveStart, groupIds);
      const key = monthKeyOf(day);
      docs.get(key).days[day] = record;
      touched.add(key);
    }
    for (const key of touched)
      await kvWrite(appId, key, pruneMonth(docs.get(key), now));
    for (const key of expiredMonthKeys(now))
      await fetch(kvPath(appId, key), { method: "DELETE" });
    const meta = { lastRun: now, liveStart, captured: days.length };
    await kvWrite(appId, HISTORY_META_KEY, meta);
    return json(200, { ok: true, captured: days, groups: groupIds.length, liveStart: liveStart ? dayKey(liveStart) : null });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`history-snapshot: ${message}`);
    try {
      await kvWrite(appId, HISTORY_META_KEY, { lastRun: now, error: message });
    } catch {
    }
    return json(502, { ok: false, error: message });
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  onRequest
});
//# sourceMappingURL=historySnapshot.js.map
