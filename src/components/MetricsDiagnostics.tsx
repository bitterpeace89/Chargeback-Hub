import { useState } from 'react';
import { Button, Card, Text, TextArea } from '@capra/core';
import type { ConfigGroup } from '../types';
import { captureHistoryNow, collectMetricsDiagnostics } from '../api';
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

  const run = async () => {
    setRunning(true);
    try {
      setOutput(await collectMetricsDiagnostics(workerGroups, edgeFleets, startTime, endTime));
    } finally {
      setRunning(false);
    }
  };

  const describe = (days: number, earliest?: string, latest?: string) => (days > 0 ? `${days} day(s) saved, ${earliest} to ${latest}.` : 'nothing saved yet.');
  const fmtRun = (run?: { lastRun: number; error?: string }) => (run?.lastRun ? ` Last capture ${new Date(run.lastRun).toLocaleString()}${run.error ? ` (failed: ${run.error})` : ''}.` : ' Has not run yet.');
  const usageLine = history ? `Group usage: ${describe(history.days, history.earliest, history.latest)}${fmtRun(history.meta)}` : 'Saved history status is unavailable.';
  const lakeLine = history?.meta
    ? `Cribl Lake source: ${history.meta.lakeError ? `unavailable (${history.meta.lakeError})` : history.meta.lakeFirstDay ? `metrics available from ${history.meta.lakeFirstDay}` : 'not checked yet'}.`
      + (history.meta.selfCheck && !history.meta.selfCheck.note
        ? ` Self-check vs live metrics: ${history.meta.selfCheck.ok ? 'matches' : `MISMATCH (${history.meta.selfCheck.worst?.group} at ${history.meta.selfCheck.worst?.ratio}x)`}.`
        : '')
      + ((history.meta.remaining ?? 0) > 0 ? ` ${history.meta.remaining} more day(s) still to fill in.` : '')
    : '';
  const searchLine = history ? `Search usage per user: ${describe(history.search.days, history.search.earliest, history.search.latest)}${fmtRun(history.search.meta)}${history.search.meta?.truncated ? ' The job list was cut short.' : ''}` : '';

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
            Saved history (up to 1 year, used when a time range goes back further than Cribl keeps data):
          </Text>
          <div><Text variant="body-sm-normal">{usageLine}</Text></div>
          <div><Text variant="body-sm-normal">{lakeLine}</Text></div>
          <div><Text variant="body-sm-normal">{searchLine}</Text></div>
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
          </Button>
        </div>
        {output && <TextArea label="Diagnostics output (select all and copy)" value={output} readOnly autoSize={{ minRows: 8, maxRows: 24 }} />}
      </Card.Content>
    </Card>
  );
}
