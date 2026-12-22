import { useMemo, useState } from 'react';
import { Text, Tag, Card, Table, TabNav, EmptyState, TextField, defineColumns } from '@capra/core';
import type { SortDescriptor } from 'react-aria-components';
import type { DatasetUsageStats, SearchDataset, SearchJob, SearchUsageGroup, CostCenter } from '../types';
import { formatNumber, formatBytes, cpuSecondsToCredits, formatCredits, jobCpuSeconds } from '../utils';
import { exportCSV, exportPDF } from '../export';
import { ExportButtons } from './ExportButtons';
import { TimeRangeSelector, type TimeRangeKey } from './TimeRangeSelector';

interface SearchUsageViewProps {
  usageGroups: SearchUsageGroup[];
  costCenters: CostCenter[];
  searchJobs: SearchJob[];
  datasets: SearchDataset[];
  datasetUsage: DatasetUsageStats[];
  loading?: boolean;
  jobsLoading?: boolean;
  datasetsLoading?: boolean;
  timeRange: TimeRangeKey;
  onTimeRangeChange: (range: TimeRangeKey) => void;
}

interface GroupRow {
  [key: string]: unknown;
  id: string;
  description?: string;
  enabled: boolean;
  userCount: number;
  costCenterName?: string;
}

interface UserRow {
  [key: string]: unknown;
  id: string;
  email: string;
  usageGroups: string;
  costCenterName?: string;
  queryCount: number;
  searchSeconds: number;
  bytesScanned: number;
  estCredits: number;
}

interface DatasetRow {
  [key: string]: unknown;
  id: string;
  queryCount: number;
  topUser?: string;
  lastQueryTime?: number;
}

const groupColumns = defineColumns<GroupRow>([
  { id: 'id', label: 'Search Usage Group', allowsSorting: true },
  {
    id: 'enabled',
    label: 'Status',
    allowsSorting: true,
    render: (value) => <Tag color={value ? 'success' : 'default'}>{value ? 'Enabled' : 'Disabled'}</Tag>,
  },
  {
    id: 'costCenterName',
    label: 'Cost Center',
    allowsSorting: true,
    render: (value) => (value ? <Tag color="default">{value as string}</Tag> : <Text color="tertiary">&mdash;</Text>),
  },
  { id: 'userCount', label: 'Users', allowsSorting: true },
  {
    id: 'description',
    label: 'Description',
    render: (value) => <Text variant="body-sm-normal" color="secondary">{(value as string) || '—'}</Text>,
  },
]);

const groupVisibleColumns = ['id', 'enabled', 'costCenterName', 'userCount', 'description'];

const userColumns = defineColumns<UserRow>([
  { id: 'email', label: 'User', allowsSorting: true },
  {
    id: 'usageGroups',
    label: 'Usage Groups',
    allowsSorting: true,
    render: (value) => <Text variant="body-sm-normal">{value as string}</Text>,
  },
  {
    id: 'costCenterName',
    label: 'Cost Center',
    allowsSorting: true,
    render: (value) =>
      value ? <Tag color="default">{value as string}</Tag> : <Text color="tertiary">&mdash;</Text>,
  },
  {
    id: 'queryCount',
    label: 'Queries',
    allowsSorting: true,
    render: (value) => <Text variant="code">{formatNumber(value as number)}</Text>,
  },
  {
    id: 'searchSeconds',
    label: 'CPU Time',
    allowsSorting: true,
    render: (value) => <Text variant="code">{formatNumber(value as number)}s</Text>,
  },
  {
    id: 'bytesScanned',
    label: 'Data Scanned',
    allowsSorting: true,
    render: (value) => <Text variant="code">{formatBytes(value as number)}</Text>,
  },
  {
    id: 'estCredits',
    label: 'Est. Credits',
    allowsSorting: true,
    render: (value) => <Text variant="code">{formatCredits(value as number)}</Text>,
  },
]);

const datasetColumns = defineColumns<DatasetRow>([
  {
    id: 'id',
    label: 'Dataset',
    allowsSorting: true,
    render: (value) => <Text variant="body-md-semibold">{value as string}</Text>,
  },
  {
    id: 'queryCount',
    label: 'Queries',
    allowsSorting: true,
    render: (value) => <Text variant="code">{formatNumber(value as number)}</Text>,
  },
  {
    id: 'topUser',
    label: 'Top User',
    allowsSorting: true,
    render: (value) => <Text variant="body-sm-normal">{(value as string) || '—'}</Text>,
  },
  {
    id: 'lastQueryTime',
    label: 'Last Queried',
    allowsSorting: true,
    render: (value) => <Text variant="body-sm-normal">{value ? new Date(value as number).toLocaleString() : 'Never'}</Text>,
  },
]);

const userVisibleColumns = ['email', 'usageGroups', 'costCenterName', 'queryCount', 'searchSeconds', 'bytesScanned', 'estCredits'];
const datasetVisibleColumns = ['id', 'queryCount', 'topUser', 'lastQueryTime'];

const subTabs = [
  { key: 'users', name: 'By User' },
  { key: 'datasets', name: 'By Dataset' },
];

export function SearchUsageView({
  usageGroups, costCenters, searchJobs, datasets, datasetUsage, loading, jobsLoading, datasetsLoading, timeRange, onTimeRangeChange,
}: SearchUsageViewProps) {
  const [activeTab, setActiveTab] = useState<'users' | 'datasets'>('users');
  const [groupSearch, setGroupSearch] = useState('');
  const [search, setSearch] = useState('');
  const [groupSortDescriptor, setGroupSortDescriptor] = useState<SortDescriptor>({
    column: 'userCount',
    direction: 'descending',
  });
  const [sortDescriptor, setSortDescriptor] = useState<SortDescriptor>({
    column: 'searchSeconds',
    direction: 'descending',
  });

  const groups = useMemo((): GroupRow[] => {
    const rows: GroupRow[] = usageGroups.map(group => {
      const cc = costCenters.find(c => (c.searchGroupIds || []).includes(group.id));
      return {
        id: group.id,
        description: group.description,
        enabled: group.enabled,
        userCount: group.usersCount ?? Object.keys(group.users || {}).length,
        costCenterName: cc?.name,
      };
    });
    if (groupSortDescriptor?.column) {
      const col = groupSortDescriptor.column as keyof GroupRow;
      const dir = groupSortDescriptor.direction === 'ascending' ? 1 : -1;
      rows.sort((a, b) => {
        const aVal = a[col];
        const bVal = b[col];
        if (typeof aVal === 'number' && typeof bVal === 'number') return (aVal - bVal) * dir;
        return String(aVal || '').localeCompare(String(bVal || '')) * dir;
      });
    }
    if (groupSearch.trim()) {
      const q = groupSearch.trim().toLowerCase();
      return rows.filter(r => r.id.toLowerCase().includes(q) || (r.description || '').toLowerCase().includes(q));
    }
    return rows;
  }, [usageGroups, costCenters, groupSortDescriptor, groupSearch]);

  const users = useMemo((): UserRow[] => {
    // Real per-user activity from search job history, joined against Search Usage Group membership.
    const byUser = new Map<string, { email: string; groupIds: Set<string>; queryCount: number; searchSeconds: number; bytesScanned: number }>();
    const emailById = new Map<string, string>();
    for (const group of usageGroups) {
      for (const u of Object.values(group.users || {})) emailById.set(u.id, u.email);
    }
    for (const job of searchJobs) {
      const email = emailById.get(job.user) ?? job.displayUsername ?? job.user;
      const entry = byUser.get(job.user) ?? { email, groupIds: new Set<string>(), queryCount: 0, searchSeconds: 0, bytesScanned: 0 };
      entry.queryCount += job.jobCount ?? 1;
      entry.searchSeconds += jobCpuSeconds(job) ?? 0;
      entry.bytesScanned += job.totalBytesScanned ?? 0;
      byUser.set(job.user, entry);
    }
    for (const group of usageGroups) {
      for (const u of Object.values(group.users || {})) {
        byUser.get(u.id)?.groupIds.add(group.id);
      }
    }

    const result: UserRow[] = [...byUser.entries()].map(([userId, entry]) => {
      const groupIds = [...entry.groupIds];
      const cc = costCenters.find(c => groupIds.some(gid => (c.searchGroupIds || []).includes(gid)));
      return {
        id: userId,
        email: entry.email,
        usageGroups: groupIds.join(', ') || '—',
        costCenterName: cc?.name,
        queryCount: entry.queryCount,
        searchSeconds: Math.round(entry.searchSeconds),
        bytesScanned: entry.bytesScanned,
        estCredits: cpuSecondsToCredits(entry.searchSeconds),
      };
    });

    if (sortDescriptor?.column) {
      const col = sortDescriptor.column as keyof UserRow;
      const dir = sortDescriptor.direction === 'ascending' ? 1 : -1;
      result.sort((a, b) => {
        const aVal = a[col];
        const bVal = b[col];
        if (typeof aVal === 'number' && typeof bVal === 'number') return (aVal - bVal) * dir;
        return String(aVal || '').localeCompare(String(bVal || '')) * dir;
      });
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return result.filter(r =>
        r.email.toLowerCase().includes(q) ||
        r.usageGroups.toLowerCase().includes(q) ||
        (r.costCenterName || '').toLowerCase().includes(q)
      );
    }
    return result;
  }, [usageGroups, searchJobs, costCenters, sortDescriptor, search]);

  const datasetRows = useMemo((): DatasetRow[] => {
    const statsById = new Map(datasetUsage.map(d => [d.datasetId, d]));
    const data: DatasetRow[] = datasets.map(d => {
      const stats = statsById.get(d.id);
      const topUser = stats?.topUsers[0];
      return {
        id: d.id,
        queryCount: stats?.queryCount ?? 0,
        topUser: topUser ? (topUser.userDisplayName || topUser.user) : undefined,
        lastQueryTime: stats?.lastQueryTime,
      };
    });
    if (sortDescriptor?.column) {
      const col = sortDescriptor.column as keyof DatasetRow;
      const dir = sortDescriptor.direction === 'ascending' ? 1 : -1;
      data.sort((a, b) => {
        const aVal = a[col];
        const bVal = b[col];
        if (typeof aVal === 'number' && typeof bVal === 'number') return (aVal - bVal) * dir;
        return String(aVal || '').localeCompare(String(bVal || '')) * dir;
      });
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return data.filter(d => d.id.toLowerCase().includes(q));
    }
    return data;
  }, [datasets, datasetUsage, sortDescriptor, search]);

  const userExportColumns = [
    { key: 'email', label: 'User' },
    { key: 'usageGroups', label: 'Usage Groups' },
    { key: 'costCenterName', label: 'Cost Center' },
    { key: 'queryCount', label: 'Queries', format: (v: unknown) => formatNumber(v as number) },
    { key: 'searchSeconds', label: 'CPU Time (s)', format: (v: unknown) => formatNumber(v as number) },
    { key: 'estCredits', label: 'Est. Credits', format: (v: unknown) => formatCredits(v as number) },
  ];

  const datasetExportColumns = [
    { key: 'id', label: 'Dataset' },
    { key: 'queryCount', label: 'Queries', format: (v: unknown) => formatNumber(v as number) },
    { key: 'topUser', label: 'Top User' },
    { key: 'lastQueryTime', label: 'Last Queried', format: (v: unknown) => (v ? new Date(v as number).toLocaleString() : 'Never') },
  ];

  const handleExportUsersCSV = () => exportCSV({ filename: 'search-usage-users', title: 'User Search Usage', columns: userExportColumns, rows: users });
  const handleExportUsersPDF = () => exportPDF({ filename: 'search-usage-users', title: 'User Search Usage', subtitle: `Time range: ${timeRange} — ${users.length} users`, columns: userExportColumns, rows: users });
  const handleExportDatasetsCSV = () => exportCSV({ filename: 'search-usage-datasets', title: 'Dataset Search Usage', columns: datasetExportColumns, rows: datasetRows });
  const handleExportDatasetsPDF = () => exportPDF({ filename: 'search-usage-datasets', title: 'Dataset Search Usage', subtitle: `${datasetRows.length} datasets`, columns: datasetExportColumns, rows: datasetRows });

  if (loading) {
    return (
      <Card>
        <Card.Header><Card.Title>Search usage</Card.Title></Card.Header>
        <Card.Content>
          <Table columns={groupColumns as any} visibleColumns={groupVisibleColumns as any} items={[]} isLoading />
        </Card.Content>
      </Card>
    );
  }

  return (
    <div className="search-usage-view">
      <Card>
        <Card.Header>
          <Card.Title>Search Usage Groups</Card.Title>
          <Card.Action>
            <TextField
              aria-label="Search usage groups"
              placeholder="Filter by name or description..."
              value={groupSearch}
              onChange={setGroupSearch}
            />
          </Card.Action>
        </Card.Header>
        <Card.Content>
          {groups.length === 0 ? (
            <EmptyState
              title="No Search Usage Groups"
              description="Search Usage Groups are configured in Cribl Search (Cribl.Cloud only)."
            />
          ) : (
            <Table
              columns={groupColumns as any}
              visibleColumns={groupVisibleColumns as any}
              items={groups as any}
              sortDescriptor={groupSortDescriptor}
              onSortChange={setGroupSortDescriptor}
              appearance="zebra"
              density="compact"
            />
          )}
        </Card.Content>
      </Card>

      <TabNav
        aria-label="Search usage view"
        activeKey={activeTab}
        onTabPress={(key) => {
          setActiveTab(key as 'users' | 'datasets');
          setSortDescriptor(key === 'users' ? { column: 'searchSeconds', direction: 'descending' } : { column: 'queryCount', direction: 'descending' });
          setSearch('');
        }}
        items={subTabs}
      />

      {activeTab === 'users' && (
        <Card>
          <Card.Header>
            <Card.Title>User search usage</Card.Title>
            <Card.Action>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <TextField
                  aria-label="Search users"
                  placeholder="Filter by email or group..."
                  value={search}
                  onChange={setSearch}
                />
                <TimeRangeSelector value={timeRange} onChange={onTimeRangeChange} />
                <ExportButtons onCSV={handleExportUsersCSV} onPDF={handleExportUsersPDF} />
              </div>
            </Card.Action>
          </Card.Header>
          <Card.Content>
            <Text variant="body-sm-normal" color="tertiary">
              Queries, CPU Time and Data Scanned come from real search job history (CPU time as reported by Cribl Search; a job's wall-clock duration is used only if CPU time isn't reported).
              Est. Credits is a rough estimate (1 CPU-hour ≈ 1 credit) — not an official billing figure.
            </Text>
            {users.length === 0 ? (
              <EmptyState
                title="No search activity"
                description={jobsLoading ? 'Loading search job history...' : 'No search jobs found for the selected time range.'}
              />
            ) : (
              <Table
                columns={userColumns as any}
                visibleColumns={userVisibleColumns as any}
                items={users as any}
                sortDescriptor={sortDescriptor}
                onSortChange={setSortDescriptor}
                appearance="zebra"
                density="compact"
              />
            )}
          </Card.Content>
        </Card>
      )}

      {activeTab === 'datasets' && (
        <Card>
          <Card.Header>
            <Card.Title>Dataset search usage</Card.Title>
            <Card.Action>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <TextField
                  aria-label="Search datasets"
                  placeholder="Filter by dataset name..."
                  value={search}
                  onChange={setSearch}
                />
                <ExportButtons onCSV={handleExportDatasetsCSV} onPDF={handleExportDatasetsPDF} />
              </div>
            </Card.Action>
          </Card.Header>
          <Card.Content>
            <Text variant="body-sm-normal" color="tertiary">
              Real query counts and top users from Cribl's Dataset usage-stats API. Cribl does not expose bytes-scanned,
              CPU-seconds, or credits per Dataset, so those columns are not shown here.
            </Text>
            {datasetRows.length === 0 ? (
              <EmptyState
                title="No datasets"
                description={datasetsLoading ? 'Loading datasets...' : 'No Search Datasets were found.'}
              />
            ) : (
              <Table
                columns={datasetColumns as any}
                visibleColumns={datasetVisibleColumns as any}
                items={datasetRows as any}
                sortDescriptor={sortDescriptor}
                onSortChange={setSortDescriptor}
                appearance="zebra"
                density="compact"
              />
            )}
          </Card.Content>
        </Card>
      )}
    </div>
  );
}
