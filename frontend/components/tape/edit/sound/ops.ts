import { rangeAt, type EditDoc, type EditSound } from '@/lib/edit/doc';
import { isTakeSound } from '@/lib/edit/clipAudio';
import { addBookend, addSound, copySound, loopUntil, MAX_SOUNDS, removeSound, splitSound, type SoundAsset } from '@/lib/edit/sounds';
import { timecode } from '@/lib/edit/timeline';
import type { Editor } from '../editor';
import { soundBySrc } from './library';

/**
 * Commands on an edit's music and effects. Each is one named undo step and
 * behaves the same from the Sound panel, the timeline and the keyboard.
 */

/** The side panel for sound (its id in panels.ts). */
export const SOUND_PANEL = 'sound';
const FULL = `An edit can hold up to ${MAX_SOUNDS} sounds. Delete one first.`;

export const findSound = (editor: Editor, id: string) => editor.store.doc.sounds.find((s) => s.id === id);
/**
 * How long the sound's file is (for trimming): from the library, else as far as it is used. A detached
 * clip sound (lib/edit/clipAudio.ts) may reach to the end of its source, given the editor.
 */
export function fileLength(s: EditSound, editor?: Editor): number {
  if (isTakeSound(s)) return editor ? rangeAt(editor.store.doc, editor.source.duration, s.start).end : s.end;
  return soundBySrc(s.src)?.duration ?? s.end;
}

export function pickSound(editor: Editor, id: string, seek = false): void {
  editor.select({ kind: 'sound', id });
  editor.show(SOUND_PANEL);
  const s = findSound(editor, id);
  if (seek && s && (editor.player.time < s.at || editor.player.time > s.at + s.end - s.start)) editor.player.seek(Math.min(s.at, editor.player.length));
}

function placed(editor: Editor, made: { doc: EditDoc; id: string } | null, label: string, said: string): void {
  if (!made) { editor.store.say(FULL); return; }
  editor.store.commit(made.doc, label);
  editor.store.say(said);
  editor.select({ kind: 'sound', id: made.id });
}

/** Drops a library sound at the playhead. */
export function addAtPlayhead(editor: Editor, asset: SoundAsset): void {
  const at = editor.player.time;
  placed(editor, addSound(editor.store.doc, asset, at), `Added ${asset.name}`, `Added ${asset.name} at ${timecode(at)}`);
}

export function addAsBookend(editor: Editor, asset: SoundAsset, which: 'intro' | 'outro'): void {
  placed(editor, addBookend(editor.store.doc, asset, which), `Added ${asset.name} as the ${which}`, which === 'intro' ? `${asset.name} plays at the start and fades into the speech` : `${asset.name} fades in at the end and finishes with the edit`);
}

export function deleteSound(editor: Editor, id: string): void {
  const s = findSound(editor, id);
  const next = removeSound(editor.store.doc, id);
  if (!s || !next) return;
  editor.store.commit(next, `Deleted ${s.name}`);
  editor.select(null);
}

export function duplicateSound(editor: Editor, id: string): void {
  const s = findSound(editor, id);
  if (!s) return;
  const made = copySound(editor.store.doc, s);
  placed(editor, made, `Duplicated ${s.name}`, `Duplicated ${s.name}`);
}

/** Splits the selected sound at the playhead. True when it did. */
export function splitSoundAtPlayhead(editor: Editor, id: string): boolean {
  const s = findSound(editor, id);
  const made = s ? splitSound(editor.store.doc, id, editor.player.time) : null;
  if (!s || !made) return false;
  editor.store.commit(made.doc, `Split ${s.name}`);
  editor.select({ kind: 'sound', id: made.id });
  return true;
}

/** Repeats the sound back to back until the playhead (when the playhead is past it) or the end of the edit. */
export function loopToFill(editor: Editor, id: string): void {
  const s = findSound(editor, id);
  if (!s) return;
  const end = s.at + s.end - s.start;
  const until = editor.player.time > end + 0.5 ? editor.player.time : editor.player.length;
  const r = loopUntil(editor.store.doc, id, until);
  if (!r) { editor.store.say('It already reaches that far.'); return; }
  if ('tooMany' in r) { editor.store.say(`That needs ${r.tooMany} repeats; an edit holds up to ${MAX_SOUNDS} sounds. Use a longer file or loop a shorter stretch.`); return; }
  editor.store.commit(r.doc, `Looped ${s.name}`);
  editor.store.say(`Repeated ${s.name} ${r.count} more ${r.count === 1 ? 'time' : 'times'}, up to ${timecode(until)}`);
}

/** A change from the inspector: one named undo step when it changed anything. */
export function change(editor: Editor, next: EditDoc | null, label: string): void {
  if (next) editor.store.commit(next, label);
}
