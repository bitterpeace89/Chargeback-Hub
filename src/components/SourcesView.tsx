import { useState, useMemo } from 'react';
import { Card, Table, Text, TextField, Tag, Spinner, EmptyState, defineColumns } from '@capra/core';
import type { SortDescriptor } from 'react-aria-components';
import type { Source, CostCenter, ConfigGroup } from '../types';
import type { SourceMetrics } from '../api';
import { sourceNameOf } from '../lib/metricsRows';
import { formatBytes, formatNumber } from '../utils';
import { exportCSV, exportPDF } from '../export';
import { TimeRangeSelector, type TimeRangeKey } from './TimeRangeSelector';
import { ExportButtons } from './ExportButtons';

interface SourcesViewProps {
  sources: Source[];
  sourceMetrics: SourceMetrics[];
  costCenters: CostCenter[];
  allGroups: ConfigGroup[];
  loading?: boolean;
  timeRange: TimeRangeKey;
  onTimeRangeChange: (range: TimeRangeKey) => void;
}

interface SourceRow {
  [key: string]: unknown;
  id: string;
  name: string;
  type: string;
  groupId: string;
  groupName: string;
  inBytes: number;
  outBytes: number;
  inEvents: number;
  outEvents: number;
  costCenterName?: string;
  disabled?: boolean;
}

const columns = defineColumns<SourceRow>([
  {
    id: 'name',
    label: 'Source',
    allowsSorting: true,
    render: (value, item) => (
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <Text variant="body-md-normal">{value as string}</Text>
        {item.disabled && <Tag color="default">Disabled</Tag>}
      </div>
    ),
  },
  {
    id: 'type',
    label: 'Type',
    allowsSorting: true,
    render: (value) => <Tag color="default">{value as string}</Tag>,
  },
  {
    id: 'groupName',
    label: 'Worker Group',
    allowsSorting: true,
    render: (value) => <Text variant="body-sm-normal">{value as string}</Text>,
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
    id: 'costCenterName',
    label: 'Cost Center',
    allowsSorting: true,
    render: (value) =>
      value ? <Tag color="default">{value as string}</Tag> : <Text color="tertiary">Unassigned</Text>,
  },
]);

const visibleColumns = ['name', 'type', 'groupName', 'inBytes', 'outBytes', 'inEvents', 'outEvents', 'costCenterName'];

export function SourcesView({
  sources,
  sourceMetrics,
  costCenters,
  loading,
  timeRange,
  onTimeRangeChange,
}: SourcesViewProps) {
  const [search, setSearch] = useState('');
  const [sortDescriptor, setSortDescriptor] = useState<SortDescriptor>({
    column: 'inBytes',
    direction: 'descending',
  });

  const metricsMap = useMemo(() => {
    const map = new Map<string, SourceMetrics>();
    for (const m of sourceMetrics) {
      const key = `${m.group}:${sourceNameOf(m.input)}`;
      const existing = map.get(key);
      if (existing) {
        existing.inBytes += m.inBytes;
        existing.outBytes += m.outBytes;
        existing.inEvents += m.inEvents;
        existing.outEvents += m.outEvents;
      } else {
        map.set(key, { ...m });
      }
    }
    return map;
  }, [sourceMetrics]);

  const getCostCenterForSource = (sourceId: string): CostCenter | undefined => {
    return costCenters.find(cc => (cc.sourceIds || []).includes(sourceId));
  };

  const items = useMemo((): SourceRow[] => {
    const rows: SourceRow[] = sources.map(source => {
      const sourceName = source.id.split(':').pop() || source.id;
      const metrics = metricsMap.get(`${source.groupId}:${sourceNameOf(source.id.slice(source.groupId.length + 1))}`) || metricsMap.get(`${source.groupId}:${sourceName}`);
      const costCenter = getCostCenterForSource(source.id);
      return {
        id: source.id,
        name: sourceName,
        type: source.type,
        groupId: source.groupId,
        groupName: source.groupName,
        inBytes: metrics?.inBytes || 0,
        outBytes: metrics?.outBytes || 0,
        inEvents: metrics?.inEvents || 0,
        outEvents: metrics?.outEvents || 0,
        costCenterName: costCenter?.name,
        disabled: source.disabled,
      };
    });

    if (sortDescriptor?.column) {
      const col = sortDescriptor.column as keyof SourceRow;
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
        r.type.toLowerCase().includes(q) ||
        r.groupName.toLowerCase().includes(q) ||
        (r.costCenterName || '').toLowerCase().includes(q)
      );
    }

    return rows;
  }, [sources, metricsMap, sortDescriptor, search, costCenters]);

  const totals = useMemo(() => {
    return items.reduce(
      (acc, s) => ({
        inBytes: acc.inBytes + s.inBytes,
        outBytes: acc.outBytes + s.outBytes,
        inEvents: acc.inEvents + s.inEvents,
        outEvents: acc.outEvents + s.outEvents,
      }),
      { inBytes: 0, outBytes: 0, inEvents: 0, outEvents: 0 }
    );
  }, [items]);

  const exportColumns = [
    { key: 'name', label: 'Source' },
    { key: 'type', label: 'Type' },
    { key: 'groupName', label: 'Worker Group' },
    { key: 'inBytes', label: 'Data In', format: (v: unknown) => formatBytes(v as number) },
    { key: 'outBytes', label: 'Data Out', format: (v: unknown) => formatBytes(v as number) },
    { key: 'inEvents', label: 'Events In', format: (v: unknown) => formatNumber(v as number) },
    { key: 'outEvents', label: 'Events Out', format: (v: unknown) => formatNumber(v as number) },
    { key: 'costCenterName', label: 'Cost Center' },
    { key: 'disabled', label: 'Disabled', format: (v: unknown) => (v ? 'Yes' : 'No') },
  ];

  const handleExportCSV = () => exportCSV({ filename: 'sources', title: 'Stream Sources', columns: exportColumns, rows: items });
  const handleExportPDF = () => exportPDF({ filename: 'sources', title: 'Stream Sources', subtitle: `Time range: ${timeRange} — ${items.length} sources`, columns: exportColumns, rows: items });

  if (loading) {
    return (
      <div className="cc-loading">
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <div className="sources-view">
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
            <div className="kpi-label">Total Events In</div>
            <div className="kpi-value">{formatNumber(totals.inEvents)}</div>
          </Card.Content>
        </Card>
        <Card className="kpi-card">
          <Card.Content>
            <div className="kpi-label">Total Events Out</div>
            <div className="kpi-value">{formatNumber(totals.outEvents)}</div>
          </Card.Content>
        </Card>
      </div>

      <Card>
        <Card.Header>
          <Card.Title>Stream Sources ({sources.length})</Card.Title>
          <Card.Action>
            <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
              <TextField
                aria-label="Search sources"
                placeholder="Filter by name, type, or group..."
                value={search}
                onChange={setSearch}
              />
              <TimeRangeSelector value={timeRange} onChange={onTimeRangeChange} />
              <ExportButtons onCSV={handleExportCSV} onPDF={handleExportPDF} />
            </div>
          </Card.Action>
        </Card.Header>
        <Card.Content>
          {sources.length === 0 ? (
            <EmptyState
              title="No sources found"
              description="No Stream sources were found in your worker groups. Sources are the data inputs configured in Cribl Stream."
            />
          ) : (
            <Table
              columns={columns as any}
              visibleColumns={visibleColumns as any}
              items={items as any}
              sortDescriptor={sortDescriptor}
              onSortChange={setSortDescriptor}
              appearance="zebra"
              density="compact"
            />
          )}
        </Card.Content>
      </Card>
    </div>
  );
}
