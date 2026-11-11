'use client';

import { useEffect, useRef, useState } from 'react';
import { Room, RoomEvent, Track, type RemoteParticipant, type RemoteTrackPublication } from 'livekit-client';
import type { StageScreen, StageTile } from '@/components/stage/SceneRenderer';
import type { Scene } from './scene';

/**
 * The stream renderer's view of the room: joins with the egress token,
 * receives ONLY people on stage (from room metadata, written by the server's
 * stage state), and turns them into tiles. Backstage guests and producers are
 * never subscribed, so they can't reach the stream even by mistake.
 */

/** Room metadata written by the server: who is on stage (host first) and the active scene. */
function readMeta(metadata: string | undefined): { stage: string[]; scene: Scene | null } {
  try {
    const m = JSON.parse(metadata || '{}') as { stage?: unknown; scene?: unknown };
    return { stage: Array.isArray(m.stage) ? m.stage.map(String) : [], scene: m.scene && typeof m.scene === 'object' ? (m.scene as Scene) : null };
  } catch { return { stage: [], scene: null }; }
}

const streamOf = (pub: RemoteTrackPublication | undefined) => (pub?.track?.mediaStreamTrack && pub.isSubscribed ? new MediaStream([pub.track.mediaStreamTrack]) : null);

/** The host's scene sources: video by key (camera:<id>, display) and sound by key (audio:<id>, display:audio). */
export interface SceneSourceTracks { video: Map<string, MediaStream>; audio: Map<string, MediaStream> }
export interface StageRoomView { tiles: StageTile[]; screen: StageScreen | null; audio: MediaStream[]; sources: SceneSourceTracks; scene: Scene | null; connected: boolean; failed: boolean }

function hostSources(host: RemoteParticipant | undefined): SceneSourceTracks {
  const out: SceneSourceTracks = { video: new Map(), audio: new Map() };
  host?.trackPublications.forEach((pub) => {
    if (!pub.trackName.startsWith('src:')) return;
    const s = streamOf(pub);
    if (s) (pub.kind === Track.Kind.Video ? out.video : out.audio).set(pub.trackName.slice(4), s);
  });
  return out;
}

export function useStageRoom(url: string | null, token: string | null): StageRoomView {
  const [view, setView] = useState<StageRoomView>({ tiles: [], screen: null, audio: [], sources: { video: new Map(), audio: new Map() }, scene: null, connected: false, failed: false });
  const roomRef = useRef<Room | null>(null);

  useEffect(() => {
    if (!url || !token) return;
    const room = new Room({ adaptiveStream: false, dynacast: false });
    roomRef.current = room;

    const refresh = () => {
      const { stage, scene } = readMeta(room.metadata);
      const onStage = (p: RemoteParticipant) => stage.includes(p.identity);
      room.remoteParticipants.forEach((p) => p.trackPublications.forEach((pub) => {
        const want = onStage(p);
        if (pub.isDesired !== want) pub.setSubscribed(want);
      }));
      const people = stage.map((id) => room.remoteParticipants.get(id)).filter((p): p is RemoteParticipant => Boolean(p));
      const tiles = people.map((p) => {
        const cam = p.getTrackPublication(Track.Source.Camera);
        return { key: p.identity, name: p.name || 'Guest', stream: streamOf(cam), cameraOn: Boolean(cam && !cam.isMuted && cam.isSubscribed), speaking: p.isSpeaking, host: p.identity === stage[0] };
      });
      const sharer = people.find((p) => streamOf(p.getTrackPublication(Track.Source.ScreenShare)));
      const screen = sharer ? { key: `${sharer.identity}-screen`, name: sharer.name || 'Screen', stream: streamOf(sharer.getTrackPublication(Track.Source.ScreenShare))! } : null;
      const audio = people.flatMap((p) => [Track.Source.Microphone, Track.Source.ScreenShareAudio].map((s) => streamOf(p.getTrackPublication(s)))).filter((s): s is MediaStream => Boolean(s));
      setView({ tiles, screen, audio, sources: hostSources(room.remoteParticipants.get(stage[0])), scene, connected: true, failed: false });
    };

    [RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.TrackPublished, RoomEvent.TrackUnpublished,
      RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted,
      RoomEvent.RoomMetadataChanged, RoomEvent.ActiveSpeakersChanged].forEach((e) => room.on(e, refresh));
    room.connect(url, token, { autoSubscribe: false }).then(refresh).catch(() => setView((v) => ({ ...v, failed: true })));
    return () => { void room.disconnect(); roomRef.current = null; };
  }, [url, token]);

  return view;
}
