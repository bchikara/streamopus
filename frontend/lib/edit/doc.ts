/**
 * The editor's document (EditDoc v1) and the pure rules for changing it.
 * Mirrors backend/src/utils/editSchema.ts (the server cleans whatever is
 * saved; these rules keep the editor from making something it would change).
 *
 * Two clocks: SOURCE time is seconds into the take as it was recorded; EDITED
 * time is seconds into the result, with the kept clips laid end to end in
 * their order. A cut is a part of the take no clip covers. The take itself is
 * never changed, so anything removed can be brought back.
 * Checked by lib/edit/__checks__/doc.check.mjs.
 */

import type { Layer } from '@/lib/stage/scene';
import type { ChromaKey } from './background';
import type { ShapeMask } from './shapeMask';
import type { EditCaptions } from './captionLook';
import type { EditZoom, PersonPicture, Picture } from './picture';
import type { EditTransition, TransitionLook } from './transitions';
import { clampFreeze, editedLength, isFreeze, isReversed, offsetAt, partOf, sourceAt, speedOf } from './clipTime';
import { keysWithin, type VolumeKey } from './clipGain';
import type { VoiceFx } from './voiceFx';
import type { PersonMix } from './mix';
import type { ImageLook, OverlayKey } from './keyframes';
import type { EditAngle } from './angles';
import type { TileKeys } from './tileKeys';

export type EditFormat = 'landscape' | 'portrait' | 'square';
export type LayoutKind = 'grid' | 'speaker' | 'solo' | 'split' | 'pip' | 'screen';
/**
 * A kept stretch of a source. `speed` (0.25-4), `reverse` and `hold` (a freeze frame of the moment `start`,
 * `end` equal to it, held `hold` seconds) are only present when used: lib/edit/clipTime.ts.
 * `audio`: the clip's own sound (lib/edit/clipAudio.ts); absent when untouched.
 * `image`: on a clip of an image source (a `hold` clip on its slot), Fit or Fill and Ken Burns (lib/edit/keyframes.ts); absent when Fit and still.
 * `repeat`: a copy that plays a stretch of the take again (lib/edit/clipCopy.ts); it never counts as keeping that stretch.
 * `gap`: on a `hold` clip, a lifted clip's place: nothing is shown or heard there (lib/edit/clipCopy.ts liftClips).
 */
export interface EditClip { id: string; start: number; end: number; speed?: number; reverse?: boolean; hold?: number; audio?: ClipAudio; image?: ImageLook; repeat?: boolean; gap?: boolean }
/**
 * A clip's sound: `volume` 0..2 (1 when not set) on everyone heard in it, fades in and out at its
 * edges in EDITED seconds, and `detached` when its sound was turned into a row of its own (a sound
 * with `src` TAKE_SOUND); the clip then plays its picture only. `keys`: volume points
 * [SOURCE seconds, multiplier] (lib/edit/clipGain.ts, lib/edit/volumeKeys.ts); absent when there are none.
 */
export interface ClipAudio { volume?: number; fadeIn?: number; fadeOut?: number; detached?: boolean; keys?: VolumeKey[] }
export interface EditPerson {
  hidden?: boolean; muted?: boolean; /** 0..2, 1 when not set. */ volume?: number;
  /** Colour and framing of their camera and shared screen (lib/edit/picture.ts); absent when untouched. */ camera?: Picture; screen?: Picture;
  /** Per added source (its recording id): settings used there instead of `camera`/`screen`. */ bySource?: Record<string, PersonPicture>;
  /** Voice EQ preset and noise gate (lib/edit/voiceFx.ts); absent when untouched. */ voice?: VoiceFx;
  /** Pan, three-band EQ and compressor (lib/edit/mix.ts); absent when untouched. */ mix?: PersonMix;
  /** Keyframes on their camera and screen tiles (lib/edit/tileKeys.ts); absent when there are none. */ tileKeys?: TileKeys;
}
export interface EditLayout { id: string; at: number; kind: LayoutKind; focus?: string }
export type MotionKind = 'fade' | 'rise' | 'slide' | 'pop' | 'wipe' | 'typewriter';
/** The side a slide or wipe comes in from (entry) or goes out to (exit). */
export type MotionDir = 'left' | 'right' | 'top' | 'bottom';
/** An entry or exit animation (lib/edit/overlayMotion.ts): `sec` long, `dir` for slide and wipe. */
export interface OverlayMotion { kind: MotionKind; sec: number; dir?: MotionDir }
/** `keys`: keyframes of its place, size, rotation and opacity on its own clock (lib/edit/keyframes.ts); absent when there are none. */
export interface EditOverlay {
  id: string; start: number; end: number; layer: Layer; enter?: OverlayMotion; exit?: OverlayMotion; keys?: OverlayKey[];
  /** Image and video layers: a shape mask inside the layer's box (shapeMask.ts). */ mask?: ShapeMask;
  /** Video layers: a chroma key with the camera's maths (background.ts); the export keys the decoded frames with ffmpeg. */ key?: ChromaKey;
}
/**
 * An added sound (lib/edit/sounds.ts): `at` is EDITED seconds, `start`/`end` are seconds inside its file.
 * `anchor` (SOURCE seconds) keeps it with that moment of the take; `unmuteTo` is present while muted (volume 0).
 */
export interface EditSound {
  id: string; src: string; name: string; at: number; start: number; end: number; volume: number; fadeIn?: number; fadeOut?: number; duck?: boolean;
  kind?: 'music' | 'effect' | 'voice'; anchor?: number; unmuteTo?: number;
  /** A detached clip sound (src TAKE_SOUND): the clip it came from. */ clip?: string;
  /** A voiceover (kind 'voice') that mutes the people while it plays (lib/edit/voiceover.ts). */ replace?: boolean;
  /** Volume points [seconds on the same clock as `start`/`end`, multiplier] (lib/edit/volumeKeys.ts); absent when there are none. */ keys?: VolumeKey[];
}
/**
 * `src` of a sound that is the take's own voices (a clip's detached sound): `start`/`end` are then
 * SOURCE seconds, everyone in that source heard with their person mix (lib/edit/clipAudio.ts).
 */
export const TAKE_SOUND = 'take';
export interface EditDoc {
  v: 1;
  format: EditFormat;
  /** What is kept, in playback order, in SOURCE seconds. May be reordered. */
  clips: EditClip[];
  /** Per person, keyed by participantId. */
  people: Record<string, EditPerson>;
  /** Layout over SOURCE time: applies from `at` until the next entry. */
  layouts: EditLayout[];
  overlays: EditOverlay[];
  sounds: EditSound[];
  /** Look, fixes and hidden words: lib/edit/captionLook.ts; the cues: lib/edit/captions.ts. */
  captions: EditCaptions;
  /**
   * `enhance`: sound clean-up on each voice; `enhanceLevel`: how strong (light when absent);
   * `enhanceAmount`: the strength 0..100 in tens from the slider (0 = as recorded), used instead of `enhanceLevel` when present;
   * `enhanceMode`: 'studio' for Studio sound (the fuller chain, lib/edit/cleanSound.ts), absent for noise removal only.
   * `duckDb`: how far ducked sounds go down under speech (lib/edit/mix.ts); absent for the automatic ducking.
   */
  audio: { loudness: 'off' | '-14' | '-16'; enhance?: boolean; enhanceLevel?: 'light' | 'strong'; enhanceAmount?: number; enhanceMode?: 'studio'; duckDb?: number };
  /**
   * Other takes and added files of the show that clips play from; absent when there are none.
   * SOURCE time is one axis for all of them: the edit's own take at 0, each added source at its own
   * slot `at` (a multiple of SOURCE_STRIDE), `dur` long. So every rule here that works in source time
   * (cuts, restore, overlays, layouts, captions, kept sounds) works for every source unchanged.
   * Mirrors backend utils/editSchema.ts; lib/edit/sources.ts adds and places them.
   */
  sources?: EditSourceRef[];
  /** Punch-ins: a zoom on a stretch of SOURCE time (lib/edit/picture.ts); absent when there are none. */
  zooms?: EditZoom[];
  /** Multicam switches anchored to SOURCE time (lib/edit/angles.ts); absent when there are none. */
  angles?: EditAngle[];
  /**
   * Per camera file (its track id): seconds its picture plays later than recorded, from Sync by sound or a
   * nudge (lib/edit/angleSync.ts; backend utils/camOffsets.ts). Absent when none, so an old edit is unchanged.
   */
  camOffsets?: Record<string, number>;
  /** Transitions at cuts (lib/edit/transitions.ts), one per clip they lead into; absent when there are none. */
  transitions?: EditTransition[];
  /** What Add and Apply to all use, when the user chose one (else a 0.5 s cross dissolve). */
  transitionDefault?: TransitionLook;
  /**
   * The edit's own markers (lib/edit/markers.ts), anchored to SOURCE time; absent until the first
   * marker change, while the take's marked moments are shown in their place.
   */
  markers?: EditMarker[];
  /** The export preset the edit was set up for (an edit template, lib/edit/templates.ts); the export sheet starts from it. Absent unless set. */
  exportPreset?: 'youtube' | 'vertical' | 'square' | 'podcast';
}
export type MarkerColor = 'lime' | 'red' | 'blue' | 'orange' | 'purple' | 'grey';
/** `sponsor`: a sponsor read sits here (Settings > Sponsors); posts of an export with one carry the paid partnership line. */
export interface EditMarker { id: string; at: number; label: string; color?: MarkerColor; sponsor?: true }
export interface EditSourceRef { id: string; at: number; dur: number }

/** Slot k of the source axis starts at k * SOURCE_STRIDE seconds (longer than any source may be). */
export const SOURCE_STRIDE = 100000;
/** A stretch of the source axis one source covers; `id` null is the edit's own take. */
export interface SourceRange { id: string | null; at: number; end: number }

/**
 * The edit's own take (`duration` long) and each added source, as stretches of the source axis.
 * Callers that only know an upper bound for the take (a number past the first slot) get the take
 * up to its last clip.
 */
export function rangesOf(doc: Pick<EditDoc, 'clips' | 'sources'>, duration: number): SourceRange[] {
  const mainEnd = duration < SOURCE_STRIDE ? duration : doc.clips.reduce((m, c) => (c.start < SOURCE_STRIDE ? Math.max(m, c.end) : m), 0);
  return [{ id: null, at: 0, end: mainEnd }, ...(doc.sources ?? []).map((s) => ({ id: s.id, at: s.at, end: round3(s.at + s.dur) }))];
}

/** The end of the last source on the source axis: "the whole edit" for anything anchored to source time. */
export function axisEnd(doc: Pick<EditDoc, 'clips' | 'sources'>, duration: number): number {
  return rangesOf(doc, duration).reduce((m, r) => Math.max(m, r.end), 0);
}

/** The source a moment of the source axis belongs to (the take when it is before every slot). */
export function rangeAt(doc: Pick<EditDoc, 'clips' | 'sources'>, duration: number, source: number): SourceRange {
  const all = rangesOf(doc, duration);
  let hit = all[0];
  for (const r of all) if (r.at <= source + EPS && r.at >= hit.at) hit = r;
  return hit;
}

/** The shortest clip the server keeps. */
export const MIN_CLIP_SEC = 0.05;
/** One frame of the preview, for stepping. */
export const FRAME_SEC = 1 / 30;
const EPS = 0.0005;

/**
 * True when the clip is what keeps its stretch of the take: not a freeze frame or gap (no stretch) and not a
 * repeat (a copy of a stretch kept elsewhere). Every "what was removed", transcript and anchoring rule counts only these.
 */
export const ownsTake = (c: EditClip): boolean => !isFreeze(c) && c.repeat !== true;
export const isGap = (c: EditClip): boolean => isFreeze(c) && c.gap === true;
/** The longest a gap may be (a freeze frame holds up to 60 s; a lifted clip can be as long as a take). Mirrors backend utils/editSchema.ts. */
export const MAX_GAP_SEC = 14400;
export const clampGap = (sec: number): number => round3(Math.min(MAX_GAP_SEC, Math.max(MIN_CLIP_SEC, Number.isFinite(sec) ? sec : MIN_CLIP_SEC)));

export const round3 = (n: number) => Math.round(n * 1000) / 1000;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
/** How long a clip plays in the edit (its speed, or a freeze frame's hold, counted in). */
export const clipLength = (c: EditClip) => editedLength(c);

let counter = 0;
/** Short ids the server accepts (letters, digits, up to 40). */
export const newClipId = () => `c${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Length of the result in seconds. */
export function totalLength(doc: EditDoc): number {
  return round3(doc.clips.reduce((sum, c) => sum + clipLength(c), 0));
}

export interface Span { clip: EditClip; index: number; /** EDITED time the clip starts and ends at. */ from: number; to: number }

/** Every clip with where it sits in edited time. */
export function spans(doc: EditDoc): Span[] {
  let at = 0;
  return doc.clips.map((clip, index) => {
    const from = at;
    at += clipLength(clip);
    return { clip, index, from, to: at };
  });
}

/** The clip playing at an edited time, and the source time shown. A boundary belongs to the clip that starts there; the very end to the last clip. */
export function locate(doc: EditDoc, edited: number): (Span & { source: number }) | null {
  const all = spans(doc);
  if (all.length === 0) return null;
  const t = clamp(edited, 0, all[all.length - 1].to);
  const hit = all.find((s) => t < s.to - EPS) ?? all[all.length - 1];
  return { ...hit, source: sourceAt(hit.clip, t - hit.from) };
}

export function editedToSource(doc: EditDoc, edited: number): number {
  return locate(doc, edited)?.source ?? 0;
}

/** Where a source moment plays in the result; null when it was cut. A clip's start is inside it, its end is not (unless nothing follows there). */
export function sourceToEdited(doc: EditDoc, source: number): number | null {
  const all = spans(doc).filter((s) => ownsTake(s.clip));
  const inside = all.find((s) => source >= s.clip.start - EPS && source < s.clip.end - EPS);
  if (inside) return round3(inside.from + (offsetAt(inside.clip, source) ?? 0));
  const atEnd = all.find((s) => Math.abs(source - s.clip.end) <= EPS);
  return atEnd ? round3(atEnd.from + (offsetAt(atEnd.clip, source) ?? 0)) : null;
}

const withClips = (doc: EditDoc, clips: EditClip[]): EditDoc => ({ ...doc, clips });
const keepable = (c: EditClip) => round3(isFreeze(c) ? c.hold ?? 0 : c.end - c.start) >= MIN_CLIP_SEC;
const tidy = (c: EditClip): EditClip => ({ ...c, start: round3(c.start), end: round3(c.end) });

/**
 * A clip's sound settings for one piece of it after a cut: the volume and a detached state go to
 * every piece; the fade in stays on the piece that keeps the start, the fade out on the one that keeps the end.
 */
export function pieceAudio(a: ClipAudio | undefined, keepsStart: boolean, keepsEnd: boolean): { audio?: ClipAudio } {
  if (!a) return {};
  const out: ClipAudio = { ...a };
  if (!keepsStart) delete out.fadeIn;
  if (!keepsEnd) delete out.fadeOut;
  return Object.keys(out).length ? { audio: out } : {};
}

/** A piece of a clip (its timing already cut, lib/edit/clipTime.ts partOf) with the sound settings that piece keeps. */
export function withPieceAudio<T extends EditClip>(piece: T, a: ClipAudio | undefined, keepsStart: boolean, keepsEnd: boolean): T {
  const { audio: _whole, ...rest } = piece;
  const kept = pieceAudio(a, keepsStart, keepsEnd);
  // Volume points: the piece keeps those over its own stretch of the take, and the level at each cut edge.
  if (kept.audio?.keys) {
    const keys = isFreeze(piece) ? undefined : keysWithin(kept.audio.keys, piece.start, piece.end);
    const { keys: _all, ...other } = kept.audio;
    kept.audio = keys ? { ...other, keys } : other;
    if (Object.keys(kept.audio).length === 0) delete kept.audio;
  }
  return { ...rest, ...kept } as T;
}

/**
 * The part of an image clip's Ken Burns a piece of it shows (`from`..`to` EDITED seconds into it), so a split or a
 * cut inside a moving image does not start its motion again. A still image is unchanged.
 */
export function withPieceImage<T extends EditClip>(piece: T, whole: EditClip, from: number, to: number): T {
  const look = whole.image;
  const len = clipLength(whole);
  if (!look?.from || !look.to || !(len > 0)) return piece;
  const [a, b] = look.part ?? [0, 1];
  const at = (x: number) => Math.round((a + ((b - a) * Math.min(len, Math.max(0, x))) / len) * 1e6) / 1e6;
  return { ...piece, image: { ...look, part: [at(from), at(to)] } };
}

/** Cuts the clip under an edited time in two. Null when that would leave a piece too short to keep (at or beside an edge). */
export function splitAt(doc: EditDoc, edited: number): EditDoc | null {
  const hit = locate(doc, edited);
  if (!hit) return null;
  const off = edited - hit.from;
  const len = clipLength(hit.clip);
  const head = partOf(hit.clip, 0, off);
  const tail = { ...partOf(hit.clip, off, len), id: newClipId() };
  if (!keepable(head) || !keepable(tail) || off < MIN_CLIP_SEC - EPS || len - off < MIN_CLIP_SEC - EPS) return null;
  const clips = [...doc.clips];
  clips.splice(hit.index, 1, withPieceImage(withPieceAudio(head, hit.clip.audio, true, false), hit.clip, 0, off), withPieceImage(withPieceAudio(tail, hit.clip.audio, false, true), hit.clip, off, len));
  return withClips(doc, clips);
}

/**
 * Removes an edited-time range; what follows closes up (ripple). Pieces too
 * short to keep go with it. Null when nothing would change or nothing would
 * be left (an edit keeps at least one part of the take).
 */
export function deleteRange(doc: EditDoc, from: number, to: number): EditDoc | null {
  const a = Math.max(0, Math.min(from, to));
  const b = Math.max(from, to);
  if (b - a < EPS) return null;
  const out: EditClip[] = [];
  for (const s of spans(doc)) {
    if (s.to <= a + EPS || s.from >= b - EPS) { out.push(s.clip); continue; }
    const head = withPieceImage(withPieceAudio(partOf(s.clip, 0, a - s.from), s.clip.audio, true, false), s.clip, 0, a - s.from);
    const tail = withPieceImage(withPieceAudio({ ...partOf(s.clip, b - s.from, s.to - s.from), id: a > s.from + EPS ? newClipId() : s.clip.id }, s.clip.audio, !(a > s.from + EPS), true), s.clip, b - s.from, s.to - s.from);
    if (a > s.from + EPS && keepable(head)) out.push(tidy(head));
    if (b < s.to - EPS && keepable(tail)) out.push(tidy(tail));
  }
  if (out.length === 0) return null;
  if (out.length === doc.clips.length && out.every((c, i) => c === doc.clips[i])) return null;
  return withClips(doc, out);
}

/** Removes one whole clip (a gap closes up). Null when nothing but gaps would be left. */
export function removeClip(doc: EditDoc, id: string): EditDoc | null {
  const rest = doc.clips.filter((c) => c.id !== id);
  if (rest.length === doc.clips.length || !rest.some((c) => !isGap(c))) return null;
  return withClips(doc, rest);
}

/**
 * A repeat whose stretch no clip keeps any more (its original was deleted or cut away) becomes the one that
 * keeps it, so the transcript and "what was removed" follow what really plays. The same object when nothing changes.
 */
export function settleRepeats(doc: EditDoc): EditDoc {
  if (!doc.clips.some((c) => c.repeat)) return doc;
  const clips = [...doc.clips];
  let changed = false;
  clips.forEach((c, i) => {
    if (!c.repeat || isFreeze(c)) return;
    if (clips.some((x) => x !== c && ownsTake(x) && x.end > c.start + EPS && x.start < c.end - EPS)) return;
    const { repeat: _r, ...own } = c;
    clips[i] = own;
    changed = true;
  });
  return changed ? withClips(doc, clips) : doc;
}

export type ClipEdge = 'start' | 'end';

/**
 * How far a clip's edge may go, in source seconds: not past the take, not
 * shorter than the shortest clip, and not into a part another clip already
 * shows (each moment of the take plays once, so "what was removed" stays a
 * plain answer).
 */
export function trimBounds(doc: EditDoc, id: string, edge: ClipEdge, duration: number): { min: number; max: number } | null {
  const clip = doc.clips.find((c) => c.id === id);
  if (!clip) return null;
  if (isFreeze(clip)) return null;
  // A repeat may show any part of its source; a clip that keeps the take is walled only by the others that do.
  const others = clip.repeat ? [] : doc.clips.filter((c) => c.id !== id && ownsTake(c));
  // Never past the start or end of the clip's own source.
  const own = rangeAt(doc, duration, clip.start);
  if (edge === 'start') {
    const wall = others.filter((c) => c.end <= clip.start + EPS).reduce((m, c) => Math.max(m, c.end), own.at);
    return { min: wall, max: round3(clip.end - MIN_CLIP_SEC) };
  }
  const wall = others.filter((c) => c.start >= clip.end - EPS).reduce((m, c) => Math.min(m, c.start), own.end);
  return { min: round3(clip.start + MIN_CLIP_SEC), max: wall };
}

/** Moves one edge of a clip to a source time, held inside `trimBounds`. Null when nothing changes. */
export function trimClip(doc: EditDoc, id: string, edge: ClipEdge, toSource: number, duration: number): EditDoc | null {
  const bounds = trimBounds(doc, id, edge, duration);
  if (!bounds || bounds.max < bounds.min) return null;
  const to = round3(clamp(toSource, bounds.min, bounds.max));
  const clip = doc.clips.find((c) => c.id === id);
  if (!clip || Math.abs(clip[edge] - to) < EPS) return null;
  return withClips(doc, doc.clips.map((c) => (c.id === id ? { ...c, [edge]: to } : c)));
}

/** Puts a clip at another place in the order (`toIndex` counts the list without it). Null when it would not move. */
export function moveClip(doc: EditDoc, id: string, toIndex: number): EditDoc | null {
  const from = doc.clips.findIndex((c) => c.id === id);
  if (from < 0) return null;
  const rest = doc.clips.filter((c) => c.id !== id);
  const to = clamp(Math.round(toIndex), 0, rest.length);
  if (to === from) return null;
  rest.splice(to, 0, doc.clips[from]);
  return withClips(doc, rest);
}

/** A part of the take no clip shows. `after` / `before`: the clips it sits between in the take, when they touch it. */
export interface Removed { start: number; end: number; after?: string; before?: string }

/** Everything cut from the take, in source order. With added sources, each one that plays is looked at on its own; one with no clip left is not part of the edit. */
export function removedSections(doc: EditDoc, duration: number): Removed[] {
  const out: Removed[] = [];
  for (const r of rangesOf(doc, duration)) {
    const sorted = doc.clips.filter((c) => ownsTake(c) && c.start >= r.at - EPS && c.start < r.end).sort((a, b) => a.start - b.start);
    if (r.id !== null && sorted.length === 0) continue;
    let at = r.at;
    let prev: EditClip | undefined;
    for (const c of sorted) {
      if (c.start - at >= MIN_CLIP_SEC) out.push({ start: round3(at), end: round3(c.start), after: prev && Math.abs(prev.end - at) <= EPS ? prev.id : undefined, before: c.id });
      if (c.end > at) { at = c.end; prev = c; }
    }
    if (r.end - at >= MIN_CLIP_SEC) out.push({ start: round3(at), end: round3(r.end), after: prev?.id });
  }
  return out;
}

/**
 * Brings a removed part back. It rejoins the clip it was cut from: when the
 * clips on both sides sit next to each other they become one again; otherwise
 * the clip before it (or else the one after) grows over it. With no clip
 * touching it, it returns as its own clip in take order.
 */
export function restoreSection(doc: EditDoc, start: number, end: number): EditDoc | null {
  if (end - start < EPS) return null;
  const i = doc.clips.findIndex((c) => ownsTake(c) && Math.abs(c.end - start) <= EPS);
  const j = doc.clips.findIndex((c) => ownsTake(c) && Math.abs(c.start - end) <= EPS);
  const clips = [...doc.clips];
  if (i >= 0 && j === i + 1 && same(clips[i], clips[j])) clips.splice(i, 2, joinClips(clips[i], clips[j]));
  else if (i >= 0) clips[i] = { ...clips[i], end: round3(end) };
  else if (j >= 0) clips[j] = { ...clips[j], start: round3(start) };
  else {
    const at = clips.findIndex((c) => c.start >= end - EPS);
    clips.splice(at < 0 ? clips.length : at, 0, { id: newClipId(), start: round3(start), end: round3(end) });
  }
  return withClips(doc, clips);
}

/** Two pieces of a clip joined again (`b` follows `a` in the take): one clip with the first's sound settings and the second's fade out. */
export function joinClips(a: EditClip, b: EditClip): EditClip {
  const { audio: _a, ...rest } = a;
  const out: ClipAudio = { ...a.audio };
  delete out.fadeOut;
  if (b.audio?.fadeOut !== undefined) out.fadeOut = b.audio.fadeOut;
  // Volume points of both pieces, in take order (a point both kept at the join is kept once).
  const keys = [...(a.audio?.keys ?? []), ...(b.audio?.keys ?? []).filter((k) => !(a.audio?.keys ?? []).some((x) => Math.abs(x[0] - k[0]) < EPS))].sort((x, y) => x[0] - y[0]);
  if (keys.length) out.keys = keys; else delete out.keys;
  return { ...rest, end: b.end, ...(Object.keys(out).length ? { audio: out } : {}) };
}

/** True when two clips play the same way (speed and direction), so joining them changes nothing else. */
const same = (a: EditClip, b: EditClip) => speedOf(a) === speedOf(b) && isReversed(a) === isReversed(b);

/**
 * The SOURCE edge a timeline edge moves (`side`: the clip's left or right end on the timeline) and how many
 * source seconds it moves per edited second dragged: a reversed clip's left end is its source end, and a
 * clip at 2x gives two source seconds for every second dragged.
 */
export function sourceEdge(clip: EditClip, side: ClipEdge): { edge: ClipEdge; k: number } {
  if (isReversed(clip)) return { edge: side === 'start' ? 'end' : 'start', k: -speedOf(clip) };
  return { edge: side, k: speedOf(clip) };
}

/** Sets how long a freeze frame holds (held to 0.1-60 s; a gap to MIN_CLIP_SEC..MAX_GAP_SEC). Null when it is not a freeze frame or nothing changes. */
export function setHold(doc: EditDoc, id: string, sec: number): EditDoc | null {
  const clip = doc.clips.find((c) => c.id === id);
  if (!clip || !isFreeze(clip)) return null;
  const hold = isGap(clip) ? clampGap(sec) : clampFreeze(sec);
  if (Math.abs((clip.hold ?? 0) - hold) < EPS) return null;
  return withClips(doc, doc.clips.map((c) => (c.id === id ? { ...c, hold } : c)));
}

/** The layout showing at a source time: the last entry at or before it (a grid when there is none). */
export function layoutAt(doc: EditDoc, source: number): EditLayout {
  let current: EditLayout | undefined;
  for (const l of doc.layouts) if (l.at <= source + EPS && (!current || l.at >= current.at)) current = l;
  return current ?? doc.layouts[0] ?? { id: 'default', at: 0, kind: 'grid' };
}

/** How a person is shown and heard, with the defaults filled in. */
export function mixOf(doc: EditDoc, personId: string): Required<Pick<EditPerson, 'hidden' | 'muted' | 'volume'>> {
  const p = doc.people[personId] ?? {};
  return { hidden: p.hidden === true, muted: p.muted === true, volume: typeof p.volume === 'number' ? clamp(p.volume, 0, 2) : 1 };
}

export function setPerson(doc: EditDoc, personId: string, patch: EditPerson): EditDoc {
  return { ...doc, people: { ...doc.people, [personId]: { ...doc.people[personId], ...patch } } };
}

/** "3.2 s", "1 min 4 s": a length in the words used for undo steps and cut points. */
export function spoken(sec: number): string {
  const s = Math.max(0, sec);
  if (s < 60) return `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
  const m = Math.floor(s / 60);
  return `${m} min ${Math.round(s - m * 60)} s`;
}
