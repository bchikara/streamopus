'use client';

import { useSyncExternalStore } from 'react';
import { FRAME_SEC, locate, spans } from '@/lib/edit/doc';
import { cutNear, extendToPlayhead, rollCut, trimToPlayhead } from '@/lib/edit/trim';
import { labelOf, openSession, sessionDoc, setSessionDelta, stepSession, type TrimSession, type TrimTarget } from '@/lib/edit/trimSession';
import type { Editor } from '../editor';

/**
 * The trim in progress, shared by the timeline (drags, roll zones), the preview (the two-up, TwoUp.tsx) and the keys.
 * One at a time. `via`: 'drag' while a pointer drags a roll, slip or slide; 'edge' while a clip edge is dragged (the
 * drag itself changes the document, this only feeds the two-up); 'keys' for the precision trimmer opened with T, Y,
 * U or a double-click, which stays open until Enter keeps it or Escape gives it back. Every step previews the
 * document (useEditDoc preview) and keeping it is one undo step (settle).
 */

export type TrimVia = 'drag' | 'edge' | 'keys';
export interface LiveTrim { session: TrimSession; via: TrimVia }

let current: LiveTrim | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((fn) => fn());
const set = (next: LiveTrim | null) => { current = next; emit(); };
const subscribe = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; };
const read = () => current;

export const liveTrim = (): LiveTrim | null => current;
export function useLiveTrim(): LiveTrim | null {
  return useSyncExternalStore(subscribe, read, () => null);
}

function show(editor: Editor, s: TrimSession): void {
  if (!current) return;
  set({ ...current, session: s });
  const doc = sessionDoc(s, editor.source.duration);
  if (doc) editor.store.preview(doc); else editor.store.cancel();
}

/** Opens a trim from the last finished document. A trimmer already open is kept first. */
export function beginTrim(editor: Editor, target: TrimTarget, via: TrimVia): void {
  if (current) commitTrim(editor);
  set({ session: openSession(editor.store.base(), target), via });
  if (via === 'keys') editor.player.pause();
}

/** Moves the open trim to `delta` from where it started (EDITED seconds; SOURCE seconds for a slip). */
export function moveTrim(editor: Editor, delta: number): void {
  if (current) show(editor, setSessionDelta(current.session, delta, editor.source.duration));
}

export function stepTrim(editor: Editor, frames: number): void {
  if (current) show(editor, stepSession(current.session, frames, editor.source.duration));
}

/** For a clip edge drag: what the drag did, so the two-up can show it. */
export function followEdge(delta: number): void {
  if (current?.via === 'edge') set({ ...current, session: { ...current.session, delta } });
}

/** Keeps the trim as one undo step. */
export function commitTrim(editor: Editor): void {
  const was = current;
  if (!was) return;
  set(null);
  if (was.via === 'edge') return;
  if (Math.abs(was.session.delta) > 0.0005) editor.store.settle(labelOf(was.session)); else editor.store.cancel();
}

/** Gives the trim back: the document is as it was before it started. */
export function cancelTrim(editor: Editor): void {
  if (!current) return;
  set(null);
  editor.store.cancel();
  editor.store.say('Trim cancelled');
}

/** Switches what the open trimmer does (Roll, Ripple, Slip, Slide), from the start document again. */
export function switchTrim(editor: Editor, target: TrimTarget): void {
  if (!current) return;
  editor.store.cancel();
  set({ session: openSession(editor.store.base(), target), via: current.via });
}

/**
 * Keys while a trim is open (before the editor's own keys): arrows and , . step a frame (Shift: ten), Enter keeps,
 * Escape gives it back. While a pointer drags, only Escape. True when the key was used.
 */
export function trimKey(editor: Editor, e: KeyboardEvent): boolean {
  if (!current) return false;
  if (e.key === 'Escape') { cancelTrim(editor); return true; }
  if (current.via !== 'keys') return false;
  if (e.key === 'Enter') { commitTrim(editor); return true; }
  const dir = e.key === 'ArrowLeft' || e.key === ',' || e.key === '<' ? -1 : e.key === 'ArrowRight' || e.key === '.' || e.key === '>' ? 1 : 0;
  if (dir) { stepTrim(editor, dir * (e.shiftKey ? 10 : 1)); return true; }
  // Undo, playback and the rest wait until the trim is kept or given back.
  return !e.metaKey && !e.ctrlKey && e.key.length === 1;
}

/** The cut a key acts on: the selected one, else the one nearest the playhead (index of the clip after it). */
function cutIndex(editor: Editor): number {
  const sel = editor.selection;
  const doc = editor.store.doc;
  if (sel?.kind === 'join') { const i = doc.clips.findIndex((c) => c.id === sel.id); if (i > 0) return i; }
  return cutNear(doc, editor.player.time);
}

/** The clip a key acts on: the selected one, else the one under the playhead. */
function clipId(editor: Editor): string | null {
  const sel = editor.selection;
  if (sel?.kind === 'clip') return sel.id;
  return locate(editor.store.doc, editor.player.time)?.clip.id ?? null;
}

/** T, Y, U: opens the precision trimmer on a cut (roll) or a clip (slip, slide). */
export function openTrimmer(editor: Editor, kind: 'roll' | 'slip' | 'slide'): boolean {
  if (kind === 'roll') {
    const i = cutIndex(editor);
    if (i < 1) { editor.store.say('There is no cut to trim. Split a clip first.'); return true; }
    beginTrim(editor, { kind: 'roll', index: i }, 'keys');
    editor.player.seek(spans(editor.store.doc)[i].from);
    return true;
  }
  const id = clipId(editor);
  const i = editor.store.doc.clips.findIndex((c) => c.id === id);
  if (!id || i < 0) return false;
  if (kind === 'slide' && (i === 0 || i === editor.store.doc.clips.length - 1)) { editor.store.say('Slide needs a clip on each side.'); return true; }
  beginTrim(editor, { kind, id }, 'keys');
  return true;
}

/** Q, W and Alt+Q, Alt+W: trim the clip under the playhead to it, rippling or keeping the length. */
export function trimHere(editor: Editor, side: 'start' | 'end', ripple: boolean): void {
  const r = trimToPlayhead(editor.store.doc, editor.player.time, side, ripple, editor.source.duration);
  if (!r.ok) { editor.store.say(r.reason); return; }
  const hit = locate(editor.store.doc, editor.player.time);
  editor.store.commit(r.doc, r.label);
  // After a ripple trim of the start the playhead stays on the same frame, now at the clip's new start.
  if (ripple && side === 'start' && hit) editor.player.seek(hit.from);
}

/** E: the nearest cut rolls to the playhead. */
export function extendHere(editor: Editor): void {
  const r = extendToPlayhead(editor.store.doc, editor.player.time, editor.source.duration);
  if (r.ok) editor.store.commit(r.doc, r.label); else editor.store.say(r.reason);
}

/** Comma and period: roll the selected or nearest cut by a frame. */
export function nudgeCut(editor: Editor, dir: -1 | 1): void {
  const i = cutIndex(editor);
  if (i < 1) { editor.store.say('There is no cut to move.'); return; }
  const r = rollCut(editor.store.doc, i, dir * FRAME_SEC, editor.source.duration);
  if (!r) { editor.store.say('That cut cannot move further that way: no more footage.'); return; }
  editor.store.commit(r.doc, `Rolled a cut 1 frame ${dir > 0 ? 'later' : 'earlier'}`);
}
