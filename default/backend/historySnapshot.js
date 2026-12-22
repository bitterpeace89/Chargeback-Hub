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
function lakeDaysNeeded(now, existing, lakeFirstDay, lookbackDays = 45) {
  const today = dayKey(now);
  const floor = lakeFirstDay && lakeFirstDay > dayKey(now - lookbackDays * DAY_MS) ? lakeFirstDay : dayKey(now - lookbackDays * DAY_MS);
  const needed = [];
  for (let t = dayStartMs(floor); t <= dayStartMs(today); t += DAY_MS) {
    const day = dayKey(t);
    const rec = existing.get(day);
    if (day === today || !(rec?.src === "lake" && rec.done))
      needed.push(day);
  }
  return needed;
}
function lakeWindow(needed, max) {
  if (needed.length === 0)
    return void 0;
  const from = needed[0];
  const lastAllowed = dayKey(dayStartMs(from) + (max - 1) * DAY_MS);
  const inWindow = needed.filter((d) => d <= lastAllowed);
  return { from, to: inWindow[inWindow.length - 1], remaining: needed.length - inWindow.length };
}
function liveFallbackDays(now, existing) {
  return [dayKey(now), dayKey(now - DAY_MS)].filter((d) => !(existing.get(d)?.src === "lake" && existing.get(d)?.done));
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

// shared/lake.ts
var LAKE_DATASET = "cribl_metrics";
var METRICS = ["total.in_bytes", "total.out_bytes", "total.in_events", "total.out_events"];
var WHERE_METRIC = `(${METRICS.map((m) => `metric=="${m}"`).join(" or ")})`;
function lakeDailyQuery(fromSec, toSec) {
  return `dataset="${LAKE_DATASET}" | where ${WHERE_METRIC} and _time>=${fromSec} and _time<${toSec} | summarize s=sum(value) by day=bin(_time, 1d), metric, worker_group, input, output`;
}
function lakeWindowQuery(fromSec, toSec) {
  return `dataset="${LAKE_DATASET}" | where ${WHERE_METRIC} and _time>=${fromSec} and _time<${toSec} | summarize s=sum(value) by metric, worker_group, input, output`;
}
function lakeSingleDayQuery(day) {
  const from = Date.parse(`${day}T00:00:00.000Z`) / 1e3;
  return lakeWindowQuery(from, from + DAY_MS / 1e3);
}
function lakeDayKey(value) {
  if (value === void 0 || value === null)
    return void 0;
  const n = typeof value === "number" ? value : Number(value);
  if (Number.isFinite(n))
    return dayKey(n < 1e12 ? n * 1e3 : n);
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? dayKey(parsed) : void 0;
}
var FIELD = {
  "total.in_bytes": "total.in_bytes",
  "total.in_events": "total.in_events",
  "total.out_bytes": "total.out_bytes",
  "total.out_events": "total.out_events"
};
function toMetricRows(rows) {
  const inputs = /* @__PURE__ */ new Map();
  const outputs = /* @__PURE__ */ new Map();
  for (const r of rows) {
    if (!r.worker_group || !r.metric || !FIELD[r.metric] || typeof r.s !== "number")
      continue;
    const isIn = r.metric.startsWith("total.in_");
    const label = isIn ? r.input : r.output;
    if (typeof label !== "string")
      continue;
    const map = isIn ? inputs : outputs;
    const key = `${r.worker_group}|${label}`;
    const row = map.get(key) ?? { __worker_group: r.worker_group, [isIn ? "input" : "output"]: label };
    row[FIELD[r.metric]] = r.s;
    map.set(key, row);
  }
  return { inputRows: [...inputs.values()], outputRows: [...outputs.values()] };
}
function lakeGroupTotals(rows, groupId) {
  const { inputRows, outputRows } = toMetricRows(rows);
  const t = totalsForWorkerGroup(groupId, inputRows, outputRows);
  return t.inBytes || t.outBytes || t.inEvents || t.outEvents ? [t.inBytes, t.outBytes, t.inEvents, t.outEvents] : void 0;
}
function lakeDays(rows, groupIds) {
  const byDay = /* @__PURE__ */ new Map();
  for (const r of rows) {
    const day = lakeDayKey(r.day);
    if (day)
      byDay.set(day, [...byDay.get(day) ?? [], r]);
  }
  const days = /* @__PURE__ */ new Map();
  for (const [day, dayRows] of byDay) {
    const g = {};
    for (const id of groupIds) {
      const t = lakeGroupTotals(dayRows, id);
      if (t)
        g[id] = t;
    }
    days.set(day, g);
  }
  return { days, firstDay: [...days.keys()].sort()[0] };
}

// backend/historySnapshot.ts
var MAX_LAKE_DAYS = 16;
var LOOKBACK_DAYS = 45;
var LAKE_WAIT_MS = 2e5;
var SELF_CHECK_BUDGET_MS = 1e5;
var LAKE_LAG_MS = 60 * 60 * 1e3;
var SEARCH_GROUP_ID = "default_search";
var AGGREGATIONS = [
  'sum("total.in_bytes").as("total.in_bytes")',
  'sum("total.out_bytes").as("total.out_bytes")',
  'sum("total.in_events").as("total.in_events")',
  'sum("total.out_events").as("total.out_events")'
];
var LakeRejected = class extends Error {
};
function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
var sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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
async function lakeRows(query, earliest, waitMs) {
  const created = await fetch(`/api/v1/m/${SEARCH_GROUP_ID}/search/jobs`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, earliest, latest: "now", isPrivate: true })
  });
  if (!created.ok) {
    const text = (await created.text()).slice(0, 200);
    if (created.status === 400)
      throw new LakeRejected(`the Lake query was rejected: ${text}`);
    throw new Error(`could not start the Lake query: HTTP ${created.status} ${text}`);
  }
  const id = (await created.json()).items?.[0]?.id;
  if (!id)
    throw new Error("the Lake query returned no job id");
  const results = (limit, offset) => fetch(`/api/v1/m/${SEARCH_GROUP_ID}/search/jobs/${encodeURIComponent(id)}/results?limit=${limit}&offset=${offset}`);
  const deadline = Date.now() + waitMs;
  for (; ; ) {
    const res = await results(1, 0);
    if (!res.ok)
      throw new Error(`reading the Lake query failed: HTTP ${res.status}`);
    const header = JSON.parse((await res.text()).split("\n")[0] || "{}");
    if (header.isFinished)
      break;
    if (Date.now() > deadline)
      throw new Error("the Lake query did not finish in time");
    await sleep(5e3);
  }
  const rows = [];
  const PAGE = 1e3;
  for (let offset = 0; ; offset += PAGE) {
    const res = await results(PAGE, offset);
    if (!res.ok)
      throw new Error(`reading Lake results failed: HTTP ${res.status}`);
    const lines = (await res.text()).split("\n").filter((l) => l.trim());
    const page = lines.slice(1).map((l) => JSON.parse(l));
    rows.push(...page);
    if (page.length < PAGE)
      return rows;
  }
}
async function liveDay(day, now, groupIds) {
  const dayEnd = dayStartMs(day) + DAY_MS;
  const [inputRows, outputRows] = await Promise.all([
    queryRows(dayStartMs(day), Math.min(dayEnd, now), ["__worker_group", "input"]),
    queryRows(dayStartMs(day), Math.min(dayEnd, now), ["__worker_group", "output"])
  ]);
  const g = {};
  for (const id of groupIds) {
    const t = totalsForWorkerGroup(id, inputRows, outputRows);
    if (t.inBytes || t.outBytes || t.inEvents || t.outEvents)
      g[id] = [t.inBytes, t.outBytes, t.inEvents, t.outEvents];
  }
  return { done: dayEnd <= now && now - dayEnd <= 45 * 60 * 1e3, src: "live", g };
}
async function selfCheck(now, groupIds) {
  const to = Math.floor((now - 60 * 60 * 1e3) / 6e4) * 6e4;
  const from = to - 2 * 60 * 60 * 1e3;
  try {
    const [rows, liveIn, liveOut] = await Promise.all([
      lakeRows(lakeWindowQuery(from / 1e3, to / 1e3), "-1d", SELF_CHECK_BUDGET_MS),
      queryRows(from, to, ["__worker_group", "input"]),
      queryRows(from, to, ["__worker_group", "output"])
    ]);
    let worst;
    for (const id of groupIds) {
      const live = totalsForWorkerGroup(id, liveIn, liveOut);
      if (live.inBytes < 1e6)
        continue;
      const lake = lakeGroupTotals(rows, id)?.[0] ?? 0;
      const ratio = lake / live.inBytes;
      if (!worst || Math.abs(ratio - 1) > Math.abs(worst.ratio - 1))
        worst = { group: id, ratio: Math.round(ratio * 1e3) / 1e3 };
    }
    if (!worst)
      return { at: now, ok: true, note: "not enough traffic in the last hours to compare" };
    return { at: now, ok: Math.abs(worst.ratio - 1) <= 0.05, worst };
  } catch (err) {
    return { at: now, ok: true, note: `not run: ${err instanceof Error ? err.message : String(err)}` };
  }
}
async function onRequest(_request, context) {
  const started = Date.now();
  const now = started;
  const appId = context.appId;
  try {
    const [stream, edge] = await Promise.allSettled([listGroupIds("/products/stream/groups"), listGroupIds("/products/edge/groups")]);
    if (stream.status === "rejected" && edge.status === "rejected")
      throw new Error(`could not list groups: ${stream.reason}`);
    const groupIds = [.../* @__PURE__ */ new Set([...stream.status === "fulfilled" ? stream.value : [], ...edge.status === "fulfilled" ? edge.value : []])];
    const horizon = now - (LOOKBACK_DAYS + 1) * DAY_MS;
    const docs = /* @__PURE__ */ new Map();
    for (const key of monthKeysBetween(horizon, now))
      docs.set(key, await kvRead(appId, key) ?? { days: {} });
    const existing = /* @__PURE__ */ new Map();
    for (const doc of docs.values())
      for (const [d, r] of Object.entries(doc.days))
        existing.set(d, r);
    const previous = await kvRead(appId, HISTORY_META_KEY);
    const touched = /* @__PURE__ */ new Set();
    const put = (day, rec) => {
      const key = monthKeyOf(day);
      if (!docs.has(key))
        docs.set(key, { days: {} });
      docs.get(key).days[day] = rec;
      touched.add(key);
    };
    let lakeFirstDay = previous?.lakeFirstDay;
    let lakeError;
    let remaining = 0;
    const written = [];
    const needed = lakeDaysNeeded(now, existing, lakeFirstDay, LOOKBACK_DAYS);
    const win = lakeWindow(needed, MAX_LAKE_DAYS);
    if (win) {
      remaining = win.remaining;
      try {
        const fromSec = dayStartMs(win.from) / 1e3;
        const toSec = (dayStartMs(win.to) + DAY_MS) / 1e3;
        const earliest = `-${Math.ceil((now - dayStartMs(win.from)) / DAY_MS) + 2}d`;
        let rows;
        try {
          rows = await lakeRows(lakeDailyQuery(fromSec, toSec), earliest, LAKE_WAIT_MS);
        } catch (err) {
          if (!(err instanceof LakeRejected))
            throw err;
          rows = [];
          const days = needed.filter((d) => d >= win.from && d <= win.to).slice(0, 3);
          for (const d of days)
            rows.push(...(await lakeRows(lakeSingleDayQuery(d), earliest, 8e4)).map((r) => ({ ...r, day: dayStartMs(d) / 1e3 })));
          remaining += needed.filter((d) => d >= win.from && d <= win.to).length - days.length;
        }
        const { days: byDay, firstDay } = lakeDays(rows, groupIds);
        if (byDay.size === 0)
          throw new Error("Lake returned no rows for cribl_metrics");
        if (firstDay && (!lakeFirstDay || firstDay < lakeFirstDay))
          lakeFirstDay = firstDay;
        for (let t = dayStartMs(win.from); t <= dayStartMs(win.to); t += DAY_MS) {
          const day = dayKey(t);
          if (lakeFirstDay && day < lakeFirstDay)
            continue;
          if (existing.get(day)?.src === "lake" && existing.get(day)?.done)
            continue;
          if (!byDay.has(day) && !(rows.length > 0 && lakeFirstDay && day >= lakeFirstDay && t <= now))
            continue;
          put(day, { done: t + DAY_MS + LAKE_LAG_MS <= now, src: "lake", g: byDay.get(day) ?? {} });
          written.push(day);
        }
      } catch (err) {
        lakeError = err instanceof Error ? err.message : String(err);
        console.error(`history-snapshot: Lake unavailable: ${lakeError}`);
      }
    }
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
    for (const key of touched)
      await kvWrite(appId, key, pruneMonth(docs.get(key), now));
    for (const key of expiredMonthKeys(now))
      await fetch(kvPath(appId, key), { method: "DELETE" });
    const check = !lakeError && Date.now() - started < 15e4 ? await selfCheck(now, groupIds) : previous?.selfCheck;
    const meta = { lastRun: now, captured: written.length, lakeFirstDay, remaining, ...lakeError ? { lakeError } : {}, ...check ? { selfCheck: check } : {} };
    await kvWrite(appId, HISTORY_META_KEY, meta);
    return json(200, { ok: true, captured: written, remaining, groups: groupIds.length, lakeFirstDay: lakeFirstDay ?? null, lakeError: lakeError ?? null, selfCheck: check ?? null });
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
