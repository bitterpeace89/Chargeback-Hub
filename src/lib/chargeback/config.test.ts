import { beforeEach, describe, expect, it, vi } from 'vitest';
import { activeOrganizationId, normalizeSettings } from './config';

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.stubGlobal('window', {});
});

describe('normalizeSettings', () => {
  it('migrates a pre-staging config: legacy organizationId becomes the production org', () => {
    const settings = normalizeSettings({ version: 1, dataSource: 'billingApi', organizationId: 'happy-otter' } as never);
    expect(settings.cloudEnv).toBe('production');
    expect(settings.organizationIds).toEqual({ production: 'happy-otter', staging: '' });
    expect('organizationId' in settings).toBe(false);
    expect(activeOrganizationId(settings)).toBe('happy-otter');
  });

  it('keeps separate org IDs per environment and follows the selected one', () => {
    const settings = normalizeSettings({ cloudEnv: 'staging', organizationIds: { production: 'prod-org', staging: 'stg-org' } });
    expect(activeOrganizationId(settings)).toBe('stg-org');
    expect(activeOrganizationId({ ...settings, cloudEnv: 'production' })).toBe('prod-org');
  });

  it('falls back to production for an unknown environment value', () => {
    expect(normalizeSettings({ cloudEnv: 'qa' as never }).cloudEnv).toBe('production');
  });

  it('defaults to the environment of the Cribl.Cloud host the app runs on', () => {
    vi.stubGlobal('window', { CRIBL_API_URL: 'https://default-brave-fox.cribl-staging.cloud/api/v1' });
    const settings = normalizeSettings(undefined);
    expect(settings.cloudEnv).toBe('staging');
    expect(settings.organizationIds.staging).toBe('brave-fox');
  });
});
