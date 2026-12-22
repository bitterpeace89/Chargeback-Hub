import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Button, Card, NumberField, PasswordField, Radio, RadioGroup,
  SelectField, Spinner, Tag, Text, TextField,
} from '@capra/core';
import { CLOUD_ENVS, type CloudEnv } from '../../shared/cloudEnv';
import { confirmAction } from '../lib/confirm';
import { STAGING_AVAILABLE } from '../lib/buildFlavor';
import { ensureBillingToken, getCredentialUpdatedAt, resetBillingCredential, saveBillingCredential } from '../lib/billing/auth';
import { resetApp } from '../lib/resetApp';
import { fetchCreditsTimeseries, fetchWorkspaces } from '../lib/billing/client';
import {
  activeOrganizationId, loadSettings, newId, saveSettings, type BillingSettings,
} from '../lib/chargeback/config';
import { workspaceLabel } from '../lib/chargeback/csv';
import { splitTotal } from '../lib/chargeback/engine';
import { ORG_LEVEL, type AllocationRule, type UnallocatedPolicy } from '../lib/chargeback/types';
import { useMonthlyUsage } from '../lib/chargeback/useMonthlyUsage';
import { getCriblApiUrl, getCriblUser, parseCloudHost } from '../lib/env';
import { monthRange, recentMonths } from '../lib/usage';
import type { CostCenter } from '../types';

const CUSTOM_WORKSPACE = '__custom_workspace__';

interface BillingSetupProps {
  costCenters: CostCenter[];
  loading?: boolean;
}

export function BillingSetup({ costCenters, loading: costCentersLoading }: BillingSetupProps) {
  const [settings, setSettings] = useState<BillingSettings>();
  const [draft, setDraft] = useState<BillingSettings>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string }>();
  const [loadError, setLoadError] = useState<string>();

  useEffect(() => {
    loadSettings().then(
      (s) => { setSettings(s); setDraft(s); setLoading(false); },
      (e: unknown) => { setLoadError(e instanceof Error ? e.message : String(e)); setLoading(false); },
    );
  }, []);

  const detected = parseCloudHost(getCriblApiUrl());
  const comparable = (s: BillingSettings) => JSON.stringify({ ...s, updatedAt: undefined, updatedBy: undefined });
  const dirty = settings && draft ? comparable(draft) !== comparable(settings) : false;

  const organizationId = draft ? activeOrganizationId(draft) : '';
  const cloudEnv = draft?.cloudEnv ?? 'production';

  // Tracked here (in addition to CredentialField's own copy) to drive the setup checklist below.
  const [credentialConfigured, setCredentialConfigured] = useState(false);
  useEffect(() => {
    getCredentialUpdatedAt(cloudEnv).then((ts) => setCredentialConfigured(!!ts), () => setCredentialConfigured(false));
  }, [cloudEnv]);

  // Discover Workspaces from the last two months of usage, plus the Organization's Workspace list.
  const usage = useMonthlyUsage(draft ?? { dataSource: 'demo', cloudEnv: 'production', organizationIds: { production: '', staging: '' } }, recentMonths(2));
  const workspacesKey = `${cloudEnv}:${organizationId}`;
  const [orgWorkspacesState, setOrgWorkspacesState] = useState<{ key: string; list: string[]; error?: string }>();
  const orgWorkspaces = useMemo(
    () => (orgWorkspacesState?.key === workspacesKey ? orgWorkspacesState.list : []),
    [orgWorkspacesState, workspacesKey],
  );
  useEffect(() => {
    if (!draft || draft.dataSource !== 'billingApi' || !organizationId) return;
    const controller = new AbortController();
    fetchWorkspaces(cloudEnv, organizationId, controller.signal).then(
      (list) => setOrgWorkspacesState({ key: `${cloudEnv}:${organizationId}`, list: list.map((w) => w.workspaceId) }),
      (e: unknown) => {
        if (!controller.signal.aborted) {
          setOrgWorkspacesState({ key: `${cloudEnv}:${organizationId}`, list: [], error: e instanceof Error ? e.message : String(e) });
        }
      },
    );
    return () => controller.abort();
    // Scoped to the fields that should trigger a refetch; `draft` itself changes on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.dataSource, cloudEnv, organizationId]);

  const discovered = useMemo(() => {
    const set = new Set([
      ...(usage.records ?? []).map((r) => r.workspace),
      ...(draft?.dataSource === 'billingApi' ? orgWorkspaces : []),
      ...(draft?.dataSource === 'billingApi' && detected?.cloudEnv === cloudEnv && detected.organizationId === organizationId ? [detected.workspace] : []),
    ]);
    return [...set].sort((a, b) => (a === ORG_LEVEL ? 1 : b === ORG_LEVEL ? -1 : a.localeCompare(b)));
  }, [usage.records, orgWorkspaces, draft?.dataSource, detected, cloudEnv, organizationId]);

  if (loading) {
    return (
      <div className="cc-loading">
        <Spinner size="lg" />
      </div>
    );
  }

  if (loadError || !draft) {
    return (
      <Alert appearance="danger" title="Could not load billing settings">
        {loadError ?? 'Unknown error'}
      </Alert>
    );
  }

  const update = (patch: Partial<BillingSettings>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const updateRule = (id: string, patch: Partial<AllocationRule>) =>
    update({ rules: draft.rules.map((r) => (r.id === id ? { ...r, ...patch } : r)) });
  const addRule = (match: string) =>
    update({
      rules: [
        ...draft.rules,
        { id: newId('rule'), dimension: 'workspace', match, splits: costCenters[0] ? [{ costCenterId: costCenters[0].id, percent: 100 }] : [] },
      ],
    });
  const removeRule = async (rule: AllocationRule) => {
    const ok = await confirmAction({
      title: `Remove the rule for "${workspaceLabel(rule.match) || '(blank)'}"?`,
      content: 'Usage from this Workspace will be handled by the catch-all rule or the unallocated-usage setting.',
      confirmButtonText: 'Remove rule',
    });
    if (ok) update({ rules: draft.rules.filter((r) => r.id !== rule.id) });
  };

  const discard = async () => {
    const ok = await confirmAction({
      title: 'Discard unsaved changes?',
      content: 'Your edits on this tab will be lost.',
      confirmButtonText: 'Discard changes',
      appearance: 'warning',
    });
    if (ok) setDraft(settings);
  };

  const save = async () => {
    const ok = await confirmAction({
      title: 'Save billing settings?',
      content: `This replaces the saved settings for everyone who uses this app: ${draft.rules.length} Workspace rule${draft.rules.length === 1 ? '' : 's'}. Reports for every billing period are recalculated with the new rules.`,
      confirmButtonText: 'Save settings',
      appearance: 'warning',
    });
    if (!ok) return;
    setSaving(true);
    setMessage(undefined);
    try {
      const user = await getCriblUser();
      const stamped: BillingSettings = { ...draft, updatedAt: new Date().toISOString(), updatedBy: user?.username };
      await saveSettings(stamped);
      setSettings(stamped);
      setDraft(stamped);
      setMessage({ kind: 'ok', text: 'Settings saved.' });
    } catch (e) {
      setMessage({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setSaving(false);
    }
  };

  const assigned = new Set(draft.rules.map((r) => r.match));
  const unassigned = discovered.filter((ws) => !assigned.has(ws));

  const steps: { done: boolean; label: string }[] = [
    { done: costCenters.length > 0, label: 'Create at least one cost center on the Cost Centers tab' },
    ...(draft.dataSource === 'billingApi'
      ? [
          { done: Boolean(organizationId.trim()), label: 'Enter your Cribl.Cloud Organization ID below' },
          { done: credentialConfigured, label: 'Connect a billing API credential below' },
        ]
      : []),
    { done: draft.rules.length > 0, label: 'Assign at least one Workspace to a cost center below' },
  ];
  const nextStep = steps.find((s) => !s.done);

  return (
    <div className="billing-setup">
      <Card style={{ marginBottom: '16px' }}>
        <Card.Header>
          <Card.Title>Setup checklist</Card.Title>
        </Card.Header>
        <Card.Content>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            {steps.map((s, i) => (
              <Text key={i} variant="body-sm-normal" color={s.done ? 'tertiary' : 'default'}>
                {s.done ? '✓' : '○'} {s.label}
              </Text>
            ))}
          </div>
          {!nextStep && (
            <Text variant="body-sm-normal" color="success">All set — credit billing is fully configured.</Text>
          )}
        </Card.Content>
      </Card>

      <div className="cc-card-actions" style={{ justifyContent: 'flex-end', marginBottom: '12px' }}>
        <Text variant="body-sm-normal" color="secondary">
          {dirty ? 'Unsaved changes' : 'All changes saved'}
          {settings?.updatedAt && ` · Last saved ${new Date(settings.updatedAt).toLocaleString()}${settings.updatedBy ? ` by ${settings.updatedBy}` : ''}`}
        </Text>
        <Button onClick={discard} disabled={!dirty || saving}>Discard</Button>
        <Button variant="primary" onClick={save} disabled={!dirty || saving}>{saving ? 'Saving...' : 'Save settings'}</Button>
      </div>

      {message && (
        <Alert appearance={message.kind === 'ok' ? 'success' : 'danger'} title={message.kind === 'ok' ? 'Saved' : 'Error'}>
          {message.text}
        </Alert>
      )}

      <Card>
        <Card.Header>
          <Card.Title>Billing data</Card.Title>
        </Card.Header>
        <Card.Content>
          <RadioGroup
            value={draft.dataSource}
            onChange={(e) => update({ dataSource: e.target.value as BillingSettings['dataSource'] })}
          >
            <Radio value="billingApi">Cribl.Cloud Billing API</Radio>
            <Radio value="demo">Demo data</Radio>
          </RadioGroup>

          {STAGING_AVAILABLE && draft.dataSource === 'billingApi' && (
            <div style={{ marginTop: '16px' }}>
              <Text variant="body-sm-semibold" color="secondary">Cribl.Cloud environment</Text>
              <RadioGroup
                value={draft.cloudEnv}
                onChange={(e) => update({ cloudEnv: e.target.value as CloudEnv })}
              >
                {(Object.keys(CLOUD_ENVS) as CloudEnv[]).map((env) => (
                  <Radio key={env} value={env}>{`${CLOUD_ENVS[env].label} (${CLOUD_ENVS[env].domain})`}</Radio>
                ))}
              </RadioGroup>
              {detected && detected.cloudEnv !== draft.cloudEnv && (
                <Text variant="body-sm-normal" color="tertiary">
                  This Workspace runs in {CLOUD_ENVS[detected.cloudEnv].label}, but billing calls will go to {CLOUD_ENVS[draft.cloudEnv].label}.
                </Text>
              )}
            </div>
          )}

          <div className="cc-create-fields" style={{ marginTop: '16px' }}>
            <TextField
              label="Organization ID"
              required={draft.dataSource === 'billingApi'}
              value={organizationId}
              placeholder="e.g. happy-otter-x1y2z3"
              onChange={(v) => update({ organizationIds: { ...draft.organizationIds, [cloudEnv]: v.trim() } })}
              helperText={
                detected?.cloudEnv === cloudEnv
                  ? `Detected from this Workspace: ${detected.organizationId}`
                  : draft.dataSource === 'billingApi'
                    ? `Required. Your ${CLOUD_ENVS[cloudEnv].label} Organization ID, from Cribl.Cloud Organization settings.`
                    : `Your ${CLOUD_ENVS[cloudEnv].label} Organization ID, from Cribl.Cloud Organization settings.`
              }
            />
            <NumberField
              label={`Price per credit (${draft.currency})`}
              value={draft.creditRate}
              min={0}
              step={0.0001}
              onChange={(v) => update({ creditRate: Math.max(0, v || 0) })}
              helperText="1 credit = $1 at list price. Enter your contract's effective rate."
            />
          </div>

          {draft.dataSource === 'billingApi' && (
            <CredentialField key={cloudEnv} cloudEnv={cloudEnv} organizationId={organizationId} />
          )}
          {usage.error && draft.dataSource === 'billingApi' && (
            <Alert appearance="danger" title="Usage error">{usage.error}</Alert>
          )}
        </Card.Content>
      </Card>

      <div style={{ marginTop: '16px', marginBottom: '8px' }}>
        <Alert appearance="warning" title="Under Development">
          Workspace assignments are not ready for production use yet.
        </Alert>
      </div>
      <Card>
        <Card.Header>
          <Card.Title>Workspace assignments</Card.Title>
        </Card.Header>
        <Card.Content>
          <Text variant="body-sm-normal" color="secondary">
            Charge each Workspace to one or more cost centers. Splits must add up to 100%. Use <code>*</code> as a catch-all
            for any Workspace without its own rule. Create cost centers on the Cost Centers tab first.
          </Text>
          {draft.dataSource === 'billingApi' && orgWorkspacesState?.key === workspacesKey && orgWorkspacesState.error && (
            <Alert appearance="warning" title="Could not list this Organization's Workspaces">
              {orgWorkspacesState.error}. Workspaces with usage still appear below, or choose "Enter a Workspace ID..." in a rule.
            </Alert>
          )}
          {unassigned.length > 0 && (
            <div className="cc-group-tags" style={{ marginTop: '12px' }}>
              <Text variant="body-sm-normal" color="tertiary">Unassigned Workspaces:</Text>
              {unassigned.map((ws) => (
                <Tag key={ws} color="default" onClick={() => addRule(ws)}>{`+ ${workspaceLabel(ws)}`}</Tag>
              ))}
            </div>
          )}
          {costCenters.length === 0 && !costCentersLoading && (
            <Alert appearance="info" title="No cost centers yet">
              Create a cost center on the Cost Centers tab first — "+ Add rule" below is disabled until one exists.
            </Alert>
          )}
          <div style={{ marginTop: '16px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {draft.rules.map((rule) => (
              <RuleEditor
                key={rule.id}
                rule={rule}
                costCenters={costCenters}
                workspaces={discovered}
                takenWorkspaces={draft.rules.filter((r) => r.id !== rule.id).map((r) => r.match)}
                onChange={(patch) => updateRule(rule.id, patch)}
                onRemove={() => removeRule(rule)}
              />
            ))}
          </div>
          <div style={{ marginTop: '16px' }}>
            <Button onClick={() => addRule('')} disabled={costCenters.length === 0}>+ Add rule</Button>
          </div>
        </Card.Content>
      </Card>

      <div style={{ marginTop: '16px', marginBottom: '8px' }}>
        <Alert appearance="warning" title="Under Development">
          Unallocated usage handling is not ready for production use yet.
        </Alert>
      </div>
      <Card>
        <Card.Header>
          <Card.Title>Unallocated usage</Card.Title>
        </Card.Header>
        <Card.Content>
          <Text variant="body-sm-normal" color="secondary">
            What happens to usage that no rule matches (including invalid rules).
          </Text>
          <div style={{ marginTop: '12px' }}>
            <PolicyEditor policy={draft.unallocatedPolicy} costCenters={costCenters} onChange={(p) => update({ unallocatedPolicy: p })} />
          </div>
        </Card.Content>
      </Card>

      <ResetAppSection />
    </div>
  );
}

function RuleEditor({ rule, costCenters, workspaces, takenWorkspaces, onChange, onRemove }: {
  rule: AllocationRule;
  costCenters: CostCenter[];
  workspaces: string[];
  takenWorkspaces: string[];
  onChange: (patch: Partial<AllocationRule>) => void;
  onRemove: () => void;
}) {
  const total = splitTotal(rule);
  const valid = rule.splits.length > 0 && Math.abs(total - 100) < 1e-6;
  const taken = new Set(takenWorkspaces);
  const known = workspaces.filter((ws) => ws !== ORG_LEVEL);
  const isListed = rule.match === '' || rule.match === '*' || rule.match === ORG_LEVEL || known.includes(rule.match);
  const [customWorkspace, setCustomWorkspace] = useState(false);

  const workspaceItems = [
    ...(!isListed ? [{ id: rule.match, label: `${rule.match} (no usage found yet)` }] : []),
    ...known.filter((ws) => ws === rule.match || !taken.has(ws)).map((ws) => ({ id: ws, label: ws })),
    ...(rule.match === ORG_LEVEL || !taken.has(ORG_LEVEL) ? [{ id: ORG_LEVEL, label: 'Organization-level (not tied to a Workspace)' }] : []),
    ...(rule.match === '*' || !taken.has('*') ? [{ id: '*', label: '* All other Workspaces (catch-all)' }] : []),
    { id: CUSTOM_WORKSPACE, label: 'Enter a Workspace ID...' },
  ];

  const splitting = rule.splits.length > 1;

  /** Starts splitting: turns the single 100% split into two even halves. */
  const startSplitting = () =>
    onChange({
      splits: [
        { costCenterId: rule.splits[0]?.costCenterId ?? costCenters[0]?.id ?? '', percent: 50 },
        { costCenterId: costCenters.find((c) => c.id !== rule.splits[0]?.costCenterId)?.id ?? costCenters[0]?.id ?? '', percent: 50 },
      ],
    });
  const addSplit = () =>
    onChange({ splits: [...rule.splits, { costCenterId: costCenters[0]?.id ?? '', percent: Math.max(0, 100 - total) }] });
  /** Removing down to one split exits split mode — the remaining one goes back to 100%, no percent to think about. */
  const removeSplit = (i: number) => {
    const remaining = rule.splits.filter((_, j) => j !== i);
    onChange({ splits: remaining.length === 1 ? [{ ...remaining[0], percent: 100 }] : remaining });
  };

  return (
    <Card>
      <Card.Content>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: '12px', flexWrap: 'wrap' }}>
          {customWorkspace ? (
            <TextField
              label="Workspace ID"
              value={rule.match}
              onChange={(v) => onChange({ match: v.trim() })}
            />
          ) : (
            <SelectField
              label="Workspace"
              placeholder="Select a Workspace..."
              items={workspaceItems}
              value={rule.match || null}
              onChange={(key) => {
                if (key === CUSTOM_WORKSPACE) { setCustomWorkspace(true); onChange({ match: '' }); }
                else onChange({ match: String(key ?? '') });
              }}
            />
          )}
          {customWorkspace && (
            <Button size="sm" onClick={() => { setCustomWorkspace(false); onChange({ match: '' }); }}>Choose from list</Button>
          )}
          {splitting && <Text variant="body-sm-normal" color={valid ? 'tertiary' : 'attention'}>Total {total}%</Text>}
          <Button size="sm" appearance="danger" onClick={onRemove}>Remove rule</Button>
        </div>
        {rule.match && taken.has(rule.match) && (
          <Text variant="body-sm-normal" color="attention">Another rule already covers this Workspace.</Text>
        )}

        {!splitting ? (
          <div style={{ marginTop: '12px', display: 'flex', alignItems: 'flex-end', gap: '12px' }}>
            <SelectField
              label="Charge to"
              items={costCenters.map((c) => ({ id: c.id, label: c.name || 'Unnamed cost center' }))}
              value={rule.splits[0]?.costCenterId || null}
              onChange={(key) => onChange({ splits: [{ costCenterId: String(key ?? ''), percent: 100 }] })}
            />
            <Button size="sm" onClick={startSplitting} disabled={costCenters.length < 2}>
              Split across multiple cost centers
            </Button>
          </div>
        ) : (
          <>
            <div style={{ marginTop: '12px' }}>
              <Text variant="body-sm-normal" color="secondary">
                Split this Workspace's credits across cost centers by percentage. Percentages must add up to 100%.
              </Text>
            </div>
            <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {rule.splits.map((split, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'flex-end', gap: '12px' }}>
                  <SelectField
                    aria-label="Cost center"
                    items={costCenters.map((c) => ({ id: c.id, label: c.name || 'Unnamed cost center' }))}
                    value={split.costCenterId || null}
                    onChange={(key) => onChange({ splits: rule.splits.map((s, j) => (j === i ? { ...s, costCenterId: String(key ?? '') } : s)) })}
                  />
                  <NumberField
                    aria-label="Percent"
                    value={split.percent}
                    min={0}
                    max={100}
                    step={0.01}
                    onChange={(v) => onChange({ splits: rule.splits.map((s, j) => (j === i ? { ...s, percent: v } : s)) })}
                  />
                  <Button size="sm" appearance="danger" onClick={() => removeSplit(i)}>×</Button>
                </div>
              ))}
            </div>
            <div style={{ marginTop: '8px' }}>
              <Button size="sm" onClick={addSplit} disabled={costCenters.length === 0}>+ Add another cost center</Button>
            </div>
          </>
        )}
      </Card.Content>
    </Card>
  );
}

function PolicyEditor({ policy, costCenters, onChange }: {
  policy: UnallocatedPolicy;
  costCenters: CostCenter[];
  onChange: (p: UnallocatedPolicy) => void;
}) {
  return (
    <RadioGroup
      layout="vertical"
      value={policy.mode}
      onChange={(e) => {
        const mode = e.target.value as UnallocatedPolicy['mode'];
        if (mode === 'hold') onChange({ mode: 'hold' });
        else if (mode === 'proportional') onChange({ mode: 'proportional' });
        else if (costCenters[0]) onChange({ mode: 'costCenter', costCenterId: costCenters[0].id });
      }}
    >
      <Radio value="hold">Report it as unallocated</Radio>
      <Radio value="proportional">Spread it across cost centers in proportion to their allocated usage</Radio>
      <Radio value="costCenter" disabled={costCenters.length === 0}>Charge it to a cost center</Radio>
      {policy.mode === 'costCenter' && (
        <SelectField
          aria-label="Cost center for unallocated usage"
          items={costCenters.map((c) => ({ id: c.id, label: c.name }))}
          value={policy.costCenterId || null}
          onChange={(key) => onChange({ mode: 'costCenter', costCenterId: String(key ?? '') })}
        />
      )}
    </RadioGroup>
  );
}

/**
 * Write-only API Credential entry. The encoded pair goes to KV; proxies.yml injects it on token
 * requests, and the app refreshes bearer tokens itself (see lib/billing/auth.ts).
 */
function CredentialField({ cloudEnv, organizationId }: { cloudEnv: CloudEnv; organizationId: string }) {
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [updatedAt, setUpdatedAt] = useState<string>();
  const [status, setStatus] = useState<{ kind: 'ok' | 'error' | 'pending'; text: string }>();

  useEffect(() => {
    getCredentialUpdatedAt(cloudEnv).then(setUpdatedAt, () => undefined);
  }, [cloudEnv]);

  const save = async () => {
    if (updatedAt) {
      const ok = await confirmAction({
        title: `Replace the ${CLOUD_ENVS[cloudEnv].label} billing API credential?`,
        content: `The credential saved on ${new Date(updatedAt).toLocaleString()} will be overwritten, and the app will request a new token with the new one.`,
        confirmButtonText: 'Replace credential',
      });
      if (!ok) return;
    }
    try {
      await saveBillingCredential(cloudEnv, clientId, clientSecret);
      setClientId('');
      setClientSecret('');
      setUpdatedAt(new Date().toISOString());
      setStatus({ kind: 'ok', text: 'Credential saved. Use Test connection to check it.' });
    } catch (e) {
      setStatus({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    }
  };

  const test = async () => {
    setStatus({ kind: 'pending', text: 'Testing...' });
    try {
      await ensureBillingToken(cloudEnv, true);
      const { start, end } = monthRange(recentMonths(1)[0]);
      await fetchCreditsTimeseries({ cloudEnv, organizationId, window: 'monthly', startingOn: start, endingBefore: end, groupBy: 'workspace' });
      setStatus({ kind: 'ok', text: `Connected to the ${CLOUD_ENVS[cloudEnv].label} Billing API (${CLOUD_ENVS[cloudEnv].domain}).` });
    } catch (e) {
      setStatus({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    }
  };

  const reset = async () => {
    const ok = await confirmAction({
      title: `Reset the ${CLOUD_ENVS[cloudEnv].label} billing API credential?`,
      content: 'This deletes the stored Client ID/Secret and any cached token for this environment. You\'ll need to enter a new credential to reconnect.',
      confirmButtonText: 'Reset credentials',
    });
    if (!ok) return;
    try {
      await resetBillingCredential(cloudEnv);
      setClientId('');
      setClientSecret('');
      setUpdatedAt(undefined);
      setStatus({ kind: 'ok', text: 'Credentials reset. Enter a new Client ID/Secret to reconnect.' });
    } catch (e) {
      setStatus({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <div style={{ marginTop: '16px' }}>
      <Text variant="body-sm-semibold" color="secondary">{CLOUD_ENVS[cloudEnv].label} billing API credential *</Text>
      <div className="cc-create-fields" style={{ marginTop: '8px' }}>
        <PasswordField label="Client ID" required value={clientId} onChange={setClientId} />
        <PasswordField label="Client Secret" required value={clientSecret} onChange={setClientSecret} />
      </div>
      <div style={{ display: 'flex', gap: '12px', marginTop: '8px' }}>
        <Button onClick={save} disabled={!clientId.trim() || !clientSecret.trim()}>Save credential</Button>
        <Button onClick={test} disabled={!organizationId || status?.kind === 'pending'}>Test connection</Button>
        <Button appearance="danger" onClick={reset} disabled={!updatedAt}>Reset credentials</Button>
      </div>
      <Text variant="body-sm-normal" color="tertiary">
        Create an API Credential with the Billing Reader role in Cribl.Cloud. It is saved to this app's KV store, never
        displayed again, and used only by the platform proxy; tokens are refreshed automatically.{' '}
        {updatedAt ? `Credential last updated ${new Date(updatedAt).toLocaleString()}.` : 'No credential saved yet.'}
      </Text>
      {status && (
        <Text variant="body-sm-normal" color={status.kind === 'error' ? 'attention' : status.kind === 'ok' ? 'success' : 'tertiary'}>
          {status.text}
        </Text>
      )}
    </div>
  );
}

/** Wipes everything this app has stored, for when a user gets stuck and wants a clean slate. */
function ResetAppSection() {
  const [resetting, setResetting] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string }>();

  const reset = async () => {
    const ok = await confirmAction({
      title: 'Reset this entire app?',
      content: 'This permanently deletes every cost center, all billing settings and Workspace rules, and all saved ' +
        'billing credentials and tokens. It does not change anything in Cribl Stream, Edge, or Search itself. The ' +
        'app will reload once this finishes.',
      confirmButtonText: 'Reset app',
    });
    if (!ok) return;
    setResetting(true);
    try {
      await resetApp();
      window.location.reload();
    } catch (e) {
      setStatus({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
      setResetting(false);
    }
  };

  return (
    <Card style={{ marginTop: '16px' }}>
      <Card.Header>
        <Card.Title>Danger zone</Card.Title>
      </Card.Header>
      <Card.Content>
        <Text variant="body-sm-normal" color="secondary">
          If this app gets stuck or a user wants to start over, this deletes all cost centers, billing settings, and
          saved billing credentials/tokens. This cannot be undone.
        </Text>
        <div style={{ marginTop: '8px' }}>
          <Button appearance="danger" onClick={reset} pending={resetting}>Reset app</Button>
        </div>
        {status && (
          <Text variant="body-sm-normal" color="attention">{status.text}</Text>
        )}
      </Card.Content>
    </Card>
  );
}
