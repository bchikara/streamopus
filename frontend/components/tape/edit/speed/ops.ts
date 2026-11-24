import { clipLength, locate, setHold, spans, spoken, totalLength, type EditDoc } from '@/lib/edit/doc';
import { isFreeze, speedLabel } from '@/lib/edit/clipTime';
import { addFreeze, setReverse, setSpeed, timingOf, type Target } from '@/lib/edit/speedOps';
import type { Editor } from '../editor';

/**
 * Speed, reverse and freeze frame commands (rules in lib/edit/speedOps.ts). Each is one named undo step.
 * They work on what is selected: a range of the timeline, else the selected clip, else the clip under the
 * playhead (iMovie and Premiere change the selected clips; with nothing selected iMovie uses the clip
 * under the playhead).
 */

export interface SpeedTarget { target: Target; /** How the menu names it. */ name: string; freezeId: string | null }

export function speedTarget(editor: Editor): SpeedTarget | null {
  const { selection, store, player } = editor;
  const doc = store.doc;
  if (selection?.kind === 'range' && Math.abs(selection.to - selection.from) > 0.05) return { target: { kind: 'range', from: selection.from, to: selection.to }, name: 'the selected part', freezeId: null };
  const all = spans(doc);
  const hit = selection?.kind === 'clip' ? all.find((s) => s.clip.id === selection.id) : (() => { const h = locate(doc, player.time); return h ? all[h.index] : undefined; })();
  if (!hit) return null;
  const where = `${hit.index + 1} of ${all.length}`;
  const name = selection?.kind === 'clip' ? `clip ${where}` : `the clip at the playhead (${where})`;
  return { target: { kind: 'clips', ids: [hit.clip.id] }, name, freezeId: isFreeze(hit.clip) ? hit.clip.id : null };
}

/** After a change to a range, the range that now holds it: only what was inside changed length, so its end moved by the change. */
function reselect(editor: Editor, before: EditDoc, next: EditDoc, t: Target): void {
  if (t.kind !== 'range') return;
  const from = Math.min(t.from, t.to);
  const to = Math.max(t.from, t.to) + totalLength(next) - totalLength(before);
  editor.select({ kind: 'range', from, to: Math.max(from, Math.min(totalLength(next), to)) });
}

export function applySpeed(editor: Editor, speed: number): void {
  const st = speedTarget(editor);
  if (!st) return;
  const doc = editor.store.doc;
  const next = setSpeed(doc, st.target, speed);
  if (!next) return;
  editor.store.commit(next, `Speed ${speedLabel(speed)}`);
  reselect(editor, doc, next, st.target);
}

export function applyReverse(editor: Editor, on: boolean): void {
  const st = speedTarget(editor);
  if (!st) return;
  const doc = editor.store.doc;
  const next = setReverse(doc, st.target, on);
  if (!next) return;
  editor.store.commit(next, on ? 'Reversed' : 'Played forwards');
  reselect(editor, doc, next, st.target);
}

/** Holds the picture at the playhead for 3 s and selects the freeze frame. */
export function freezeAtPlayhead(editor: Editor): void {
  const made = addFreeze(editor.store.doc, editor.player.time);
  if (!made) { editor.store.say('Move the playhead onto the edit to freeze a frame.'); return; }
  const clip = made.doc.clips.find((c) => c.id === made.id);
  editor.store.commit(made.doc, `Freeze frame ${spoken(clip ? clipLength(clip) : 3)}`);
  editor.select({ kind: 'clip', id: made.id });
}

export function setFreezeLength(editor: Editor, id: string, sec: number): void {
  const next = setHold(editor.store.doc, id, sec);
  if (next) editor.store.commit(next, `Freeze frame ${spoken(sec)}`);
}

export const timingNow = (editor: Editor, st: SpeedTarget) => timingOf(editor.store.doc, st.target);
