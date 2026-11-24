import { addToList, chaptersInEdit, moveInList, removeFromList, renameInList, takeMoment, type EditChapter } from '@/lib/edit/chapters';
import type { MarkerColor } from '@/lib/edit/doc';
import { addMarker, markersOf, moveMarker, nextStop, placedMarkers, removeMarker, updateMarker } from '@/lib/edit/markers';
import { timecode } from '@/lib/edit/timeline';
import type { Editor } from '../editor';

/**
 * Commands on markers and chapters, the same from the keyboard, the strip
 * under the ruler and the Chapters panel. A marker change is one undo step
 * of the edit; a chapter change is saved to its take (lib/edit/chapters.ts).
 */

/** The side panel listing chapters and markers (its id in panels.ts). */
export const MARKS_PANEL = 'chapters';

export const chaptersOf = (editor: Editor): EditChapter[] => chaptersInEdit(editor.store.doc, editor.marks.lists).shown;
const markerName = (editor: Editor, id: string) => markersOf(editor.store.doc, editor.marks.studio).find((m) => m.id === id)?.label ?? 'marker';

/** M: a marker at the playhead, picked so it can be named right away. */
export function addMarkerHere(editor: Editor): string | null {
  const made = addMarker(editor.store.doc, editor.marks.studio, editor.player.time, `Marker ${markersOf(editor.store.doc, editor.marks.studio).length + 1}`);
  if (!made) { editor.store.say('An edit can hold up to 500 markers.'); return null; }
  editor.store.commit(made.doc, 'Added a marker');
  editor.store.say(`Marker at ${timecode(editor.player.time)}. Press Enter on it to name it.`);
  editor.select({ kind: 'marker', id: made.id });
  return made.id;
}

export function setMarker(editor: Editor, id: string, patch: { label?: string; color?: MarkerColor }): void {
  const next = updateMarker(editor.store.doc, editor.marks.studio, id, patch);
  if (next) editor.store.commit(next, patch.color ? 'Recoloured a marker' : `Renamed a marker to ${patch.label}`);
}

export function placeMarker(editor: Editor, id: string, edited: number): void {
  const next = moveMarker(editor.store.doc, editor.marks.studio, id, edited);
  if (next) editor.store.commit(next, `Moved ${markerName(editor, id)}`);
}

export function deleteMarker(editor: Editor, id: string): void {
  const name = markerName(editor, id);
  const next = removeMarker(editor.store.doc, editor.marks.studio, id);
  if (!next) return;
  editor.store.commit(next, `Deleted ${name}`);
  editor.select(null);
}

/** Jumps to the next or previous marker or chapter. */
export function jumpMark(editor: Editor, dir: 1 | -1): void {
  const times = [...placedMarkers(editor.store.doc, editor.marks.studio).map((m) => m.edited), ...chaptersOf(editor).map((c) => c.edited)];
  const to = nextStop(times, editor.player.time, dir);
  if (to === null) { editor.store.say(dir === 1 ? 'No marker or chapter after the playhead.' : 'No marker or chapter before the playhead.'); return; }
  editor.player.pause();
  editor.player.seek(to);
}

/** C: a chapter starting at the playhead, in the take that moment comes from. */
export async function addChapterHere(editor: Editor, title?: string): Promise<void> {
  const at = takeMoment(editor.store.doc, editor.source.duration, editor.source.recordingId, editor.player.time);
  if (!at) return;
  const count = chaptersOf(editor).length;
  await editor.marks.change(at.recordingId, (list) => addToList(list, at.start, title ?? `Chapter ${count + 1}`), `Chapter added at ${timecode(editor.player.time)}`);
}

const find = (editor: Editor, key: string) => chaptersOf(editor).find((c) => c.key === key);

export async function renameChapter(editor: Editor, key: string, title: string): Promise<void> {
  const c = find(editor, key);
  if (c && title.trim() !== c.title) await editor.marks.change(c.recordingId, (list) => renameInList(list, c.id, title), `Renamed to ${title.trim()}`);
}

/** Moves a chapter's start to an EDITED time; it must stay in its own take. */
export async function moveChapter(editor: Editor, key: string, edited: number): Promise<void> {
  const c = find(editor, key);
  const at = takeMoment(editor.store.doc, editor.source.duration, editor.source.recordingId, edited);
  if (!c || !at) return;
  if (at.recordingId !== c.recordingId) { editor.store.say(`"${c.title}" belongs to another take. Drop it on a part of that take, or add a new chapter here.`); return; }
  await editor.marks.change(c.recordingId, (list) => moveInList(list, c.id, at.start), `Moved ${c.title} to ${timecode(edited)}`);
}

export async function deleteChapter(editor: Editor, key: string): Promise<void> {
  const c = find(editor, key);
  if (!c) return;
  if (await editor.marks.change(c.recordingId, (list) => removeFromList(list, c.id), `Deleted ${c.title}`)) editor.select(null);
}
