import { holdAudioContext, type AudioHold } from './sharedAudioContext';

/**
 * Keep music out of recordings and clips (backend utils/musicFilter.ts): every sound the host
 * plays into the show through Cue (the soundboard while "Play to everyone" is on, a clip played
 * into the show, a producer's soundboard as the host hears it) also goes into this one bus, which
 * the host's take records as its own 'music' stream. Twitch Soundtrack's pattern: the music rides
 * a separate track, so the saved voices and the finished show can leave it out while the stream
 * keeps it. Nobody's own recording takes the music: each person records only camera, mic, screen.
 *
 * One bus per page, on the page's shared AudioContext, made on first use and kept for the page's
 * life (it holds the context while the studio is open). A take started while nothing plays still
 * records it: the server drops a silent music stream (backend services/musicFilter.ts).
 */

interface Bus { hold: AudioHold; input: GainNode; out: MediaStreamAudioDestinationNode }

let bus: Bus | null = null;

function ensure(): Bus | null {
  if (bus && bus.hold.ctx.state !== 'closed') return bus;
  const hold = holdAudioContext();
  if (!hold) return null;
  const input = hold.ctx.createGain();
  const out = hold.ctx.createMediaStreamDestination();
  input.connect(out);
  bus = { hold, input, out };
  return bus;
}

/** Where a music source connects (same AudioContext as every graph using holdAudioContext). Null without Web Audio. */
export function musicInput(): AudioNode | null {
  return ensure()?.input ?? null;
}

/** The bus as a stream for the take's recorder. Null without Web Audio. */
export function musicStream(): MediaStream | null {
  return ensure()?.out.stream ?? null;
}

/** Connects `node` to the bus; returns the undo. */
export function sendToMusic(node: AudioNode): () => void {
  const input = musicInput();
  if (!input || input.context !== node.context) return () => undefined;
  node.connect(input);
  return () => { try { node.disconnect(input); } catch { /* already apart */ } };
}

/** A remote music track (a producer's soundboard) into the bus; returns the undo. */
export function sendTrackToMusic(track: MediaStreamTrack): () => void {
  const b = ensure();
  if (!b) return () => undefined;
  const src = b.hold.ctx.createMediaStreamSource(new MediaStream([track]));
  src.connect(b.input);
  return () => { try { src.disconnect(); } catch { /* already apart */ } };
}
