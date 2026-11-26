'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { createLocalAudioTrack, Track, type Room } from 'livekit-client';
import { readStudioSound } from '@/lib/prefs/studioSound';
import { logger } from '@/lib/logger';
import { talkbackTarget } from '@/lib/studio/routing';
import { useStageState } from '@/lib/studio/stageStore';

/**
 * The producer's push-to-talk (owner decision 2026-11-24; Descript's Control
 * Room, where producers are heard only through push-to-talk). The mic is
 * published once, muted, so whoever the target is stays subscribed and the
 * first word is not lost; holding the button unmutes it, letting go mutes it.
 * Who hears it is the shared routing (lib/studio/routing.ts); the server
 * holds the target and the "talking" flag for the listeners' chip.
 */

export interface Talkback {
  /** 'host', 'all', or a user id. */
  target: string;
  setTarget: (to: string) => void;
  talking: boolean;
  start: () => void;
  stop: () => void;
  /** The mic while it is open, for a level ring. */
  micStream: MediaStream | null;
  ready: boolean;
}

async function publishMutedMic(room: Room): Promise<void> {
  if (room.localParticipant.getTrackPublication(Track.Source.Microphone)) return;
  const track = await createLocalAudioTrack(readStudioSound());
  await track.mute();
  await room.localParticipant.publishTrack(track, { source: Track.Source.Microphone });
}

export function useTalkback({ socket, sessionId, getRoom, active, me, talkPartner }: {
  socket: Socket | null; sessionId: string; getRoom: () => Room | null;
  /** Joined and connected: (re)publish the muted mic on each new connection. */
  active: boolean; me: string;
  /** The guest this producer is in a private talk with: the talk button then reaches them. */
  talkPartner: string | null;
}): Talkback {
  const state = useStageState();
  const target = state && me ? talkbackTarget(state, me) : 'host';
  const [talking, setTalking] = useState(false);
  const [ready, setReady] = useState(false);
  const [micStream, setMicStream] = useState<MediaStream | null>(null);
  const talkingRef = useRef(false);

  useEffect(() => {
    const room = getRoom();
    if (!active || !room) { setReady(false); return; }
    let cancelled = false;
    publishMutedMic(room)
      .then(() => { if (!cancelled) setReady(true); })
      .catch((err) => logger.warn('[Talkback] could not prepare the mic', { error: String(err) }));
    return () => { cancelled = true; };
  }, [active, getRoom]);

  const setTarget = useCallback((to: string) => { socket?.emit('talkback:target', { sessionId, to }); }, [socket, sessionId]);

  const setOpen = useCallback((on: boolean) => {
    if (talkingRef.current === on) return;
    talkingRef.current = on;
    setTalking(on);
    const room = getRoom();
    socket?.emit('talkback:talk', { sessionId, on });
    if (!room) return;
    room.localParticipant.setMicrophoneEnabled(on)
      .then(() => {
        const mst = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack;
        setMicStream(on && mst ? new MediaStream([mst]) : null);
      })
      .catch((err) => logger.warn('[Talkback] mic toggle failed', { error: String(err) }));
  }, [getRoom, socket, sessionId]);

  const start = useCallback(() => setOpen(true), [setOpen]);
  const stop = useCallback(() => setOpen(false), [setOpen]);

  // A private talk with a guest points the talk button at them; when it ends it goes back to the host.
  const lastPartner = useRef<string | null>(null);
  useEffect(() => {
    if (talkPartner && talkPartner !== lastPartner.current) setTarget(talkPartner);
    else if (!talkPartner && lastPartner.current && target === lastPartner.current) setTarget('host');
    lastPartner.current = talkPartner;
  }, [talkPartner, target, setTarget]);

  // Never leave the mic open: letting go of the window or leaving the page closes it.
  useEffect(() => {
    const close = () => { if (talkingRef.current) setOpen(false); };
    window.addEventListener('blur', close);
    document.addEventListener('visibilitychange', close);
    return () => { window.removeEventListener('blur', close); document.removeEventListener('visibilitychange', close); close(); };
  }, [setOpen]);

  return { target, setTarget, talking, start, stop, micStream, ready };
}
