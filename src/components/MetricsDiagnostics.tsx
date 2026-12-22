import { useState } from 'react';
import { Button, Card, Text, TextArea } from '@capra/core';
import type { ConfigGroup } from '../types';
import { captureHistoryNow, collectMetricsDiagnostics, collectSearchHistoryProbe } from '../api';
import { useHistoryStatus } from '../hooks';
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
  const { data: history, refetch: refreshHistory } = useHistoryStatus();
  const [capturing, setCapturing] = useState(false);
  const [captureMessage, setCaptureMessage] = useState('');

  const capture = async () => {
    setCapturing(true);
    setCaptureMessage('');
    try {
      setCaptureMessage(await captureHistoryNow());
    } catch (err) {
      setCaptureMessage(`Capture failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setCapturing(false);
      refreshHistory();
    }
  };

  const historyLine = !history
    ? 'Saved history status is unavailable.'
    : history.days > 0
      ? `${history.days} day(s) saved, ${history.earliest} to ${history.latest}.`
      : 'No history saved yet.';
  const lastRun = history?.meta?.lastRun ? ` Last capture: ${new Date(history.meta.lastRun).toLocaleString()}${history.meta.error ? ` (failed: ${history.meta.error})` : ''}.` : ' It has not run yet.';

  const [searching, setSearching] = useState(false);
  const runSearch = async () => {
    setSearching(true);
    try {
      setOutput(await collectSearchHistoryProbe());
    } finally {
      setSearching(false);
    }
  };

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
          <Text variant="body-sm-normal">
            Saved history (up to 1 year of daily Worker Group and Edge Fleet totals, used when a time range goes back further than Cribl's metrics store): {historyLine}{lastRun}
          </Text>
          <div style={{ marginTop: '8px' }}>
            <Button variant="secondary" disabled={capturing} onClick={capture}>
              {capturing ? 'Capturing…' : 'Capture history now'}
            </Button>
            {captureMessage && <Text variant="body-sm-normal" color="secondary"> {captureMessage}</Text>}
          </div>
        </div>
        <div style={{ margin: '12px 0' }}>
          <Button variant="secondary" disabled={running} onClick={run}>
            {running ? 'Running…' : 'Run metrics diagnostics'}
          </Button>{' '}
          <Button variant="secondary" disabled={searching} onClick={runSearch}>
            {searching ? 'Searching… (can take a minute)' : 'Check Search/Lake metrics history'}
          </Button>
        </div>
        {output && <TextArea label="Diagnostics output (select all and copy)" value={output} readOnly autoSize={{ minRows: 8, maxRows: 24 }} />}
      </Card.Content>
    </Card>
  );
}
