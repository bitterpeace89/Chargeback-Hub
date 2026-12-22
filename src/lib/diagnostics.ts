import { useSyncExternalStore } from 'react';

const issues = new Map<string, string>();
const listeners = new Set<() => void>();
let snapshot: string[] = [];

function emit() {
  snapshot = [...new Set(issues.values())];
  listeners.forEach((l) => l());
}

/** Record (or clear, with null) a data-loading problem under `key` so the dashboard can show it. */
export function setIssue(key: string, message: string | null): void {
  if (message === null) {
    if (issues.delete(key)) emit();
    return;
  }
  if (issues.get(key) === message) return;
  issues.set(key, message);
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

export function useIssues(): string[] {
  return useSyncExternalStore(subscribe, () => snapshot);
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
