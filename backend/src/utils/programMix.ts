/**
 * The program mix (tracker live-audio-mixer): how loud each person, the soundboard, played music and
 * the whole program are in what the stream renderer plays, so in the stream and the program
 * recording. Set by the host or a producer from the studio's Mixer. It never touches anyone's own
 * recording: each person's local track is made from their own microphone before any of this.
 *
 * Research (2026-12-10): StreamYard's per-guest volume changes the broadcast only; Discord's per-user
 * slider goes to 200%; OBS and vMix mixers are a channel strip per source with a master and a peak
 * light. Gains are linear multipliers (1 = as received). Pure, shared with the frontend
 * (lib/audio/programMix.ts keeps the same limits); checked by utils/__checks__/program-mix.check.ts.
 */

export interface ChannelMix { gain: number; muted: boolean }
export interface ProgramMix {
  /** Per person by user id; anyone not listed plays at 1, not muted. */
  people: Record<string, ChannelMix>;
  master: ChannelMix;
  /** The soundboard (`media:board` tracks). */
  board: ChannelMix;
  /** Clips and music played into the show (the renderer's own players). */
  music: ChannelMix;
}

export const PERSON_MAX = 2;
export const BUS_MAX = 1.5;
export const MAX_PEOPLE = 50;
const UNITY: ChannelMix = { gain: 1, muted: false };

export const DEFAULT_MIX: ProgramMix = { people: {}, master: UNITY, board: UNITY, music: UNITY };

const OBJECT_ID = /^[a-f\d]{24}$/i;
const round = (n: number) => Math.round(n * 1000) / 1000;

function channel(v: unknown, max: number): ChannelMix {
  const o = (v && typeof v === 'object' ? v : {}) as { gain?: unknown; muted?: unknown };
  const g = Number(o.gain);
  return { gain: Number.isFinite(g) ? round(Math.min(max, Math.max(0, g))) : 1, muted: o.muted === true };
}

const isUnity = (c: ChannelMix) => c.gain === 1 && !c.muted;

/** A stored or received mix, cleaned: unknown keys dropped, gains clamped, unity people left out. */
export function normalizeMix(raw: unknown): ProgramMix {
  const o = (raw && typeof raw === 'object' ? raw : {}) as { people?: unknown; master?: unknown; board?: unknown; music?: unknown };
  const people: Record<string, ChannelMix> = {};
  if (o.people && typeof o.people === 'object') {
    for (const [id, c] of Object.entries(o.people as Record<string, unknown>).slice(0, MAX_PEOPLE)) {
      if (!OBJECT_ID.test(id)) continue;
      const ch = channel(c, PERSON_MAX);
      if (!isUnity(ch)) people[id] = ch;
    }
  }
  return { people, master: channel(o.master, BUS_MAX), board: channel(o.board, BUS_MAX), music: channel(o.music, BUS_MAX) };
}

export type MixTarget = { kind: 'person'; id: string } | { kind: 'master' | 'board' | 'music' };
export interface MixChange { target: MixTarget; gain?: number; muted?: boolean }

/** One change from the studio (socket `mix:set`), or the reason it cannot be used. */
export function readMixChange(body: unknown): MixChange | string {
  const b = (body && typeof body === 'object' ? body : {}) as { target?: unknown; person?: unknown; gain?: unknown; muted?: unknown };
  let target: MixTarget;
  if (b.target === 'master' || b.target === 'board' || b.target === 'music') target = { kind: b.target };
  else if (b.target === 'person' && typeof b.person === 'string' && OBJECT_ID.test(b.person)) target = { kind: 'person', id: b.person };
  else return 'Pick a person, the soundboard, music or the master level.';
  const change: MixChange = { target };
  if (b.gain !== undefined) {
    const g = Number(b.gain);
    if (!Number.isFinite(g) || g < 0) return 'A level is 0 or more.';
    change.gain = g;
  }
  if (b.muted !== undefined) {
    if (typeof b.muted !== 'boolean') return 'Mute is on or off.';
    change.muted = b.muted;
  }
  if (change.gain === undefined && change.muted === undefined) return 'Nothing to change.';
  return change;
}

/** The mix after one change. A person who is not in the session cannot be set (`known`). */
export function applyMixChange(mix: ProgramMix, change: MixChange, known: ReadonlySet<string>): ProgramMix | string {
  const t = change.target;
  const max = t.kind === 'person' ? PERSON_MAX : BUS_MAX;
  const set = (c: ChannelMix): ChannelMix => ({ gain: change.gain === undefined ? c.gain : round(Math.min(max, change.gain)), muted: change.muted ?? c.muted });
  if (t.kind !== 'person') return { ...mix, [t.kind]: set(mix[t.kind]) };
  if (!known.has(t.id)) return 'That person is not in this session.';
  const next = set(mix.people[t.id] ?? UNITY);
  const people = { ...mix.people };
  if (isUnity(next)) delete people[t.id]; else people[t.id] = next;
  if (Object.keys(people).length > MAX_PEOPLE) return 'The mixer holds 50 people.';
  return { ...mix, people };
}

/** What the stream renderer needs (room metadata): people on stage only, unity left out. */
export function mirrorMix(mix: ProgramMix, stage: readonly string[]): ProgramMix {
  const people: Record<string, ChannelMix> = {};
  for (const id of stage) if (mix.people[id]) people[id] = mix.people[id];
  return { people, master: mix.master, board: mix.board, music: mix.music };
}

/** The level a channel plays at (0 when muted). */
export const levelOf = (c: ChannelMix | undefined): number => (!c ? 1 : c.muted ? 0 : c.gain);
