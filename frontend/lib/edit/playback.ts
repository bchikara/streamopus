/**
 * Pure rules of the preview player: where playback has to jump in the take,
 * and how a media element that has slipped from the clock is pulled back.
 * Checked by lib/edit/__checks__/doc.check.mjs.
 */

import type { EditClip, EditDoc } from './doc';
import { continues, editedLength, entryOf } from './clipTime';

/** Two clips this close in the take play straight through (a split with nothing removed); a reversed clip or a freeze frame never does. A change of speed alone is not a jump. */
export const flowsInto = (a: EditClip, b: EditClip) => continues(a, b);

export interface Jump { /** EDITED time of the jump. */ at: number; /** SOURCE time playback continues from. */ to: number; /** Index of the clip that starts there. */ index: number }

/** The next place after the clip at `index` where playback leaves the take's own order. Null when it plays straight to the end. */
export function nextJump(doc: EditDoc, index: number): Jump | null {
  let at = 0;
  for (let i = 0; i < doc.clips.length - 1; i++) {
    at += editedLength(doc.clips[i]);
    if (i >= index && !flowsInto(doc.clips[i], doc.clips[i + 1])) return { at, to: entryOf(doc.clips[i + 1]), index: i + 1 };
  }
  return null;
}

/** Beyond this a slipped element is re-seeked; a seek is heard, so smaller slips are steered by speed instead. */
export const SEEK_OVER_SEC = 0.35;
/** A slip people do not notice between a face and a voice (EBU R37 allows about 40 ms early, 60 ms late). */
export const STEER_OVER_SEC = 0.04;
const SETTLED_SEC = 0.012;
const SILENT_OVER_SEC = 0.015;
const SILENT_SETTLED_SEC = 0.005;
const MIN_STEER_SPEED = 0.25;

export interface Steer { action: 'seek' | 'steer' | 'hold'; /** Playback speed to use, as a multiple of the clock's speed. */ speed: number }

/**
 * What to do with an element that is `error` seconds ahead (+) or behind (-)
 * of where the clock says it should be. While `steering`, it keeps going
 * until the slip is nearly gone, so the speed does not flap around the edge.
 * `silent`: a file that is seen and not heard is held closer and pulled back
 * faster, because changing its speed cannot be heard (a newly started video
 * is typically 40 ms late; this closes that in under half a second).
 * `speed`: how fast the element plays its file (a clip at 2x: 2). The limits are what a viewer sees and hears,
 * so they are in the viewer's seconds: a slip of `error` SOURCE seconds is `error / speed` of them. Without
 * this a clip at 2x was steered and re-seeked at half the slip, so its picture changed speed nearly every
 * frame and was re-seeked often (each seek of a playing picture can show a blank frame).
 */
export function steer(error: number, steering: boolean, silent = false, speed = 1): Steer {
  const size = Math.abs(error) / Math.max(MIN_STEER_SPEED, Math.abs(speed));
  if (size > SEEK_OVER_SEC) return { action: 'seek', speed: 1 };
  if (size > (silent ? SILENT_OVER_SEC : STEER_OVER_SEC) || (steering && size > (silent ? SILENT_SETTLED_SEC : SETTLED_SEC))) {
    const push = silent ? Math.min(0.12, Math.max(0.04, size * 2)) : Math.min(0.08, Math.max(0.02, size * 0.5));
    return { action: 'steer', speed: error > 0 ? 1 - push : 1 + push };
  }
  return { action: 'hold', speed: 1 };
}
