'use client';

import { useEffect, useState } from 'react';
import { AudioPresets, RoomEvent, Track, type LocalTrackPublication, type RemoteTrack, type RemoteTrackPublication, type Room } from 'livekit-client';
import { logger } from '@/lib/logger';
import { assetUrl } from '@/lib/stage/assets';
import { MEDIA_TRACK_NAME, isMediaTrackName, type MediaPlayback } from '@/lib/stage/playback';
import { useClipSync } from '@/components/stage/SyncedMedia';
import { followGain } from '@/lib/audio/voiceSidechain';
import { listenToVoices } from '@/lib/audio/sharedVoiceDuck';
import { roomVoices } from '@/lib/audio/roomVoices';
import { holdAudioContext } from '@/lib/audio/sharedAudioContext';
import { sendToMusic, sendTrackToMusic } from '@/lib/audio/musicBus';

/**
 * How the people in the studio hear a clip. The host's browser plays the
 * file on the server's clock and publishes its sound as one LiveKit track,
 * `media:playback` (source Unknown, so it is never anyone's mic and never in
 * anyone's own recording; the stream renderer skips it and plays the file).
 * A WebRTC track lets every guest's echo cancelling remove the clip from their
 * mic, which a clip played straight from each speaker would not.
 * Everyone else just plays that track.
 */

interface Graph { ctx: AudioContext; nodes: AudioNode[]; gain: GainNode; duck: GainNode; pub: LocalTrackPublication | null; track: MediaStreamTrack; release: () => void }

/** The host's player for the loaded clip, read with CORS from the session's file route so Web Audio may take its sound. */
function usePlayer(sessionId: string, itemId: string | null): HTMLAudioElement | null {
  const [el, setEl] = useState<HTMLAudioElement | null>(null);
  useEffect(() => {
    if (!itemId) { setEl(null); return; }
    const audio = new Audio();
    audio.crossOrigin = 'anonymous';
    audio.preload = 'auto';
    audio.src = assetUrl(`/api/sessions/${sessionId}/playback/file/${itemId}`);
    setEl(audio);
    return () => { audio.pause(); audio.removeAttribute('src'); audio.load(); };
  }, [sessionId, itemId]);
  return el;
}

async function buildGraph(room: Room, el: HTMLAudioElement): Promise<Graph> {
  // The page's one AudioContext (lib/audio/sharedAudioContext.ts); nodes disconnected and the hold given back in releaseGraph.
  const hold = holdAudioContext();
  if (!hold) throw new Error('Web Audio unavailable');
  const { ctx } = hold;
  const source = ctx.createMediaElementSource(el);
  const gain = ctx.createGain();
  // "Duck under voices": lowered here, so the room hears it ducked; the stream page ducks its own copy the same way (programDuck.ts).
  const duck = ctx.createGain();
  const out = ctx.createMediaStreamDestination();
  source.connect(gain);
  gain.connect(duck);
  duck.connect(out);
  // The host hears it too, at the same level as the room.
  duck.connect(ctx.destination);
  // A clip's sound is music on the show: onto the host's music track (lib/audio/musicBus.ts); undone by releaseGraph's disconnect.
  sendToMusic(duck);
  const track = out.stream.getAudioTracks()[0];
  const graph: Graph = { ctx, nodes: [source, gain, duck], gain, duck, pub: null, track, release: hold.release };
  try {
    graph.pub = await room.localParticipant.publishTrack(track, { name: MEDIA_TRACK_NAME, source: Track.Source.Unknown, dtx: false, audioPreset: AudioPresets.music, stopMicTrackOnMute: false });
  } catch (err) {
    await releaseGraph(null, graph);
    throw err;
  }
  return graph;
}

async function releaseGraph(room: Room | null, g: Graph): Promise<void> {
  if (room && g.pub?.track) await room.localParticipant.unpublishTrack(g.pub.track).catch(() => undefined);
  g.track.stop();
  g.nodes.forEach((n) => n.disconnect());
  g.release();
}

/** Host only: plays the loaded clip in sync and sends its sound to the room. */
export function useClipPublisher({ sessionId, getRoom, media, offset, enabled }: { sessionId: string; getRoom: () => Room | null; media: MediaPlayback | null; offset: number; enabled: boolean }): void {
  const itemId = enabled ? media?.item?.id ?? null : null;
  const el = usePlayer(sessionId, itemId);
  const [graph, setGraph] = useState<Graph | null>(null);
  useClipSync(el, itemId ? media : null, offset, false);

  useEffect(() => {
    const room = getRoom();
    if (!el || !room) return;
    let cancelled = false;
    let built: Graph | null = null;
    buildGraph(room, el)
      .then((g) => { if (cancelled) void releaseGraph(room, g); else { built = g; setGraph(g); } })
      .catch((err) => logger.warn('[clip] could not send the clip to the room', { error: String(err) }));
    return () => { cancelled = true; setGraph(null); if (built) void releaseGraph(getRoom(), built); };
  }, [el, getRoom]);

  const volume = media?.volume ?? 1;
  useEffect(() => { if (graph) graph.gain.gain.value = Math.min(1, Math.max(0, volume)); }, [graph, volume]);
  const duck = Boolean(media?.duck);
  useEffect(() => {
    if (!graph) return;
    if (!duck) { followGain(graph.duck, 1); return; }
    // One shared voice listener for the soundboard and clips (lib/audio/sharedVoiceDuck.ts).
    return listenToVoices(graph.ctx, () => roomVoices(getRoom()), (g) => followGain(graph.duck, g));
  }, [graph, duck, getRoom]);
}

/**
 * Everyone but the host: plays the clip's room track (and any soundboard track) while there is one.
 * `only`: just that track name; the host takes only a producer's soundboard (`media:board`) this way.
 */
export function useClipReceiver({ getRoom, enabled, only, toMusic = false }: { getRoom: () => Room | null; enabled: boolean; only?: string; toMusic?: boolean }): void {
  useEffect(() => {
    const room = getRoom();
    if (!room || !enabled) return;
    const playing = new Map<string, HTMLMediaElement>();
    // `toMusic`: the host takes a producer's soundboard onto the take's music track too (lib/audio/musicBus.ts).
    const unsend = new Map<string, () => void>();
    const start = (track: RemoteTrack, pub: RemoteTrackPublication) => {
      if (!isMediaTrackName(pub.trackName) || (only && pub.trackName !== only) || track.kind !== Track.Kind.Audio || playing.has(pub.trackSid)) return;
      const el = track.attach();
      el.dataset.clip = 'room';
      // In the document (hidden), like the room's other audio: Safari is more reliable with attached elements, and it can be found.
      el.hidden = true;
      document.body.appendChild(el);
      playing.set(pub.trackSid, el);
      if (toMusic) unsend.set(pub.trackSid, sendTrackToMusic(track.mediaStreamTrack));
    };
    const stop = (track: RemoteTrack, pub: RemoteTrackPublication) => {
      const el = playing.get(pub.trackSid);
      if (!el) return;
      track.detach(el);
      el.remove();
      playing.delete(pub.trackSid);
      unsend.get(pub.trackSid)?.();
      unsend.delete(pub.trackSid);
    };
    room.remoteParticipants.forEach((p) => p.trackPublications.forEach((pub) => { if (pub.track) start(pub.track, pub); }));
    room.on(RoomEvent.TrackSubscribed, start);
    room.on(RoomEvent.TrackUnsubscribed, stop);
    return () => {
      room.off(RoomEvent.TrackSubscribed, start);
      room.off(RoomEvent.TrackUnsubscribed, stop);
      playing.forEach((el) => { el.pause(); el.remove(); });
      playing.clear();
      unsend.forEach((undo) => undo());
      unsend.clear();
    };
  }, [getRoom, enabled, only, toMusic]);
}
