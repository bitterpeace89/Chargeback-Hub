import { csvCell } from './lib/csv';

interface ExportColumn {
  key: string;
  label: string;
  format?: (value: unknown) => string;
}

interface ExportOptions {
  filename: string;
  title: string;
  columns: ExportColumn[];
  rows: Record<string, unknown>[];
  subtitle?: string;
}

function getCellValue(col: ExportColumn, row: Record<string, unknown>): string {
  const raw = row[col.key];
  if (raw == null) return '';
  if (col.format) return col.format(raw);
  return String(raw);
}

export function exportCSV({ filename, columns, rows }: ExportOptions): void {
  const header = columns.map(c => csvCell(c.label)).join(',');
  const body = rows.map(row =>
    columns.map(col => csvCell(getCellValue(col, row))).join(',')
  );

  const csv = [header, ...body].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(blob, `${filename}.csv`);
}

export async function exportPDF({ filename, title, columns, rows, subtitle }: ExportOptions): Promise<void> {
  // Loaded on demand: the PDF libraries are large and only needed when someone exports.
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ orientation: 'landscape' });

  doc.setFontSize(16);
  doc.text(title, 14, 18);

  if (subtitle) {
    doc.setFontSize(10);
    doc.setTextColor(120);
    doc.text(subtitle, 14, 26);
    doc.setTextColor(0);
  }

  const startY = subtitle ? 32 : 26;

  autoTable(doc, {
    startY,
    head: [columns.map(c => c.label)],
    body: rows.map(row => columns.map(col => getCellValue(col, row))),
    styles: { fontSize: 8, cellPadding: 3 },
    headStyles: { fillColor: [0, 120, 109], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [240, 247, 246] },
    margin: { left: 14, right: 14 },
  });

  doc.setFontSize(7);
  doc.setTextColor(160);
  doc.text(
    `Generated ${new Date().toLocaleString()} — Cribl Chargeback Hub`,
    14,
    doc.internal.pageSize.height - 8,
  );

  doc.save(`${filename}.pdf`);
}

function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
