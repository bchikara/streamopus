/**
 * A clip's own sound: volume, fades at its edges, and detaching it into a row of its own.
 *
 * Volume is 0..200% (the same scale as a person's volume and an added sound), applied to everyone
 * heard in the clip; fades are seconds of EDITED time at the clip's start and end (Premiere's and
 * CapCut's fade handles on the clip's top corners). The level curve is lib/edit/clipGain.ts, shared
 * word for word with the export.
 *
 * Detach (iMovie's Detach Audio, Clipchamp's and CapCut's "separate audio"): the clip's sound
 * becomes a sound row with `src` TAKE_SOUND whose `start`/`end` are the clip's SOURCE range and
 * `at` its place in the edit. The clip then plays its picture only. The row is kept with the moment
 * it starts on (`anchor`), so cutting earlier in the edit moves it with its picture and sync is not
 * lost (the most common complaint about iMovie's detached audio); unlike a music effect, it stays
 * where it is when its own picture is cut away, so a J or L cut or keeping the sound over other
 * pictures works. Reattach puts the sound back on the clip (and any piece of it split since).
 * Checked by lib/edit/__checks__/clip-audio.check.mjs.
 */

import { isFreeze, isReversed, speedOf } from './clipTime';
import { round3, spans, TAKE_SOUND, type ClipAudio, type EditClip, type EditDoc, type EditSound } from './doc';
import { clipKeys, fittedFades, gainPoints, MAX_CLIP_FADE_SEC, MAX_CLIP_VOLUME, type GainPiece, type GainPoint } from './clipGain';
import { MAX_SOUNDS, newSoundId } from './sounds';

const EPS = 0.0005;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export const isTakeSound = (s: Pick<EditSound, 'src'>) => s.src === TAKE_SOUND;

/** Every clip as heard, in playback order. */
export function clipPieces(doc: EditDoc): GainPiece[] {
  return spans(doc).map((s) => { const keys = clipKeys(s.clip, s.from); return { from: s.from, to: s.to, ...(s.clip.audio ? { audio: s.clip.audio } : {}), ...(keys ? { keys } : {}) }; });
}

/** The edit's clip level curve (empty when no clip changes its sound). */
export const clipCurve = (doc: EditDoc): GainPoint[] => gainPoints(clipPieces(doc));

/** A clip's settings with the defaults left out (so an untouched clip has no `audio` and the document is as before). */
function tidyAudio(a: ClipAudio): ClipAudio | undefined {
  const out: ClipAudio = {};
  if (typeof a.volume === 'number' && Math.abs(a.volume - 1) > EPS) out.volume = round3(clamp(a.volume, 0, MAX_CLIP_VOLUME));
  if (typeof a.fadeIn === 'number' && a.fadeIn > EPS) out.fadeIn = round3(clamp(a.fadeIn, 0, MAX_CLIP_FADE_SEC));
  if (typeof a.fadeOut === 'number' && a.fadeOut > EPS) out.fadeOut = round3(clamp(a.fadeOut, 0, MAX_CLIP_FADE_SEC));
  if (a.detached) out.detached = true;
  if (a.keys && a.keys.length) out.keys = a.keys;
  return Object.keys(out).length ? out : undefined;
}

function withAudio(c: EditClip, a: ClipAudio | undefined): EditClip {
  const { audio: _old, ...rest } = c;
  return a ? { ...rest, audio: a } : rest;
}

const same = (a: ClipAudio | undefined, b: ClipAudio | undefined) => JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});

/** Changes some of a clip's sound settings. Null when nothing changes. */
export function setClipAudio(doc: EditDoc, id: string, patch: Partial<ClipAudio>): EditDoc | null {
  const clip = doc.clips.find((c) => c.id === id);
  if (!clip) return null;
  const next = tidyAudio({ ...clip.audio, ...patch });
  if (same(next, clip.audio)) return null;
  return { ...doc, clips: doc.clips.map((c) => (c.id === id ? withAudio(c, next) : c)) };
}

export const setClipVolume = (doc: EditDoc, id: string, volume: number) => setClipAudio(doc, id, { volume });

/** Sets a fade, kept so the two fades together are no longer than the clip. */
export function setClipFade(doc: EditDoc, id: string, which: 'in' | 'out', sec: number): EditDoc | null {
  const clip = doc.clips.find((c) => c.id === id);
  if (!clip) return null;
  const length = clip.end - clip.start;
  const other = fittedFades(clip.audio, length)[which === 'in' ? 'fadeOut' : 'fadeIn'];
  const v = round3(clamp(sec, 0, Math.min(MAX_CLIP_FADE_SEC, length - other)));
  return setClipAudio(doc, id, which === 'in' ? { fadeIn: v } : { fadeOut: v });
}

/** The row a clip's sound was detached into, if it is still there. */
export const detachedRowOf = (doc: EditDoc, clipId: string) => doc.sounds.find((s) => isTakeSound(s) && s.clip === clipId);

/** The number a clip has on the timeline (1-based), for names. */
const clipNumber = (doc: EditDoc, id: string) => doc.clips.findIndex((c) => c.id === id) + 1;

/**
 * Turns a clip's sound into a row of its own, at the same place, with the clip's volume and fades;
 * the clip keeps its picture and goes quiet. Null when the clip is already detached or the edit
 * holds the most sounds it may.
 */
/** A clip whose sound can become a row: one playing at normal speed, forwards (a row plays its sound as recorded). */
export const detachable = (c: EditClip): boolean => speedOf(c) === 1 && !isReversed(c) && !isFreeze(c);

export function detachSound(doc: EditDoc, clipId: string): { doc: EditDoc; id: string } | null {
  const hit = spans(doc).find((s) => s.clip.id === clipId);
  if (!hit || hit.clip.audio?.detached || doc.sounds.length >= MAX_SOUNDS || !detachable(hit.clip)) return null;
  const a = hit.clip.audio ?? {};
  const f = fittedFades(a, hit.to - hit.from);
  const row: EditSound = {
    id: newSoundId(), src: TAKE_SOUND, name: `Sound of clip ${clipNumber(doc, clipId)}`, at: round3(hit.from), start: hit.clip.start, end: hit.clip.end,
    volume: round3(clamp(a.volume ?? 1, 0, MAX_CLIP_VOLUME)), ...(f.fadeIn > 0 ? { fadeIn: round3(f.fadeIn) } : {}), ...(f.fadeOut > 0 ? { fadeOut: round3(f.fadeOut) } : {}),
    anchor: hit.clip.start, clip: clipId, ...(a.keys?.length ? { keys: a.keys } : {}),
  };
  const clips = doc.clips.map((c) => (c.id === clipId ? withAudio(c, { detached: true }) : c));
  return { doc: { ...doc, clips, sounds: [...doc.sounds, row] }, id: row.id };
}

/**
 * Puts a detached sound back on its clip: the row goes, and the clip it came from (and any piece
 * of it split since, which lies inside the row's SOURCE range) is heard again, with the row's volume
 * and fades. Given a clip id with no row left (the row was deleted), the clip is simply heard again.
 * Null when there is nothing to put back.
 */
export function reattachSound(doc: EditDoc, id: string): EditDoc | null {
  const row = doc.sounds.find((s) => s.id === id && isTakeSound(s)) ?? detachedRowOf(doc, id);
  const clipId = row?.clip ?? id;
  const inRow = (c: EditClip) => row !== undefined && c.start >= row.start - EPS && c.end <= row.end + EPS;
  let changed = false;
  const clips = doc.clips.map((c) => {
    if (!c.audio?.detached || (c.id !== clipId && !inRow(c))) return c;
    changed = true;
    const back: ClipAudio = row ? { volume: row.volume, ...(c.id === clipId && row.fadeIn ? { fadeIn: row.fadeIn } : {}), ...(c.id === clipId && row.fadeOut ? { fadeOut: row.fadeOut } : {}), ...(row.keys?.length ? { keys: row.keys } : {}) } : {};
    return withAudio(c, tidyAudio(back));
  });
  if (!changed && !row) return null;
  return { ...doc, clips, sounds: row ? doc.sounds.filter((s) => s !== row) : doc.sounds };
}

/** Detached clip sounds that are heard (placed before the end, with some volume): what the preview plays and the export mixes. */
export function heardTakeSounds(doc: EditDoc): EditSound[] {
  const total = spans(doc).reduce((m, s) => Math.max(m, s.to), 0);
  return doc.sounds.filter((s) => isTakeSound(s) && s.at < total && s.volume > 0 && s.end > s.start);
}
