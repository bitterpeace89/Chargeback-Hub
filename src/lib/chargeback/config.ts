import { getCriblApiUrl, parseCloudHost } from '../env';
import { kvGet, kvSet } from '../kv';
import { type CloudEnv, isCloudEnv } from '../../../shared/cloudEnv';
import { STAGING_AVAILABLE } from '../buildFlavor';
import type { ChargebackConfig, CostCenter } from './types';

export const CONFIG_KEY = 'billing/config';

/**
 * Billing settings, same shape as `ChargebackConfig` minus `costCenters`: cost centers are owned
 * by the app's shared cost-center list (see `../../api`'s `fetchCostCenters`/`saveCostCenter`),
 * not duplicated here. Use `withCostCenters` to get a full `ChargebackConfig` for `engine.ts`.
 */
export type BillingSettings = Omit<ChargebackConfig, 'costCenters'>;

export function defaultSettings(): BillingSettings {
  const detected = parseCloudHost(getCriblApiUrl());
  const cloudEnv: CloudEnv = (STAGING_AVAILABLE && detected?.cloudEnv) || 'production';
  return {
    version: 1,
    dataSource: detected ? 'billingApi' : 'demo',
    cloudEnv,
    organizationIds: { production: '', staging: '', ...(detected ? { [detected.cloudEnv]: detected.organizationId } : {}) },
    creditRate: 1,
    currency: 'USD',
    rules: [],
    unallocatedPolicy: { mode: 'hold' },
  };
}

/** Settings saved before staging support had a single `organizationId`. */
type StoredSettings = Partial<BillingSettings> & { organizationId?: string };

/** Merge stored settings over defaults so new fields get sensible values after upgrades. */
export function normalizeSettings(stored: StoredSettings | undefined): BillingSettings {
  const base = defaultSettings();
  if (!stored || typeof stored !== 'object') return base;
  const { organizationId: legacyOrgId, ...rest } = stored;
  // Older settings predate the environment field; they were always production.
  const cloudEnv: CloudEnv = STAGING_AVAILABLE && isCloudEnv(stored.cloudEnv) ? stored.cloudEnv : 'production';
  const organizationIds: Record<CloudEnv, string> = {
    ...base.organizationIds,
    ...(typeof legacyOrgId === 'string' && legacyOrgId ? { production: legacyOrgId } : {}),
    ...(stored.organizationIds && typeof stored.organizationIds === 'object' ? stored.organizationIds : {}),
  };
  return {
    ...base,
    ...rest,
    version: 1,
    cloudEnv,
    organizationIds,
    rules: Array.isArray(stored.rules) ? stored.rules : [],
    unallocatedPolicy: stored.unallocatedPolicy ?? base.unallocatedPolicy,
    creditRate: Number.isFinite(stored.creditRate) && (stored.creditRate as number) >= 0 ? (stored.creditRate as number) : 1,
  };
}

export async function loadSettings(): Promise<BillingSettings> {
  return normalizeSettings(await kvGet<StoredSettings>(CONFIG_KEY));
}

export async function saveSettings(settings: BillingSettings): Promise<void> {
  await kvSet(CONFIG_KEY, settings);
}

/** Organization ID for the selected environment. */
export function activeOrganizationId(settings: Pick<BillingSettings, 'cloudEnv' | 'organizationIds'>): string {
  return settings.organizationIds[settings.cloudEnv] ?? '';
}

/** Build the full config `engine.ts`/`csv.ts` need by merging in the app's real cost-center list. */
export function withCostCenters(settings: BillingSettings, costCenters: CostCenter[]): ChargebackConfig {
  return { ...settings, costCenters };
}

export function newId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}
