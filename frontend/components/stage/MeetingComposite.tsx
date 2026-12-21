'use client';

import { useEffect, useRef, useState } from 'react';
import { Room, RoomEvent, Track, type Participant, type RemoteTrack } from 'livekit-client';
import { NO_SLOTS, currentSpeaker, nextSlots, type SpeakerSlots } from '@/lib/meeting/large/speakers';
import { decide, planOf } from '@/lib/meeting/large/plan';
import { logger } from '@/lib/logger';
import { streamForTrack } from '@/lib/streaming/trackStream';

/**
 * A large meeting's recording (backend services/meetingRecording.ts), drawn
 * by LiveKit Egress in headless Chrome: /egress?layout=meeting. Zoom's
 * "active speaker with shared screen": the presented screen fills the frame
 * with the person talking in a corner, or the person talking fills it when
 * nobody shares. It receives only that screen, that one camera and the
 * latest voices (lib/meeting/large/plan.ts), so recording a 300-person
 * meeting costs the recorder the same as recording a 3-person one.
 */

const VOICES = 5;

interface Shown { screen: MediaStream | null; speaker: MediaStream | null; speakerName: string; voices: MediaStream[] }

function streamOf(track: RemoteTrack | undefined): MediaStream | null {
  return track?.mediaStreamTrack ? streamForTrack(track.mediaStreamTrack) : null;
}

function apply(room: Room, slots: SpeakerSlots, speaking: string[]): Shown {
  let sharer: string | null = null;
  room.remoteParticipants.forEach((p) => { if (p.getTrackPublication(Track.Source.ScreenShare)) sharer = p.identity; });
  const featured = currentSpeaker(slots, speaking) ?? [...room.remoteParticipants.keys()][0] ?? null;
  const plan = planOf({ view: 'speaker', visible: featured ? [featured] : [], featured, screen: sharer, audible: slots.holders });
  // The speaker's camera stays received while a screen is up: it is drawn in the corner.
  if (sharer && featured) plan.camera[featured] = 'low';
  const voices: MediaStream[] = [];
  let screen: MediaStream | null = null;
  let speaker: MediaStream | null = null;
  room.remoteParticipants.forEach((p) => p.trackPublications.forEach((pub) => {
    const kind = pub.kind === Track.Kind.Audio ? 'audio' : 'video';
    const source = pub.source === Track.Source.ScreenShare || pub.source === Track.Source.ScreenShareAudio ? 'screen' : pub.source === Track.Source.Camera || pub.source === Track.Source.Microphone ? 'camera' : 'other';
    const want = decide(plan, p.identity, kind, source);
    if (pub.isDesired !== (want !== false)) pub.setSubscribed(want !== false);
    if (!pub.isSubscribed) return;
    const s = streamOf(pub.track as RemoteTrack | undefined);
    if (!s) return;
    if (kind === 'audio') voices.push(s);
    else if (source === 'screen') screen = s;
    else if (p.identity === featured) speaker = s;
  }));
  const name = featured ? room.remoteParticipants.get(featured)?.name ?? '' : '';
  return { screen, speaker, speakerName: name, voices };
}

function Media({ stream, kind, className }: { stream: MediaStream; kind: 'video' | 'audio'; className?: string }) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  useEffect(() => { const el = ref.current; if (el && el.srcObject !== stream) { el.srcObject = stream; el.play().catch(() => undefined); } }, [stream]);
  return kind === 'video' ? <video ref={ref} autoPlay playsInline muted className={className} /> : <audio ref={ref} autoPlay />;
}

function useMeetingFeed(url: string | null, token: string | null): Shown & { ready: boolean } {
  const [shown, setShown] = useState<Shown>({ screen: null, speaker: null, speakerName: '', voices: [] });
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!url || !token) { setReady(true); return; }
    const room = new Room({ adaptiveStream: false, dynacast: false });
    let slots = NO_SLOTS;
    let speaking: string[] = [];
    const redraw = () => setShown(apply(room, slots, speaking));
    room.on(RoomEvent.ActiveSpeakersChanged, (list: Participant[]) => {
      speaking = list.map((p) => p.identity).filter((id) => room.remoteParticipants.has(id));
      slots = nextSlots(slots, speaking, new Set(room.remoteParticipants.keys()), VOICES, Date.now());
      redraw();
    });
    for (const e of [RoomEvent.TrackPublished, RoomEvent.TrackUnpublished, RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed, RoomEvent.ParticipantDisconnected] as const) room.on(e, redraw);
    room.connect(url, token, { autoSubscribe: false })
      .then(() => { redraw(); setReady(true); })
      .catch((e: unknown) => { logger.error('Meeting recording could not join', e); setReady(true); });
    return () => { void room.disconnect(); };
  }, [url, token]);
  return { ...shown, ready };
}

export function MeetingComposite({ url, token }: { url: string | null; token: string | null }) {
  const feed = useMeetingFeed(url, token);
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !feed.ready) return;
    // Marked started only when the line is printed, so a cleanup that cancels the frames lets the next run print it.
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => {
        started.current = true;
        // eslint-disable-next-line no-console -- LiveKit Egress listens for this exact console line to begin recording
        console.log('START_RECORDING');
      });
    });
    return () => { cancelAnimationFrame(outer); cancelAnimationFrame(inner); };
  }, [feed.ready]);
  const big = feed.screen ?? feed.speaker;
  return (
    <main className="fixed inset-0 bg-[#16181C]" data-layout="meeting">
      <style>{'nextjs-portal{display:none!important} html,body{background:#16181C;margin:0;overflow:hidden}'}</style>
      {big ? <Media stream={big} kind="video" className={`h-full w-full ${feed.screen ? 'object-contain' : 'object-cover'}`} /> : (
        <div className="grid h-full w-full place-items-center text-[28px] font-semibold text-white">{feed.speakerName || 'Meeting'}</div>
      )}
      {feed.screen && feed.speaker && (
        <div className="absolute bottom-6 right-6 aspect-video w-[22%] overflow-hidden rounded-[14px] border-2 border-white">
          <Media stream={feed.speaker} kind="video" className="h-full w-full object-cover" />
        </div>
      )}
      {feed.speakerName && <span className="absolute bottom-6 left-6 max-w-[calc(100%-3rem)] truncate rounded-full bg-white px-3 py-1 text-[18px] font-medium text-black">{feed.speakerName}</span>}
      {feed.voices.map((v) => <Media key={v.id} stream={v} kind="audio" />)}
    </main>
  );
}
