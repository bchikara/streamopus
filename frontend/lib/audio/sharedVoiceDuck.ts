import { VoiceSidechain } from './voiceSidechain';

/**
 * One voice-activity listener per AudioContext, shared by everything that
 * ducks under the room's voices in this browser (the soundboard,
 * components/studio/sidebars/useBoardAudio.ts, and a clip sent to the room,
 * components/studio/playback/useRoomClipAudio.ts). Each used to run its own
 * VoiceSidechain: an analyser per voice track and a 20 ms timer each. Now the
 * first user starts it, every user gets the same gain, the last one stops it.
 */

interface Shared {
  chain: VoiceSidechain;
  subs: Map<number, { voices: () => MediaStreamTrack[]; onGain: (gain: number) => void }>;
  gain: number;
}

const shared = new Map<AudioContext, Shared>();
let nextId = 1;

/** The voices of the newest user: they all read the same room, and the newest getter is the current one. */
function latestVoices(s: Shared): MediaStreamTrack[] {
  const last = [...s.subs.values()].pop();
  return last ? last.voices() : [];
}

/** Duck under the room's voices: `onGain` gets the music's gain (1 = full). Returns the stop, which puts this user back to full level. */
export function listenToVoices(ctx: AudioContext, voices: () => MediaStreamTrack[], onGain: (gain: number) => void): () => void {
  let s = shared.get(ctx);
  if (!s) {
    const subs: Shared['subs'] = new Map();
    const made: Shared = {
      subs,
      gain: 1,
      chain: new VoiceSidechain(ctx, () => latestVoices(made), (g) => {
        made.gain = g;
        subs.forEach((sub) => sub.onGain(g));
      }),
    };
    shared.set(ctx, made);
    s = made;
  }
  const id = nextId++;
  s.subs.set(id, { voices, onGain });
  if (s.subs.size === 1) s.chain.start();
  else onGain(s.gain);
  const held = s;
  return () => {
    if (!held.subs.delete(id)) return;
    onGain(1);
    if (held.subs.size > 0) return;
    held.chain.stop();
    shared.delete(ctx);
  };
}
