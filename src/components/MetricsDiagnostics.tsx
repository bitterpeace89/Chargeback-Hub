import { useState } from 'react';
import { Button, Card, Text, TextArea } from '@capra/core';
import type { ConfigGroup } from '../types';
import { collectMetricsDiagnostics } from '../api';
import { APP_VERSION } from '../lib/version';

interface MetricsDiagnosticsProps {
  workerGroups: ConfigGroup[];
  edgeFleets: ConfigGroup[];
  startTime: number;
  endTime: number;
}

export function MetricsDiagnostics({ workerGroups, edgeFleets, startTime, endTime }: MetricsDiagnosticsProps) {
  const [output, setOutput] = useState('');
  const [running, setRunning] = useState(false);

  const run = async () => {
    setRunning(true);
    try {
      setOutput(await collectMetricsDiagnostics(workerGroups, edgeFleets, startTime, endTime));
    } finally {
      setRunning(false);
    }
  };

  return (
    <Card style={{ marginTop: '16px' }}>
      <Card.Header>
        <Card.Title>Troubleshooting</Card.Title>
      </Card.Header>
      <Card.Content>
        <Text variant="body-sm-normal" color="secondary">
          Chargeback Hub v{APP_VERSION}. If data in/out looks wrong, run diagnostics and send the result to the app developer.
          It contains only metric values and group names — no credentials.
        </Text>
        <div style={{ margin: '12px 0' }}>
          <Button variant="secondary" disabled={running} onClick={run}>
            {running ? 'Running…' : 'Run metrics diagnostics'}
          </Button>
        </div>
        {output && <TextArea label="Diagnostics output (select all and copy)" value={output} readOnly autoSize={{ minRows: 8, maxRows: 24 }} />}
      </Card.Content>
    </Card>
  );
}
