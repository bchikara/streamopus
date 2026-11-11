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

export interface StageRoomView { tiles: StageTile[]; screen: StageScreen | null; audio: MediaStream[]; scene: Scene | null; connected: boolean; failed: boolean }

export function useStageRoom(url: string | null, token: string | null): StageRoomView {
  const [view, setView] = useState<StageRoomView>({ tiles: [], screen: null, audio: [], scene: null, connected: false, failed: false });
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
      setView({ tiles, screen, audio, scene, connected: true, failed: false });
    };

    [RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.TrackPublished, RoomEvent.TrackUnpublished,
      RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted,
      RoomEvent.RoomMetadataChanged, RoomEvent.ActiveSpeakersChanged].forEach((e) => room.on(e, refresh));
    room.connect(url, token, { autoSubscribe: false }).then(refresh).catch(() => setView((v) => ({ ...v, failed: true })));
    return () => { void room.disconnect(); roomRef.current = null; };
  }, [url, token]);

  return view;
}
