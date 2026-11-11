'use client';

import { gql } from '@apollo/client';
import { useApolloClient, useMutation } from '@apollo/client/react';
import { api } from '@/lib/api';
import { useToast } from '@/contexts/ToastContext';

const RENAME_SHOW = gql`mutation RenameShow($id: ID!, $name: String!) { updateProject(id: $id, input: { name: $name }) { success message } }`;
const RENAME_TAKE = gql`mutation RenameTake($id: ID!, $name: String!) { updateRecording(id: $id, input: { name: $name }) { success message } }`;

type Result = { success: boolean; message?: string };

/** Rename and tidy-up actions for the home, each refreshing the call sheet and saying what happened. */
export function useHomeMutations() {
  const { showToast } = useToast();
  const opts = { refetchQueries: ['HomeShows'] };
  const [renameShowM] = useMutation<{ updateProject: Result }>(RENAME_SHOW, opts);
  const [renameTakeM] = useMutation<{ updateRecording: Result }>(RENAME_TAKE, opts);
  const client = useApolloClient();

  const run = async (fn: () => Promise<boolean>, fail: string) => {
    try { if (await fn()) return true; } catch { /* reported below */ }
    showToast('error', fail);
    return false;
  };
  const renameShow = (id: string, name: string) => run(async () => !!(await renameShowM({ variables: { id, name } })).data?.updateProject.success, 'Could not rename that show.');
  const renameTake = (id: string, name: string) => run(async () => !!(await renameTakeM({ variables: { id, name } })).data?.updateRecording.success, 'Could not rename that take.');
  const deleteShows = async (ids: string[]) => {
    let done = 0;
    for (const id of ids) {
      // REST: deleting a show also removes its recordings and their stored files.
      try { if ((await api.delete(`/api/projects/${id}`)).success) done += 1; } catch { /* counted below */ }
    }
    await client.refetchQueries({ include: ['HomeShows'] });
    showToast(done === ids.length ? 'success' : 'error', done === ids.length ? `Removed ${done} empty show${done === 1 ? '' : 's'}.` : `Removed ${done} of ${ids.length}. Try the rest again.`);
  };
  return { renameShow, renameTake, deleteShows };
}
