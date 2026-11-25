/**
 * Music and sound effects in an edit: the pure rules for `doc.sounds`.
 *
 * A sound sits on EDITED time (`at`), so a music bed stays where it is when
 * speech is cut under it; `start`/`end` are the part of its file it plays.
 * A sound "kept with this moment" also has `anchor`, a SOURCE time: its `at`
 * is re-derived from it after every change (`reanchor`), so an effect stays
 * on its joke when something earlier is cut, and goes silent (parked at the
 * end of the edit, where the exporter leaves sounds out) when its moment is
 * cut, the way an overlay hides. The server re-derives it too
 * (backend/src/utils/editSounds.ts), so the export always agrees.
 *
 * Defaults come from the research (docs/editor/EDITOR_RESEARCH.txt s5):
 * music at 15% (Opus Clip's default), lowered under speech (Descript's "lower
 * audio of other layers", the ducking Riverside users ask for), short fades;
 * effects at full volume with no fades.
 * Checked by lib/edit/__checks__/sounds.check.mjs.
 */

import { editedToSource, ownsTake, round3, spans, totalLength, MIN_CLIP_SEC, SOURCE_STRIDE, TAKE_SOUND, type EditDoc, type EditSound } from './doc';
import { offsetAt } from './clipTime';

export const MUSIC_VOLUME = 0.15;
export const EFFECT_VOLUME = 1;
/** Files at least this long start as music; shorter ones as effects. */
export const MUSIC_FROM_SEC = 20;
export const MUSIC_FADE_IN = 1;
export const MUSIC_FADE_OUT = 2;
/** The server's limits (backend/src/utils/editSchema.ts). */
export const MAX_SOUNDS = 50;
export const MAX_FADE_SEC = 30;
export const MAX_VOLUME = 2;
/** An intro or outro plays up to this much of its file, with this long a fade into (or out of) the speech. */
export const BOOKEND_SEC = 20;
export const BOOKEND_FADE = 3;
export const BOOKEND_VOLUME = 0.5;

const EPS = 0.0005;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** A sound in the person's library, as the editor offers it. */
export interface SoundAsset { src: string; name: string; duration: number }
export type SoundKind = 'music' | 'effect' | 'voice';

let counter = 0;
export const newSoundId = () => `s${Date.now().toString(36)}${(counter++).toString(36)}`;

export const soundLength = (s: EditSound) => round3(s.end - s.start);
export const soundEnd = (s: EditSound) => round3(s.at + s.end - s.start);
export const isMuted = (s: EditSound) => s.volume === 0 && s.unmuteTo !== undefined;
export const kindOfSound = (s: EditSound): SoundKind => s.kind ?? (soundLength(s) >= MUSIC_FROM_SEC ? 'music' : 'effect');
export const kindForLength = (sec: number): SoundKind => (sec >= MUSIC_FROM_SEC ? 'music' : 'effect');
/** True when the sound is kept with a moment that was cut (it is silent). A detached clip sound is never parked (lib/edit/clipAudio.ts). */
export const isParked = (doc: EditDoc, s: EditSound) => s.src !== TAKE_SOUND && s.anchor !== undefined && s.at >= totalLength(doc) - EPS;

/** True when a SOURCE moment is in some clip. */
const kept = (doc: EditDoc, anchor: number) => doc.clips.some((c) => ownsTake(c) && anchor >= c.start - EPS && anchor < c.end - EPS);

/** Where a SOURCE moment plays (EDITED seconds); the end of the edit when it was cut. Mirrors the server's `anchoredAt`. */
export function anchoredAt(doc: EditDoc, anchor: number): number {
  for (const s of spans(doc)) if (ownsTake(s.clip) && anchor >= s.clip.start - EPS && anchor < s.clip.end - EPS) return round3(s.from + (offsetAt(s.clip, anchor) ?? 0));
  return totalLength(doc);
}

/** The document with every kept-with-a-moment sound moved to where its moment now plays. The same object when nothing moved. */
export function reanchor(doc: EditDoc): EditDoc {
  if (!doc.sounds.some((s) => s.anchor !== undefined)) return doc;
  let changed = false;
  const sounds = doc.sounds.map((s) => {
    if (s.anchor === undefined) return s;
    // A detached clip sound whose picture was cut away stays where it is (it is the sound being kept).
    if (s.src === TAKE_SOUND && !kept(doc, s.anchor)) return s;
    const at = anchoredAt(doc, s.anchor);
    if (Math.abs(at - s.at) < EPS) return s;
    changed = true;
    return { ...s, at };
  });
  return changed ? { ...doc, sounds } : doc;
}

const withSounds = (doc: EditDoc, sounds: EditSound[]): EditDoc => ({ ...doc, sounds });
const find = (doc: EditDoc, id: string) => doc.sounds.find((s) => s.id === id);
const replace = (doc: EditDoc, id: string, next: EditSound) => withSounds(doc, doc.sounds.map((s) => (s.id === id ? next : s)));
/** Fades kept inside the sound: neither over 30 s, both together no longer than it. */
function fitFades(s: EditSound): EditSound {
  const length = soundLength(s);
  const fadeIn = round3(clamp(s.fadeIn ?? 0, 0, Math.min(MAX_FADE_SEC, length)));
  const fadeOut = round3(clamp(s.fadeOut ?? 0, 0, Math.min(MAX_FADE_SEC, length - fadeIn)));
  return { ...s, fadeIn, fadeOut };
}
/** The latest a sound may start: just before the end of the edit. */
const lastStart = (doc: EditDoc) => Math.max(0, totalLength(doc) - MIN_CLIP_SEC);

/** A new sound from the library at an EDITED time, with the defaults for its kind. Null when the edit already holds the most it may. */
export function addSound(doc: EditDoc, asset: SoundAsset, at: number, kind: SoundKind = kindForLength(asset.duration)): { doc: EditDoc; id: string } | null {
  if (doc.sounds.length >= MAX_SOUNDS || asset.duration < MIN_CLIP_SEC) return null;
  const music = kind === 'music';
  const from = round3(clamp(at, 0, lastStart(doc)));
  // It stops where the edit ends (dragging its end out again uses the rest of the file).
  const end = round3(Math.max(MIN_CLIP_SEC, Math.min(asset.duration, totalLength(doc) - from)));
  const sound = fitFades({
    id: newSoundId(), src: asset.src, name: asset.name.slice(0, 120), at: from, start: 0, end,
    volume: music ? MUSIC_VOLUME : EFFECT_VOLUME, kind, duck: music, ...(music ? { fadeIn: MUSIC_FADE_IN, fadeOut: MUSIC_FADE_OUT } : {}),
  });
  return { doc: withSounds(doc, [...doc.sounds, sound]), id: sound.id };
}

/** Moves a sound to start at an EDITED time. A kept-with-a-moment sound takes the moment now under its start. */
export function moveSound(doc: EditDoc, id: string, at: number): EditDoc | null {
  const s = find(doc, id);
  if (!s) return null;
  const to = round3(clamp(at, 0, lastStart(doc)));
  if (Math.abs(to - s.at) < EPS) return null;
  return replace(doc, id, s.anchor === undefined ? { ...s, at: to } : { ...s, at: to, anchor: round3(editedToSource(doc, to)) });
}

/**
 * Moves one end of a sound to an EDITED time. The start edge moves the
 * sound's start in its file with it (the rest stays put, as trimming a clip
 * does in every editor); neither end goes past its file or makes it shorter
 * than the shortest clip.
 */
export function trimSound(doc: EditDoc, id: string, edge: 'start' | 'end', edited: number, fileLength: number): EditDoc | null {
  const s = find(doc, id);
  if (!s) return null;
  let next: EditSound;
  if (edge === 'start') {
    // A detached clip sound never starts before its own source (lib/edit/doc.ts SOURCE_STRIDE slots).
    const lo = Math.max(s.src === TAKE_SOUND ? Math.floor((s.start + EPS) / SOURCE_STRIDE) * SOURCE_STRIDE : 0, s.start - s.at);
    const start = round3(clamp(s.start + (edited - s.at), lo, s.end - MIN_CLIP_SEC));
    const at = round3(s.at + (start - s.start));
    next = { ...s, start, at, ...(s.anchor !== undefined ? { anchor: round3(editedToSource(doc, at)) } : {}) };
  } else {
    next = { ...s, end: round3(clamp(s.start + (edited - s.at), s.start + MIN_CLIP_SEC, Math.max(s.start + MIN_CLIP_SEC, fileLength))) };
  }
  next = fitFades(next);
  return Math.abs(next.start - s.start) < EPS && Math.abs(next.end - s.end) < EPS && Math.abs(next.at - s.at) < EPS ? null : replace(doc, id, next);
}

/** Cuts a sound in two at an EDITED time; the first part keeps the fade in, the second the fade out. Null outside it or too near an end. */
export function splitSound(doc: EditDoc, id: string, edited: number): { doc: EditDoc; id: string } | null {
  const s = find(doc, id);
  if (!s) return null;
  const into = round3(edited - s.at);
  if (into < MIN_CLIP_SEC || soundLength(s) - into < MIN_CLIP_SEC || doc.sounds.length >= MAX_SOUNDS) return null;
  const cut = round3(s.start + into);
  const first = fitFades({ ...s, end: cut, fadeOut: 0 });
  const second = fitFades({ ...s, id: newSoundId(), at: round3(edited), start: cut, fadeIn: 0, ...(s.anchor !== undefined ? { anchor: round3(editedToSource(doc, edited)) } : {}) });
  const sounds = doc.sounds.flatMap((x) => (x.id === id ? [first, second] : [x]));
  return { doc: withSounds(doc, sounds), id: second.id };
}

/** A copy of a sound, by default right after it. */
export function copySound(doc: EditDoc, s: EditSound, at?: number): { doc: EditDoc; id: string } | null {
  if (doc.sounds.length >= MAX_SOUNDS) return null;
  const to = round3(clamp(at ?? soundEnd(s), 0, lastStart(doc)));
  const copy: EditSound = { ...s, id: newSoundId(), at: to, ...(s.anchor !== undefined ? { anchor: round3(editedToSource(doc, to)) } : {}) };
  return { doc: withSounds(doc, [...doc.sounds, copy]), id: copy.id };
}

export function removeSound(doc: EditDoc, id: string): EditDoc | null {
  return find(doc, id) ? withSounds(doc, doc.sounds.filter((s) => s.id !== id)) : null;
}

/** Volume 0..2 (a muted sound is unmuted at it). */
export function setVolume(doc: EditDoc, id: string, volume: number): EditDoc | null {
  const s = find(doc, id);
  if (!s) return null;
  const { unmuteTo: _gone, ...rest } = s;
  const v = round3(clamp(volume, 0, MAX_VOLUME));
  return Math.abs(v - s.volume) < EPS && !isMuted(s) ? null : replace(doc, id, { ...rest, volume: v });
}

/** Mutes (volume 0, remembering the volume) or unmutes. */
export function setMuted(doc: EditDoc, id: string, muted: boolean): EditDoc | null {
  const s = find(doc, id);
  if (!s || muted === isMuted(s)) return null;
  if (muted) return replace(doc, id, { ...s, volume: 0, unmuteTo: s.volume });
  const { unmuteTo, ...rest } = s;
  return replace(doc, id, { ...rest, volume: unmuteTo && unmuteTo > 0 ? unmuteTo : s.src !== TAKE_SOUND && kindOfSound(s) === 'music' ? MUSIC_VOLUME : EFFECT_VOLUME });
}

export function setFade(doc: EditDoc, id: string, which: 'in' | 'out', sec: number): EditDoc | null {
  const s = find(doc, id);
  if (!s) return null;
  const length = soundLength(s);
  const other = which === 'in' ? s.fadeOut ?? 0 : s.fadeIn ?? 0;
  const v = round3(clamp(sec, 0, Math.min(MAX_FADE_SEC, length - other)));
  const now = which === 'in' ? s.fadeIn ?? 0 : s.fadeOut ?? 0;
  return Math.abs(v - now) < EPS ? null : replace(doc, id, which === 'in' ? { ...s, fadeIn: v } : { ...s, fadeOut: v });
}

export function setDuck(doc: EditDoc, id: string, duck: boolean): EditDoc | null {
  const s = find(doc, id);
  return s && (s.duck === true) !== duck ? replace(doc, id, { ...s, duck }) : null;
}

/** Keeps a sound with the moment of the take under its start (or frees it to stay on the edit's time). */
export function setAnchored(doc: EditDoc, id: string, anchored: boolean): EditDoc | null {
  const s = find(doc, id);
  if (!s || anchored === (s.anchor !== undefined)) return null;
  if (anchored) return replace(doc, id, { ...s, anchor: round3(editedToSource(doc, s.at)) });
  const { anchor: _a, ...rest } = s;
  return replace(doc, id, rest);
}

/**
 * Repeats a sound back to back until an EDITED time (a short music loop under
 * a whole episode). The copies are separate sounds, each still trimmable; the
 * first keeps the fade in, the last the fade out and ends exactly at `until`.
 * Null when it would not repeat at all; `tooMany` when the edit could not
 * hold that many sounds.
 */
export function loopUntil(doc: EditDoc, id: string, until: number): { doc: EditDoc; count: number } | { tooMany: number } | null {
  const s = find(doc, id);
  if (!s) return null;
  const length = soundLength(s);
  const goal = Math.min(until, totalLength(doc));
  if (goal - soundEnd(s) < MIN_CLIP_SEC) return null;
  const extra = Math.ceil((goal - soundEnd(s)) / length - 1e-6);
  if (doc.sounds.length + extra > MAX_SOUNDS) return { tooMany: extra };
  const copies: EditSound[] = [];
  for (let k = 1; k <= extra; k++) {
    const at = round3(s.at + k * length);
    const end = round3(Math.min(s.end, s.start + (goal - at)));
    if (end - s.start < MIN_CLIP_SEC) break;
    const { anchor: _a, ...plain } = s;
    copies.push(fitFades({ ...plain, id: newSoundId(), at, end, fadeIn: 0, fadeOut: k === extra ? s.fadeOut ?? 0 : 0 }));
  }
  if (copies.length === 0) return null;
  const first = fitFades({ ...s, fadeOut: 0 });
  const sounds = doc.sounds.flatMap((x) => (x.id === id ? [first, ...copies] : [x]));
  return { doc: withSounds(doc, sounds), count: copies.length };
}

/**
 * One click intro or outro (Opus Clip's "Add as intro/outro", Adobe Podcast's
 * intro cut): music at the very start that fades into the speech, or at the
 * very end that fades in out of it. Up to BOOKEND_SEC of the file (and a
 * third of a short edit); an outro
 * uses the end of its file so it finishes on its own ending.
 */
export function addBookend(doc: EditDoc, asset: SoundAsset, which: 'intro' | 'outro'): { doc: EditDoc; id: string } | null {
  const total = totalLength(doc);
  if (doc.sounds.length >= MAX_SOUNDS || total < MIN_CLIP_SEC) return null;
  // Never more than a third of a short edit (an intro is a moment, not a bed).
  const length = round3(Math.min(asset.duration, BOOKEND_SEC, Math.max(3, total / 3), total));
  if (length < MIN_CLIP_SEC) return null;
  const fade = round3(Math.min(BOOKEND_FADE, length / 2));
  const intro = which === 'intro';
  const start = intro ? 0 : round3(asset.duration - length);
  const sound: EditSound = {
    id: newSoundId(), src: asset.src, name: `${asset.name.slice(0, 100)} (${which})`, at: intro ? 0 : round3(total - length), start, end: round3(start + length),
    volume: BOOKEND_VOLUME, kind: 'music', duck: true, fadeIn: intro ? 0 : fade, fadeOut: intro ? fade : round3(Math.min(1, length / 4)),
  };
  return { doc: withSounds(doc, [...doc.sounds, sound]), id: sound.id };
}

/** The sound's gain `into` seconds after it starts: its volume shaped by linear fades (ffmpeg's afade, which the export uses). */
export function gainAt(s: EditSound, into: number): number {
  const length = soundLength(s);
  if (into < 0 || into > length) return 0;
  let g = 1;
  const fi = s.fadeIn ?? 0;
  const fo = s.fadeOut ?? 0;
  if (fi > 0 && into < fi) g = Math.min(g, into / fi);
  if (fo > 0 && into > length - fo) g = Math.min(g, (length - into) / fo);
  return Math.max(0, g) * s.volume;
}

/** The added sounds heard at all, as the exporter decides (backend/src/services/export/planAudio.ts plannedSounds). Detached clip sounds are played apart (clipAudio.ts heardTakeSounds). */
export function heardSounds(doc: EditDoc): EditSound[] {
  const total = totalLength(doc);
  return doc.sounds.filter((s) => s.src !== TAKE_SOUND && s.at < total && s.volume > 0 && s.end > s.start);
}
