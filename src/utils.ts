import type { SearchJob } from './types';

/** CPU-seconds Cribl reports for a search job (billable if present), else its wall-clock duration; undefined if neither is known yet. */
export function jobCpuSeconds(job: SearchJob): number | undefined {
  const cpu = job.cpuMetrics?.billableCPUSeconds ?? job.cpuMetrics?.totalCPUSeconds;
  if (cpu !== undefined) return cpu;
  if (job.timeStarted && job.timeCompleted) return (job.timeCompleted - job.timeStarted) / 1000;
  return undefined;
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

export function formatNumber(num: number): string {
  if (num >= 1_000_000_000) {
    return `${(num / 1_000_000_000).toFixed(2)}B`;
  }
  if (num >= 1_000_000) {
    return `${(num / 1_000_000).toFixed(2)}M`;
  }
  if (num >= 1_000) {
    return `${(num / 1_000).toFixed(2)}K`;
  }
  return num.toLocaleString();
}

export function generateId(): string {
  return `cc_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
}

const GB = 1024 * 1024 * 1024;
const CREDITS_PER_GB = 1;
const CREDITS_PER_CPU_HOUR = 1;

export function bytesToCredits(bytes: number): number {
  return (bytes / GB) * CREDITS_PER_GB;
}

export function cpuSecondsToCredits(cpuSeconds: number): number {
  return (cpuSeconds / 3600) * CREDITS_PER_CPU_HOUR;
}

export function formatCredits(credits: number): string {
  if (credits >= 1000) {
    return `${credits.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  }
  if (credits >= 1) {
    return credits.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  }
  return credits.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
