/** Rows that belong to `groupId`. A row labeled with a different group is dropped, so a metrics query that ignores its group filter can't credit one group with every group's traffic. Unlabeled rows are kept. */
export function rowsForGroup<T extends { group?: string }>(groupId: string, rows: T[]): T[] {
  const id = groupId.toLowerCase();
  return rows.filter((r) => !r.group || r.group.toLowerCase() === id);
}

interface Totals {
  group: string;
  inBytes: number;
  outBytes: number;
  inEvents: number;
  outEvents: number;
}

/** Group ids that share exactly the same non-zero totals with at least one other group, which real traffic essentially never does. */
export function groupsWithIdenticalTotals(metrics: Totals[]): string[] {
  const byTotals = new Map<string, string[]>();
  for (const m of metrics) {
    if (!m.inBytes && !m.outBytes && !m.inEvents && !m.outEvents) continue;
    const key = [m.inBytes, m.outBytes, m.inEvents, m.outEvents].join('|');
    byTotals.set(key, [...(byTotals.get(key) ?? []), m.group]);
  }
  return [...byTotals.values()].filter((ids) => ids.length > 1).flat();
}
