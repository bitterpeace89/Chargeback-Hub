import { useEffect, useState } from 'react';
import type { CloudEnv } from '../../../shared/cloudEnv';
import { loadMonthlyUsage } from '../usage';
import type { BillingSettings } from './config';
import type { DataSource, UsageRecord } from './types';

export interface UsageState {
  records?: UsageRecord[];
  loading: boolean;
  error?: string;
}

type UsageSource = Pick<BillingSettings, 'dataSource' | 'cloudEnv' | 'organizationIds'>;

/** Load usage for one or more months; re-fetches only when the source, environment, org, or months change. */
export function useMonthlyUsage(settings: UsageSource, periods: string[]): UsageState {
  const { dataSource, cloudEnv } = settings;
  const organizationId = settings.organizationIds[cloudEnv] ?? '';
  const requestKey = JSON.stringify([dataSource, cloudEnv, organizationId, periods]);
  const [result, setResult] = useState<{ requestKey: string; records?: UsageRecord[]; error?: string }>();

  useEffect(() => {
    const controller = new AbortController();
    const [source, env, org, months] = JSON.parse(requestKey) as [DataSource, CloudEnv, string, string[]];
    const req: UsageSource = { dataSource: source, cloudEnv: env, organizationIds: { production: '', staging: '', [env]: org } };
    Promise.all(months.map((p) => loadMonthlyUsage(req, p, controller.signal)))
      .then((parts) => setResult({ requestKey, records: parts.flat() }))
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setResult({ requestKey, error: e instanceof Error ? e.message : String(e) });
      });
    return () => controller.abort();
  }, [requestKey]);

  // Loading is derived: the latest result belongs to a different request until it arrives.
  if (result?.requestKey !== requestKey) return { loading: true };
  return { loading: false, records: result.records, error: result.error };
}
