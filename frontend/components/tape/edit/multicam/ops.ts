import { anglesOf, angleSections, clearAngles, cutTo, EVERYONE, isMulticam, removeAngle, switchAt, type Angle } from '@/lib/edit/angles';
import { editedToSource, rangeAt, type SourceRange } from '@/lib/edit/doc';
import { angleChannelId, channelId } from '@/lib/edit/player/channel';
import type { EditSource } from '@/lib/edit/api';
import type { Editor } from '../editor';

/**
 * The multicam commands (lib/edit/angles.ts) as the editor runs them: on the source under the
 * playhead, each one a single named undo step. Cut and switch (1-9, a click on an angle) cuts at the
 * playhead; Switch (Alt/Option+1-9, Option-click) changes the shot under the playhead, or the shot
 * picked on the Camera row, without a cut (Final Cut's and DaVinci's two modes).
 */

/** An angle with the preview channel that plays it. */
export type LiveAngle = Angle & { channel: string };

export interface Here { at: number; range: SourceRange; source: EditSource | null; src: string | null; angles: LiveAngle[] }

/** The angles of one source's people, with their channels. */
export function liveAngles(source: EditSource, editor: Editor, src: string | null): LiveAngle[] {
  return anglesOf(source.people, editor.store.doc).map((a) => ({ ...a, channel: a.index === 0 ? channelId(a.personId, 'camera', src) : angleChannelId(a.personId, a.index, src) }));
}

/** The source under the playhead: its stretch of the source axis and its angles (none when it is not multicam). */
export function here(editor: Editor, edited = editor.player.time): Here {
  const doc = editor.store.doc;
  const at = editedToSource(doc, edited);
  const range = rangeAt(doc, editor.source.duration, at);
  const s = editor.sources.at(at);
  const angles = s.source && isMulticam(s.source) ? liveAngles(s.source, editor, s.id) : [];
  return { at, range, source: s.source, src: s.id, angles };
}

const nameOf = (angles: ReadonlyArray<Angle>, cam: string) => (cam === EVERYONE ? 'the layout' : angles.find((a) => a.cam === cam)?.label ?? 'a camera');

/** Cut to `cam` at the playhead (`switch`: change the shot there instead). False when the take has no angles. */
export function cutAngle(editor: Editor, cam: string, mode: 'cut' | 'switch' = 'cut'): boolean {
  const h = here(editor);
  if (h.angles.length === 0) return false;
  const doc = editor.store.current();
  const picked = editor.selection?.kind === 'angle' ? (doc.angles ?? []).find((a) => editor.selection?.kind === 'angle' && a.id === editor.selection.id) : undefined;
  const next = mode === 'cut' ? cutTo(doc, h.at, cam) : switchAt(doc, picked ? picked.at : h.at, cam, h.range.at);
  if (next) editor.store.commit(next, `${mode === 'cut' ? 'Cut' : 'Switched'} to ${nameOf(h.angles, cam)}`);
  return true;
}

/** The angle a number key means here: 1-9, 0 for the layout. */
export function angleByKey(editor: Editor, key: number): string | null {
  if (key === 0) return EVERYONE;
  return here(editor).angles.find((a) => a.key === key)?.cam ?? null;
}

export function deleteAngle(editor: Editor, id: string): void {
  const next = removeAngle(editor.store.current(), id);
  if (next) editor.store.commit(next, 'Removed a camera switch');
}

/** Removes every switch of the source under the playhead. */
export function clearHere(editor: Editor): void {
  const { range } = here(editor);
  const next = clearAngles(editor.store.current(), range.at, range.end);
  if (next) editor.store.commit(next, 'Cleared the camera switches');
}

/** How many switches the source under the playhead has. */
export const switchesHere = (editor: Editor): number => {
  const { range } = here(editor);
  return angleSections(editor.store.doc, range.at, range.end).filter((s) => s.id !== null).length;
};
