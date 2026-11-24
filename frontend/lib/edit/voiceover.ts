/**
 * Voiceovers recorded in the editor: the pure rules. Checked by
 * lib/edit/__checks__/voiceover.check.mjs.
 *
 * A take is an ordinary added sound (doc.sounds) of kind 'voice', so it is
 * moved, trimmed, muted and exported like any other sound row. What makes it
 * a voice:
 * - It is speech: the export mixes it with the people before their sound
 *   lowers the music (backend services/export/planAudio.ts mixGraph), and the
 *   preview routes it to the speech bus (player/soundBed.ts), so music marked
 *   "lower under speech" dips under the narration as it does under a person.
 *   It is never lowered itself.
 * - `replace` (the "Replace selection" choice, Descript's Editor Recorder
 *   "record over the highlighted script"): while it plays the people's own
 *   sound is muted, with 20 ms fades. Decided on the take, not as a separate
 *   mute range: moving, trimming, muting or deleting the take moves or
 *   removes the muting with it, so an edit can never be left with a silent
 *   hole where a deleted take used to be, and one undo takes back both.
 *   Only the people go quiet; music and effects keep playing under it.
 *
 * Where a take lands (`planTake`): at the playhead, running until the edit
 * ends (the recorder stops there), or over the selected range with
 * `replace`, stopped at the range's end. `placeTake` turns the uploaded file
 * into the row, skipping `lead` seconds at its start (what the recorder
 * caught before the picture started moving, plus the microphone's own
 * latency), so the first word sits where it was spoken against the picture.
 * A retake (`replaceId`) puts the new file in the old take's row: same id,
 * same place, one undo step.
 */

import { MIN_CLIP_SEC, round3, totalLength, type EditDoc, type EditSound } from './doc';
import { MAX_SOUNDS, newSoundId, type SoundAsset } from './sounds';

/** A take's short fade at each end (the export's cut fade), so room tone does not start or stop on a click. */
export const TAKE_FADE_SEC = 0.02;
/** How long the people's sound takes to go quiet at the start of a replacing take and come back at its end. Mirrors planAudio.ts QUIET_FADE_SEC. */
export const QUIET_FADE_SEC = 0.02;
/** Never skip more than this at the start of a take: more means something went wrong measuring, and the take is kept whole. */
export const MAX_LEAD_SEC = 1;

/** Where a take is recorded, EDITED seconds: from `at` until `until` (the recorder stops there). */
export interface TakePlan { at: number; until: number; replace: boolean }
export interface Range { from: number; to: number }

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * Where the next take goes. Replace needs a selected stretch at least the shortest clip long; otherwise the
 * take starts at the playhead (an edit that ends right there has no room). Answers why not in plain words.
 */
export function planTake(doc: EditDoc, playhead: number, range: Range | null, replace: boolean, retakeOf?: string): TakePlan | { problem: string } {
  const total = totalLength(doc);
  if (!retakeOf && doc.sounds.length >= MAX_SOUNDS) return { problem: `An edit can hold up to ${MAX_SOUNDS} sounds. Delete one first.` };
  if (replace) {
    if (!range) return { problem: 'Drag across the timeline to select the part to record over.' };
    const from = round3(clamp(Math.min(range.from, range.to), 0, total));
    const to = round3(clamp(Math.max(range.from, range.to), 0, total));
    if (to - from < MIN_CLIP_SEC) return { problem: 'Select a longer part to record over.' };
    return { at: from, until: to, replace: true };
  }
  const at = round3(clamp(playhead, 0, total));
  if (total - at < 0.5) return { problem: 'Move the playhead to where the voiceover should start.' };
  return { at, until: round3(total), replace: false };
}

/** "Voiceover 3": one more than the takes the edit holds. */
export function takeName(doc: EditDoc): string {
  return `Voiceover ${doc.sounds.filter((s) => s.kind === 'voice').length + 1}`;
}

/**
 * The take as a sound row: `asset` is the uploaded file, `lead` the seconds at its start to skip. It plays
 * from the plan's start for as long as was recorded, never past the plan's end. With `replaceId` (a retake)
 * it takes the place of that row, keeping its id. Null when nothing usable was recorded, or the edit is full.
 */
export function placeTake(doc: EditDoc, plan: TakePlan, asset: SoundAsset, lead = 0, replaceId?: string): { doc: EditDoc; id: string } | null {
  const start = round3(clamp(Number.isFinite(lead) ? lead : 0, 0, MAX_LEAD_SEC));
  const length = round3(Math.min(asset.duration - start, plan.until - plan.at, totalLength(doc) - plan.at));
  if (length < MIN_CLIP_SEC) return null;
  const fade = round3(Math.min(TAKE_FADE_SEC, length / 4));
  const old = replaceId ? doc.sounds.find((s) => s.id === replaceId) : undefined;
  const sound: EditSound = {
    id: old?.id ?? newSoundId(), src: asset.src, name: (old?.name ?? asset.name).slice(0, 120), at: plan.at, start, end: round3(start + length),
    volume: 1, kind: 'voice', duck: false, fadeIn: fade, fadeOut: fade, ...(plan.replace ? { replace: true } : {}),
  };
  if (old) return { doc: { ...doc, sounds: doc.sounds.map((s) => (s.id === old.id ? sound : s)) }, id: sound.id };
  if (doc.sounds.length >= MAX_SOUNDS) return null;
  return { doc: { ...doc, sounds: [...doc.sounds, sound] }, id: sound.id };
}

/** The plan a retake of this row records with: from the same place; a replacing take over the same stretch, a plain one up to the end of the edit. */
export function retakePlan(doc: EditDoc, s: EditSound): TakePlan {
  return s.replace === true ? { at: s.at, until: round3(s.at + s.end - s.start), replace: true } : { at: s.at, until: round3(totalLength(doc)), replace: false };
}

/** Turns "mutes the people while it plays" on or off for a voiceover. Null when nothing changes. */
export function setReplace(doc: EditDoc, id: string, on: boolean): EditDoc | null {
  const s = doc.sounds.find((x) => x.id === id);
  if (!s || s.kind !== 'voice' || (s.replace === true) === on) return null;
  const { replace: _r, ...rest } = s;
  return { ...doc, sounds: doc.sounds.map((x) => (x.id === id ? (on ? { ...rest, replace: true } : rest) : x)) };
}

/**
 * Where the people are muted, EDITED seconds: under every heard voiceover that replaces them, clipped to the
 * edit, touching stretches merged. Mirrors backend services/export/planAudio.ts quietRanges.
 */
export function quietRanges(doc: EditDoc): Range[] {
  const total = totalLength(doc);
  const raw = doc.sounds
    .filter((s) => s.kind === 'voice' && s.replace === true && s.volume > 0 && s.end > s.start && s.at < total)
    .map((s) => ({ from: s.at, to: Math.min(total, s.at + (s.end - s.start)) }))
    .sort((a, b) => a.from - b.from);
  const out: Range[] = [];
  for (const r of raw) {
    const last = out[out.length - 1];
    if (last && r.from <= last.to + 1e-6) last.to = Math.max(last.to, r.to);
    else out.push({ ...r });
  }
  return out;
}

/** The people's gain at EDITED time `t`: 1, down to 0 over QUIET_FADE_SEC into a quiet stretch and back over its last QUIET_FADE_SEC (the export's expression). */
export function peopleGainAt(ranges: Range[], t: number): number {
  let g = 1;
  for (const r of ranges) g *= 1 - clamp(Math.min(t - r.from, r.to - t) / QUIET_FADE_SEC, 0, 1);
  return g;
}

/**
 * Seconds to skip at the start of the recorded file: from the recorder starting to the picture starting to
 * move (`recorderStart` and `clockStart` on the same millisecond clock), plus what the microphone reports as its
 * own delay. Never negative; capped at MAX_LEAD_SEC.
 */
export function leadOf(recorderStart: number, clockStart: number, micLatencySec = 0): number {
  const lead = (clockStart - recorderStart) / 1000 + (Number.isFinite(micLatencySec) ? Math.max(0, Math.min(0.2, micLatencySec)) : 0);
  return round3(clamp(lead, 0, MAX_LEAD_SEC));
}
