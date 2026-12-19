'use client';

import { useEffect } from 'react';
import type { Socket } from 'socket.io-client';

import { logger } from '@/lib/logger';
import { recordingOrchestrator } from '@/lib/recording/RecordingOrchestrator';
import { takeControlStore, type TakeControlPayload } from '@/lib/studio/takeControlStore';

/**
 * Keeps takeControlStore equal to the room (backend
 * socket/handlers/takeControlHandlers.ts) for every role, and pauses or
 * resumes this browser's own recorder when the room does. The recorder takes
 * the moment the event arrived here as the pause point: that is when its
 * media really stops, so every device leaves out the same stretch.
 */

interface CountdownEvent { sessionId: string; endsAt: number; seconds: number; serverNow?: number; by?: string }
type SyncEvent = TakeControlPayload & { recordingInProgress?: boolean };

export function useTakeControlSync(socket: Socket | null, sessionId: string | null): void {
  useEffect(() => {
    if (!socket || !sessionId) return;
    const mine = (d: { sessionId?: string }) => !d?.sessionId || d.sessionId === sessionId;

    const onCountdown = (d: CountdownEvent) => { if (mine(d)) takeControlStore.setCountdown(d); };
    const onCancelled = (d: { sessionId: string }) => { if (mine(d)) takeControlStore.clearCountdown(); };
    const onStarted = (d: TakeControlPayload & { sessionId: string }) => {
      if (!mine(d)) return;
      takeControlStore.applyTake({ ...d, paused: false, pauses: [] });
    };
    const onPauseChange = (d: TakeControlPayload & { sessionId: string }) => {
      if (!mine(d)) return;
      takeControlStore.applyTake(d);
      const at = Date.now();
      if (d.paused) recordingOrchestrator.pause(at);
      else recordingOrchestrator.resume(at);
      logger.info('[TakeControl] room take', { paused: Boolean(d.paused), take: d.recordingId });
    };
    const onSync = (d: SyncEvent & { sessionId: string }) => {
      if (!mine(d)) return;
      if (d.recordingInProgress && d.recordingId) {
        takeControlStore.applyTake(d);
        // Back after a socket-only reconnect: catch up with a pause or resume missed meanwhile.
        if (d.paused) recordingOrchestrator.pause();
        else if (recordingOrchestrator.isPaused()) recordingOrchestrator.resume();
        return;
      }
      takeControlStore.endTake();
      if (d.countdown) takeControlStore.setCountdown({ ...d.countdown, serverNow: d.serverNow });
      else takeControlStore.clearCountdown();
    };
    const onStopped = (d: { sessionId: string }) => {
      if (!mine(d)) return;
      takeControlStore.endTake();
      takeControlStore.clearCountdown();
    };

    socket.on('recording-countdown', onCountdown);
    socket.on('recording-countdown-cancelled', onCancelled);
    socket.on('recording-started', onStarted);
    socket.on('recording-paused', onPauseChange);
    socket.on('recording-resumed', onPauseChange);
    socket.on('recording-state-sync', onSync);
    socket.on('recording-stopped', onStopped);
    return () => {
      socket.off('recording-countdown', onCountdown);
      socket.off('recording-countdown-cancelled', onCancelled);
      socket.off('recording-started', onStarted);
      socket.off('recording-paused', onPauseChange);
      socket.off('recording-resumed', onPauseChange);
      socket.off('recording-state-sync', onSync);
      socket.off('recording-stopped', onStopped);
      takeControlStore.reset();
    };
  }, [socket, sessionId]);
}
