import type { CostCenter } from '../types';

/** The cost center as it should be saved: creation info is set once, "last changed" info is refreshed every time. */
export function stampCostCenter(costCenter: CostCenter, existing: CostCenter | undefined, by: string, now: number): CostCenter {
  return {
    ...costCenter,
    createdBy: existing?.createdBy ?? costCenter.createdBy ?? by,
    createdAt: existing?.createdAt ?? costCenter.createdAt ?? now,
    updatedBy: by,
    updatedAt: now,
  };
}

/** One-line "who and when" for a cost center, or undefined when nothing has been recorded (older cost centers). */
export function lastChangedText(cc: Pick<CostCenter, 'updatedBy' | 'updatedAt'>): string | undefined {
  if (!cc.updatedAt) return undefined;
  const when = new Date(cc.updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return `Last changed ${cc.updatedBy ? `by ${cc.updatedBy} ` : ''}on ${when}`;
}
