'use client';

import { useEffect, useRef, useState } from 'react';
import { Room, RoomEvent, Track, type RemoteParticipant, type RemoteTrackPublication } from 'livekit-client';
import type { StageScreen, StageTile } from '@/components/stage/SceneRenderer';
import type { Scene } from './scene';
import { DEFAULT_MIX, readMix, type ProgramMix } from '@/lib/audio/programMix';
import { heardOnAir, type SeatLook, type Talk } from '@/lib/studio/routing';
import type { Brand } from './brand';
import { readShow, type MomentCue, type ShowState } from './show';
import { useAlertCue, useMomentCue } from './useShow';
import type { AlertCue } from './alerts';
import { screenAudioPubs, screenVideoPubs } from '@/lib/streaming/extraScreens';
import { rendererMaySubscribe, roleOfMetadata } from './rendererAudio';
import { BOARD_TRACK_NAME, TTS_TRACK_NAME, rendererWantsBoard, rendererWantsTrack } from './playback';
import { readPhoto } from '@/lib/studio/participantMeta';
import { spotlightOrder } from '@/lib/studio/attendeeControls';
import { useAnnotationFeed } from '@/components/stage/useAnnotationFeed';
import type { AnnotState } from './annotation';
import { streamForTrack } from '@/lib/streaming/trackStream';

/**
 * The stream renderer's view of the room: joins with the egress token,
 * receives ONLY people on stage (from room metadata, written by the server's
 * stage state), and turns them into tiles. Backstage guests and producers are
 * never subscribed, so they can't reach the stream even by mistake.
 */

/** Room metadata written by the server: who is on stage (host first) and the active scene. */
export interface Meta { stage: string[]; host: string; order: string[]; looks: Record<string, SeatLook>; scene: Scene | null; brand: Brand | null; show: ShowState | null; talks: Talk[]; spotlight: string | null; /** The program mix (lib/audio/programMix.ts). */ mix: ProgramMix; /** The session ended: the renderer draws nothing (backend services/stageView.ts roomMirror). */ ended?: boolean }

/** Private talks from the metadata: whoever started one is off air (lib/studio/routing.ts heardOnAir). */
export function readTalks(raw: unknown): Talk[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((t: unknown) => {
    const x = t as { by?: unknown; with?: unknown } | null;
    return x && typeof x.by === 'string' && typeof x.with === 'string' ? [{ by: x.by, with: x.with }] : [];
  });
}

export function readMeta(metadata: string | undefined): Meta {
  try {
    const m = JSON.parse(metadata || '{}') as { stage?: unknown; host?: unknown; order?: unknown; looks?: unknown; scene?: unknown; brand?: unknown; show?: unknown; talks?: unknown; spotlight?: unknown; ended?: unknown; mix?: unknown };
    const stage = Array.isArray(m.stage) ? m.stage.map(String) : [];
    const order = Array.isArray(m.order) ? m.order.map(String).filter((id) => stage.includes(id)) : [];
    return {
      stage, host: typeof m.host === 'string' ? m.host : stage[0] ?? '',
      // v2 metadata has no seats: the stage order is the seat order.
      order: [...order, ...stage.filter((id) => !order.includes(id))],
      looks: m.looks && typeof m.looks === 'object' ? (m.looks as Record<string, SeatLook>) : {},
      scene: m.scene && typeof m.scene === 'object' ? (m.scene as Scene) : null,
      brand: m.brand && typeof m.brand === 'object' ? (m.brand as Brand) : null,
      show: readShow(m.show),
      talks: readTalks(m.talks),
      // Spotlight (lib/studio/attendeeControls.ts): only someone on stage.
      spotlight: typeof m.spotlight === 'string' && stage.includes(m.spotlight) ? m.spotlight : null,
      mix: readMix(m.mix),
      ...(m.ended === true ? { ended: true } : {}),
    };
  } catch { return { stage: [], host: '', order: [], looks: {}, scene: null, brand: null, show: null, talks: [], spotlight: null, mix: DEFAULT_MIX }; }
}

// One wrapper per track (lib/streaming/trackStream.ts): ActiveSpeakersChanged refreshes this view several times a second.
const streamOf = (pub: RemoteTrackPublication | undefined) => (pub?.track?.mediaStreamTrack && pub.isSubscribed ? streamForTrack(pub.track.mediaStreamTrack) : null);

/** The host's scene sources: video by key (camera:<id>, display) and sound by key (audio:<id>, display:audio). */
export interface SceneSourceTracks { video: Map<string, MediaStream>; audio: Map<string, MediaStream> }
export interface StageRoomView {
  tiles: StageTile[]; screen: StageScreen | null; screens?: StageScreen[]; audio: MediaStream[]; sources: SceneSourceTracks; scene: Scene | null; brand: Brand | null; show: ShowState | null; connected: boolean; failed: boolean;
  /** The host is in a private talk: their mic and mic-like scene sources stay out of the stream. */
  hostOffAir: boolean;
  /** Soundboard tracks (host or producer), already faded and ducked where they were played. */
  board?: MediaStream[];
  /** Live TTS lines (host or producer, TTS_TRACK_NAME), at the soundboard's level. */
  tts?: MediaStream[];
  /** The session ended: nothing is drawn or played. */
  ended?: boolean;
  /** The same voices as `audio`, each with whose it is, for the program mix. */
  voices?: Array<{ who: string; stream: MediaStream }>;
  mix?: ProgramMix;
}

function hostSources(host: RemoteParticipant | undefined): SceneSourceTracks {
  const out: SceneSourceTracks = { video: new Map(), audio: new Map() };
  host?.trackPublications.forEach((pub) => {
    if (!pub.trackName.startsWith('src:')) return;
    const s = streamOf(pub);
    if (s) (pub.kind === Track.Kind.Video ? out.video : out.audio).set(pub.trackName.slice(4), s);
  });
  return out;
}

export function useStageRoom(url: string | null, token: string | null): StageRoomView & { moment: MomentCue | null; alert: AlertCue | null; annot: AnnotState; room: Room | null } {
  const [view, setView] = useState<StageRoomView>({ tiles: [], screen: null, audio: [], sources: { video: new Map(), audio: new Map() }, scene: null, brand: null, show: null, connected: false, failed: false, hostOffAir: false });
  const roomRef = useRef<Room | null>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const moment = useMomentCue(room);
  const alert = useAlertCue(room);
  // Marks drawn on the program while presenting (LiveKit data, topic `annotate`).
  const annot = useAnnotationFeed(room);

  useEffect(() => {
    if (!url || !token) return;
    const room = new Room({ adaptiveStream: false, dynacast: false });
    roomRef.current = room;
    setRoom(room);

    const refresh = () => {
      const { stage, host, order, looks, scene, brand, show, talks, spotlight, ended, mix } = readMeta(room.metadata);
      const onStage = (p: RemoteParticipant) => rendererMaySubscribe(stage, p.identity, p.metadata);
      room.remoteParticipants.forEach((p) => p.trackPublications.forEach((pub) => {
        // The clip's room track is never taken: this page plays the file itself (lib/stage/playback.ts).
        const want = pub.trackName === BOARD_TRACK_NAME || pub.trackName === TTS_TRACK_NAME ? rendererWantsBoard(pub.trackName, p.identity === host, roleOfMetadata(p.metadata)) : rendererWantsTrack(onStage(p), pub.trackName);
        if (pub.isDesired !== want) pub.setSubscribed(want);
      }));
      const people = order.map((id) => room.remoteParticipants.get(id)).filter((p): p is RemoteParticipant => Boolean(p));
      // A spotlight shows one person in the people slots; everyone on stage is still heard.
      const shown = spotlightOrder(order, spotlight);
      const seen = people.filter((p) => shown.includes(p.identity));
      const tiles = seen.map((p) => {
        const cam = p.getTrackPublication(Track.Source.Camera);
        return { key: p.identity, name: p.name || 'Guest', photo: readPhoto(p.metadata), stream: streamOf(cam), cameraOn: Boolean(cam && !cam.isMuted && cam.isSubscribed), speaking: p.isSpeaking, host: p.identity === host, ...looks[p.identity] };
      });
      // Every screen shared on stage, each person's ordinary share first (lib/streaming/extraScreens.ts); the first is "the screen".
      const screens = seen.flatMap((p) => screenVideoPubs<RemoteTrackPublication>(p).flatMap((pub, i) => {
        const stream = streamOf(pub);
        return stream ? [{ key: `${p.identity}-screen${i ? `-${i + 1}` : ''}`, name: p.name || 'Screen', stream }] : [];
      }));
      const screen = screens[0] ?? null;
      // A private talk is never on air, even while streaming without a recording.
      const voices = people.filter((p) => heardOnAir({ stage, talks }, p.identity)).flatMap((p) => [p.getTrackPublication(Track.Source.Microphone), ...screenAudioPubs<RemoteTrackPublication>(p)].flatMap((pub) => {
        const stream = streamOf(pub);
        return stream ? [{ who: p.identity, stream }] : [];
      }));
      const audio = voices.map((v) => v.stream);
      const named = (name: string) => [...room.remoteParticipants.values()].map((p) => streamOf(p.getTrackPublicationByName(name) as RemoteTrackPublication | undefined)).filter((s): s is MediaStream => Boolean(s));
      const board = named(BOARD_TRACK_NAME);
      const tts = named(TTS_TRACK_NAME);
      setView({ tiles, screen, screens, audio, board, tts, sources: hostSources(room.remoteParticipants.get(host)), scene, brand, show, connected: true, failed: false, hostOffAir: Boolean(host) && !heardOnAir({ stage, talks }, host), ended: Boolean(ended), voices, mix });
    };

    [RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.TrackPublished, RoomEvent.TrackUnpublished,
      RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted,
      RoomEvent.RoomMetadataChanged, RoomEvent.ParticipantMetadataChanged, RoomEvent.ActiveSpeakersChanged].forEach((e) => room.on(e, refresh));
    room.connect(url, token, { autoSubscribe: false }).then(refresh).catch(() => setView((v) => ({ ...v, failed: true })));
    return () => { void room.disconnect(); roomRef.current = null; setRoom(null); };
  }, [url, token]);

  return { ...view, moment, alert, annot, room };
}
