/**
 * Live mic processing in the studio (tracker audio-live-dsp): what a person turns on, how it is stored
 * (one copy per microphone on this computer) and which stages actually run. Pure: no Web Audio here.
 *
 * Research (2026-12-17): OBS's audio filters run as an ordered chain per source (noise suppression, gate,
 * compressor, limiter) with a gain-reduction meter; NVIDIA Broadcast and Discord's Krisp show each tool
 * as one named switch, no knobs; Riverside and StreamYard keep mic settings per device; Voicemod and
 * Discord label a changed voice so nobody mistakes it. So: named switches, one gate threshold, one
 * compressor amount, a meter with gain reduction, settings remembered per mic.
 *
 * THE CHAIN ORDER (one place, mirrored in backend/CLAUDE.md "Live mic processing"):
 *   1. Browser capture: echo cancellation, then noise suppression, then auto volume ("Studio sound",
 *      lib/prefs/studioSound.ts, getUserMedia constraints).
 *   2. Voice effect (voiceEffects.ts), when one is on.
 *   3. EQ preset (the editor's own coefficients, lib/edit/voiceFx.ts) as IIR filters.
 *   4. Noise gate, de-esser, compressor, limiter, in that order, in one AudioWorklet (worklet.ts);
 *      the low-CPU mode runs the EQ and native DynamicsCompressor nodes only.
 *   5. The processed track is what LiveKit publishes AND what the local recorder records
 *      (LocalTrack.mediaStreamTrack is the processor's output), so stream and recording match.
 * No double processing: the gate runs only while the browser's noise suppression is off (both cut the
 * room between words; stacked they chop word endings), and while the compressor is on the browser's auto
 * volume is turned off at capture (two levellers pump against each other). Nothing here suppresses noise
 * itself, and nothing later (Audio enhance, Clean sound in the editor) knows about it: see backend/CLAUDE.md.
 */

import { GATE_DEFAULT_DB, GATE_MAX_DB, GATE_MIN_DB, type VoiceEq } from '../../edit/voiceFx';
import type { CompPreset } from '../../edit/mix';
import { isVoiceEffect, type VoiceEffect } from './voiceEffects';

export type LiveEq = 'off' | 'clarity' | 'warmth';
export type LiteChoice = 'auto' | 'on' | 'off';
export type CompChoice = 'off' | CompPreset;

export interface LiveDsp {
  /** The master switch ("Mic processing"); off = the mic as captured, whatever else is set. */
  on: boolean;
  gate: boolean;
  /** Gate threshold, dBFS RMS. */
  gateDb: number;
  eq: LiveEq;
  deess: boolean;
  comp: CompChoice;
  limiter: boolean;
  /** Low-CPU mode: auto picks it on weak machines or without AudioWorklet. */
  lite: LiteChoice;
}

export const LIVE_DSP_DEFAULT: LiveDsp = { on: false, gate: true, gateDb: GATE_DEFAULT_DB, eq: 'off', deess: false, comp: 'light', limiter: true, lite: 'auto' };
export const LIVE_EQS: LiveEq[] = ['off', 'clarity', 'warmth'];
export const COMP_CHOICES: CompChoice[] = ['off', 'light', 'medium', 'strong'];
export const EQ_LABEL: Record<LiveEq, string> = { off: 'Off', clarity: 'Voice clarity', warmth: 'Warmth' };
/** The editor's preset each live EQ uses (same coefficients, so a take sounds as it did live). */
export const EQ_OF: Record<Exclude<LiveEq, 'off'>, VoiceEq> = { clarity: 'boost', warmth: 'warm' };
/** The limiter's ceiling, dBFS (true peak is not measured live; -1 leaves room for the codec). */
export const LIMIT_CEILING_DB = -1;
/** De-ess amount (lib/edit/voiceRepair.ts scale) used live: gentle, a live voice cannot be undone. */
export const LIVE_DEESS_AMOUNT = 40;

const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);

/** Stored settings read safely: unknown keys dropped, ranges held. */
export function readLiveDsp(raw: unknown): LiveDsp {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const d = LIVE_DSP_DEFAULT;
  const g = typeof r.gateDb === 'number' && Number.isFinite(r.gateDb) ? Math.round(Math.min(GATE_MAX_DB, Math.max(GATE_MIN_DB, r.gateDb))) : d.gateDb;
  return {
    on: bool(r.on, d.on), gate: bool(r.gate, d.gate), gateDb: g, eq: pick(r.eq, LIVE_EQS, d.eq), deess: bool(r.deess, d.deess),
    comp: pick(r.comp, COMP_CHOICES, d.comp), limiter: bool(r.limiter, d.limiter), lite: pick(r.lite, ['auto', 'on', 'off'] as const, d.lite),
  };
}

/** What this machine can run. */
export interface Caps { worklet: boolean; cores: number }

/** True when the low-CPU chain runs: asked for, or auto on a machine with 2 cores or fewer / no AudioWorklet. */
export const runsLite = (dsp: LiveDsp, caps: Caps): boolean => !caps.worklet || dsp.lite === 'on' || (dsp.lite === 'auto' && caps.cores > 0 && caps.cores <= 2);

export type ChainNote = 'gate-needs-ns-off' | 'lite-no-gate' | 'lite-no-deess' | 'lite-no-pitch';

/** Exactly what runs, after the rules above. `mode` bypass = the mic passes through untouched. */
export interface ChainPlan {
  mode: 'bypass' | 'full' | 'lite';
  fx: VoiceEffect;
  eq: VoiceEq | null;
  gateDb: number | null;
  deess: boolean;
  comp: CompPreset | null;
  limiter: boolean;
  notes: ChainNote[];
}

export function planChain(dsp: LiveDsp, fx: VoiceEffect, studio: { noiseSuppression: boolean }, caps: Caps): ChainPlan {
  const lite = runsLite(dsp, caps);
  const notes: ChainNote[] = [];
  let effect: VoiceEffect = isVoiceEffect(fx) ? fx : 'none';
  if (lite && (effect === 'higher' || effect === 'deeper')) { effect = 'none'; notes.push('lite-no-pitch'); }
  if (!dsp.on && effect === 'none') return { mode: 'bypass', fx: 'none', eq: null, gateDb: null, deess: false, comp: null, limiter: false, notes };
  const on = dsp.on;
  let gateDb: number | null = on && dsp.gate ? dsp.gateDb : null;
  if (gateDb !== null && studio.noiseSuppression) { gateDb = null; notes.push('gate-needs-ns-off'); }
  if (gateDb !== null && lite) { gateDb = null; notes.push('lite-no-gate'); }
  let deess = on && dsp.deess;
  if (deess && lite) { deess = false; notes.push('lite-no-deess'); }
  return {
    mode: lite ? 'lite' : 'full', fx: effect, eq: on && dsp.eq !== 'off' ? EQ_OF[dsp.eq] : null, gateDb, deess,
    comp: on && dsp.comp !== 'off' ? dsp.comp : null, limiter: on && dsp.limiter, notes,
  };
}

/** Capture constraints over the Studio sound ones: the compressor takes over levelling from the browser's auto volume. */
export function captureOverrides(dsp: LiveDsp): { autoGainControl?: false } {
  return dsp.on && dsp.comp !== 'off' ? { autoGainControl: false } : {};
}

/** What the host sees of a person's processing (sent as socket `audio:state`; backend utils/liveAudio.ts reads the same shape). */
export interface AudioReport { mode: ChainPlan['mode']; gate: boolean; eq: LiveEq; deess: boolean; comp: CompChoice; limiter: boolean; fx: VoiceEffect }

export function reportOf(plan: ChainPlan, dsp: LiveDsp): AudioReport {
  return { mode: plan.mode, gate: plan.gateDb !== null, eq: plan.eq ? dsp.eq : 'off', deess: plan.deess, comp: plan.comp ?? 'off', limiter: plan.limiter, fx: plan.fx };
}

/** One line for a person's processing, as the host reads it. */
export function describeReport(r: AudioReport | null | undefined): string {
  if (!r) return 'Not reported';
  if (r.mode === 'bypass') return 'No processing';
  const parts = [r.gate && 'gate', r.eq !== 'off' && EQ_LABEL[r.eq].toLowerCase(), r.deess && 'de-ess', r.comp !== 'off' && `${r.comp} compressor`, r.limiter && 'limiter'].filter(Boolean) as string[];
  const head = parts.length ? parts.join(', ') : 'effect only';
  return `${head[0].toUpperCase()}${head.slice(1)}${r.mode === 'lite' ? ' (low CPU)' : ''}`;
}

const KEY = 'cue:live-dsp:';
/** The key for a mic: its device id, or "default" when the browser gives none. */
export const deviceKey = (deviceId: string | undefined | null): string => `${KEY}${(deviceId || 'default').slice(0, 128)}`;

export function loadLiveDsp(deviceId: string | undefined | null): LiveDsp {
  try {
    const raw = localStorage.getItem(deviceKey(deviceId));
    return raw ? readLiveDsp(JSON.parse(raw)) : LIVE_DSP_DEFAULT;
  } catch { return LIVE_DSP_DEFAULT; }
}

export function saveLiveDsp(deviceId: string | undefined | null, dsp: LiveDsp): void {
  try { localStorage.setItem(deviceKey(deviceId), JSON.stringify(dsp)); } catch { /* kept for this session only */ }
}
