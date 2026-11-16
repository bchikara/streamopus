'use client';

import { api } from '@/lib/api';
import { useToast } from '@/contexts/ToastContext';
import { refreshShows } from './data';

/** Rename and tidy-up actions for the home, each refreshing the call sheet and saying what happened. */
export function useHomeMutations() {
  const { showToast } = useToast();

  const run = async (fn: () => Promise<boolean>, fail: string) => {
    try { if (await fn()) { refreshShows(); return true; } } catch { /* reported below */ }
    showToast('error', fail);
    return false;
  };
  const renameShow = (id: string, name: string) => run(async () => Boolean((await api.patch(`/api/projects/${id}`, { name })).success), 'Could not rename that show.');
  const renameTake = (id: string, name: string) => run(async () => Boolean((await api.patch(`/api/recordings/${id}`, { name })).success), 'Could not rename that take.');
  const deleteShows = async (ids: string[]) => {
    let done = 0;
    for (const id of ids) {
      // Deleting a show also removes its recordings and their stored files.
      try { if ((await api.delete(`/api/projects/${id}`)).success) done += 1; } catch { /* counted below */ }
    }
    refreshShows();
    showToast(done === ids.length ? 'success' : 'error', done === ids.length ? `Removed ${done} empty show${done === 1 ? '' : 's'}.` : `Removed ${done} of ${ids.length}. Try the rest again.`);
  };
  return { renameShow, renameTake, deleteShows };
}
