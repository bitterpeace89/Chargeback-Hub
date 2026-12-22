/**
 * One CSV cell, quoted. Spreadsheet apps run cells that start with `=`, `+`, `-`, `@`, tab or carriage return as
 * formulas, and names in this app come from users and Cribl config, so those cells are prefixed with `'` to
 * keep them as text. Plain numbers (including negative ones) are left alone.
 */
export function csvCell(value: string): string {
  const risky = /^[=+\-@\t\r]/.test(value) && !/^-?\d+(\.\d+)?$/.test(value);
  const safe = risky ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}
