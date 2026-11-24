import { spans, type EditClip } from '@/lib/edit/doc';
import { slipFromDrag } from '@/lib/edit/trim';
import type { TrimTarget } from '@/lib/edit/trimSession';
import type { Editor } from '../editor';
import { beginTrim, commitTrim, liveTrim, moveTrim } from './session';

/**
 * Pointer drags that roll, slip and slide (useTimelineDrag hands them over by what was pressed):
 *   roll zone on a cut      roll the cut (Final Cut's and DaVinci's trim tool: the middle of an edit rolls it)
 *   Alt + drag a clip       slip it (the footage moves under the clip; drag right for earlier footage)
 *   Alt + drag its top bar  slide it between its neighbours
 * Alt is held only for the drag, never left on as a mode: a tool left switched on is how editors ripple by accident
 * (Premiere's Ripple and Slip tools are the usual complaint). The cut and a slid clip snap to the playhead.
 */

const SNAP_PX = 8;

export interface TrimDrag { target: TrimTarget; x0: number; clip: EditClip; /** EDITED time of the cut or the clip's start. */ at0: number }

/** The drag a press starts, or null when it is not a roll, slip or slide. */
export function startTrimDrag(editor: Editor, role: string, id: string | null, alt: boolean, clientX: number): TrimDrag | null {
  const doc = editor.store.base();
  const all = spans(doc);
  const hit = all.find((s) => s.clip.id === id);
  if (!hit) return null;
  if (role === 'roll') {
    if (hit.index < 1) return null;
    beginTrim(editor, { kind: 'roll', index: hit.index }, 'drag');
    return { target: { kind: 'roll', index: hit.index }, x0: clientX, clip: hit.clip, at0: hit.from };
  }
  if (!alt || (role !== 'body' && role !== 'grip')) return null;
  if (role === 'grip') {
    if (hit.index < 1 || hit.index >= all.length - 1) { editor.store.say('Slide needs a clip on each side.'); return null; }
    beginTrim(editor, { kind: 'slide', id: hit.clip.id }, 'drag');
    return { target: { kind: 'slide', id: hit.clip.id }, x0: clientX, clip: hit.clip, at0: hit.from };
  }
  beginTrim(editor, { kind: 'slip', id: hit.clip.id }, 'drag');
  return { target: { kind: 'slip', id: hit.clip.id }, x0: clientX, clip: hit.clip, at0: hit.from };
}

export function trimDragTo(editor: Editor, d: TrimDrag, clientX: number, pps: number, free: boolean): void {
  if (liveTrim()?.via !== 'drag') return; // given back with Escape
  let dx = (clientX - d.x0) / pps;
  if (d.target.kind === 'slip') { moveTrim(editor, slipFromDrag(d.clip, dx)); return; }
  const to = editor.player.time;
  if (!free && Math.abs(d.at0 + dx - to) * pps < SNAP_PX) dx = to - d.at0;
  moveTrim(editor, dx);
}

export function endTrimDrag(editor: Editor): void {
  if (liveTrim()?.via === 'drag') commitTrim(editor);
}
