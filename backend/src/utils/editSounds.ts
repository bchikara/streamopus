/**
 * Rules for an edit's added sounds that need more than one sound to decide
 * (utils/editSchema.ts cleans each sound on its own). Pure; checked by
 * __checks__/edit-sounds.check.ts.
 */

import { editedLength, isFreeze, offsetAt, type ClipTiming } from './clipTime';

/** `repeat`: a copy playing a stretch kept elsewhere; anchoring looks only at the clips that keep the take. */
type Clip = ClipTiming & { repeat?: boolean };
const ownsTake = (c: Clip): boolean => !isFreeze(c) && c.repeat !== true;

const EPS = 0.0005;
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const AUDIO_FILE = /^\/api\/setups\/assets\/([0-9a-f-]{36}\.(mp3|wav|m4a|ogg|aac))$/;

/** The stored file name when `src` is a sound someone uploaded for the editor (models/SoundFile.ts); null for anything else. */
export function soundFileOf(src: string): string | null {
  return AUDIO_FILE.exec(src)?.[1] ?? null;
}

/**
 * Where a sound kept with a moment of the take plays in the edit (EDITED
 * seconds): the moment's place, so cuts made earlier move it along with the
 * content. When the moment itself was cut the sound is parked at the end of
 * the edit, where nothing is heard (the exporter leaves out every sound that
 * starts at or after the end), just as an overlay on a cut part is hidden.
 * Mirrors frontend/lib/edit/sounds.ts `anchoredAt`.
 */
export function anchoredAt(clips: Clip[], anchor: number): number {
  let at = 0;
  for (const c of clips) {
    if (ownsTake(c) && anchor >= c.start - EPS && anchor < c.end - EPS) return round3(at + (offsetAt(c, anchor) ?? 0));
    at += editedLength(c);
  }
  return round3(at);
}

/** True when a SOURCE moment is in some clip (it plays in the edit). Mirrors frontend/lib/edit/sounds.ts `kept`. */
export function isKept(clips: Clip[], anchor: number): boolean {
  return clips.some((c) => ownsTake(c) && anchor >= c.start - EPS && anchor < c.end - EPS);
}
