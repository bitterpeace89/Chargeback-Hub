import { describe, expect, it } from 'vitest';
import { deploymentTotals, groupsWithIdenticalTotals, rowsForGroup } from './metricsRows';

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
