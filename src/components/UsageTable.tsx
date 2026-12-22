import { useMemo, useState } from 'react';
import { Text, Tag, Card, Table, EmptyState, TextField, defineColumns } from '@capra/core';
import type { SortDescriptor } from 'react-aria-components';
import type { ConfigGroup, CostCenter } from '../types';
import type { GroupMetrics } from '../api';
import { formatBytes, formatNumber, bytesToCredits, formatCredits } from '../utils';
import { exportCSV, exportPDF } from '../export';
import { ExportButtons } from './ExportButtons';
import { TimeRangeSelector, type TimeRangeKey } from './TimeRangeSelector';

interface UsageTableProps {
  groups: ConfigGroup[];
  costCenters: CostCenter[];
  groupMetrics: GroupMetrics[];
  loading?: boolean;
  title: string;
  emptyMessage: string;
  workerLabel?: string;
  hideWorkerColumn?: boolean;
  timeRange: TimeRangeKey;
  onTimeRangeChange: (range: TimeRangeKey) => void;
}

interface GroupRow {
  [key: string]: unknown;
  id: string;
  name: string;
  description?: string;
  workerCount?: number;
  inBytes: number;
  outBytes: number;
  inEvents: number;
  outEvents: number;
  estCredits: number;
  costCenterName?: string;
  isSubfleet?: boolean;
  parentId?: string;
}

const allColumns = defineColumns<GroupRow>([
  {
    id: 'name',
    label: 'Name',
    allowsSorting: true,
    render: (value, item) => (
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Text variant="body-md-semibold">{value as string}</Text>
          {item.isSubfleet && (
            <Tag color="default">Subfleet</Tag>
          )}
        </div>
        {item.description && (
          <Text variant="body-sm-normal" color="secondary">{item.description}</Text>
        )}
        {item.isSubfleet && item.parentId && (
          <Text variant="body-sm-normal" color="tertiary">Parent: {item.parentId}</Text>
        )}
      </div>
    ),
  },
  {
    id: 'costCenterName',
    label: 'Cost Center',
    allowsSorting: true,
    render: (value) =>
      value ? <Tag color="default">{value as string}</Tag> : <Text color="tertiary">&mdash;</Text>,
  },
  {
    id: 'workerCount',
    label: 'Workers',
    allowsSorting: true,
    render: (value) => <Text>{(value as number) ?? '—'}</Text>,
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
]);

export function UsageTable({
  groups, costCenters, groupMetrics, loading, title, emptyMessage,
  workerLabel = 'Workers', hideWorkerColumn = false, timeRange, onTimeRangeChange,
}: UsageTableProps) {
  const [sortDescriptor, setSortDescriptor] = useState<SortDescriptor>({
    column: 'inBytes',
    direction: 'descending',
  });
  const [search, setSearch] = useState('');

  const metricsByGroup = useMemo(() => new Map(groupMetrics.map(m => [m.group, m])), [groupMetrics]);

  const visibleColumns = useMemo(() => {
    const cols = ['name', 'costCenterName', ...(hideWorkerColumn ? [] : ['workerCount']), 'inBytes', 'outBytes', 'inEvents', 'outEvents', 'estCredits'];
    return cols;
  }, [hideWorkerColumn]);

  const tableColumns = useMemo(
    () => allColumns.map(col => (col.id === 'workerCount' ? { ...col, label: workerLabel } : col)),
    [workerLabel],
  );

  const items = useMemo((): GroupRow[] => {
    const rows: GroupRow[] = groups.map(g => {
      const cc = costCenters.find(c => (c.groupIds || []).includes(g.id));
      const metrics = metricsByGroup.get(g.id);
      const inBytes = metrics?.inBytes ?? 0;
      return {
        id: g.id,
        name: g.name || g.id,
        description: g.description,
        workerCount: g.nodeCount ?? g.workerCount,
        inBytes,
        outBytes: metrics?.outBytes ?? 0,
        inEvents: metrics?.inEvents ?? 0,
        outEvents: metrics?.outEvents ?? 0,
        estCredits: bytesToCredits(inBytes),
        costCenterName: cc?.name,
        isSubfleet: g.isSubfleet,
        parentId: g.parentId,
      };
    });

    if (sortDescriptor?.column) {
      const col = sortDescriptor.column as keyof GroupRow;
      const dir = sortDescriptor.direction === 'ascending' ? 1 : -1;
      rows.sort((a, b) => {
        const aVal = a[col];
        const bVal = b[col];
        if (typeof aVal === 'number' && typeof bVal === 'number') {
          return (aVal - bVal) * dir;
        }
        return String(aVal || '').localeCompare(String(bVal || '')) * dir;
      });
    }

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return rows.filter(r =>
        r.name.toLowerCase().includes(q) ||
        (r.description || '').toLowerCase().includes(q) ||
        (r.costCenterName || '').toLowerCase().includes(q)
      );
    }

    return rows;
  }, [groups, costCenters, metricsByGroup, sortDescriptor, search]);

  const exportColumns = [
    { key: 'name', label: 'Name' },
    { key: 'costCenterName', label: 'Cost Center' },
    ...(!hideWorkerColumn ? [{ key: 'workerCount', label: workerLabel }] : []),
    { key: 'inBytes', label: 'Data In', format: (v: unknown) => formatBytes(v as number) },
    { key: 'outBytes', label: 'Data Out', format: (v: unknown) => formatBytes(v as number) },
    { key: 'inEvents', label: 'Events In', format: (v: unknown) => formatNumber(v as number) },
    { key: 'outEvents', label: 'Events Out', format: (v: unknown) => formatNumber(v as number) },
    { key: 'estCredits', label: 'Est. Credits', format: (v: unknown) => formatCredits(v as number) },
  ];

  const handleExportCSV = () => exportCSV({ filename: title.toLowerCase().replace(/\s+/g, '-'), title, columns: exportColumns, rows: items });
  const handleExportPDF = () => exportPDF({ filename: title.toLowerCase().replace(/\s+/g, '-'), title, subtitle: `Time range: ${timeRange} — ${items.length} groups`, columns: exportColumns, rows: items });

  if (!loading && groups.length === 0) {
    return (
      <EmptyState title="No data" description={emptyMessage} />
    );
  }

  return (
    <div className="usage-table-container">
      <Card>
        <Card.Header>
          <Card.Title>{title}</Card.Title>
          <Card.Action>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <TextField
                aria-label="Search"
                placeholder="Filter by name or cost center..."
                value={search}
                onChange={setSearch}
              />
              <TimeRangeSelector value={timeRange} onChange={onTimeRangeChange} />
              <ExportButtons onCSV={handleExportCSV} onPDF={handleExportPDF} />
            </div>
          </Card.Action>
        </Card.Header>
        <Card.Content>
          <Text variant="body-sm-normal" color="tertiary">
            Data In/Out/Events are real metrics from Cribl. Est. Credits is a rough estimate (1 GB ≈ 1 credit) — not an official Cribl.Cloud billing figure.
          </Text>
          <Table
            columns={tableColumns as any}
            visibleColumns={visibleColumns as any}
            items={items as any}
            isLoading={loading}
            sortDescriptor={sortDescriptor}
            onSortChange={setSortDescriptor}
            appearance="zebra"
            density="compact"
          />
        </Card.Content>
      </Card>
    </div>
  );
}
