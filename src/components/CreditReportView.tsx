import { useEffect, useMemo, useState } from 'react';
import { Alert, Card, EmptyState, SelectField, Spinner, Table, Text, defineColumns } from '@capra/core';
import { loadSettings, withCostCenters, type BillingSettings } from '../lib/chargeback/config';
import { workspaceLabel } from '../lib/chargeback/csv';
import { allocate, sumBy, validateRules } from '../lib/chargeback/engine';
import { ORG_LEVEL, UNALLOCATED } from '../lib/chargeback/types';
import { useMonthlyUsage } from '../lib/chargeback/useMonthlyUsage';
import { exportCSV, exportPDF } from '../export';
import { ExportButtons } from './ExportButtons';
import { formatMoney, formatPercent } from '../lib/format';
import { formatCredits } from '../utils';
import { formatMonth, recentMonths } from '../lib/usage';
import type { CostCenter } from '../types';

const MONTHS = recentMonths(12);

interface ByCostCenterRow {
  [key: string]: unknown;
  id: string;
  name: string;
  code: string;
  credits: number;
  amount: string;
  share: string;
}

const byCostCenterColumns = defineColumns<ByCostCenterRow>([
  { id: 'name', label: 'Cost center', allowsSorting: true },
  { id: 'code', label: 'Code', allowsSorting: true },
  { id: 'credits', label: 'Credits', allowsSorting: true, render: (v) => <Text variant="code">{formatCredits(v as number)}</Text> },
  { id: 'amount', label: 'Amount', allowsSorting: true, render: (v) => <Text variant="code">{v}</Text> },
  { id: 'share', label: 'Share', allowsSorting: true, render: (v) => <Text variant="code">{v}</Text> },
]);
const byCostCenterVisible = ['name', 'code', 'credits', 'amount', 'share'];

interface ByWorkspaceRow {
  [key: string]: unknown;
  id: string;
  workspace: string;
  chargedTo: string;
  credits: number;
  amount: string;
}

const byWorkspaceColumns = defineColumns<ByWorkspaceRow>([
  { id: 'workspace', label: 'Workspace', allowsSorting: true },
  { id: 'chargedTo', label: 'Charged to', allowsSorting: true },
  { id: 'credits', label: 'Credits', allowsSorting: true, render: (v) => <Text variant="code">{formatCredits(v as number)}</Text> },
  { id: 'amount', label: 'Amount', allowsSorting: true, render: (v) => <Text variant="code">{v}</Text> },
]);
const byWorkspaceVisible = ['workspace', 'chargedTo', 'credits', 'amount'];

interface CreditReportViewProps {
  costCenters: CostCenter[];
  loading?: boolean;
}

export function CreditReportView({ costCenters, loading: costCentersLoading }: CreditReportViewProps) {
  const [settings, setSettings] = useState<BillingSettings>();
  const [loadError, setLoadError] = useState<string>();
  const [period, setPeriod] = useState(MONTHS[1]);

  useEffect(() => {
    loadSettings().then(setSettings, (e: unknown) => setLoadError(e instanceof Error ? e.message : String(e)));
  }, []);

  const config = useMemo(() => (settings ? withCostCenters(settings, costCenters) : undefined), [settings, costCenters]);
  const usage = useMonthlyUsage(settings ?? { dataSource: 'demo', cloudEnv: 'production', organizationIds: { production: '', staging: '' } }, [period]);

  const result = useMemo(() => (config && usage.records ? allocate(usage.records, config) : undefined), [usage.records, config]);
  const ccByName = useMemo(() => new Map(costCenters.map((c) => [c.id, c])), [costCenters]);

  const byCostCenter: ByCostCenterRow[] = useMemo(() => {
    if (!result) return [];
    const money = (credits: number) => (config ? formatMoney(credits * config.creditRate, config.currency) : '');
    return [...sumBy(result.lines, (l) => l.costCenterId)]
      .sort((a, b) => b[1] - a[1])
      .map(([ccId, credits]) => {
        const cc = ccId === UNALLOCATED ? undefined : ccByName.get(ccId);
        return {
          id: ccId,
          name: cc?.name ?? 'Unallocated',
          code: cc?.code ?? '',
          credits,
          amount: money(credits),
          share: result.totalCredits ? formatPercent(credits / result.totalCredits) : '—',
        };
      });
  }, [result, ccByName, config]);

  const byWorkspace: ByWorkspaceRow[] = useMemo(() => {
    if (!usage.records || !config) return [];
    const totals = new Map<string, number>();
    for (const r of usage.records) totals.set(r.workspace, (totals.get(r.workspace) ?? 0) + r.credits);
    const usableRules = validateRules(config).usable;
    const ruleFor = (workspace: string) =>
      usableRules.find((r) => r.dimension === 'workspace' && r.match === workspace) ??
      usableRules.find((r) => r.dimension === 'workspace' && r.match === '*');
    const money = (credits: number) => formatMoney(credits * config.creditRate, config.currency);
    return [...totals].sort((a, b) => b[1] - a[1]).map(([ws, credits]) => {
      const rule = ruleFor(ws);
      const chargedTo = rule
        ? rule.splits.map((s) => `${ccByName.get(s.costCenterId)?.name ?? '?'} ${s.percent}%`).join(', ') + (rule.match === '*' ? ' (catch-all)' : '')
        : config.unallocatedPolicy.mode === 'costCenter' && ccByName.has(config.unallocatedPolicy.costCenterId)
          ? `${ccByName.get(config.unallocatedPolicy.costCenterId)?.name} (unallocated policy)`
          : config.unallocatedPolicy.mode === 'proportional'
            ? 'Spread proportionally (unallocated policy)'
            : 'Not assigned';
      return { id: ws, workspace: workspaceLabel(ws), chargedTo, credits, amount: money(credits) };
    });
  }, [usage.records, config, ccByName]);

  const onlyOrgLevel = byWorkspace.length > 0 && byWorkspace.every((r) => r.workspace === workspaceLabel(ORG_LEVEL));

  const handleExportCSV = () => {
    if (!result) return;
    exportCSV({
      filename: `chargeback-${period}`,
      title: 'Credit chargeback report',
      columns: [
        { key: 'name', label: 'Cost center' },
        { key: 'code', label: 'Code' },
        { key: 'credits', label: 'Credits' },
        { key: 'amount', label: 'Amount' },
        { key: 'share', label: 'Share' },
      ],
      rows: byCostCenter,
    });
  };
  const handleExportPDF = () => {
    if (!result) return;
    exportPDF({
      filename: `chargeback-${period}`,
      title: 'Credit chargeback report',
      subtitle: formatMonth(period),
      columns: [
        { key: 'name', label: 'Cost center' },
        { key: 'code', label: 'Code' },
        { key: 'credits', label: 'Credits' },
        { key: 'amount', label: 'Amount' },
        { key: 'share', label: 'Share' },
      ],
      rows: byCostCenter,
    });
  };

  if (loadError) {
    return <Alert appearance="danger" title="Could not load billing settings">{loadError}</Alert>;
  }
  if (!config || costCentersLoading) {
    return (
      <div className="cc-loading">
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <div className="credit-report">
      <div className="cc-card-actions" style={{ justifyContent: 'space-between', marginBottom: '16px' }}>
        <SelectField
          label="Billing period"
          items={MONTHS.map((m, i) => ({ id: m, label: `${formatMonth(m)}${i === 0 ? ' (in progress)' : ''}` }))}
          value={period}
          onChange={(key) => key && setPeriod(String(key))}
        />
        <ExportButtons onCSV={handleExportCSV} onPDF={handleExportPDF} />
      </div>

      {usage.error && <Alert appearance="danger" title="Usage error">{usage.error}</Alert>}
      {usage.loading && <Text color="tertiary">Loading usage...</Text>}

      {costCenters.length === 0 && (
        <Alert appearance="info" title="No cost centers yet">
          Add cost centers and assign Workspaces on the Billing Setup tab to start allocating usage.
        </Alert>
      )}

      {config.dataSource === 'billingApi' && !usage.loading && !usage.error && usage.records?.length === 0 && (
        <Alert appearance="info" title="No credit consumption reported">
          The billing API reported no credit consumption for {formatMonth(period)}. Organizations without a contract
          (for example, free tier) show zero here. Switch to demo data on the Billing Setup tab to try out the report.
        </Alert>
      )}

      {onlyOrgLevel && (
        <Alert appearance="warning" title="No Workspace attribution">
          The billing API didn't attribute any of this period's usage to a Workspace. This is expected for months before
          your contract started. It is reported as Organization-level. Assign it with a rule for "Organization-level" or
          the "*" catch-all on the Billing Setup tab.
        </Alert>
      )}

      {result?.warnings.map((w, i) => (
        <Alert key={i} appearance="warning" title="Rule warning">{w.message}</Alert>
      ))}

      {result && !usage.loading && (
        <>
          <div className="kpi-row">
            <Card className="kpi-card">
              <Card.Content>
                <div className="kpi-label">Total consumption</div>
                <div className="kpi-value">{formatCredits(result.totalCredits)} credits</div>
              </Card.Content>
            </Card>
            <Card className="kpi-card">
              <Card.Content>
                <div className="kpi-label">Allocated</div>
                <div className="kpi-value">{result.totalCredits ? formatPercent(result.allocatedCredits / result.totalCredits) : '—'}</div>
              </Card.Content>
            </Card>
            <Card className="kpi-card">
              <Card.Content>
                <div className="kpi-label">Unallocated</div>
                <div className="kpi-value">{formatCredits(result.unallocatedCredits)} credits</div>
              </Card.Content>
            </Card>
            <Card className="kpi-card">
              <Card.Content>
                <div className="kpi-label">Credit rate</div>
                <div className="kpi-value">{formatMoney(config.creditRate, config.currency)}</div>
              </Card.Content>
            </Card>
          </div>

          <Card style={{ marginTop: '16px' }}>
            <Card.Header>
              <Card.Title>By cost center</Card.Title>
            </Card.Header>
            <Card.Content>
              {byCostCenter.length === 0 ? (
                <EmptyState title="No usage for this period" />
              ) : (
                <Table
                  columns={byCostCenterColumns as any}
                  visibleColumns={byCostCenterVisible as any}
                  items={byCostCenter}
                  appearance="zebra"
                  density="compact"
                />
              )}
            </Card.Content>
          </Card>

          <Card style={{ marginTop: '16px' }}>
            <Card.Header>
              <Card.Title>By Workspace</Card.Title>
            </Card.Header>
            <Card.Content>
              <Table
                columns={byWorkspaceColumns as any}
                visibleColumns={byWorkspaceVisible as any}
                items={byWorkspace}
                appearance="zebra"
                density="compact"
              />
            </Card.Content>
          </Card>
        </>
      )}
    </div>
  );
}
