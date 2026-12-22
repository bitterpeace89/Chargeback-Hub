import { deleteCostCenter, fetchCostCenters } from '../api';
import { billingKvKeys } from '../../shared/cloudEnv';
import { CONFIG_KEY } from './chargeback/config';
import { kvDelete } from './kv';
import { setDemoMode } from './demo';

/**
 * Wipes every piece of state this app keeps in its KV store: all cost centers, the billing
 * settings/Workspace rules, and both Cloud environments' billing credentials and cached tokens.
 * Does not touch anything outside this app (Cribl's own config, groups, sources, etc.).
 */
export async function resetApp(): Promise<void> {
  setDemoMode(false);
  const costCenters = await fetchCostCenters();
  await Promise.all(costCenters.map((cc) => deleteCostCenter(cc.id)));
  await kvDelete(CONFIG_KEY);
  for (const env of ['production', 'staging'] as const) {
    const keys = billingKvKeys(env);
    await Promise.all([
      kvDelete(keys.clientBasic),
      kvDelete(keys.token),
      kvDelete(keys.tokenExpiresAt),
      kvDelete(keys.clientUpdatedAt),
    ]);
  }
}
