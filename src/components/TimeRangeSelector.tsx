import { useMemo } from 'react';
import { Text, ToggleButtonGroup, type Key } from '@capra/core';

export type TimeRange = '1d' | '7d' | '14d' | '1m' | '3m' | '6m' | '1y';

export const TIME_RANGES: { key: TimeRange; label: string; days: number }[] = [
  { key: '1d', label: '1D', days: 1 },
  { key: '7d', label: '7D', days: 7 },
  { key: '14d', label: '14D', days: 14 },
  { key: '1m', label: '1M', days: 30 },
  { key: '3m', label: '3M', days: 90 },
  { key: '6m', label: '6M', days: 180 },
  { key: '1y', label: '1Y', days: 365 },
];

interface TimeRangeSelectorProps {
  value: TimeRange;
  onChange: (range: TimeRange) => void;
}

export function TimeRangeSelector({ value, onChange }: TimeRangeSelectorProps) {
  const items = useMemo(() =>
    TIME_RANGES.map(range => ({
      key: range.key,
      text: range.label,
    })),
    []
  );

  const handleSelectionChange = (keys: Set<Key>) => {
    const selected = Array.from(keys)[0] as TimeRange;
    if (selected) {
      onChange(selected);
    }
  };

  const end = new Date();
  const start = new Date(end.getTime() - getTimeRangeDays(value) * 24 * 60 * 60 * 1000);
  const formatDay = (d: Date) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0, whiteSpace: 'nowrap' }}>
      <Text variant="body-sm-normal" color="tertiary">{formatDay(start)} – {formatDay(end)}</Text>
      <ToggleButtonGroup
        aria-label="Time range"
        size="sm"
        selectionMode="single"
        disallowEmptySelection
        selectedKeys={new Set([value])}
        onSelectionChange={handleSelectionChange}
        items={items}
      />
    </div>
  );
}

export function getTimeRangeDays(range: TimeRange): number {
  return TIME_RANGES.find(r => r.key === range)?.days ?? 7;
}

export function getTimeRangeMs(range: TimeRange): { startTime: number; endTime: number } {
  const days = getTimeRangeDays(range);
  const endTime = Date.now();
  const startTime = endTime - days * 24 * 60 * 60 * 1000;
  return { startTime, endTime };
}

export type TimeRangeKey = TimeRange;
