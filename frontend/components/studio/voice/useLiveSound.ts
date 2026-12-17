'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Socket } from 'socket.io-client';
import { liveSound, setFxAllowed, setVoiceEffect, type LiveSoundState } from '@/lib/audio/liveDsp/micProcessing';
import type { AudioReport } from '@/lib/audio/liveDsp/settings';
import type { VoiceEffect } from '@/lib/audio/liveDsp/voiceEffects';
import { useStageState } from '@/lib/studio/stageStore';

/** This browser's live mic processing (lib/audio/liveDsp/micProcessing.ts), re-rendered on change. */
export function useLiveSound(): LiveSoundState {
  return useSyncExternalStore(liveSound.subscribe, liveSound.get, liveSound.get);
}

/** What the stage state carries of live audio (backend utils/liveAudio.ts): reports only for the crew. */
export interface LiveAudioView { guestsFx: boolean; fx: Record<string, VoiceEffect>; reports?: Record<string, AudioReport> }

export function useLiveAudioView(sessionId: string): LiveAudioView {
  const state = useStageState();
  const raw = state?.sessionId === sessionId ? (state as { liveAudio?: LiveAudioView }).liveAudio : undefined;
  return raw ?? { guestsFx: false, fx: {} };
}

/**
 * Keeps the server told what this browser's mic chain runs (socket `audio:state`, so the host sees it),
 * and follows the host's voice-effect permission: a guest's effect goes off the moment it is withdrawn.
 * Mounted once in the studio for everyone, whether the panel is open or not.
 */
export function useLiveSoundReporter(socket: Socket | null, sessionId: string, role: string): void {
  const sound = useLiveSound();
  const view = useLiveAudioView(sessionId);
  const sent = useRef('');
  const allowed = role !== 'guest' || view.guestsFx;
  useEffect(() => {
    setFxAllowed(allowed);
    if (!allowed && liveSound.get().fx !== 'none') setVoiceEffect('none');
  }, [allowed]);
  useEffect(() => {
    if (!socket) return;
    const report = liveSound.report();
    const key = JSON.stringify(report);
    if (key === sent.current) return;
    sent.current = key;
    socket.emit('audio:state', { sessionId, report });
  }, [socket, sessionId, sound.plan, sound.dsp]);
  useEffect(() => {
    if (!socket) return;
    const onConnect = () => { sent.current = ''; socket.emit('audio:state', { sessionId, report: liveSound.report() }); };
    socket.on('connect', onConnect);
    return () => { socket.off('connect', onConnect); };
  }, [socket, sessionId]);
}

/** The server's last word on this person's sound settings (socket `audio:error`), cleared after a while. */
export function useAudioError(socket: Socket | null): string {
  const [error, setError] = useState('');
  useEffect(() => {
    if (!socket) return;
    const onError = (d: { message?: string }) => setError(d?.message ?? '');
    socket.on('audio:error', onError);
    return () => { socket.off('audio:error', onError); };
  }, [socket]);
  useEffect(() => {
    if (!error) return;
    const id = window.setTimeout(() => setError(''), 6000);
    return () => window.clearTimeout(id);
  }, [error]);
  return error;
}
