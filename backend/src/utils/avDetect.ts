import { FRAME_SEC, LOUDNESS_STEP_SEC, loudnessFromEnergy, type TrackAudio } from './avFeatures';
import { clamp01, mean, mergeEvents, percentile, round3, runs, shareAcrossPeople, type AvEvent } from './avEvents';

/**
 * Sound detectors for clip detection, heuristics over utils/avFeatures series,
 * no models. Every threshold is relative to the track's own levels (its noise
 * floor and its typical speech), so a quiet mic and a loud one are judged the
 * same way. Calibrated on generated sound in services/avSignals/__checks__.
 *
 *  - loud: momentary loudness well above this speaker's usual speech.
 *  - laughter: bright (breathy, broadband) bursts repeating at a steady
 *    3-7 per second with deep dips between them ("ha-ha-ha").
 *  - applause: two seconds or more of steady bright noise with no gaps.
 *  - lively: two or more people's own mics at speech level at once for a
 *    good part of a few seconds (talking over each other), stronger when
 *    the level rises.
 *
 * Pure: series in, events out.
 */

const FRAMES_PER_STEP = Math.round(LOUDNESS_STEP_SEC / FRAME_SEC);
/** Frames this far above the floor are sound, not room tone. */
const ACTIVE_OVER_FLOOR_DB = 12;
const MIN_ACTIVE_FRAMES = 50;

const LOUD_OVER_DB = 7;
const LOUD_MIN_STEPS = 3;

const LAUGH_WIN = 60;
const LAUGH_MIN_LAG = 7;
const LAUGH_MAX_LAG = 15;
const LAUGH_MIN_R = 0.4;
const LAUGH_MIN_DEPTH_DB = 12;
const LAUGH_MIN_BRIGHT = 0.3;
const LAUGH_MIN_STEPS = 3;

const CLAP_WIN = 100;
const CLAP_MIN_ACTIVE = 0.92;
const CLAP_MIN_BRIGHT = 0.5;
const CLAP_MAX_DEPTH_DB = 12;
const CLAP_MIN_STEPS = 5;

const TALK_UNDER_SPEECH_DB = 8;
const LIVELY_WIN_STEPS = 40;
const LIVELY_HOP_STEPS = 10;
const LIVELY_MIN_OVERLAP = 0.2;

export interface Levels {
  floorDb: number;
  /** Median level of the frames that are sound. */
  speechDb: number;
}

/** The track's floor and usual speech level; null when it is (nearly) silent. */
export function levelsOf(energyDb: number[]): Levels | null {
  if (energyDb.length < MIN_ACTIVE_FRAMES) return null;
  const floorDb = percentile(energyDb, 0.1);
  const active = energyDb.filter((e) => e > floorDb + ACTIVE_OVER_FLOOR_DB);
  if (active.length < MIN_ACTIVE_FRAMES) return null;
  return { floorDb, speechDb: percentile(active, 0.5) };
}

const stepSec = (i: number) => round3(i * LOUDNESS_STEP_SEC);

/** Moments this speaker is much louder than they usually are. */
export function detectLoud(track: TrackAudio, levels: Levels): AvEvent[] {
  const loud = track.loudness.length ? track.loudness : loudnessFromEnergy(track.energyDb);
  const speaking = loud.map((_, i) => {
    const from = i * FRAMES_PER_STEP;
    const frames = track.energyDb.slice(Math.max(0, from - 3 * FRAMES_PER_STEP), from + FRAMES_PER_STEP);
    return frames.some((e) => e > levels.floorDb + ACTIVE_OVER_FLOOR_DB);
  });
  const usual = loud.filter((v, i) => speaking[i] && v > -70);
  if (usual.length < 10) return [];
  const base = percentile(usual, 0.5);
  const over = loud.map((v) => v - base >= LOUD_OVER_DB);
  return runs(over, LOUD_MIN_STEPS, 1).map(([a, b]) => {
    const peak = Math.max(...loud.slice(a, b + 1)) - base;
    // M covers the 400 ms before each step: the moment itself started up to 0.4 s earlier.
    return { kind: 'loud' as const, startSec: Math.max(0, stepSec(a) - 0.4), endSec: stepSec(b + 1), strength: round3(clamp01((peak - 4) / 8)) };
  });
}

/** Strongest normalised autocorrelation of the window's envelope at the laugh-rate lags. */
export function burstRegularity(envDb: number[], floorDb: number): number {
  const lifted = envDb.map((e) => Math.max(e, floorDb + 6));
  const m = mean(lifted);
  const x = lifted.map((v) => v - m);
  let energy = 0;
  for (const v of x) energy += v * v;
  if (energy <= 1e-9) return 0;
  let best = 0;
  for (let lag = LAUGH_MIN_LAG; lag <= LAUGH_MAX_LAG; lag++) {
    let s = 0;
    for (let i = 0; i + lag < x.length; i++) s += x[i] * x[i + lag];
    best = Math.max(best, s / energy);
  }
  return best;
}

/** Laughter-like stretches, as [first, last] step pairs with their best regularity. */
function laughWindows(track: TrackAudio, levels: Levels): Array<{ step: number; r: number }> {
  const hits: Array<{ step: number; r: number }> = [];
  for (let from = 0; from + LAUGH_WIN <= track.energyDb.length; from += FRAMES_PER_STEP) {
    const env = track.energyDb.slice(from, from + LAUGH_WIN);
    const top = percentile(env, 0.9);
    if (top < levels.speechDb - 3) continue;
    if (top - percentile(env, 0.2) < LAUGH_MIN_DEPTH_DB) continue;
    const bright = track.bright.slice(from, from + LAUGH_WIN).filter((_, i) => env[i] > top - 10);
    if (mean(bright) < LAUGH_MIN_BRIGHT) continue;
    const r = burstRegularity(env, levels.floorDb);
    if (r >= LAUGH_MIN_R) hits.push({ step: from / FRAMES_PER_STEP, r });
  }
  return hits;
}

export function detectLaughter(track: TrackAudio, levels: Levels): AvEvent[] {
  const hits = laughWindows(track, levels);
  if (!hits.length) return [];
  const steps = Math.ceil(track.energyDb.length / FRAMES_PER_STEP);
  const flags = new Array<boolean>(steps).fill(false);
  const r = new Map<number, number>();
  for (const h of hits) { flags[h.step] = true; r.set(h.step, h.r); }
  const winSteps = LAUGH_WIN / FRAMES_PER_STEP;
  return runs(flags, LAUGH_MIN_STEPS, 1).map(([a, b]) => {
    let best = 0;
    for (let i = a; i <= b; i++) best = Math.max(best, r.get(i) ?? 0);
    const len = (b - a + winSteps) * LOUDNESS_STEP_SEC;
    return { kind: 'laughter' as const, startSec: stepSec(a), endSec: stepSec(b + winSteps), strength: round3(clamp01(0.35 + (best - LAUGH_MIN_R) + (len - 1) / 4)) };
  });
}

export function detectApplause(track: TrackAudio, levels: Levels): AvEvent[] {
  const steps = Math.ceil(track.energyDb.length / FRAMES_PER_STEP);
  const flags = new Array<boolean>(steps).fill(false);
  for (let from = 0; from + CLAP_WIN <= track.energyDb.length; from += FRAMES_PER_STEP) {
    const env = track.energyDb.slice(from, from + CLAP_WIN);
    const on = env.filter((e) => e > levels.floorDb + ACTIVE_OVER_FLOOR_DB).length / env.length;
    if (on < CLAP_MIN_ACTIVE) continue;
    if (percentile(env, 0.95) - percentile(env, 0.05) > CLAP_MAX_DEPTH_DB) continue;
    if (mean(track.bright.slice(from, from + CLAP_WIN)) < CLAP_MIN_BRIGHT) continue;
    flags[from / FRAMES_PER_STEP] = true;
  }
  const winSteps = CLAP_WIN / FRAMES_PER_STEP;
  return runs(flags, CLAP_MIN_STEPS, 1).map(([a, b]) => {
    const len = (b - a + winSteps) * LOUDNESS_STEP_SEC;
    return { kind: 'applause' as const, startSec: stepSec(a), endSec: stepSec(b + winSteps), strength: round3(clamp01(0.5 + (len - 2.5) / 5)) };
  });
}

/** Per 100 ms step: is this person talking at their own speech level (not just bleed from others)? */
function talkingSteps(track: TrackAudio, levels: Levels): boolean[] {
  const steps = Math.floor(track.energyDb.length / FRAMES_PER_STEP);
  const out: boolean[] = [];
  for (let s = 0; s < steps; s++) {
    const frames = track.energyDb.slice(s * FRAMES_PER_STEP, (s + 1) * FRAMES_PER_STEP);
    out.push(percentile(frames, 0.5) > levels.speechDb - TALK_UNDER_SPEECH_DB);
  }
  return out;
}

/** Mean level of the talking steps of all people in [from, to), dB. */
function levelOver(tracks: Array<{ track: TrackAudio; talk: boolean[] }>, from: number, to: number): number {
  const vals: number[] = [];
  for (const { track, talk } of tracks) {
    for (let s = Math.max(0, from); s < Math.min(to, talk.length); s++) {
      if (talk[s]) vals.push(mean(track.energyDb.slice(s * FRAMES_PER_STEP, (s + 1) * FRAMES_PER_STEP)));
    }
  }
  return vals.length ? mean(vals) : NaN;
}

/** Talking over each other, from two or more people's own mics. */
export function detectLively(tracks: TrackAudio[]): AvEvent[] {
  const usable = tracks.map((track) => ({ track, levels: levelsOf(track.energyDb) }))
    .filter((t): t is { track: TrackAudio; levels: Levels } => t.levels !== null)
    .map(({ track, levels }) => ({ track, talk: talkingSteps(track, levels) }));
  if (usable.length < 2) return [];
  const steps = Math.min(...usable.map((u) => u.talk.length));
  const out: AvEvent[] = [];
  for (let from = 0; from + LIVELY_WIN_STEPS <= steps; from += LIVELY_HOP_STEPS) {
    let both = 0;
    for (let s = from; s < from + LIVELY_WIN_STEPS; s++) {
      if (usable.filter((u) => u.talk[s]).length >= 2) both++;
    }
    const frac = both / LIVELY_WIN_STEPS;
    if (frac < LIVELY_MIN_OVERLAP) continue;
    const rise = levelOver(usable, from, from + LIVELY_WIN_STEPS) - levelOver(usable, from - 2 * LIVELY_WIN_STEPS, from);
    const strength = clamp01((frac - 0.15) / 0.35 + (rise >= 2 ? 0.2 : 0));
    out.push({ kind: 'lively', startSec: stepSec(from), endSec: stepSec(from + LIVELY_WIN_STEPS), strength: round3(strength), people: usable.length });
  }
  return mergeEvents(out, 0);
}

/**
 * Every sound event of a take: loud, laughter and applause per track
 * (moments several people's tracks share count those people), lively from
 * the tracks together.
 */
export function detectAudioEvents(tracks: TrackAudio[]): AvEvent[] {
  const perTrack = tracks.map((t) => {
    const levels = levelsOf(t.energyDb);
    if (!levels) return [];
    const claps = detectApplause(t, levels);
    const laughs = detectLaughter(t, levels).filter((l) => !claps.some((c) => c.startSec < l.endSec && c.endSec > l.startSec));
    return [...detectLoud(t, levels), ...laughs, ...claps];
  });
  const people = tracks.filter((t) => t.person).length;
  const shared = people > 1 ? shareAcrossPeople(perTrack) : perTrack.flat();
  return mergeEvents([...shared, ...detectLively(tracks.filter((t) => t.person))]);
}
