'use client';

import { useEffect, useRef, useState } from 'react';
import { DisconnectReason, Room, RoomEvent, Track, type LocalTrackPublication } from 'livekit-client';
import { logger } from '@/lib/logger';
import { roomToken } from '@/lib/phoneCamera/phoneApi';

/**
 * The phone in the video room as `phone:<owner>`, publishing its camera only
 * (the server's grant allows nothing else: no mic, no screen, no data, no
 * subscribing). A new picture (flip, or the camera reopened after the screen
 * was off) replaces the published track in place, so the studio's tile never
 * blinks out. A dropped connection rejoins with a fresh token by itself; the
 * page says "Reconnecting" meanwhile (FaceTime-calm, never a blocking screen).
 */

/** `elsewhere`: this camera link was opened in another tab, which took over. */
export type RoomStatus = 'connecting' | 'live' | 'reconnecting' | 'elsewhere' | 'closed';
const RETRY_MS = 2500;

async function publishVideo(room: Room, stream: MediaStream | null, pub: LocalTrackPublication | null): Promise<LocalTrackPublication | null> {
  const video = stream?.getVideoTracks()[0];
  if (!video || video.readyState !== 'live') return pub;
  if (pub?.track) {
    if (pub.track.mediaStreamTrack !== video) await pub.track.replaceTrack(video, true);
    return pub;
  }
  return room.localParticipant.publishTrack(video, { source: Track.Source.Camera, name: 'phone', simulcast: true });
}

export function usePhoneRoom(key: string | null, stream: MediaStream | null, onClosed: () => void): RoomStatus {
  const [status, setStatus] = useState<RoomStatus>('connecting');
  const roomRef = useRef<Room | null>(null);
  const pubRef = useRef<LocalTrackPublication | null>(null);
  const streamRef = useRef(stream);
  streamRef.current = stream;
  const closedRef = useRef(onClosed);
  closedRef.current = onClosed;

  useEffect(() => {
    if (!key) return;
    let stopped = false;
    const room = new Room({ adaptiveStream: false, dynacast: true });
    roomRef.current = room;
    const join = async (): Promise<void> => {
      while (!stopped) {
        const got = await roomToken(key);
        if (got === 'closed') { setStatus('closed'); closedRef.current(); return; }
        if (got) {
          try {
            await room.connect(got.wsUrl, got.token, { autoSubscribe: false });
            // Unmounted while connecting: leave at once, or this copy would push the live one out (same identity).
            if (stopped) { void room.disconnect(); return; }
            pubRef.current = null;
            pubRef.current = await publishVideo(room, streamRef.current, null);
            setStatus('live');
            return;
          } catch (e) { logger.warn('Phone camera could not join the room', e); }
        }
        setStatus((s) => (s === 'live' ? 'reconnecting' : s));
        await new Promise((r) => setTimeout(r, RETRY_MS));
      }
    };
    room.on(RoomEvent.Reconnecting, () => setStatus('reconnecting'));
    room.on(RoomEvent.Reconnected, () => setStatus('live'));
    room.on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
      pubRef.current = null;
      if (stopped) return;
      // Another tab holding this camera joined: it keeps the room; rejoining here would push it out again.
      if (reason === DisconnectReason.DUPLICATE_IDENTITY) { setStatus('elsewhere'); return; }
      setStatus('reconnecting');
      // Taken out by the server (turned off) or a lost connection: the token call says which.
      window.setTimeout(() => { if (!stopped) void join(); }, RETRY_MS);
    });
    // Joined on the next tick: a mount that is undone at once (React's double effect in development) never joins,
    // so two copies of this camera never push each other out of the room.
    const start = window.setTimeout(() => void join(), 0);
    return () => { stopped = true; window.clearTimeout(start); roomRef.current = null; void room.disconnect(); };
  }, [key]);

  // A new picture: replace the published one (or publish it, the first time).
  useEffect(() => {
    const room = roomRef.current;
    if (!room || status !== 'live') return;
    void publishVideo(room, stream, pubRef.current).then((p) => { pubRef.current = p; }).catch((e: unknown) => logger.warn('Phone camera picture not replaced', e));
  }, [stream, status]);

  return status;
}
