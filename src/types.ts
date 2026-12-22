export interface ConfigGroup {
  id: string;
  name: string;
  description?: string;
  isFleet?: boolean;
  isSubfleet?: boolean;
  parentId?: string;
  onPrem?: boolean;
  workerCount?: number;
  nodeCount?: number;
  configVersion?: string;
  product?: 'stream' | 'edge';
}

export interface UsageMetrics {
  inBytes: number;
  outBytes: number;
  inEvents: number;
  outEvents: number;
  droppedBytes?: number;
  startTime: number;
  endTime: number;
}

export interface GroupUsage {
  group: ConfigGroup;
  usage: UsageMetrics;
  costCenter?: CostCenter;
}

export interface Source {
  id: string;
  groupId: string;
  groupName: string;
  type: string;
  description?: string;
  disabled?: boolean;
  product?: 'stream' | 'edge';
}

export interface Team {
  id: string;
  name: string;
  description?: string;
  roles?: string[];
  userCount?: number;
}

export interface User {
  id: string;
  username: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  disabled?: boolean;
}

export interface CostCenter {
  id: string;
  name: string;
  description?: string;
  /** Optional GL / cost-center code, shown on credit-billing statements. */
  code?: string;
  groupIds?: string[];
  sourceIds?: string[];
  searchGroupIds?: string[];
  teamIds?: string[];
  userIds?: string[];
  searchUserIds?: string[];
  /** Who created / last changed this cost center, and when (epoch ms). Set automatically on save. */
  createdBy?: string;
  createdAt?: number;
  updatedBy?: string;
  updatedAt?: number;
}

export interface SearchUser {
  id: string;
  email: string;
  searchGroupId: string;
  searchGroupName?: string;
}

export interface SearchUsageGroup {
  id: string;
  description?: string;
  enabled: boolean;
  users?: Record<string, { id: string; email: string }>;
  usersCount?: number;
}

/** A Stream/Cloud search job, from GET /search/jobs. Real fields; no cost/CPU-seconds figure exists. */
export interface SearchJob {
  id: string;
  user: string;
  displayUsername?: string;
  group?: string;
  timeCreated?: number;
  timeStarted?: number;
  timeCompleted?: number;
  status?: string;
  /** Real per-job CPU time reported by Cribl Search once the job finalizes. */
  cpuMetrics?: { totalCPUSeconds?: number; billableCPUSeconds?: number; totalExecCPUSeconds?: number };
  totalBytesScanned?: number;
  /** Set on rows rebuilt from saved history: how many jobs this row stands for (default 1). */
  jobCount?: number;
}

/** A Search Dataset, from GET /search/datasets. `id` doubles as the display name in Cribl's model. */
export interface SearchDataset {
  id: string;
  description?: string;
  type?: string;
}

export interface DatasetTopUser {
  user: string;
  userDisplayName?: string;
  queryCount: number;
}

/** From GET /search/datasets/{id}/usage-stats. Query counts and top users only — no bytes or CPU-seconds exist here. */
export interface DatasetUsageStats {
  datasetId: string;
  queryCount: number;
  topUsers: DatasetTopUser[];
  lastQueryTime?: number;
}

export type TabId = 'summary' | 'worker-groups' | 'sources' | 'edge-fleets' | 'search-usage' | 'cost-centers' | 'setup';
