import type { ReactNode } from 'react';
import { Modal } from '@capra/core';

/**
 * Promise-based confirmation, built on Capra's imperative `Modal.danger`/`Modal.warning` API
 * (`onConfirm` fires only on confirm; `closed` resolves whether confirmed, cancelled, or
 * dismissed). Use for destructive or hard-to-reverse actions per AGENTS.md's confirmation rules.
 */
export function confirmAction(options: {
  title: string;
  content: ReactNode;
  confirmButtonText?: string;
  cancelButtonText?: string;
  appearance?: 'danger' | 'warning';
}): Promise<boolean> {
  const { appearance = 'danger', ...rest } = options;
  return new Promise((resolve) => {
    let confirmed = false;
    const { closed } = Modal[appearance]({ ...rest, onConfirm: () => { confirmed = true; } });
    void closed.then(() => resolve(confirmed));
  });
}
