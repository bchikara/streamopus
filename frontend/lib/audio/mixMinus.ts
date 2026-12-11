/**
 * Mix-minus for remote guests (rec-selective-mixminus): with it on, a guest hears the program as the Mixer
 * sets it (each person's level and mute, the master) instead of everyone at full level, and never their own
 * voice: the broadcast mix-minus (vMix's per-caller "N-1" bus, a radio desk's clean feed) without a second
 * mix being made anywhere. A WebRTC studio already sends each guest everyone but themselves, so the "minus"
 * is free; what it adds is the program's levels, so a guest the host pulled down in the show is pulled down
 * for the other guests too. Off, or for the host and producers, everyone plays at their own volume.
 * Pure and import-free (lib/recording/__checks__/record-selection.check.mjs runs it in node); the levels are
 * read as lib/audio/programMix.ts readMix / personLevel read them.
 */

/** A channel's level as programMix levelOf: 0 when muted, its gain, 1 when unknown. */
function levelOf(raw: unknown): number {
  const o = (raw && typeof raw === 'object' ? raw : {}) as { gain?: unknown; muted?: unknown };
  if (o.muted === true) return 0;
  const g = Number(o.gain);
  return o.gain !== undefined && Number.isFinite(g) ? Math.max(0, g) : 1;
}

interface MinusState { hostId: string; producers: string[]; mixMinus?: boolean; mix?: unknown }

/** True when this person hears the mix-minus: it is on, and they are a guest (not the host, not a producer). */
export function hearsMixMinus(state: MinusState | null | undefined, me: string | null | undefined): boolean {
  if (!state?.mixMinus || !me) return false;
  return me !== state.hostId && !state.producers.includes(me);
}

/** The level (0..1, an element's volume can go no higher) a person plays at for `me`. 1 when mix-minus does not apply. */
export function returnLevel(state: MinusState | null | undefined, me: string | null | undefined, person: string): number {
  if (!state || !hearsMixMinus(state, me)) return 1;
  if (person === me) return 0;
  const mix = (state.mix && typeof state.mix === 'object' ? state.mix : {}) as { people?: Record<string, unknown>; master?: unknown };
  return Math.min(1, levelOf(mix.people?.[person]) * levelOf(mix.master));
}
