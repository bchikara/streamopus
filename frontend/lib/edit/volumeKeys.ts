/**
 * Volume points (rubber-band automation) on clips and sound rows: add, move, remove. The level curve
 * they make is lib/edit/clipGain.ts, shared with the export.
 *
 * As in iMovie (Option-click the volume line adds a point at the line's level; at least two make a
 * change), Premiere and CapCut (keyframes on the clip's volume line, dragged up and down): a point is
 * a [time, multiplier] pair on the item's own clock (SOURCE seconds for a clip, so it stays on its word
 * when the clip is trimmed, split or sped up; file seconds for a sound row), and the line heard is the
 * item's volume times the points. Adding a point puts it on the line as it is, so nothing changes until
 * it is dragged. Removing the last point folds its level into the volume, so the line stays where it was.
 * Checked by lib/edit/__checks__/volume-keys.check.mjs.
 */

import { hasSound, offsetAt, sourceAt, speedOf } from './clipTime';
import { gainOn, MAX_CLIP_VOLUME, MAX_KEY_GAIN, MAX_VOLUME_KEYS, type GainPoint, type VolumeKey } from './clipGain';
import { round3, type EditClip, type EditDoc, type EditSound } from './doc';
import { soundLength } from './sounds';

/** A point as drawn: `offset` EDITED seconds into the item, `level` the level heard there (volume times the point). */
export interface KeyView { index: number; offset: number; level: number }

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const EPS = 0.0005;

/** An item's clock: its points, its volume, and how its own seconds map to EDITED seconds into it. */
interface Clock { keys: VolumeKey[]; volume: number; length: number; own: (offset: number) => number; offset: (own: number) => number | null }

function clipClock(c: EditClip): Clock | null {
  // Reversed clips and freeze frames are silent (clipTime.ts hasSound); a detached clip's sound is its row's.
  if (!hasSound(c) || c.audio?.detached) return null;
  return {
    keys: c.audio?.keys ?? [], volume: typeof c.audio?.volume === 'number' ? c.audio.volume : 1, length: (c.end - c.start) / speedOf(c),
    own: (offset) => sourceAt(c, offset), offset: (own) => offsetAt(c, own),
  };
}

function soundClock(s: EditSound): Clock {
  return { keys: s.keys ?? [], volume: s.volume, length: soundLength(s), own: (offset) => s.start + offset, offset: (own) => (own >= s.start - EPS && own <= s.end + EPS ? own - s.start : null) };
}

/** The level of the line (volume times the points, no fades) `offset` seconds into the item. */
function lineAt(k: Clock, offset: number): number {
  const m = k.keys.length ? gainOn(k.keys as GainPoint[], k.own(offset)) : 1;
  return clamp(k.volume * m, 0, MAX_CLIP_VOLUME);
}

function views(k: Clock | null): KeyView[] {
  if (!k) return [];
  const out: KeyView[] = [];
  k.keys.forEach(([own, m], index) => {
    const offset = k.offset(own);
    if (offset !== null) out.push({ index, offset, level: clamp(k.volume * m, 0, MAX_CLIP_VOLUME) });
  });
  return out.sort((a, b) => a.offset - b.offset);
}

/** Points sorted by their own time, one per time. */
function tidy(keys: VolumeKey[]): VolumeKey[] {
  const out: VolumeKey[] = [];
  for (const k of [...keys].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - k[0]) < EPS) out[out.length - 1] = k; else out.push(k);
  }
  return out;
}

function add(k: Clock, offset: number): { keys: VolumeKey[]; index: number } | null {
  if (k.keys.length >= MAX_VOLUME_KEYS || k.volume <= 0) return null;
  const at = clamp(offset, 0, k.length);
  const own = round3(k.own(at));
  if (k.keys.some((x) => Math.abs(x[0] - own) < EPS)) return null;
  const m = round3(clamp(k.keys.length ? gainOn(k.keys as GainPoint[], own) : 1, 0, MAX_KEY_GAIN));
  const keys = tidy([...k.keys, [own, m]]);
  return { keys, index: keys.findIndex((x) => x[0] === own) };
}

function move(k: Clock, index: number, offset: number, level: number): VolumeKey[] | null {
  const key = k.keys[index];
  if (!key || k.volume <= 0) return null;
  // Held between its neighbours (on its own clock), so points never pass each other.
  const lo = index > 0 ? k.keys[index - 1][0] + 0.001 : -Infinity;
  const hi = index + 1 < k.keys.length ? k.keys[index + 1][0] - 0.001 : Infinity;
  const own = round3(clamp(k.own(clamp(offset, 0, k.length)), lo, hi));
  const m = round3(clamp(clamp(level, 0, MAX_CLIP_VOLUME) / k.volume, 0, MAX_KEY_GAIN));
  if (Math.abs(own - key[0]) < EPS && Math.abs(m - key[1]) < EPS) return null;
  return k.keys.map((x, i) => (i === index ? [own, m] : x));
}

/** Without point `index`; the last one's level goes into the volume. */
function remove(k: Clock, index: number): { keys: VolumeKey[]; volume: number } | null {
  const key = k.keys[index];
  if (!key) return null;
  const keys = k.keys.filter((_, i) => i !== index);
  return { keys, volume: keys.length ? k.volume : round3(clamp(k.volume * key[1], 0, MAX_CLIP_VOLUME)) };
}

/* Clips */

const clipOf = (doc: EditDoc, id: string) => doc.clips.find((c) => c.id === id);

function withClip(doc: EditDoc, id: string, keys: VolumeKey[], volume?: number): EditDoc {
  return {
    ...doc,
    clips: doc.clips.map((c) => {
      if (c.id !== id) return c;
      const audio = { ...c.audio, ...(volume !== undefined ? { volume } : {}) };
      if (keys.length) audio.keys = keys; else delete audio.keys;
      if (audio.volume !== undefined && Math.abs(audio.volume - 1) < EPS) delete audio.volume;
      const { audio: _old, ...rest } = c;
      return Object.keys(audio).length ? { ...rest, audio } : rest;
    }),
  };
}

/** The clip's points that lie inside it, where they are drawn. */
export const clipKeyViews = (clip: EditClip): KeyView[] => views(clipClock(clip));
/** The clip's line (volume times points) `offset` EDITED seconds into it. */
export function clipLine(clip: EditClip, offset: number): number { const k = clipClock(clip); return k ? lineAt(k, offset) : 0; }
/** True when the clip's line can take points (it is heard, plays its own sound and is not silent). */
export const clipKeyable = (clip: EditClip): boolean => { const k = clipClock(clip); return Boolean(k && k.volume > 0); };

export function addClipKey(doc: EditDoc, id: string, offset: number): { doc: EditDoc; index: number } | null {
  const c = clipOf(doc, id);
  const k = c && clipClock(c);
  const r = k && add(k, offset);
  return r ? { doc: withClip(doc, id, r.keys), index: r.index } : null;
}

export function moveClipKey(doc: EditDoc, id: string, index: number, offset: number, level: number): EditDoc | null {
  const c = clipOf(doc, id);
  const k = c && clipClock(c);
  const keys = k && move(k, index, offset, level);
  return keys ? withClip(doc, id, keys) : null;
}

export function removeClipKey(doc: EditDoc, id: string, index: number): EditDoc | null {
  const c = clipOf(doc, id);
  const k = c && clipClock(c);
  const r = k && remove(k, index);
  return r ? withClip(doc, id, r.keys, r.volume) : null;
}

/** Takes every point off the clip; its volume stays as it was. */
export function clearClipKeys(doc: EditDoc, id: string): EditDoc | null {
  const c = clipOf(doc, id);
  return c?.audio?.keys?.length ? withClip(doc, id, []) : null;
}

/* Sound rows */

function withSound(doc: EditDoc, id: string, keys: VolumeKey[], volume?: number): EditDoc {
  return {
    ...doc,
    sounds: doc.sounds.map((s) => {
      if (s.id !== id) return s;
      const { keys: _old, ...rest } = s;
      return { ...rest, ...(volume !== undefined ? { volume } : {}), ...(keys.length ? { keys } : {}) };
    }),
  };
}

const soundOf = (doc: EditDoc, id: string) => doc.sounds.find((s) => s.id === id);

export const soundKeyViews = (s: EditSound): KeyView[] => views(soundClock(s));
export const soundLine = (s: EditSound, offset: number): number => lineAt(soundClock(s), offset);

export function addSoundKey(doc: EditDoc, id: string, offset: number): { doc: EditDoc; index: number } | null {
  const s = soundOf(doc, id);
  const r = s && add(soundClock(s), offset);
  return r ? { doc: withSound(doc, id, r.keys), index: r.index } : null;
}

export function moveSoundKey(doc: EditDoc, id: string, index: number, offset: number, level: number): EditDoc | null {
  const s = soundOf(doc, id);
  const keys = s && move(soundClock(s), index, offset, level);
  return keys ? withSound(doc, id, keys) : null;
}

export function removeSoundKey(doc: EditDoc, id: string, index: number): EditDoc | null {
  const s = soundOf(doc, id);
  const r = s && remove(soundClock(s), index);
  return r ? withSound(doc, id, r.keys, r.volume) : null;
}

export function clearSoundKeys(doc: EditDoc, id: string): EditDoc | null {
  const s = soundOf(doc, id);
  return s?.keys?.length ? withSound(doc, id, []) : null;
}
