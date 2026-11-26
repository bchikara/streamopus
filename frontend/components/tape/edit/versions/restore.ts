import { restoreVersion, type VersionSummary } from '@/lib/edit/versionsApi';
import type { Editor } from '../editor';

/** A version's name as shown: automatic ones have none. */
export const versionTitle = (v: Pick<VersionSummary, 'name'>) => v.name || 'Saved automatically';

/**
 * Puts a whole version back: saves what is waiting, lets the server keep the edit as it is now as a
 * version, then shows the chosen one as one undo step. True when it was restored.
 */
export async function restoreWholeVersion(editor: Editor, v: VersionSummary): Promise<boolean> {
  const { store } = editor;
  const flushed = await store.flush();
  const r = flushed.ok ? await restoreVersion(editor.editId, v.id) : { message: 'Your latest changes are not saved yet. Try again in a moment.' };
  if (!r.doc) { store.say(r.message ?? 'Could not restore it.'); return false; }
  store.commit(r.doc, `Restored “${versionTitle(v)}”`);
  store.say(`Restored “${versionTitle(v)}”. What you had is kept as a version, and Undo brings it back.`);
  return true;
}
