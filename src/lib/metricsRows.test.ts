import { describe, expect, it } from 'vitest';
import { deploymentTotals, groupsWithIdenticalTotals, rowsForGroup, totalsForWorkerGroup } from './metricsRows';

describe('rowsForGroup', () => {
  const rows = [
    { group: 'prod', v: 1 },
    { group: 'Prod', v: 2 },
    { group: 'edge-fleet', v: 3 },
    { v: 4 },
  ];
  it('keeps only rows labeled with the group (case-insensitive) plus unlabeled rows', () => {
    expect(rowsForGroup('prod', rows).map((r) => r.v)).toEqual([1, 2, 4]);
  });
  it('drops everything labeled for other groups', () => {
    expect(rowsForGroup('nope', rows).map((r) => r.v)).toEqual([4]);
  });
});

describe('groupsWithIdenticalTotals', () => {
  const t = (group: string, n: number) => ({ group, inBytes: n, outBytes: n, inEvents: n, outEvents: n });
  it('flags groups that share the same non-zero totals', () => {
    expect(groupsWithIdenticalTotals([t('a', 5), t('b', 5), t('c', 9)])).toEqual(['a', 'b']);
  });
  it('ignores all-zero groups and distinct totals', () => {
    expect(groupsWithIdenticalTotals([t('a', 0), t('b', 0), t('c', 9)])).toEqual([]);
  });
});

describe('deploymentTotals', () => {
  const inputRows = [
    { 'total.in_bytes': 100, 'total.in_events': 10, input: 'cribl_http:in_cribl_http' },
    { 'total.in_bytes': 50, 'total.in_events': 5, input: 'syslog:in_syslog_tls' },
    { 'total.in_bytes': 50, 'total.in_events': 5, input: 'syslog:in_syslog_tls:tcp' },
    { 'total.in_bytes': 150, 'total.out_bytes': 900, 'total.in_events': 15, 'total.out_events': 90 },
  ];
  const outputRows = [
    { 'total.in_bytes': 150, 'total.out_bytes': 450, 'total.in_events': 15, 'total.out_events': 45 },
    { 'total.out_bytes': 200, 'total.out_events': 20, output: 'devnull:devnull' },
    { 'total.out_bytes': 250, 'total.out_events': 25, output: 'cribl_lake:default_lake' },
  ];
  it('counts labeled rows only and skips protocol child inputs', () => {
    expect(deploymentTotals(inputRows, outputRows)).toEqual({ inBytes: 150, inEvents: 15, outBytes: 450, outEvents: 45 });
  });
});

describe('totalsForWorkerGroup', () => {
  const inputs = [
    { __worker_group: 'default', input: 'cribl_http:in_cribl_http', 'total.in_bytes': 700, 'total.in_events': 70 },
    { __worker_group: 'default', input: 'syslog:in_s', 'total.in_bytes': 10, 'total.in_events': 1 },
    { __worker_group: 'default', input: 'syslog:in_s:tcp', 'total.in_bytes': 10, 'total.in_events': 1 },
    { __worker_group: 'stream-ai', input: 'cribl_http:in_cribl_http', 'total.in_bytes': 5, 'total.in_events': 2 },
    { __worker_group: 'default', 'total.in_bytes': 710, 'total.out_bytes': 900 },
  ];
  const outputs = [
    { __worker_group: 'default', output: 'cribl_lake:default_lake', 'total.out_bytes': 400, 'total.out_events': 40 },
    { __worker_group: 'search', output: 'cribl_lake:default_lake', 'total.out_bytes': 9, 'total.out_events': 9 },
    { __worker_group: 'default', 'total.out_bytes': 400 },
  ];
  it('attributes only that group\'s labeled rows (rollup rows and child inputs excluded)', () => {
    expect(totalsForWorkerGroup('default', inputs, outputs)).toEqual({ inBytes: 710, inEvents: 71, outBytes: 400, outEvents: 40 });
    expect(totalsForWorkerGroup('Stream-AI', inputs, outputs)).toEqual({ inBytes: 5, inEvents: 2, outBytes: 0, outEvents: 0 });
  });
  it('returns zeros for a group with no rows (e.g. an Edge Fleet not in this store)', () => {
    expect(totalsForWorkerGroup('default_fleet', inputs, outputs)).toEqual({ inBytes: 0, inEvents: 0, outBytes: 0, outEvents: 0 });
  });
});

describe('source matching helpers', () => {
  it('extracts the source name from metric labels and config ids', async () => {
    const { sourceNameOf } = await import('./metricsRows');
    expect(sourceNameOf('syslog:in_syslog')).toBe('in_syslog');
    expect(sourceNameOf('syslog:in_syslog_tls:tcp')).toBe('in_syslog_tls');
    expect(sourceNameOf('in_syslog')).toBe('in_syslog');
  });
  it('drops protocol child inputs when the parent is present', async () => {
    const { withoutChildInputs } = await import('./metricsRows');
    const rows = [{ input: 'syslog:in_syslog_tls' }, { input: 'syslog:in_syslog_tls:tcp' }, { input: 'syslog:other:udp' }];
    expect(withoutChildInputs(rows).map((r) => r.input)).toEqual(['syslog:in_syslog_tls', 'syslog:other:udp']);
  });
});

describe('countNodesByGroup', () => {
  it('counts distinct nodes per group, case-insensitively, ignoring unlabeled rows', async () => {
    const { countNodesByGroup } = await import('./metricsRows');
    const rows = [
      { __worker_group: 'Mactastic', __worker_node: 'a' },
      { __worker_group: 'Mactastic', __worker_node: 'a' },
      { __worker_group: 'mactastic', __worker_node: 'b' },
      { __worker_group: 'other', __worker_node: 'c' },
      { __worker_group: 'other' },
    ];
    expect(countNodesByGroup(rows)).toEqual({ mactastic: 2, other: 1 });
  });
});
