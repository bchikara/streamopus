/**
 * Auto-frame faces in the clip review: where the face-tracked crop sits at a moment of the take.
 * The server finds the faces and makes the keys (backend utils/autoFrame.ts: still zone, dwell,
 * critically damped spring, quick re-centre on a new speaker) and the renderer writes the same
 * straight lines between keys into ffmpeg, so the preview moves exactly as the file will.
 * Checked by lib/clips/__checks__/auto-frame.check.mjs against the backend check's numbers.
 */

/** [SOURCE seconds, crop x position 0..1, crop y position 0..1]. */
export type FrameKey = [number, number, number];

/** What the review knows about Auto-frame faces for this clip. */
export interface AutoFrameInfo {
  /** A face was seen in the stretch; false: the clip keeps Follow the speaker or its fixed crop. */
  found: boolean;
  engine: 'stored-faces' | 'faces' | 'skin' | null;
  /** The stretch looked at, SOURCE seconds; a range outside it is looked at again. */
  window: { startSec: number; endSec: number } | null;
  /** Per narrow shape ('9:16', '1:1', '4:5'). */
  keys: Partial<Record<string, FrameKey[]>>;
}

/** Crop position at a time: held before the first key and after the last, a straight line between two. */
export function frameAt(keys: ReadonlyArray<FrameKey>, t: number): { x: number; y: number } | null {
  if (keys.length === 0) return null;
  if (t <= keys[0][0]) return { x: keys[0][1], y: keys[0][2] };
  let lo = 0;
  let hi = keys.length - 1;
  if (t >= keys[hi][0]) return { x: keys[hi][1], y: keys[hi][2] };
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (keys[mid][0] <= t) lo = mid; else hi = mid; }
  const [t0, x0, y0] = keys[lo];
  const [t1, x1, y1] = keys[hi];
  const u = t1 > t0 ? (t - t0) / (t1 - t0) : 1;
  return { x: x0 + (x1 - x0) * u, y: y0 + (y1 - y0) * u };
}

/** True when the looked-at stretch covers the range (else the review asks again). */
export function covers(info: Pick<AutoFrameInfo, 'window'> | null, range: { startSec: number; endSec: number }): boolean {
  return Boolean(info?.window && info.window.startSec <= range.startSec + 1e-3 && info.window.endSec >= range.endSec - 1e-3);
}

/** One line on what Auto-frame faces is doing for this clip. */
export function autoFrameNote(on: boolean, busy: boolean, info: AutoFrameInfo | null, speakers: boolean): string {
  if (!on) return 'Off: the crop does not look for faces.';
  if (busy || !info) return 'Looking for faces in this clip.';
  if (!info.found) return 'No face found in this part, so the crop stays as set.';
  return speakers ? 'Keeps the face of whoever is talking in frame.' : 'Keeps the face in frame as it moves.';
}
