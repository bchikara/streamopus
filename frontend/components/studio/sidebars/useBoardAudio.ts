'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { AudioPresets, Track, type LocalTrackPublication, type Room } from 'livekit-client';
import { logger } from '@/lib/logger';
import { FADE_MS, fadeCurve } from '@/lib/audio/fades';
import { followGain } from '@/lib/audio/voiceSidechain';
import { listenToVoices } from '@/lib/audio/sharedVoiceDuck';
import { roomVoices } from '@/lib/audio/roomVoices';
import { holdAudioContext } from '@/lib/audio/sharedAudioContext';
import { BOARD_TRACK_NAME } from '@/lib/stage/playback';
import { sendToMusic } from '@/lib/audio/musicBus';

/**
 * The soundboard's sound path: the pad player -> fade -> ducker -> level, out
 * to this person's speakers and, while "Play to everyone" is on, to the room
 * as one LiveKit track (`media:board`, source Unknown, never anyone's mic).
 * The studio subscribes to it like a clip's track (LiveKitManager takes every
 * `media:` track) and the stream renderer takes it as it arrives, so the room
 * and the stream hear the same faded, ducked sound: it is ducked once, here,
 * under the voices this browser hears (the radio desk model: the bed is
 * ducked before it goes out). Built on the first play, inside a click or key
 * press, so the browser lets the sound start.
 */

interface Graph { ctx: AudioContext; src: MediaElementAudioSourceNode; fade: GainNode; duck: GainNode; level: GainNode; out: MediaStreamAudioDestinationNode; release: () => void }

export interface BoardAudio {
  /** Call inside the click or key press that starts a sound. */
  wake: () => void;
  /** A sound starts: a bed fades in, an effect plays at full level. */
  start: (bed: boolean) => void;
  /** A bed going out: resolves when the fade has finished. */
  fadeOut: () => Promise<void>;
  /** True once the level is set here (the player element then stays at full). */
  ownsVolume: boolean;
}

/** Sets `param` along a curve from now; falls back to a jump when the browser refuses. */
function curveNow(param: AudioParam, ctx: AudioContext, curve: Float32Array, ms: number): void {
  const t = ctx.currentTime;
  try {
    const held = param as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
    if (held.cancelAndHoldAtTime) held.cancelAndHoldAtTime(t); else param.cancelScheduledValues(t);
    param.setValueCurveAtTime(curve, t + 0.01, ms / 1000);
  } catch {
    param.cancelScheduledValues(t);
    param.value = curve[curve.length - 1];
  }
}

function build(el: HTMLAudioElement): Graph | null {
  // The page's one AudioContext (lib/audio/sharedAudioContext.ts); given back, nodes disconnected, on unmount.
  const hold = holdAudioContext();
  if (!hold) return null;
  const { ctx } = hold;
  const src = ctx.createMediaElementSource(el);
  const fade = ctx.createGain();
  const duck = ctx.createGain();
  const level = ctx.createGain();
  const out = ctx.createMediaStreamDestination();
  src.connect(fade); fade.connect(duck); duck.connect(level);
  level.connect(ctx.destination);
  level.connect(out);
  return { ctx, src, fade, duck, level, out, release: hold.release };
}

function teardown(g: Graph): void {
  [g.src, g.fade, g.duck, g.level].forEach((n) => n.disconnect());
  g.out.stream.getTracks().forEach((t) => t.stop());
  g.release();
}

async function publish(room: Room, g: Graph): Promise<LocalTrackPublication> {
  const track = g.out.stream.getAudioTracks()[0];
  return room.localParticipant.publishTrack(track, { name: BOARD_TRACK_NAME, source: Track.Source.Unknown, dtx: false, audioPreset: AudioPresets.music, stopMicTrackOnMute: false });
}

/** Sends the graph to the room while `live`. */
function usePublish(graph: Graph | null, live: boolean, getRoom: () => Room | null): void {
  useEffect(() => {
    const room = getRoom();
    if (!graph || !live || !room) return;
    let pub: LocalTrackPublication | null = null;
    let cancelled = false;
    // What goes to everyone is music on the show: also onto the host's music track (lib/audio/musicBus.ts).
    const unsend = sendToMusic(graph.level);
    publish(room, graph)
      .then((p) => { if (cancelled && p.track) void room.localParticipant.unpublishTrack(p.track, false).catch(() => undefined); else pub = p; })
      .catch((err) => logger.warn('[soundboard] could not send the sound to the room', { error: String(err) }));
    return () => {
      cancelled = true;
      unsend();
      // Unpublish without stopping: the same track goes out again on the next "Play to everyone".
      if (pub?.track) void room.localParticipant.unpublishTrack(pub.track, false).catch(() => undefined);
    };
  }, [graph, live, getRoom]);
}

/** Ducks the graph under the room's voices while `duck`. */
function useDucking(graph: Graph | null, duck: boolean, getRoom: () => Room | null): void {
  useEffect(() => {
    if (!graph) return;
    if (!duck) { followGain(graph.duck, 1); return; }
    // One shared voice listener for the soundboard and clips (lib/audio/sharedVoiceDuck.ts).
    return listenToVoices(graph.ctx, () => roomVoices(getRoom()), (g) => followGain(graph.duck, g));
  }, [graph, duck, getRoom]);
}

export function useBoardAudio({ audioRef, getRoom, live, duck, volume }: {
  audioRef: RefObject<HTMLAudioElement | null>; getRoom: () => Room | null; live: boolean; duck: boolean; volume: number;
}): BoardAudio {
  const ref = useRef<Graph | null>(null);
  const [graph, setGraph] = useState<Graph | null>(null);

  const wake = useCallback(() => {
    const el = audioRef.current;
    if (!ref.current && el) {
      try { ref.current = build(el); if (ref.current) setGraph(ref.current); } catch (err) { logger.warn('[soundboard] Web Audio unavailable, playing without fades or ducking', { error: String(err) }); }
    }
    void ref.current?.ctx.resume().catch(() => undefined);
  }, [audioRef]);

  const start = useCallback((bed: boolean) => {
    const g = ref.current;
    if (!g) return;
    if (bed) curveNow(g.fade.gain, g.ctx, fadeCurve('in', 0), FADE_MS);
    else { g.fade.gain.cancelScheduledValues(g.ctx.currentTime); g.fade.gain.value = 1; }
  }, []);

  const fadeOut = useCallback(() => new Promise<void>((resolve) => {
    const g = ref.current;
    if (!g) { resolve(); return; }
    curveNow(g.fade.gain, g.ctx, fadeCurve('out', g.fade.gain.value), FADE_MS);
    setTimeout(resolve, FADE_MS + 20);
  }), []);

  usePublish(graph, live, getRoom);
  useDucking(graph, duck, getRoom);
  useEffect(() => { if (graph) graph.level.gain.value = Math.min(1, Math.max(0, volume)); }, [graph, volume]);
  useEffect(() => () => { const g = ref.current; ref.current = null; if (g) teardown(g); }, []);

  return { wake, start, fadeOut, ownsVolume: Boolean(graph) };
}
