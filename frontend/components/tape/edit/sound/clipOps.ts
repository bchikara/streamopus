import { detachedRowOf, detachSound, reattachSound } from '@/lib/edit/clipAudio';
import { MAX_SOUNDS } from '@/lib/edit/sounds';
import type { Editor } from '../editor';
import { SOUND_PANEL } from './ops';

/**
 * Commands on a clip's own sound, each one named undo step: detach it into a row of its own and
 * put it back (lib/edit/clipAudio.ts). Used by the clip sound card and the timeline.
 */

const clipNo = (editor: Editor, id: string) => editor.store.doc.clips.findIndex((c) => c.id === id) + 1;

/** Turns a clip's sound into its own row and selects the row (Clipchamp and CapCut select what was made). */
export function detachClipSound(editor: Editor, clipId: string): void {
  const made = detachSound(editor.store.doc, clipId);
  if (!made) {
    editor.store.say(editor.store.doc.sounds.length >= MAX_SOUNDS ? `An edit can hold up to ${MAX_SOUNDS} sounds. Delete one first.` : 'This clip\'s sound is already detached.');
    return;
  }
  const n = clipNo(editor, clipId);
  editor.store.commit(made.doc, `Detached the sound of clip ${n}`);
  editor.store.say(`The sound of clip ${n} is its own row now: move it, trim it or delete it. Its picture plays silent.`);
  editor.select({ kind: 'sound', id: made.id });
  editor.show(SOUND_PANEL);
}

/** Puts a detached sound back on its clip (`id`: the row or the clip). */
export function reattachClipSound(editor: Editor, id: string): void {
  const row = editor.store.doc.sounds.find((s) => s.id === id) ?? detachedRowOf(editor.store.doc, id);
  const clipId = row?.clip ?? id;
  const next = reattachSound(editor.store.doc, id);
  if (!next) return;
  const n = clipNo(editor, clipId);
  editor.store.commit(next, n > 0 ? `Put the sound back on clip ${n}` : 'Put the sound back on its clip');
  editor.store.say(n > 0 ? `Clip ${n} plays its own sound again.` : 'The sound plays from its clip again.');
  if (n > 0) editor.select({ kind: 'clip', id: clipId });
}
