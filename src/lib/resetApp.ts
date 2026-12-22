import { deleteSavedHistory, fetchCostCenters, recordResetAudit } from '../api';
import { billingKvKeys } from '../../shared/cloudEnv';
import { CONFIG_KEY } from './chargeback/config';
import { kvDelete } from './kv';
import { setDemoMode } from './demo';

/**
 * Wipes the state this app keeps in its KV store: all cost centers, the saved usage and Search history,
 * the billing settings/Workspace rules, and both Cloud environments' billing credentials and cached tokens.
 * The cost center change log is kept, with a note that the app was reset.
 * Does not touch anything outside this app (Cribl's own config, groups, sources, etc.).
 */
export async function resetApp(): Promise<void> {
  setDemoMode(false);
  const costCenters = await fetchCostCenters();
  await Promise.all(costCenters.map((cc) => kvDelete(`cost-centers/${cc.id}`)));
  await deleteSavedHistory();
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
  // The change log is kept on purpose (it records who reset the app); it holds only user names, action types and cost center names.
  await recordResetAudit();
}
