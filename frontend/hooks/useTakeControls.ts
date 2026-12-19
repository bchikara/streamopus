'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { Socket } from 'socket.io-client';

import { useCountdownSeconds } from '@/lib/studio/countdownSetting';
import { takeControlStore, useCountdownNumber, useTakeControl } from '@/lib/studio/takeControlStore';

/**
 * Record, the countdown before it, cancel, pause and resume, for whoever runs
 * the take (host, or a producer: the same rule the server applies to
 * start-recording). Pressing Record with the countdown on asks the server to
 * count down for the whole room; when it runs out, the browser that asked
 * starts the take the usual way (`startNow`). Everyone else only shows it.
 */

interface Options {
  socket: Socket | null;
  sessionId: string;
  /** Starts the take right away (the old Record press). */
  startNow: () => void | Promise<void>;
  /** True when the take may not start yet (someone on stage has not agreed); it says why itself. */
  mustWait: () => boolean;
  /** The room's running take, for pause and resume. */
  takeId: () => string | null;
}

export interface TakeControls {
  /** A countdown number is on screen (this browser's or someone else's). */
  counting: boolean;
  paused: boolean;
  begin: () => void;
  cancel: () => void;
  pause: () => void;
  resume: () => void;
}

export function useTakeControls({ socket, sessionId, startNow, mustWait, takeId }: Options): TakeControls {
  const control = useTakeControl();
  const seconds = useCountdownSeconds();
  const number = useCountdownNumber();
  // This browser asked for the running countdown, so it starts the take when it ends.
  const mineRef = useRef(false);
  const startRef = useRef(startNow);
  startRef.current = startNow;

  useEffect(() => {
    const c = control.countdown;
    if (!c) { mineRef.current = false; return; }
    if (!mineRef.current) return;
    const id = window.setTimeout(() => {
      mineRef.current = false;
      void startRef.current();
    }, Math.max(0, c.endsAt - Date.now()));
    return () => window.clearTimeout(id);
  }, [control.countdown]);

  // Refused (someone on stage has not agreed yet, or the account is read-only): no countdown is coming.
  // useConsentGate says why, with "Choose a plan" when the trial has ended.
  useEffect(() => {
    if (!socket) return;
    const onBlocked = () => { mineRef.current = false; };
    socket.on('recording-blocked', onBlocked);
    return () => { socket.off('recording-blocked', onBlocked); };
  }, [socket]);

  const begin = useCallback(() => {
    if (seconds <= 0) { void startRef.current(); return; }
    if (mustWait() || number !== null) return;
    mineRef.current = true;
    socket?.emit('start-countdown', { sessionId, seconds });
  }, [seconds, number, mustWait, socket, sessionId]);

  const cancel = useCallback(() => {
    mineRef.current = false;
    takeControlStore.clearCountdown();
    socket?.emit('cancel-countdown', { sessionId });
  }, [socket, sessionId]);

  const send = useCallback((event: 'pause-recording' | 'resume-recording') => {
    const recordingId = takeId();
    if (recordingId) socket?.emit(event, { sessionId, recordingId });
  }, [socket, sessionId, takeId]);

  return {
    counting: number !== null,
    paused: control.paused,
    begin,
    cancel,
    pause: useCallback(() => send('pause-recording'), [send]),
    resume: useCallback(() => send('resume-recording'), [send]),
  };
}
