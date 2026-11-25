import { arrangePeople } from '../services/export/peopleLayout';
import { followKeys, type SubjectSample } from './keepInFrame';

/**
 * Follow the speaker for clips: where a vertical, square or portrait crop of
 * a wide picture sits over time, as keyframes [source seconds, crop position].
 * Crop position is the clip's cropBias (0 flush left, 1 flush right), so a
 * clip with no keyframes is exactly the fixed crop it always was.
 *
 * Who is where comes from the take (services/clipFollowPlan.ts): per-person
 * transcripts say who talks when, the people's seats say where they sit in
 * the picture. A camera operator's rules keep it calm: a shot is held for at
 * least `minHoldSec`, a short remark ("yeah", "right") never takes the picture,
 * the move starts a beat before the first word and glides (smoothstep) rather
 * than jumps, and small moves are not made at all.
 *
 * Reference: Riverside Magic Clips and OpusClip's active-speaker reframe for
 * vertical clips; users complain about crops that jitter with every word and
 * that switch on interjections, hence the hold and the interjection rule.
 * The preview interpolates the same keys (frontend/lib/clips/follow.ts) and
 * the renderer writes the same curve as an ffmpeg expression.
 */

/** [SOURCE seconds, crop position 0..1]. */
export type CropKey = [number, number];
/** One person in the picture: `x` is the middle of them, 0..1 of the picture's width. */
export interface Seat { readonly id: string; readonly x: number }
/** One stretch of one person talking, SOURCE seconds. */
export interface Talk { person: string; start: number; end: number }
export interface SpokenWord { start: number; end: number; speaker?: string }

export interface FollowRules {
  /** The shortest a shot is held, seconds. */ minHoldSec: number;
  /** How long a move takes, seconds. */ glideSec: number;
  /** How long before the first word the move starts, seconds. */ leadSec: number;
  /** Talk shorter than this never takes the picture, seconds. */ interjectionSec: number;
  /** Words this close together are one stretch of talk, seconds. */ phraseGapSec: number;
  /** Moves smaller than this share of the slack are not made. */ dead: number;
}
export const FOLLOW_RULES: FollowRules = { minHoldSec: 2.5, glideSec: 0.6, leadSec: 0.25, interjectionSec: 1, phraseGapSec: 0.7, dead: 0.04 };
/** A ten-minute clip that changes speaker every two seconds stays well under this. */
export const MAX_CROP_KEYS = 800;

const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));
const ease = (u: number): number => { const v = clamp01(u); return v * v * (3 - 2 * v); };
const tidy = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** Crop position that centres a point `x` (0..1 of the width) in a frame showing `window` of the width. */
export function biasFor(x: number, window: number): number {
  if (!(window < 1)) return 0.5;
  return r3(clamp01((x - window / 2) / (1 - window)));
}

/** Crop position at a time: held before the first key and after the last, smoothstep between two. */
export function biasAt(keys: ReadonlyArray<CropKey>, t: number, fallback = 0.5): number {
  if (keys.length === 0) return fallback;
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, b0] = keys[i];
    const [t1, b1] = keys[i + 1];
    if (t < t1) return b0 + (b1 - b0) * (t1 > t0 ? ease((t - t0) / (t1 - t0)) : 1);
  }
  return keys[keys.length - 1][1];
}

/**
 * Which person each transcript speaker is, by name. Studio transcripts label
 * words with the person's name, numbered when two share one ("Sam 2"); a first
 * name alone matches when only one person has it. Unmatched speakers are left out.
 */
export function matchSpeakers(speakers: ReadonlyArray<string>, people: ReadonlyArray<{ id: string; name: string }>): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  const take = (speaker: string, person?: { id: string }): void => {
    if (person && !used.has(person.id) && !out.has(speaker)) { out.set(speaker, person.id); used.add(person.id); }
  };
  for (const s of speakers) {
    const name = tidy(s);
    take(s, people.find((p) => tidy(p.name) === name && !used.has(p.id)));
    const numbered = /^(.*) (\d+)$/.exec(name);
    if (numbered) take(s, people.filter((p) => tidy(p.name) === numbered[1])[Number(numbered[2]) - 1]);
  }
  for (const s of speakers) {
    if (out.has(s)) continue;
    const first = tidy(s).split(' ')[0];
    const same = people.filter((p) => !used.has(p.id) && tidy(p.name).split(' ')[0] === first);
    if (first && same.length === 1) take(s, same[0]);
  }
  return out;
}

/** Stretches of talk from words, for speakers that are known people (`who`: speaker label to person id). */
export function talksFromWords(words: ReadonlyArray<SpokenWord>, who: ReadonlyMap<string, string>, rules: FollowRules = FOLLOW_RULES): Talk[] {
  const open = new Map<string, Talk>();
  const out: Talk[] = [];
  for (const w of [...words].sort((a, b) => a.start - b.start)) {
    const person = w.speaker ? who.get(w.speaker) : undefined;
    if (!person) continue;
    const talk = open.get(person);
    if (talk && w.start - talk.end <= rules.phraseGapSec) { talk.end = Math.max(talk.end, w.end); continue; }
    const next = { person, start: w.start, end: w.end };
    open.set(person, next);
    out.push(next);
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Who is shown from when: a held shot per person, switched only for real talk after the hold. */
export function shotsFrom(talks: ReadonlyArray<Talk>, rules: FollowRules = FOLLOW_RULES): Array<{ at: number; person: string }> {
  const real = talks.filter((t) => t.end - t.start >= rules.interjectionSec);
  const list = real.length ? real : [...talks];
  if (list.length === 0) return [];
  const shots = [{ at: Math.max(0, list[0].start - rules.leadSec), person: list[0].person }];
  for (const talk of list.slice(1)) {
    const now = shots[shots.length - 1];
    if (talk.person === now.person) continue;
    const at = Math.max(talk.start - rules.leadSec, now.at + rules.minHoldSec);
    // Done talking before the hold allowed a cut: the picture stays where it is.
    if (at >= talk.end) continue;
    shots.push({ at, person: talk.person });
  }
  return shots;
}

/** Keys for a list of shots: a glide at each change that moves the crop more than the still zone. */
export function keysFromShots(
  shots: ReadonlyArray<{ at: number; person: string }>, seats: ReadonlyArray<Seat>, window: number, rules: FollowRules = FOLLOW_RULES,
): CropKey[] {
  const biasOf = (person: string): number | null => {
    const seat = seats.find((s) => s.id === person);
    return seat ? biasFor(seat.x, window) : null;
  };
  const keys: CropKey[] = [];
  for (const shot of shots) {
    const bias = biasOf(shot.person);
    if (bias === null) continue;
    if (keys.length === 0) { keys.push([r3(shot.at), bias]); continue; }
    const [lastT, lastB] = keys[keys.length - 1];
    if (Math.abs(bias - lastB) <= rules.dead) continue;
    const start = Math.max(shot.at, lastT);
    if (start > lastT + 1e-3) keys.push([r3(start), lastB]);
    keys.push([r3(start + rules.glideSec), bias]);
    if (keys.length >= MAX_CROP_KEYS - 1) break;
  }
  return keys;
}

/** Follow the speaker over a take: empty when fewer than two seated people talk (a fixed crop then). */
export function speakerCropKeys(talks: ReadonlyArray<Talk>, seats: ReadonlyArray<Seat>, window: number, rules: FollowRules = FOLLOW_RULES): CropKey[] {
  const seated = new Set(seats.map((s) => s.id));
  const heard = talks.filter((t) => seated.has(t.person));
  if (new Set(heard.map((t) => t.person)).size < 2 || !(window < 1)) return [];
  return keysFromShots(shotsFrom(heard, rules), seats, window, rules);
}

/** How many people a camera usually shows: the median count of faces of a useful size. */
export function peopleSeen(samples: ReadonlyArray<SubjectSample>): number {
  const counts = samples.map((s) => s.faces.filter((f) => f[2] >= 0.015).length).sort((a, b) => a - b);
  return counts.length ? counts[Math.floor(counts.length / 2)] : 0;
}

/** Keep the faces in frame (one wide camera, no seats): the editor's calm follow, as crop positions. */
export function faceCropKeys(samples: ReadonlyArray<SubjectSample>, window: number): CropKey[] {
  if (!(window < 1)) return [];
  return followKeys(samples, 'calm', window).slice(0, MAX_CROP_KEYS).map(([t, x]) => [t, biasFor(x, window)] as CropKey);
}

/**
 * The keys of one clip, in CLIP seconds (0 at its start): the position at the
 * start, every key inside, the position at the end. Empty when the crop never
 * moves inside the clip, so a still clip renders with the plain fixed crop.
 */
export function clipKeys(keys: ReadonlyArray<CropKey>, startSec: number, endSec: number): CropKey[] {
  if (keys.length === 0 || !(endSec > startSec)) return [];
  const inside = keys.filter((k) => k[0] > startSec && k[0] < endSec).map(([t, b]) => [r3(t - startSec), b] as CropKey);
  const out: CropKey[] = [[0, r3(biasAt(keys, startSec))], ...inside, [r3(endSec - startSec), r3(biasAt(keys, endSec))]];
  const moves = out.some((k) => Math.abs(k[1] - out[0][1]) > 1e-3);
  return moves ? out : [];
}

/** The crop's width as a share of the picture's width for an output shape (the renderer's own sums). */
export function windowOf(srcW: number, srcH: number, aspectW: number, aspectH: number): number {
  if (!(srcW > 0 && srcH > 0)) return 1;
  return Math.min(srcW, (srcH * aspectW) / aspectH) / srcW;
}

/** The stage's people box on 16:9, percent (export/peopleLayout BOX.landscape). */
const STAGE_BOX = { x: 1.25, w: 97.5, h: 95.56 };

/** Where the studio's grid seats each of `ids` across a 16:9 stage, 0..1 of the width. */
export function stageSeats(ids: readonly string[]): Seat[] {
  const rects = arrangePeople(ids.length, { w: 1920 * (STAGE_BOX.w / 100), h: 1080 * (STAGE_BOX.h / 100) });
  return ids.map((id, i) => ({ id, x: (STAGE_BOX.x + (STAGE_BOX.w * (rects[i].x + rects[i].w / 2)) / 100) / 100 }));
}
