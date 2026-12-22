import type {
  ConfigGroup, CostCenter, DatasetUsageStats, SearchDataset, SearchJob, SearchUsageGroup, Source, Team, User,
} from '../types';
import type { GroupMetrics, SourceMetrics } from '../api';

let demoMode = false;

export function isDemoMode(): boolean {
  return demoMode;
}

export function setDemoMode(on: boolean): void {
  demoMode = on;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const GB = 1024 ** 3;

function windowDays(start?: number, end?: number): number {
  const now = end || Date.now();
  return Math.max(0, (now - (start || now - DAY_MS)) / DAY_MS);
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

const STREAM: Array<{ id: string; name: string; workers: number; gbPerDay: number }> = [
  { id: 'prod-us-east', name: 'Production US East', workers: 6, gbPerDay: 820 },
  { id: 'prod-eu-west', name: 'Production EU West', workers: 4, gbPerDay: 310 },
  { id: 'security-lake', name: 'Security Lake', workers: 3, gbPerDay: 540 },
  { id: 'dev-sandbox', name: 'Dev Sandbox', workers: 2, gbPerDay: 12 },
];

const EDGE: Array<{ id: string; name: string; nodes: number; gbPerDay: number }> = [
  { id: 'retail-stores', name: 'Retail Stores', nodes: 48, gbPerDay: 35 },
  { id: 'factory-floor', name: 'Factory Floor', nodes: 22, gbPerDay: 80 },
  { id: 'branch-offices', name: 'Branch Offices', nodes: 15, gbPerDay: 9 },
];

export function demoWorkerGroups(): ConfigGroup[] {
  return STREAM.map((g) => ({
    id: g.id, name: g.name, description: 'Demo data', workerCount: g.workers, product: 'stream' as const, configVersion: 'demo',
  }));
}

export function demoEdgeFleets(): ConfigGroup[] {
  return EDGE.map((g) => ({
    id: g.id, name: g.name, description: 'Demo data', isFleet: true, nodeCount: g.nodes, product: 'edge' as const, configVersion: 'demo',
  }));
}

const INPUTS = [
  { id: 'syslog:in_syslog', type: 'syslog', share: 0.4 },
  { id: 'http:in_hec', type: 'splunk_hec', share: 0.35 },
  { id: 'kafka:in_kafka', type: 'kafka', share: 0.25 },
];

export function demoSources(): Source[] {
  return STREAM.flatMap((g) => INPUTS.map((i) => ({
    id: `${g.id}:${i.id}`, groupId: g.id, groupName: g.name, type: i.type, description: 'Demo data', disabled: false, product: 'stream' as const,
  })));
}

function traffic(base: number, days: number, salt: string) {
  const jitter = 0.9 + (hash(salt) % 200) / 1000;
  const inBytes = Math.round(base * GB * days * jitter);
  return { inBytes, outBytes: Math.round(inBytes * 0.62), inEvents: Math.round(inBytes / 640), outEvents: Math.round((inBytes / 640) * 0.7) };
}

export function demoGroupMetrics(groupId: string, start?: number, end?: number): GroupMetrics {
  const g = STREAM.find((x) => x.id === groupId) ?? EDGE.find((x) => x.id === groupId);
  const days = windowDays(start, end);
  return { group: groupId, ...traffic(g?.gbPerDay ?? 0, days, groupId) };
}

export function demoSourceMetrics(groupId: string, start?: number, end?: number): SourceMetrics[] {
  const g = STREAM.find((x) => x.id === groupId);
  if (!g) return [];
  const days = windowDays(start, end);
  return INPUTS.map((i) => ({ input: i.id, group: groupId, ...traffic(g.gbPerDay * i.share, days, `${groupId}${i.id}`) }));
}

const SEARCH_USERS = [
  { id: 'u-1', email: 'maria.chen@example.com', first: 'Maria', last: 'Chen' },
  { id: 'u-2', email: 'dev.patel@example.com', first: 'Dev', last: 'Patel' },
  { id: 'u-3', email: 'sam.okafor@example.com', first: 'Sam', last: 'Okafor' },
  { id: 'u-4', email: 'lena.fischer@example.com', first: 'Lena', last: 'Fischer' },
  { id: 'u-5', email: 'jo.alvarez@example.com', first: 'Jo', last: 'Alvarez' },
  { id: 'u-6', email: 'kai.nakamura@example.com', first: 'Kai', last: 'Nakamura' },
];

const SEARCH_GROUPS: Array<{ id: string; description: string; userIds: string[] }> = [
  { id: 'soc-analysts', description: 'Security operations analysts', userIds: ['u-1', 'u-2'] },
  { id: 'platform-eng', description: 'Platform engineering', userIds: ['u-3', 'u-4'] },
  { id: 'finance-bi', description: 'Finance and BI', userIds: ['u-5', 'u-6'] },
];

export function demoSearchUsageGroups(): SearchUsageGroup[] {
  return SEARCH_GROUPS.map((g) => ({
    id: g.id,
    description: g.description,
    enabled: true,
    usersCount: g.userIds.length,
    users: Object.fromEntries(g.userIds.map((uid) => {
      const u = SEARCH_USERS.find((x) => x.id === uid)!;
      return [uid, { id: u.id, email: u.email }];
    })),
  }));
}

export function demoTeams(): Team[] {
  return [
    { id: 'team-security', name: 'Security', description: 'Demo data' },
    { id: 'team-platform', name: 'Platform', description: 'Demo data' },
    { id: 'team-finance', name: 'Finance', description: 'Demo data' },
  ];
}

export function demoUsers(): User[] {
  return SEARCH_USERS.map((u) => ({ id: u.id, username: u.email, email: u.email, firstName: u.first, lastName: u.last }));
}

export function demoSearchJobs(start?: number, end?: number): SearchJob[] {
  const now = end || Date.now();
  const from = start || now - 7 * DAY_MS;
  const days = Math.max(0.05, (now - from) / DAY_MS);
  const rand = rng(42);
  const count = Math.min(500, Math.round(days * 18));
  return Array.from({ length: count }, (_, i) => {
    const user = SEARCH_USERS[Math.floor(rand() * SEARCH_USERS.length)];
    const created = from + Math.floor(rand() * (now - from));
    const started = created + 200;
    const cpu = Math.round(20 + rand() * 600);
    return {
      id: `demo-job-${i}`,
      user: user.id,
      displayUsername: user.email,
      group: 'default_search',
      timeCreated: created,
      timeStarted: started,
      timeCompleted: started + Math.round(2000 + rand() * 90000),
      status: 'completed',
      cpuMetrics: { totalCPUSeconds: cpu, billableCPUSeconds: cpu, totalExecCPUSeconds: Math.round(cpu * 0.9) },
      totalBytesScanned: Math.round(cpu * 180 * 1024 * 1024),
    };
  });
}

const DATASETS = ['okta_auth', 'vpc_flow_logs', 'app_audit', 'edge_syslog'];

export function demoDatasets(): SearchDataset[] {
  return DATASETS.map((id) => ({ id, description: 'Demo data', type: 's3' }));
}

export function demoDatasetUsage(datasetId: string, start?: number, end?: number): DatasetUsageStats {
  const days = windowDays(start, end) || 1;
  const base = 4 + (hash(datasetId) % 20);
  const queryCount = Math.round(base * days);
  const rand = rng(hash(datasetId));
  const topUsers = SEARCH_USERS.slice(0, 3).map((u) => ({
    user: u.id, userDisplayName: u.email, queryCount: Math.max(1, Math.round(queryCount * (0.15 + rand() * 0.3))),
  })).sort((a, b) => b.queryCount - a.queryCount);
  return { datasetId, queryCount, topUsers, lastQueryTime: (end || Date.now()) - Math.round(rand() * DAY_MS) };
}

let demoCostCenters: CostCenter[] = [
  { id: 'demo-cc-security', name: 'Security', code: 'CC-1001', description: 'Demo data', groupIds: ['security-lake'], searchGroupIds: ['soc-analysts'] },
  { id: 'demo-cc-platform', name: 'Platform Engineering', code: 'CC-1002', description: 'Demo data', groupIds: ['prod-us-east', 'dev-sandbox'], searchGroupIds: ['platform-eng'] },
  { id: 'demo-cc-eu', name: 'EU Business', code: 'CC-2001', description: 'Demo data', groupIds: ['prod-eu-west'], searchGroupIds: ['finance-bi'] },
  { id: 'demo-cc-retail', name: 'Retail Operations', code: 'CC-3001', description: 'Demo data', groupIds: ['retail-stores', 'branch-offices'] },
  { id: 'demo-cc-mfg', name: 'Manufacturing', code: 'CC-3002', description: 'Demo data', groupIds: ['factory-floor'] },
];

export function demoListCostCenters(): CostCenter[] {
  return demoCostCenters.map((c) => ({ ...c }));
}

export function demoSaveCostCenter(cc: CostCenter): void {
  const idx = demoCostCenters.findIndex((c) => c.id === cc.id);
  demoCostCenters = idx >= 0 ? demoCostCenters.map((c, i) => (i === idx ? cc : c)) : [...demoCostCenters, cc];
}

export function demoDeleteCostCenter(id: string): void {
  demoCostCenters = demoCostCenters.filter((c) => c.id !== id);
}
