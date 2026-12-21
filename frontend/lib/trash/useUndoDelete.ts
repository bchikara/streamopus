'use client';

import { useCallback } from 'react';
import { useToast } from '@/contexts/ToastContext';
import { trashApi, type TrashKind } from './api';

/**
 * Right after a delete: "Moved to the Trash. Undo" in the toast (Gmail's
 * undo, Linear's deleted-issue toast, Drive's "Moved to trash"). Deleting
 * never asks twice because it can be undone here for 10 seconds, and from
 * Library > Trash for 30 days. Undo restores on the server and says so; a
 * failed undo says where to restore it instead.
 */

const UNDO_MS = 10_000;

export interface Trashed { kind: TrashKind; id: string }

/** Reads the `trashed` part of a delete's answer, when the server moved it to the Trash. */
export function trashedOf(body: unknown): Trashed | null {
  const t = (body as { trashed?: { kind?: unknown; id?: unknown } } | null)?.trashed;
  return t && typeof t.kind === 'string' && typeof t.id === 'string' ? { kind: t.kind as TrashKind, id: t.id } : null;
}

export function useUndoDelete() {
  const { showToast } = useToast();
  return useCallback((what: string, items: Trashed[], onRestored?: () => void) => {
    if (!items.length) return;
    const undo = async () => {
      const results = await Promise.all(items.map((i) => trashApi.restore(i.kind, i.id)));
      if (results.every((r) => r.ok)) { showToast('success', `Restored ${what}.`); onRestored?.(); }
      else showToast('error', 'Could not undo. Restore it from Library > Trash.');
    };
    showToast('info', `Moved ${what} to the Trash.`, UNDO_MS, { label: 'Undo', onClick: () => { void undo(); } });
  }, [showToast]);
}
