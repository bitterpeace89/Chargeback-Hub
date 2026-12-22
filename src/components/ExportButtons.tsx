import { Button } from '@capra/core';

interface ExportButtonsProps {
  onCSV: () => void;
  onPDF: () => void;
}

export function ExportButtons({ onCSV, onPDF }: ExportButtonsProps) {
  return (
    <div className="export-buttons">
      <Button size="sm" variant="secondary" onClick={onCSV}>Export CSV</Button>
      <Button size="sm" variant="secondary" onClick={onPDF}>Export PDF</Button>
    </div>
  );
}
