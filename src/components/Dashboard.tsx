import { useState, useMemo } from 'react';
import { Alert, Button, Checkbox, TabNav, Text } from '@capra/core';
import type { TabId } from '../types';
import {
  useWorkerGroups, useEdgeFleets, useSearchUsageGroups, useAllGroups, useCostCenters, useTeams, useUsers,
  useSources, useSourceMetrics, useGroupMetrics, useSearchJobs, useDatasets, useDatasetUsage,
} from '../hooks';
import { UsageTable } from './UsageTable';
import { SearchUsageView } from './SearchUsageView';
import { CostCenterSummary } from './CostCenterSummary';
import { CostCenterManager } from './CostCenterManager';
import { SourcesView } from './SourcesView';
import { BillingSetup } from './BillingSetup';
import { GoatIllustration } from './GoatIllustration';
import { getTimeRangeMs, type TimeRangeKey } from './TimeRangeSelector';
import { useIssues } from '../lib/diagnostics';
import { MetricsDiagnostics } from './MetricsDiagnostics';
import { ChangeLog } from './ChangeLog';

const tabItems = [
  { key: 'summary', name: 'Summary' },
  { key: 'worker-groups', name: 'Worker Groups' },
  { key: 'sources', name: 'Sources' },
  { key: 'edge-fleets', name: 'Edge Fleets' },
  { key: 'search-usage', name: 'Search Usage' },
  { key: 'cost-centers', name: 'Cost Centers' },
  { key: 'setup', name: 'Setup' },
];

interface DashboardProps {
  demoMode: boolean;
  onDemoModeChange: (on: boolean) => void;
}

export function Dashboard({ demoMode, onDemoModeChange }: DashboardProps) {
  const [activeTab, setActiveTab] = useState<TabId>('summary');
  const [sourcesTimeRange, setSourcesTimeRange] = useState<TimeRangeKey>('1d');
  const [summaryTimeRange, setSummaryTimeRange] = useState<TimeRangeKey>('7d');
  const [workerGroupsTimeRange, setWorkerGroupsTimeRange] = useState<TimeRangeKey>('7d');
  const [edgeFleetsTimeRange, setEdgeFleetsTimeRange] = useState<TimeRangeKey>('7d');
  const [searchUsageTimeRange, setSearchUsageTimeRange] = useState<TimeRangeKey>('7d');

  // Each tab's data is fetched the first time that tab is opened (and kept afterwards), not all at once on load.
  const [visited, setVisited] = useState<ReadonlySet<TabId>>(() => new Set<TabId>(['summary']));
  const needs = (...tabs: TabId[]) => tabs.some(t => visited.has(t));
  const openTab = (tab: TabId) => {
    setActiveTab(tab);
    setVisited(prev => (prev.has(tab) ? prev : new Set(prev).add(tab)));
  };

  const workerGroups = useWorkerGroups(needs('worker-groups', 'setup'));
  const edgeFleets = useEdgeFleets(needs('edge-fleets', 'setup'));
  const searchUsageGroups = useSearchUsageGroups(needs('summary', 'search-usage', 'cost-centers'));
  const allGroups = useAllGroups(needs('summary', 'sources', 'cost-centers'));
  const costCenters = useCostCenters();
  const teams = useTeams(needs('cost-centers'));
  const users = useUsers(needs('cost-centers'));
  const sources = useSources(allGroups.data || [], needs('sources', 'cost-centers'));
  const datasets = useDatasets(needs('search-usage'));

  const { startTime: sourcesStart, endTime: sourcesEnd } = useMemo(() => getTimeRangeMs(sourcesTimeRange), [sourcesTimeRange]);
  const sourceMetrics = useSourceMetrics(allGroups.data || [], sourcesStart, sourcesEnd, needs('sources'));

  const { startTime: summaryStart, endTime: summaryEnd } = useMemo(() => getTimeRangeMs(summaryTimeRange), [summaryTimeRange]);
  const summaryGroupMetrics = useGroupMetrics(allGroups.data || [], summaryStart, summaryEnd, needs('summary'));

  const { startTime: wgStart, endTime: wgEnd } = useMemo(() => getTimeRangeMs(workerGroupsTimeRange), [workerGroupsTimeRange]);
  const workerGroupMetrics = useGroupMetrics(workerGroups.data || [], wgStart, wgEnd, needs('worker-groups'));

  const { startTime: efStart, endTime: efEnd } = useMemo(() => getTimeRangeMs(edgeFleetsTimeRange), [edgeFleetsTimeRange]);
  const edgeFleetMetrics = useGroupMetrics(edgeFleets.data || [], efStart, efEnd, needs('edge-fleets'));

  const { startTime: searchStart, endTime: searchEnd } = useMemo(() => getTimeRangeMs(searchUsageTimeRange), [searchUsageTimeRange]);
  const searchJobs = useSearchJobs(searchStart, searchEnd, needs('search-usage'));
  const summaryJobs = useSearchJobs(summaryStart, summaryEnd, needs('summary'), 'summary');
  const datasetUsage = useDatasetUsage(datasets.data || [], searchStart, searchEnd, needs('search-usage'));

  const issues = useIssues(activeTab);

  const hasError = workerGroups.error || edgeFleets.error || searchUsageGroups.error || sources.error || sourceMetrics.error;

  return (
    <div className="dashboard">
      <div className="hero-section">
        <div className="hero-text">
          <h1 className="hero-title">Chargeback Hub</h1>
          <Text variant="body-md-normal" color="secondary">
            Track and allocate data throughput and search credits across your Cribl deployment.
            Assign groups to cost centers for streamlined chargeback reporting.
          </Text>
        </div>
        <div className="hero-illustration">
          <GoatIllustration />
        </div>
      </div>

      <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
        <Checkbox checked={demoMode} onChange={() => onDemoModeChange(!demoMode)} />
        <Text variant="body-sm-normal" color="secondary">Use demo data (for concept demos)</Text>
      </label>

      {demoMode && (
        <Alert appearance="info" title="Demo data">
          Everything on these tabs except Setup is sample data, not your real usage. Cost center changes made in demo mode are not saved.
        </Alert>
      )}

      <TabNav
        aria-label="Dashboard sections"
        activeKey={activeTab}
        onTabPress={(key) => openTab(key as TabId)}
        items={tabItems}
      />

      {!demoMode && issues.length > 0 && (
        <Alert appearance="warning" title="Usage data notices">
          {issues.map((message) => <div key={message}>{message}</div>)}
          <Button variant="tertiary" onClick={() => openTab('setup')}>Open Setup for troubleshooting and saved history</Button>
        </Alert>
      )}

      {hasError && (
        <Alert appearance="warning" title="Some data could not be loaded">
          {workerGroups.error && <div>Worker Groups: {workerGroups.error.message}</div>}
          {edgeFleets.error && <div>Edge Fleets: {edgeFleets.error.message}</div>}
          {searchUsageGroups.error && <div>Search Usage: {searchUsageGroups.error.message}</div>}
          {sources.error && <div>Sources: {sources.error.message}</div>}
          {sourceMetrics.error && <div>Source Metrics: {sourceMetrics.error.message}</div>}
        </Alert>
      )}

      <div className="tab-content">
        {activeTab === 'summary' && (
          <CostCenterSummary
            costCenters={costCenters.data || []}
            allGroups={allGroups.data || []}
            searchUsageGroups={searchUsageGroups.data || []}
            groupMetrics={summaryGroupMetrics.data || []}
            searchJobs={summaryJobs.data || []}
            loading={allGroups.loading || costCenters.loading || summaryGroupMetrics.loading || summaryJobs.loading}
            timeRange={summaryTimeRange}
            onTimeRangeChange={setSummaryTimeRange}
          />
        )}

        {activeTab === 'worker-groups' && (
          <UsageTable
            groups={workerGroups.data || []}
            costCenters={costCenters.data || []}
            groupMetrics={workerGroupMetrics.data || []}
            loading={workerGroups.loading || workerGroupMetrics.loading}
            title="Worker Groups"
            emptyMessage="No worker groups found. Create worker groups in the Cribl Stream console."
            timeRange={workerGroupsTimeRange}
            onTimeRangeChange={setWorkerGroupsTimeRange}
          />
        )}

        {activeTab === 'sources' && (
          <SourcesView
            sources={sources.data || []}
            sourceMetrics={sourceMetrics.data || []}
            costCenters={costCenters.data || []}
            allGroups={allGroups.data || []}
            loading={sources.loading || sourceMetrics.loading}
            timeRange={sourcesTimeRange}
            onTimeRangeChange={setSourcesTimeRange}
          />
        )}

        {activeTab === 'edge-fleets' && (
          <UsageTable
            groups={edgeFleets.data || []}
            costCenters={costCenters.data || []}
            groupMetrics={edgeFleetMetrics.data || []}
            loading={edgeFleets.loading || edgeFleetMetrics.loading}
            title="Edge Fleets"
            emptyMessage="No edge fleets found. Create edge fleets in the Cribl Edge console."
            workerLabel="Nodes"
            timeRange={edgeFleetsTimeRange}
            onTimeRangeChange={setEdgeFleetsTimeRange}
          />
        )}

        {activeTab === 'search-usage' && (
          <SearchUsageView
            usageGroups={searchUsageGroups.data || []}
            costCenters={costCenters.data || []}
            searchJobs={searchJobs.data || []}
            datasets={datasets.data || []}
            datasetUsage={datasetUsage.data || []}
            loading={searchUsageGroups.loading}
            jobsLoading={searchJobs.loading}
            datasetsLoading={datasets.loading || datasetUsage.loading}
            timeRange={searchUsageTimeRange}
            onTimeRangeChange={setSearchUsageTimeRange}
          />
        )}

        {activeTab === 'cost-centers' && (
          <CostCenterManager
            costCenters={costCenters.data || []}
            allGroups={allGroups.data || []}
            sources={sources.data || []}
            searchUsageGroups={searchUsageGroups.data || []}
            teams={teams.data || []}
            users={users.data || []}
            loading={costCenters.loading || allGroups.loading}
            onSave={costCenters.save}
            onDelete={costCenters.remove}
          />
        )}

        {activeTab === 'setup' && (
          <>
            <BillingSetup costCenters={costCenters.data || []} loading={costCenters.loading} />
            {!demoMode && <ChangeLog />}
            {!demoMode && (
              <MetricsDiagnostics
                workerGroups={workerGroups.data || []}
                edgeFleets={edgeFleets.data || []}
                startTime={summaryStart}
                endTime={summaryEnd}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
