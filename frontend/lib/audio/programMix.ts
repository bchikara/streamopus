/**
 * The program mix (tracker live-audio-mixer), the frontend half of backend utils/programMix.ts:
 * each person's, the soundboard's, music's and the master level in what the stream renderer plays
 * (the stream and the program recording). The host and producers set it in the studio's Mixer
 * (components/studio/mixer); the renderer (components/stage/ProgramAudio.tsx) applies it. Nobody's
 * own recording is touched: local tracks are recorded from each person's microphone before any of it.
 * Pure (lib/audio/__checks__/program-mix.check.mjs).
 */

export interface ChannelMix { gain: number; muted: boolean }
export interface ProgramMix { people: Record<string, ChannelMix>; master: ChannelMix; board: ChannelMix; music: ChannelMix }
export type MixBus = 'master' | 'board' | 'music';

/** Same limits as the server: a person up to 200% (Discord's range), the buses up to 150%. */
export const PERSON_MAX = 2;
export const BUS_MAX = 1.5;
const UNITY: ChannelMix = { gain: 1, muted: false };
export const DEFAULT_MIX: ProgramMix = { people: {}, master: UNITY, board: UNITY, music: UNITY };

/** A peak at or over this (dBFS) is clipping, or so near it that the encoder will clip it. */
export const CLIP_DB = -0.5;
/** How long the clipping line stays after the last clipped peak, so it can be read. */
export const CLIP_HOLD_MS = 2500;
/** The meters' floor. */
export const FLOOR_DB = -60;

function channel(v: unknown, max: number): ChannelMix {
  const o = (v && typeof v === 'object' ? v : {}) as { gain?: unknown; muted?: unknown };
  const g = Number(o.gain);
  return { gain: Number.isFinite(g) ? Math.min(max, Math.max(0, g)) : 1, muted: o.muted === true };
}

/** A mix from the stage state or room metadata, cleaned; absent = everything at unity. */
export function readMix(raw: unknown): ProgramMix {
  const o = (raw && typeof raw === 'object' ? raw : {}) as { people?: unknown; master?: unknown; board?: unknown; music?: unknown };
  const people: Record<string, ChannelMix> = {};
  if (o.people && typeof o.people === 'object') for (const [id, c] of Object.entries(o.people as Record<string, unknown>)) people[id] = channel(c, PERSON_MAX);
  return { people, master: channel(o.master, BUS_MAX), board: channel(o.board, BUS_MAX), music: channel(o.music, BUS_MAX) };
}

/** A channel's level (0 when muted). */
export const levelOf = (c: ChannelMix | undefined): number => (!c ? 1 : c.muted ? 0 : c.gain);
export const personOf = (mix: ProgramMix, id: string): ChannelMix => mix.people[id] ?? UNITY;
/** A person's level in the program, master included. */
export const personLevel = (mix: ProgramMix, id: string): number => levelOf(mix.people[id]) * levelOf(mix.master);
/** A bus's level in the program, master included. */
export const busLevel = (mix: ProgramMix, bus: 'board' | 'music'): number => levelOf(mix[bus]) * levelOf(mix.master);

/** A fader's percent (0..200) and back. */
export const toPercent = (gain: number): number => Math.round(gain * 100);
export const fromPercent = (pct: number, max: number): number => Math.min(max, Math.max(0, Math.round(pct) / 100));

export const toDb = (linear: number): number => (linear > 0 ? Math.max(FLOOR_DB, 20 * Math.log10(linear)) : FLOOR_DB);
/** 0..1 across the meter's range, for drawing. */
export const meterFill = (db: number): number => Math.min(1, Math.max(0, (db - FLOOR_DB) / -FLOOR_DB));

/** Peak of a block of samples, linear. */
export function peakOf(samples: ArrayLike<number>): number {
  let p = 0;
  for (let i = 0; i < samples.length; i++) { const a = Math.abs(samples[i]); if (a > p) p = a; }
  return p;
}

/** The clipping line: shown from a clipped peak until CLIP_HOLD_MS after the last one. `until` is when it goes. */
export function clipStep(until: number, peakDb: number, now: number): number {
  return peakDb >= CLIP_DB ? now + CLIP_HOLD_MS : until;
}

/** What the change to send for a fader or mute press is, as the socket `mix:set` takes it. */
export type MixSet = { target: 'person'; person: string; gain?: number; muted?: boolean } | { target: MixBus; gain?: number; muted?: boolean };

/** The mix with a change applied locally, so the fader moves at once (the server's copy follows). */
export function applyLocal(mix: ProgramMix, c: MixSet): ProgramMix {
  const set = (ch: ChannelMix, max: number): ChannelMix => ({ gain: c.gain === undefined ? ch.gain : Math.min(max, Math.max(0, c.gain)), muted: c.muted ?? ch.muted });
  if (c.target === 'person') return { ...mix, people: { ...mix.people, [c.person]: set(personOf(mix, c.person), PERSON_MAX) } };
  return { ...mix, [c.target]: set(mix[c.target], BUS_MAX) };
}
