import { Card, Text } from '@capra/core';
import { useAuditLog } from '../hooks';

const VERBS: Record<string, string> = { create: 'created', update: 'changed', delete: 'deleted', reset: 'reset the app (all cost centers, settings and saved history were cleared)' };

/** The most recent cost center changes: who did what and when. Cost centers are shared app-wide, so this is the only record. */
export function ChangeLog() {
  const { data: log, loading } = useAuditLog();
  const entries = (log ?? []).slice(0, 15);
  return (
    <Card style={{ marginTop: '16px' }}>
      <Card.Header>
        <Card.Title>Recent cost center changes</Card.Title>
      </Card.Header>
      <Card.Content>
        {entries.length === 0 ? (
          <Text variant="body-sm-normal" color="secondary">{loading ? 'Loading…' : 'No changes recorded yet. Changes made from this version on are listed here.'}</Text>
        ) : (
          entries.map((e) => (
            <div key={`${e.at}-${e.id ?? e.action}`}>
              <Text variant="body-sm-normal">
                {new Date(e.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} — {e.by} {VERBS[e.action] ?? e.action}
                {e.name ? ` "${e.name}"` : ''}
              </Text>
            </div>
          ))
        )}
      </Card.Content>
    </Card>
  );
}
