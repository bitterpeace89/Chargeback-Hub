import { describe, expect, it } from 'vitest';
import { lastChangedText, stampCostCenter } from './audit';

const base = { id: 'cc1', name: 'Finance' };

describe('stampCostCenter', () => {
  it('sets creator and updater on a new cost center', () => {
    expect(stampCostCenter(base, undefined, 'ana', 100)).toMatchObject({ createdBy: 'ana', createdAt: 100, updatedBy: 'ana', updatedAt: 100 });
  });
  it('keeps the original creator but refreshes the updater', () => {
    const existing = { ...base, createdBy: 'ana', createdAt: 100, updatedBy: 'ana', updatedAt: 100 };
    expect(stampCostCenter({ ...base, name: 'Finance 2' }, existing, 'bo', 200)).toMatchObject({ name: 'Finance 2', createdBy: 'ana', createdAt: 100, updatedBy: 'bo', updatedAt: 200 });
  });
});

describe('lastChangedText', () => {
  it('is empty when nothing was recorded', () => {
    expect(lastChangedText({})).toBeUndefined();
  });
  it('names the user and date', () => {
    const text = lastChangedText({ updatedBy: 'bo', updatedAt: Date.UTC(2026, 11, 22, 12) });
    expect(text).toContain('by bo');
    expect(text).toContain('2026');
  });
});
