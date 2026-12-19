import { loadSource, type BinItem, type EditSource } from '@/lib/edit/api';
import { spoken } from '@/lib/edit/doc';
import { addSource, addSourceAtIndex, replaceClip, type Placed } from '@/lib/edit/sources';
import { addImage, replaceWithImage } from '@/lib/edit/images';
import type { Editor } from '../editor';

/**
 * The media bin's commands (lib/edit/sources.ts), each one named undo step.
 * The recording's files are fetched once and given to the player first, so
 * the new clip plays the moment it lands on the timeline.
 */

export const MEDIA_PANEL = 'media';
/** Drag data for a bin item dropped on the timeline. */
export const BIN_DRAG = 'application/x-cue-recording';

/** What a bin item plays, from the page's own list or fetched; a plain reason when it cannot be used yet. */
async function sourceOf(editor: Editor, item: Pick<BinItem, 'id' | 'name'>): Promise<EditSource | string> {
  const have = editor.sources.added.get(item.id);
  if (have) return have;
  const r = await loadSource(editor.editId, item.id);
  if ('message' in r) return r.message;
  editor.sources.use(r.source);
  return r.source;
}

function land(editor: Editor, placed: Placed | null, label: string, empty: string): boolean {
  if (!placed) { editor.store.say(empty); return false; }
  editor.store.commit(placed.doc, label);
  editor.player.seek(placed.at);
  return true;
}

const allUsed = (name: string) => `All of ${name} is already in the edit.`;

export type Where = 'playhead' | 'end' | { index: number };

/** Adds what is not in the edit yet of a take or file: at the playhead (insert), at the end, or before the clip at `index`. */
export async function addFromBin(editor: Editor, item: Pick<BinItem, 'id' | 'name' | 'own'>, where: Where): Promise<boolean> {
  const { store } = editor;
  if (item.own) {
    // The take itself: what was cut from it comes back from its cut points; adding it again would play moments twice.
    store.say('This is the take the edit was made from. Bring cut parts back from the cut points on the timeline.');
    return false;
  }
  const source = await sourceOf(editor, item);
  if (typeof source === 'string') { store.say(source); return false; }
  const doc = store.current();
  if (source.still) {
    // A picture is a 5 s image clip, and may be added as often as wanted (lib/edit/images.ts).
    const img = addImage(doc, item.id, typeof where === 'object' ? where : where === 'end' ? 'end' : { edited: editor.player.time });
    const ok = land(editor, img, `Added ${item.name} (${spoken(img?.seconds ?? 0)})`, 'This edit holds as many files as it can.');
    if (ok && img) editor.select({ kind: 'clip', id: img.clipId });
    return ok;
  }
  const placed = typeof where === 'object' ? addSourceAtIndex(doc, item.id, source.duration, where.index)
    : addSource(doc, item.id, source.duration, where === 'end' ? 'end' : { edited: editor.player.time });
  return land(editor, placed, `Added ${item.name}${placed ? ` (${spoken(placed.seconds)})` : ''}`, allUsed(item.name));
}

/** Puts a take or file in the place of the selected clip, at the clip's length when it is long enough. */
export async function replaceFromBin(editor: Editor, item: Pick<BinItem, 'id' | 'name' | 'own'>): Promise<boolean> {
  const { store, selection } = editor;
  if (selection?.kind !== 'clip') { store.say('Select a clip on the timeline to replace it.'); return false; }
  if (item.own) { store.say('Pick another take or file to replace this clip with.'); return false; }
  const source = await sourceOf(editor, item);
  if (typeof source === 'string') { store.say(source); return false; }
  if (source.still) {
    const img = replaceWithImage(store.current(), selection.id, item.id);
    return land(editor, img, `Replaced a clip with ${item.name}`, `That clip already shows ${item.name}.`);
  }
  const placed = replaceClip(store.current(), selection.id, item.id, source.duration);
  if (!placed) { store.say(editor.store.current().clips.some((c) => c.id === selection.id) ? `That clip already plays ${item.name}, or all of it is in the edit.` : 'That clip is gone.'); return false; }
  const ok = land(editor, placed, `Replaced a clip with ${item.name}`, allUsed(item.name));
  if (ok && placed.shorter) store.say(`${item.name} is shorter than the clip, so all of it was used and the rest closed up.`);
  return ok;
}
