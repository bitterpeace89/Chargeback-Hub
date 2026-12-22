import { useMemo, useSyncExternalStore } from 'react';

interface Entry {
  message: string;
  tabs?: string[];
}

const issues = new Map<string, Entry>();
const listeners = new Set<() => void>();
let snapshot: Entry[] = [];

function emit() {
  snapshot = [...issues.values()];
  listeners.forEach((l) => l());
}

/** Record (or clear, with null) a data-loading problem under `key`. `tabs` limits which tabs show it; the Summary always shows everything. */
export function setIssue(key: string, message: string | null, tabs?: string[]): void {
  if (message === null) {
    if (issues.delete(key)) emit();
    return;
  }
  const existing = issues.get(key);
  if (existing && existing.message === message && (existing.tabs ?? []).join() === (tabs ?? []).join()) return;
  issues.set(key, { message, tabs });
  emit();
}

export function clearIssues(): void {
  if (issues.size === 0) return;
  issues.clear();
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useIssues(tab?: string): string[] {
  const entries = useSyncExternalStore(subscribe, () => snapshot);
  return useMemo(
    () => [...new Set(entries.filter((e) => !e.tabs || !tab || tab === 'summary' || e.tabs.includes(tab)).map((e) => e.message))],
    [entries, tab],
  );
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
