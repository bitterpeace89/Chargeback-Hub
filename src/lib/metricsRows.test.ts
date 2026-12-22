import { describe, expect, it } from 'vitest';
import { groupsWithIdenticalTotals, rowsForGroup } from './metricsRows';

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
