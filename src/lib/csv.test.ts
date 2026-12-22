import { describe, expect, it } from 'vitest';
import { csvCell } from './csv';

describe('csvCell', () => {
  it('quotes and escapes ordinary text', () => {
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
  });
  it('neutralizes formula-looking values', () => {
    for (const v of ['=SUM(A1)', '+1+1', '-cmd', '@x', '\tx', '\rx']) {
      expect(csvCell(v).startsWith(`"'`)).toBe(true);
    }
  });
  it('keeps plain numbers as numbers', () => {
    expect(csvCell('-12.5')).toBe('"-12.5"');
    expect(csvCell('42')).toBe('"42"');
  });
});
