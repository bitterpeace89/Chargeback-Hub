import { useState, useEffect, useCallback } from 'react';
import type { ConfigGroup, CostCenter, DatasetUsageStats, SearchDataset, SearchJob, SearchUsageGroup, Source, Team, User } from './types';
import * as api from './api';
import type { GroupMetrics, SourceMetrics } from './api';

interface UseAsyncResult<T> {
  data: T | null;
  loading: boolean;
  error: Error | null;
  refetch: () => void;
}

interface Settled<T> {
  key: string;
  data: T | null;
  error: Error | null;
}

/**
 * Generic async-fetch hook. A result only counts as settled for the exact inputs (deps + refetch count)
 * that produced it, so `loading` is true again whenever inputs such as the time range change, while the
 * previous data stays available. When `enabled` is false the fetch is skipped.
 */
function useAsync<T>(asyncFn: () => Promise<T>, deps: unknown[] = [], enabled = true): UseAsyncResult<T> {
  const [settled, setSettled] = useState<Settled<T> | null>(null);
  const [trigger, setTrigger] = useState(0);
  const key = JSON.stringify([trigger, ...deps]);

  const refetch = useCallback(() => setTrigger(t => t + 1), []);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    asyncFn()
      .then(result => {
        if (!cancelled) setSettled({ key, data: result, error: null });
      })
      .catch(err => {
        if (!cancelled) setSettled(prev => ({ key, data: prev?.data ?? null, error: err }));
      });

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  if (!enabled) {
    return { data: null, loading: false, error: null, refetch };
  }
  const current = settled?.key === key;
  return { data: settled?.data ?? null, loading: !current, error: current ? settled.error : null, refetch };
}

export function useHistoryStatus() {
  return useAsync(() => api.fetchHistoryStatus(), []);
}

export function useWorkerGroups(): UseAsyncResult<ConfigGroup[]> {
  return useAsync(() => api.fetchWorkerGroups(), []);
}

export function useEdgeFleets(): UseAsyncResult<ConfigGroup[]> {
  return useAsync(() => api.fetchEdgeFleets(), []);
}

export function useSearchUsageGroups(): UseAsyncResult<SearchUsageGroup[]> {
  return useAsync(() => api.fetchSearchUsageGroups(), []);
}

export function useTeams(): UseAsyncResult<Team[]> {
  return useAsync(() => api.fetchTeams(), []);
}

export function useUsers(): UseAsyncResult<User[]> {
  return useAsync(() => api.fetchUsers(), []);
}

export function useCostCenters(): UseAsyncResult<CostCenter[]> & {
  save: (cc: CostCenter) => Promise<void>;
  remove: (id: string) => Promise<void>;
} {
  const result = useAsync(() => api.fetchCostCenters(), []);
  const [optimistic, setOptimistic] = useState<CostCenter[] | null>(null);
  const [prevServerData, setPrevServerData] = useState<CostCenter[] | null>(null);

  // Reset the optimistic overlay once the server data catches up. Adjusting
  // state during render (rather than in an effect) is the pattern React docs
  // recommend for resetting state in response to a prop/value change.
  if (result.data !== prevServerData && !result.loading) {
    setPrevServerData(result.data);
    if (optimistic !== null) setOptimistic(null);
  }

  const save = useCallback(async (cc: CostCenter) => {
    await api.saveCostCenter(cc);
    setOptimistic(prev => {
      const current = prev ?? result.data ?? [];
      const idx = current.findIndex(c => c.id === cc.id);
      if (idx >= 0) {
        const updated = [...current];
        updated[idx] = cc;
        return updated;
      }
      return [...current, cc];
    });
    result.refetch();
  }, [result.data, result.refetch]);

  const remove = useCallback(async (id: string) => {
    await api.deleteCostCenter(id);
    setOptimistic(prev => {
      const current = prev ?? result.data ?? [];
      return current.filter(c => c.id !== id);
    });
    result.refetch();
  }, [result.data, result.refetch]);

  return {
    ...result,
    data: optimistic ?? result.data,
    save,
    remove,
  };
}

export function useSources(groups: ConfigGroup[]): UseAsyncResult<Source[]> {
  const groupKey = groups.map(g => g.id).sort().join(',');
  const result = useAsync(() => api.fetchAllSources(groups), [groupKey], groups.length > 0);

  if (groups.length === 0) {
    return { data: [], loading: false, error: null, refetch: result.refetch };
  }
  return result;
}

export function useAllGroups(): UseAsyncResult<ConfigGroup[]> {
  return useAsync(
    () => Promise.all([api.fetchWorkerGroups(), api.fetchEdgeFleets()]).then(([workers, edges]) => [...workers, ...edges]),
    [],
  );
}

export function useSourceMetrics(groups: ConfigGroup[], startTime?: number, endTime?: number): UseAsyncResult<SourceMetrics[]> {
  const groupKey = groups.filter(g => g.product === 'stream').map(g => g.id).sort().join(',');
  const result = useAsync(
    () => api.fetchAllSourceMetrics(groups, startTime, endTime),
    [groupKey, startTime, endTime],
    groups.length > 0,
  );

  if (groups.length === 0) {
    return { data: [], loading: false, error: null, refetch: result.refetch };
  }
  return result;
}

export function useGroupMetrics(groups: ConfigGroup[], startTime?: number, endTime?: number): UseAsyncResult<GroupMetrics[]> {
  const groupKey = groups.map(g => g.id).sort().join(',');
  const result = useAsync(
    () => api.fetchAllGroupMetrics(groups, startTime, endTime),
    [groupKey, startTime, endTime],
    groups.length > 0,
  );

  if (groups.length === 0) {
    return { data: [], loading: false, error: null, refetch: result.refetch };
  }
  return result;
}

export function useSearchJobs(startTime?: number, endTime?: number): UseAsyncResult<SearchJob[]> {
  return useAsync(() => api.fetchSearchJobs(startTime, endTime), [startTime, endTime]);
}

export function useDatasets(): UseAsyncResult<SearchDataset[]> {
  return useAsync(() => api.fetchDatasets(), []);
}

export function useDatasetUsage(datasets: SearchDataset[], startTime?: number, endTime?: number): UseAsyncResult<DatasetUsageStats[]> {
  const datasetKey = datasets.map(d => d.id).sort().join(',');
  const result = useAsync(
    () => api.fetchAllDatasetUsageStats(datasets, startTime, endTime),
    [datasetKey, startTime, endTime],
    datasets.length > 0,
  );

  if (datasets.length === 0) {
    return { data: [], loading: false, error: null, refetch: result.refetch };
  }
  return result;
}
