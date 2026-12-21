'use client';

import { api } from '@/lib/api';
import { useToast } from '@/contexts/ToastContext';
import { refreshShows } from './data';
import { trashedOf, useUndoDelete, type Trashed } from '@/lib/trash/useUndoDelete';

/** Rename and tidy-up actions for the home, each refreshing the call sheet and saying what happened. */
export function useHomeMutations() {
  const { showToast } = useToast();
  const undoToast = useUndoDelete();

  const run = async (fn: () => Promise<boolean>, fail: string) => {
    try { if (await fn()) { refreshShows(); return true; } } catch { /* reported below */ }
    showToast('error', fail);
    return false;
  };
  const renameShow = (id: string, name: string) => run(async () => Boolean((await api.patch(`/api/projects/${id}`, { name })).success), 'Could not rename that show.');
  const renameTake = (id: string, name: string) => run(async () => Boolean((await api.patch(`/api/recordings/${id}`, { name })).success), 'Could not rename that take.');
  const deleteShows = async (ids: string[]) => {
    const moved: Trashed[] = [];
    for (const id of ids) {
      // A deleted show waits in the Trash for 30 days with its recordings; Undo brings it straight back.
      try { const t = trashedOf(await api.delete(`/api/projects/${id}`)); if (t) moved.push(t); } catch { /* counted below */ }
    }
    refreshShows();
    if (moved.length === ids.length) undoToast(`${moved.length} empty show${moved.length === 1 ? '' : 's'}`, moved, refreshShows);
    else showToast('error', `Removed ${moved.length} of ${ids.length}. Try the rest again.`);
  };
  return { renameShow, renameTake, deleteShows };
}
