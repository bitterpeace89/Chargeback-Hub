import { useEffect, useMemo, useState } from 'react';
import { Text, Card, Table, EmptyState, defineColumns } from '@capra/core';
import type { SortDescriptor } from 'react-aria-components';
import type { ConfigGroup, CostCenter, SearchJob, SearchUsageGroup } from '../types';
import type { GroupMetrics } from '../api';
import { formatBytes, formatNumber, bytesToCredits, cpuSecondsToCredits, formatCredits, jobCpuSeconds } from '../utils';
import { exportCSV, exportPDF } from '../export';
import { ExportButtons } from './ExportButtons';
import { TimeRangeSelector, type TimeRangeKey } from './TimeRangeSelector';
import { CostCenterCharts } from './CostCenterCharts';
import { loadSettings, withCostCenters, type BillingSettings } from '../lib/chargeback/config';
import { allocate, sumBy } from '../lib/chargeback/engine';
import { UNALLOCATED } from '../lib/chargeback/types';
import { useMonthlyUsage } from '../lib/chargeback/useMonthlyUsage';
import { recentMonths } from '../lib/usage';
import { formatMoney } from '../lib/format';

/** Last fully-closed billing period (the current month is still accruing). */
const BILLED_PERIOD = recentMonths(2)[1];

interface CostCenterSummaryProps {
  costCenters: CostCenter[];
  allGroups: ConfigGroup[];
  searchUsageGroups: SearchUsageGroup[];
  groupMetrics: GroupMetrics[];
  searchJobs: SearchJob[];
  loading?: boolean;
  timeRange: TimeRangeKey;
  onTimeRangeChange: (range: TimeRangeKey) => void;
}

interface DataThroughputRow {
  [key: string]: unknown;
  id: string;
  name: string;
  description?: string;
  groupCount: number;
  groups: string[];
  inBytes: number;
  outBytes: number;
  totalBytes: number;
  inEvents: number;
  outEvents: number;
  estCredits: number;
  /** Cribl.Cloud billing-API credits allocated via Workspace rules on the Billing Setup tab. */
  billedCredits: number;
  billedAmount: string;
}

interface SearchUsageRow {
  [key: string]: unknown;
  id: string;
  name: string;
  description?: string;
  searchGroupCount: number;
  searchGroups: string[];
  queryCount: number;
  searchSeconds: number;
  estCredits: number;
}

const dataColumns = defineColumns<DataThroughputRow>([
  {
    id: 'name',
    label: 'Cost Center',
    allowsSorting: true,
    render: (value, item) => (
      <div>
        <Text variant="body-md-semibold">{value as string}</Text>
        {item.description && (
          <Text variant="body-sm-normal" color="secondary">{item.description}</Text>
        )}
        {item.groups.length > 0 && (
          <Text variant="body-sm-normal" color="tertiary">
            {item.groups.slice(0, 3).join(', ')}
            {item.groups.length > 3 && ` +${item.groups.length - 3} more`}
          </Text>
        )}
      </div>
    ),
  },
  {
    id: 'inBytes',
    label: 'Data In',
    allowsSorting: true,
    render: (value) => <Text variant="code">{formatBytes(value as number)}</Text>,
  },
  {
    id: 'outBytes',
    label: 'Data Out',
    allowsSorting: true,
    render: (value) => <Text variant="code">{formatBytes(value as number)}</Text>,
  },
  {
    id: 'totalBytes',
    label: 'Total Data',
    allowsSorting: true,
    render: (value) => <Text variant="code">{formatBytes(value as number)}</Text>,
  },
  {
    id: 'inEvents',
    label: 'Events In',
    allowsSorting: true,
    render: (value) => <Text variant="code">{formatNumber(value as number)}</Text>,
  },
  {
    id: 'outEvents',
    label: 'Events Out',
    allowsSorting: true,
    render: (value) => <Text variant="code">{formatNumber(value as number)}</Text>,
  },
  {
    id: 'estCredits',
    label: 'Est. Credits',
    allowsSorting: true,
    render: (value) => <Text variant="code">{formatCredits(value as number)}</Text>,
  },
  {
    id: 'billedCredits',
    label: 'Billed Credits',
    allowsSorting: true,
    render: (value) => <Text variant="code">{formatCredits(value as number)}</Text>,
  },
  {
    id: 'billedAmount',
    label: 'Billed Amount',
    allowsSorting: true,
    render: (value) => <Text variant="code">{value as string}</Text>,
  },
]);

const dataVisibleColumns = ['name', 'inBytes', 'outBytes', 'totalBytes', 'inEvents', 'outEvents', 'estCredits', 'billedCredits', 'billedAmount'];

const searchColumns = defineColumns<SearchUsageRow>([
  {
    id: 'name',
    label: 'Cost Center',
    allowsSorting: true,
    render: (value, item) => (
      <div>
        <Text variant="body-md-semibold">{value as string}</Text>
        {item.searchGroups.length > 0 && (
          <Text variant="body-sm-normal" color="tertiary">{item.searchGroups.join(', ')}</Text>
        )}
      </div>
    ),
  },
  { id: 'searchGroupCount', label: 'Search Groups', allowsSorting: true },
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
    id: 'estCredits',
    label: 'Est. Credits',
    allowsSorting: true,
    render: (value) => <Text variant="code">{formatCredits(value as number)}</Text>,
  },
]);

const searchVisibleColumns = ['name', 'searchGroupCount', 'queryCount', 'searchSeconds', 'estCredits'];

export function CostCenterSummary({
  costCenters, allGroups, searchUsageGroups, groupMetrics, searchJobs, loading, timeRange, onTimeRangeChange,
}: CostCenterSummaryProps) {
  const [dataSortDescriptor, setDataSortDescriptor] = useState<SortDescriptor>({
    column: 'totalBytes',
    direction: 'descending',
  });
  const [searchSortDescriptor, setSearchSortDescriptor] = useState<SortDescriptor>({
    column: 'searchSeconds',
    direction: 'descending',
  });
  const [billingSettings, setBillingSettings] = useState<BillingSettings>();

  useEffect(() => {
    loadSettings().then(setBillingSettings, () => setBillingSettings(undefined));
  }, []);

  const billedUsage = useMonthlyUsage(
    billingSettings ?? { dataSource: 'demo', cloudEnv: 'production', organizationIds: { production: '', staging: '' } },
    [BILLED_PERIOD],
  );

  /** Credits billed to each cost center via the Billing Setup tab's Workspace rules, for the last closed month. */
  const billedByCostCenter = useMemo(() => {
    if (!billingSettings || !billedUsage.records) return new Map<string, number>();
    const config = withCostCenters(billingSettings, costCenters);
    return sumBy(allocate(billedUsage.records, config).lines, (l) => l.costCenterId);
  }, [billingSettings, billedUsage.records, costCenters]);

  const metricsByGroup = useMemo(() => new Map(groupMetrics.map(m => [m.group, m])), [groupMetrics]);

  /** Each job's real CPU time (wall-clock duration if CPU isn't reported), attributed to every Search Usage Group its user belongs to. */
  const searchByGroup = useMemo(() => {
    const userToGroups = new Map<string, string[]>();
    for (const g of searchUsageGroups) {
      for (const u of Object.values(g.users || {})) {
        const list = userToGroups.get(u.id) ?? [];
        list.push(g.id);
        userToGroups.set(u.id, list);
      }
    }
    const map = new Map<string, { queryCount: number; searchSeconds: number }>();
    for (const job of searchJobs) {
      const seconds = jobCpuSeconds(job);
      if (seconds === undefined) continue;
      for (const gid of userToGroups.get(job.user) ?? []) {
        const entry = map.get(gid) ?? { queryCount: 0, searchSeconds: 0 };
        entry.queryCount += 1;
        entry.searchSeconds += seconds;
        map.set(gid, entry);
      }
    }
    return map;
  }, [searchJobs, searchUsageGroups]);

  const dataRows = useMemo((): DataThroughputRow[] => {
    const rows: DataThroughputRow[] = costCenters.map(cc => {
      const groupIds = cc.groupIds || [];
      const groupsInCc = allGroups.filter(g => groupIds.includes(g.id));

      let inBytes = 0, outBytes = 0, inEvents = 0, outEvents = 0;
      for (const g of groupsInCc) {
        const m = metricsByGroup.get(g.id);
        inBytes += m?.inBytes ?? 0;
        outBytes += m?.outBytes ?? 0;
        inEvents += m?.inEvents ?? 0;
        outEvents += m?.outEvents ?? 0;
      }

      const estCredits = bytesToCredits(inBytes);
      const billedCredits = billedByCostCenter.get(cc.id) ?? 0;
      return {
        id: cc.id,
        name: cc.name,
        description: cc.description,
        groupCount: groupsInCc.length,
        groups: groupsInCc.map(g => g.name || g.id),
        inBytes,
        outBytes,
        inEvents,
        outEvents,
        totalBytes: inBytes + outBytes,
        estCredits,
        billedCredits,
        billedAmount: billingSettings ? formatMoney(billedCredits * billingSettings.creditRate, billingSettings.currency) : '—',
      };
    });

    const assignedGroupIds = new Set(costCenters.flatMap(cc => cc.groupIds || []));
    const unassignedGroups = allGroups.filter(g => !assignedGroupIds.has(g.id));

    if (unassignedGroups.length > 0) {
      let inBytes = 0, outBytes = 0, inEvents = 0, outEvents = 0;
      for (const g of unassignedGroups) {
        const m = metricsByGroup.get(g.id);
        inBytes += m?.inBytes ?? 0;
        outBytes += m?.outBytes ?? 0;
        inEvents += m?.inEvents ?? 0;
        outEvents += m?.outEvents ?? 0;
      }
      const unallocatedBilledCredits = billedByCostCenter.get(UNALLOCATED) ?? 0;
      rows.push({
        id: '__unassigned__',
        name: 'Unassigned',
        description: 'Groups not assigned to any cost center',
        groupCount: unassignedGroups.length,
        groups: unassignedGroups.map(g => g.name || g.id),
        inBytes,
        outBytes,
        inEvents,
        outEvents,
        totalBytes: inBytes + outBytes,
        estCredits: bytesToCredits(inBytes),
        billedCredits: unallocatedBilledCredits,
        billedAmount: billingSettings ? formatMoney(unallocatedBilledCredits * billingSettings.creditRate, billingSettings.currency) : '—',
      });
    }

    if (dataSortDescriptor?.column) {
      const col = dataSortDescriptor.column as keyof DataThroughputRow;
      const dir = dataSortDescriptor.direction === 'ascending' ? 1 : -1;
      rows.sort((a, b) => {
        const aVal = a[col];
        const bVal = b[col];
        if (typeof aVal === 'number' && typeof bVal === 'number') return (aVal - bVal) * dir;
        return String(aVal || '').localeCompare(String(bVal || '')) * dir;
      });
    }

    return rows;
  }, [costCenters, allGroups, metricsByGroup, dataSortDescriptor, billedByCostCenter, billingSettings]);

  const searchRows = useMemo((): SearchUsageRow[] => {
    const rows: SearchUsageRow[] = costCenters.map(cc => {
      const searchGroupIds = cc.searchGroupIds || [];
      const groupsInCc = searchUsageGroups.filter(g => searchGroupIds.includes(g.id));
      let queryCount = 0, searchSeconds = 0;
      for (const g of groupsInCc) {
        const entry = searchByGroup.get(g.id);
        queryCount += entry?.queryCount ?? 0;
        searchSeconds += entry?.searchSeconds ?? 0;
      }
      return {
        id: cc.id,
        name: cc.name,
        description: cc.description,
        searchGroupCount: groupsInCc.length,
        searchGroups: groupsInCc.map(g => g.id),
        queryCount,
        searchSeconds,
        estCredits: cpuSecondsToCredits(searchSeconds),
      };
    });

    const assignedSearchGroupIds = new Set(costCenters.flatMap(cc => cc.searchGroupIds || []));
    const unassignedSearchGroups = searchUsageGroups.filter(g => !assignedSearchGroupIds.has(g.id));
    if (unassignedSearchGroups.length > 0) {
      let queryCount = 0, searchSeconds = 0;
      for (const g of unassignedSearchGroups) {
        const entry = searchByGroup.get(g.id);
        queryCount += entry?.queryCount ?? 0;
        searchSeconds += entry?.searchSeconds ?? 0;
      }
      rows.push({
        id: '__unassigned__',
        name: 'Unassigned',
        description: 'Search Usage Groups not assigned to any cost center',
        searchGroupCount: unassignedSearchGroups.length,
        searchGroups: unassignedSearchGroups.map(g => g.id),
        queryCount,
        searchSeconds,
        estCredits: cpuSecondsToCredits(searchSeconds),
      });
    }

    if (searchSortDescriptor?.column) {
      const col = searchSortDescriptor.column as keyof SearchUsageRow;
      const dir = searchSortDescriptor.direction === 'ascending' ? 1 : -1;
      rows.sort((a, b) => {
        const aVal = a[col];
        const bVal = b[col];
        if (typeof aVal === 'number' && typeof bVal === 'number') return (aVal - bVal) * dir;
        return String(aVal || '').localeCompare(String(bVal || '')) * dir;
      });
    }

    return rows;
  }, [costCenters, searchUsageGroups, searchByGroup, searchSortDescriptor]);

  const totals = useMemo(() => {
    const base = dataRows.reduce(
      (acc, cc) => ({
        inBytes: acc.inBytes + cc.inBytes,
        outBytes: acc.outBytes + cc.outBytes,
        inEvents: acc.inEvents + cc.inEvents,
        outEvents: acc.outEvents + cc.outEvents,
        groupCount: acc.groupCount + cc.groupCount,
        dataEstCredits: acc.dataEstCredits + cc.estCredits,
        billedCredits: acc.billedCredits + cc.billedCredits,
      }),
      { inBytes: 0, outBytes: 0, inEvents: 0, outEvents: 0, groupCount: 0, dataEstCredits: 0, billedCredits: 0 }
    );
    const searchEstCredits = searchRows.reduce((sum, r) => sum + r.estCredits, 0);
    return { ...base, searchEstCredits, totalEstCredits: base.dataEstCredits + searchEstCredits };
  }, [dataRows, searchRows]);

  const searchUsageById = useMemo(
    () => Object.fromEntries(searchRows.map(r => [r.id, { queryCount: r.queryCount, searchSeconds: r.searchSeconds }])),
    [searchRows],
  );

  const dataExportColumns = [
    { key: 'name', label: 'Cost Center' },
    { key: 'inBytes', label: 'Data In', format: (v: unknown) => formatBytes(v as number) },
    { key: 'outBytes', label: 'Data Out', format: (v: unknown) => formatBytes(v as number) },
    { key: 'totalBytes', label: 'Total Data', format: (v: unknown) => formatBytes(v as number) },
    { key: 'inEvents', label: 'Events In', format: (v: unknown) => formatNumber(v as number) },
    { key: 'outEvents', label: 'Events Out', format: (v: unknown) => formatNumber(v as number) },
    { key: 'estCredits', label: 'Est. Credits', format: (v: unknown) => formatCredits(v as number) },
    { key: 'billedCredits', label: 'Billed Credits', format: (v: unknown) => formatCredits(v as number) },
    { key: 'billedAmount', label: 'Billed Amount' },
  ];

  const searchExportColumns = [
    { key: 'name', label: 'Cost Center' },
    { key: 'searchGroupCount', label: 'Search Groups' },
    { key: 'queryCount', label: 'Queries', format: (v: unknown) => formatNumber(v as number) },
    { key: 'searchSeconds', label: 'CPU Time (s)', format: (v: unknown) => formatNumber(v as number) },
    { key: 'estCredits', label: 'Est. Credits', format: (v: unknown) => formatCredits(v as number) },
  ];

  const handleExportDataCSV = () => exportCSV({ filename: 'data-throughput-summary', title: 'Data Throughput Summary', columns: dataExportColumns, rows: dataRows });
  const handleExportDataPDF = () => exportPDF({ filename: 'data-throughput-summary', title: 'Data Throughput Summary', subtitle: `Time range: ${timeRange} — ${dataRows.length} cost centers`, columns: dataExportColumns, rows: dataRows });
  const handleExportSearchCSV = () => exportCSV({ filename: 'search-usage-summary', title: 'Search Usage Summary', columns: searchExportColumns, rows: searchRows });
  const handleExportSearchPDF = () => exportPDF({ filename: 'search-usage-summary', title: 'Search Usage Summary', subtitle: `${searchRows.length} cost centers`, columns: searchExportColumns, rows: searchRows });

  if (!loading && dataRows.length === 0) {
    return (
      <EmptyState
        title="No cost centers"
        description="Create cost centers and assign groups to see aggregated usage."
      />
    );
  }

  return (
    <div className="cost-center-summary">
      <div className="kpi-row">
        <Card className="kpi-card">
          <Card.Content>
            <div className="kpi-label">Total Data In</div>
            <div className="kpi-value">{formatBytes(totals.inBytes)}</div>
          </Card.Content>
        </Card>
        <Card className="kpi-card">
          <Card.Content>
            <div className="kpi-label">Total Data Out</div>
            <div className="kpi-value">{formatBytes(totals.outBytes)}</div>
          </Card.Content>
        </Card>
        <Card className="kpi-card">
          <Card.Content>
            <div className="kpi-label">Events In</div>
            <div className="kpi-value">{formatNumber(totals.inEvents)}</div>
          </Card.Content>
        </Card>
        <Card className="kpi-card">
          <Card.Content>
            <div className="kpi-label">Events Out</div>
            <div className="kpi-value">{formatNumber(totals.outEvents)}</div>
          </Card.Content>
        </Card>
        <Card className="kpi-card">
          <Card.Content>
            <div className="kpi-label">Total Groups</div>
            <div className="kpi-value">{totals.groupCount}</div>
          </Card.Content>
        </Card>
        <Card className="kpi-card">
          <Card.Content>
            <div className="kpi-label">Total Est. Credits</div>
            <div className="kpi-value">{formatCredits(totals.totalEstCredits)}</div>
            <Text variant="body-sm-normal" color="tertiary">
              {formatCredits(totals.dataEstCredits)} data + {formatCredits(totals.searchEstCredits)} search
            </Text>
          </Card.Content>
        </Card>
      </div>

      <Card>
        <Card.Header>
          <Card.Title>Data throughput by cost center</Card.Title>
          <Card.Action>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <TimeRangeSelector value={timeRange} onChange={onTimeRangeChange} />
              <ExportButtons onCSV={handleExportDataCSV} onPDF={handleExportDataPDF} />
            </div>
          </Card.Action>
        </Card.Header>
        <Card.Content>
          <Text variant="body-sm-normal" color="tertiary">
            Data In/Out/Events are real metrics from Cribl. Est. Credits is a rough estimate (1 GB ≈ 1 credit); Billed
            Credits/Amount, when present, come from the Billing Setup tab's real Cribl.Cloud credit-consumption data.
          </Text>
          <Table
            columns={dataColumns as any}
            visibleColumns={dataVisibleColumns as any}
            items={dataRows as any}
            isLoading={loading}
            sortDescriptor={dataSortDescriptor}
            onSortChange={setDataSortDescriptor}
            appearance="zebra"
            density="compact"
          />
        </Card.Content>
      </Card>

      <Card>
        <Card.Header>
          <Card.Title>Search usage by cost center</Card.Title>
          <Card.Action>
            <ExportButtons onCSV={handleExportSearchCSV} onPDF={handleExportSearchPDF} />
          </Card.Action>
        </Card.Header>
        <Card.Content>
          <Text variant="body-sm-normal" color="tertiary">
            Queries and CPU Time come from real search job history (CPU time as reported by Cribl Search; wall-clock
            duration only if CPU time isn't reported). Est. Credits is a rough estimate (1 CPU-hour ≈ 1 credit) — not an
            official billing figure.
          </Text>
          {searchRows.length === 0 ? (
            <EmptyState title="No search usage" description="Assign Search Usage Groups to cost centers on the Cost Centers tab to see search activity here." />
          ) : (
            <Table
              columns={searchColumns as any}
              visibleColumns={searchVisibleColumns as any}
              items={searchRows as any}
              sortDescriptor={searchSortDescriptor}
              onSortChange={setSearchSortDescriptor}
              appearance="zebra"
              density="compact"
            />
          )}
        </Card.Content>
      </Card>

      <CostCenterCharts
        costCenters={costCenters}
        allGroups={allGroups}
        groupMetrics={groupMetrics}
        searchUsage={searchUsageById}
      />
    </div>
  );
}
