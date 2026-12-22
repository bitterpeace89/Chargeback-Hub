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

export interface DeploymentTotals {
  inBytes: number;
  inEvents: number;
  outBytes: number;
  outEvents: number;
}

type Row = Record<string, unknown>;
const num = (v: unknown) => (typeof v === 'number' ? v : 0);

/**
 * Deployment-wide totals from rows labeled by `input` / `output`. Unlabeled rows are rollups of the
 * labeled ones, and a `type:name:protocol` input repeats its `type:name` parent, so counting either
 * would double-count.
 */
export function deploymentTotals(inputRows: Row[], outputRows: Row[]): DeploymentTotals {
  const inputs = inputRows.filter((r): r is Row & { input: string } => typeof r.input === 'string');
  const ids = new Set(inputs.map((r) => r.input));
  const isChild = (id: string) => {
    const parts = id.split(':');
    return parts.length >= 3 && ids.has(parts.slice(0, 2).join(':'));
  };
  const counted = inputs.filter((r) => !isChild(r.input));
  const outputs = outputRows.filter((r) => typeof r.output === 'string');
  return {
    inBytes: counted.reduce((s, r) => s + num(r['total.in_bytes']), 0),
    inEvents: counted.reduce((s, r) => s + num(r['total.in_events']), 0),
    outBytes: outputs.reduce((s, r) => s + num(r['total.out_bytes']), 0),
    outEvents: outputs.reduce((s, r) => s + num(r['total.out_events']), 0),
  };
}

/** Totals for one worker group from rows split by `__worker_group` + `input` / `output`. */
export function totalsForWorkerGroup(groupId: string, inputRows: Row[], outputRows: Row[]): DeploymentTotals {
  const id = groupId.toLowerCase();
  const mine = (rows: Row[]) => rows.filter((r) => typeof r.__worker_group === 'string' && r.__worker_group.toLowerCase() === id);
  return deploymentTotals(mine(inputRows), mine(outputRows));
}

/** The source's own name from a metrics `input` label (`type:name` or `type:name:protocol`) or a config id (`name`, `type:name`). */
export function sourceNameOf(input: string): string {
  const parts = input.split(':');
  return parts.length >= 2 ? parts[1] : parts[0];
}

/** Drop `type:name:protocol` rows whose `type:name` parent is also present, since the parent already includes them. */
export function withoutChildInputs<T extends { input: string }>(rows: T[]): T[] {
  const ids = new Set(rows.map((r) => r.input));
  return rows.filter((r) => {
    const parts = r.input.split(':');
    return !(parts.length >= 3 && ids.has(parts.slice(0, 2).join(':')));
  });
}

/** Distinct nodes per group (keys are lower-cased group ids) from rows split by `__worker_group` + `__worker_node`. */
export function countNodesByGroup(rows: Row[]): Record<string, number> {
  const seen = new Map<string, Set<string>>();
  for (const r of rows) {
    if (typeof r.__worker_group !== 'string' || typeof r.__worker_node !== 'string') continue;
    const key = r.__worker_group.toLowerCase();
    seen.set(key, (seen.get(key) ?? new Set()).add(r.__worker_node));
  }
  return Object.fromEntries([...seen].map(([group, nodes]) => [group, nodes.size]));
}
