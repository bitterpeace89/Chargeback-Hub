import { useMemo, useState } from 'react';
import { Card, Text, Checkbox } from '@capra/core';
import {
  BarChart, Bar,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts';
import type { CostCenter, ConfigGroup } from '../types';
import type { GroupMetrics } from '../api';
import { formatBytes, formatNumber } from '../utils';

interface CostCenterChartsProps {
  costCenters: CostCenter[];
  allGroups: ConfigGroup[];
  groupMetrics: GroupMetrics[];
  /** Real search activity per cost center id (plus '__unassigned__'), from search job history. */
  searchUsage?: Record<string, { queryCount: number; searchSeconds: number }>;
}

const DARK_PALETTE = [
  '#3987e5', '#d95926', '#199e70', '#c98500',
  '#d55181', '#008300', '#9085e9', '#e66767',
];

const LIGHT_PALETTE = [
  '#2a78d6', '#eb6834', '#1baf7a', '#eda100',
  '#e87ba4', '#008300', '#6250d6', '#e34948',
];

function isDarkMode(): boolean {
  return document.body.classList.contains('dark');
}

interface CcEntry {
  id: string;
  name: string;
  color: string;
}

export function CostCenterCharts({ costCenters, allGroups, groupMetrics, searchUsage = {} }: CostCenterChartsProps) {
  const dark = isDarkMode();
  const palette = dark ? DARK_PALETTE : LIGHT_PALETTE;
  const metricsByGroup = useMemo(() => new Map(groupMetrics.map(m => [m.group, m])), [groupMetrics]);

  const ccEntries: CcEntry[] = useMemo(() => {
    const assignedGroupIds = new Set(costCenters.flatMap(cc => cc.groupIds || []));
    const unassignedGroups = allGroups.filter(g => !assignedGroupIds.has(g.id));

    const entries: CcEntry[] = costCenters.map((cc, i) => ({
      id: cc.id,
      name: cc.name,
      color: palette[i % palette.length],
    }));

    if (unassignedGroups.length > 0) {
      entries.push({
        id: '__unassigned__',
        name: 'Unassigned',
        color: palette[entries.length % palette.length],
      });
    }

    return entries;
  }, [costCenters, allGroups, palette]);

  const [hidden, setHidden] = useState<Set<string>>(new Set());

  const visible = useMemo(() => {
    const ids = new Set(ccEntries.map(e => e.id));
    for (const h of hidden) ids.delete(h);
    return ids;
  }, [ccEntries, hidden]);

  const toggleCC = (id: string) => {
    setHidden(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const barData = useMemo(() => {
    const assignedGroupIds = new Set(costCenters.flatMap(cc => cc.groupIds || []));
    const unassignedGroups = allGroups.filter(g => !assignedGroupIds.has(g.id));

    return ccEntries.map(entry => {
      let inBytes = 0;
      let outBytes = 0;
      let inEvents = 0;
      let outEvents = 0;

      const groups = entry.id === '__unassigned__'
        ? unassignedGroups
        : allGroups.filter(g => (costCenters.find(c => c.id === entry.id)?.groupIds || []).includes(g.id));

      for (const g of groups) {
        const m = metricsByGroup.get(g.id);
        inBytes += m?.inBytes ?? 0;
        outBytes += m?.outBytes ?? 0;
        inEvents += m?.inEvents ?? 0;
        outEvents += m?.outEvents ?? 0;
      }

      return {
        name: entry.name,
        id: entry.id,
        inBytes,
        outBytes,
        inEvents,
        outEvents,
      };
    }).filter(d => visible.has(d.id));
  }, [costCenters, allGroups, metricsByGroup, ccEntries, visible]);

  const searchBarData = useMemo(() => {
    return ccEntries.map(entry => ({
      name: entry.name,
      id: entry.id,
      queryCount: searchUsage[entry.id]?.queryCount ?? 0,
      searchSeconds: searchUsage[entry.id]?.searchSeconds ?? 0,
    })).filter(d => visible.has(d.id));
  }, [ccEntries, searchUsage, visible]);

  const hasSearchUsage = searchBarData.some(d => d.queryCount > 0 || d.searchSeconds > 0);

  if (ccEntries.length === 0) return null;

  const textColor = dark ? '#f0efec' : '#0b0b0b';
  const secondaryText = dark ? '#c3c2b7' : '#52514e';
  const gridColor = dark ? '#2c2c2a' : '#e1e0d9';
  const axisColor = dark ? '#383835' : '#c3c2b7';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* Legend / series toggle */}
      <Card>
        <Card.Content>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'center' }}>
            <Text variant="body-sm-semibold" color="secondary">Cost Centers:</Text>
            {ccEntries.map(entry => (
              <label key={entry.id} style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                <Checkbox
                  checked={visible.has(entry.id)}
                  onChange={() => toggleCC(entry.id)}
                />
                <span
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: 2,
                    background: entry.color,
                    flexShrink: 0,
                  }}
                />
                <Text variant="body-sm-normal">{entry.name}</Text>
              </label>
            ))}
          </div>
        </Card.Content>
      </Card>

      {/* Comparison bar chart */}
      <Card>
        <Card.Header>
          <Card.Title>Data in vs out by cost center</Card.Title>
        </Card.Header>
        <Card.Content>
          <ResponsiveContainer width="100%" height={Math.max(200, barData.length * 60 + 40)}>
            <BarChart
              data={barData}
              layout="vertical"
              margin={{ top: 8, right: 16, left: 8, bottom: 0 }}
              barGap={2}
              barSize={20}
            >
              <CartesianGrid stroke={gridColor} strokeWidth={1} horizontal={false} />
              <XAxis
                type="number"
                tickFormatter={(v: number) => formatBytes(v)}
                tick={{ fill: secondaryText, fontSize: 11 }}
                axisLine={{ stroke: axisColor }}
                tickLine={{ stroke: axisColor }}
              />
              <YAxis
                type="category"
                dataKey="name"
                tick={{ fill: textColor, fontSize: 12 }}
                axisLine={{ stroke: axisColor }}
                tickLine={false}
                width={120}
              />
              <Tooltip
                contentStyle={{
                  background: dark ? '#1a1a19' : '#fcfcfb',
                  border: `1px solid ${gridColor}`,
                  borderRadius: 6,
                  color: textColor,
                  fontSize: 12,
                }}
                formatter={(value, name) => [formatBytes(value as number), name === 'inBytes' ? 'Data In' : 'Data Out']}
                labelStyle={{ color: secondaryText }}
              />
              <Bar
                dataKey="inBytes"
                name="Data In"
                fill={palette[0]}
                radius={[0, 4, 4, 0]}
              />
              <Bar
                dataKey="outBytes"
                name="Data Out"
                fill={palette[1]}
                radius={[0, 4, 4, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </Card.Content>
      </Card>

      {/* Events comparison */}
      <Card>
        <Card.Header>
          <Card.Title>Events in vs out by cost center</Card.Title>
        </Card.Header>
        <Card.Content>
          <ResponsiveContainer width="100%" height={Math.max(200, barData.length * 60 + 40)}>
            <BarChart
              data={barData}
              layout="vertical"
              margin={{ top: 8, right: 16, left: 8, bottom: 0 }}
              barGap={2}
              barSize={20}
            >
              <CartesianGrid stroke={gridColor} strokeWidth={1} horizontal={false} />
              <XAxis
                type="number"
                tickFormatter={(v: number) => formatNumber(v)}
                tick={{ fill: secondaryText, fontSize: 11 }}
                axisLine={{ stroke: axisColor }}
                tickLine={{ stroke: axisColor }}
              />
              <YAxis
                type="category"
                dataKey="name"
                tick={{ fill: textColor, fontSize: 12 }}
                axisLine={{ stroke: axisColor }}
                tickLine={false}
                width={120}
              />
              <Tooltip
                contentStyle={{
                  background: dark ? '#1a1a19' : '#fcfcfb',
                  border: `1px solid ${gridColor}`,
                  borderRadius: 6,
                  color: textColor,
                  fontSize: 12,
                }}
                formatter={(value, name) => [formatNumber(value as number), name === 'inEvents' ? 'Events In' : 'Events Out']}
                labelStyle={{ color: secondaryText }}
              />
              <Bar
                dataKey="inEvents"
                name="Events In"
                fill={palette[2]}
                radius={[0, 4, 4, 0]}
              />
              <Bar
                dataKey="outEvents"
                name="Events Out"
                fill={palette[3]}
                radius={[0, 4, 4, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </Card.Content>
      </Card>

      {/* Search queries comparison */}
      {hasSearchUsage && (
        <Card>
          <Card.Header>
            <Card.Title>Search queries by cost center</Card.Title>
          </Card.Header>
          <Card.Content>
            <ResponsiveContainer width="100%" height={Math.max(200, searchBarData.length * 60 + 40)}>
              <BarChart
                data={searchBarData}
                layout="vertical"
                margin={{ top: 8, right: 16, left: 8, bottom: 0 }}
                barGap={2}
                barSize={20}
              >
                <CartesianGrid stroke={gridColor} strokeWidth={1} horizontal={false} />
                <XAxis
                  type="number"
                  tickFormatter={(v: number) => formatNumber(v)}
                  tick={{ fill: secondaryText, fontSize: 11 }}
                  axisLine={{ stroke: axisColor }}
                  tickLine={{ stroke: axisColor }}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  tick={{ fill: textColor, fontSize: 12 }}
                  axisLine={{ stroke: axisColor }}
                  tickLine={false}
                  width={120}
                />
                <Tooltip
                  contentStyle={{
                    background: dark ? '#1a1a19' : '#fcfcfb',
                    border: `1px solid ${gridColor}`,
                    borderRadius: 6,
                    color: textColor,
                    fontSize: 12,
                  }}
                  formatter={(value) => [formatNumber(value as number), 'Queries']}
                  labelStyle={{ color: secondaryText }}
                />
                <Bar
                  dataKey="queryCount"
                  name="Queries"
                  fill={palette[4]}
                  radius={[0, 4, 4, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </Card.Content>
        </Card>
      )}

      {/* Search time comparison */}
      {hasSearchUsage && (
        <Card>
          <Card.Header>
            <Card.Title>Search time by cost center</Card.Title>
          </Card.Header>
          <Card.Content>
            <ResponsiveContainer width="100%" height={Math.max(200, searchBarData.length * 60 + 40)}>
              <BarChart
                data={searchBarData}
                layout="vertical"
                margin={{ top: 8, right: 16, left: 8, bottom: 0 }}
                barGap={2}
                barSize={20}
              >
                <CartesianGrid stroke={gridColor} strokeWidth={1} horizontal={false} />
                <XAxis
                  type="number"
                  tickFormatter={(v: number) => `${formatNumber(v)}s`}
                  tick={{ fill: secondaryText, fontSize: 11 }}
                  axisLine={{ stroke: axisColor }}
                  tickLine={{ stroke: axisColor }}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  tick={{ fill: textColor, fontSize: 12 }}
                  axisLine={{ stroke: axisColor }}
                  tickLine={false}
                  width={120}
                />
                <Tooltip
                  contentStyle={{
                    background: dark ? '#1a1a19' : '#fcfcfb',
                    border: `1px solid ${gridColor}`,
                    borderRadius: 6,
                    color: textColor,
                    fontSize: 12,
                  }}
                  formatter={(value) => [`${formatNumber(value as number)}s`, 'Search Time']}
                  labelStyle={{ color: secondaryText }}
                />
                <Bar
                  dataKey="searchSeconds"
                  name="Search Time"
                  fill={palette[5]}
                  radius={[0, 4, 4, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </Card.Content>
        </Card>
      )}
    </div>
  );
}
