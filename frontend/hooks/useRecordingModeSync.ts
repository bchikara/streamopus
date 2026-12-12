'use client';

import { useEffect } from 'react';
import type { Socket } from 'socket.io-client';

import { api } from '@/lib/api';
import { recordingModeStore } from '@/lib/studio/recordingModeStore';

type ModeResponse = { success?: boolean; audioOnly?: boolean };
type ModeEvent = { sessionId?: string; audioOnly?: boolean; recordingInProgress?: boolean };
type Toast = (type: 'success' | 'error' | 'info' | 'warning', message: string, duration?: number) => void;

/**
 * Keeps recordingModeStore equal to the session's mode for everyone in the
 * studio: read once on entry, then follow the server (`recording-mode` when
 * the host flips the switch; a take's start and the mid-take sync both carry
 * the mode too, so a missed event corrects itself before anything records).
 *
 * People who did not flip the switch are told in one calm line, because the
 * question guests actually have is "is my camera being recorded?".
 */
export function useRecordingModeSync(socket: Socket | null, sessionId: string | null, onShowToast?: Toast): void {
  useEffect(() => {
    if (!sessionId) return;
    let current = true;
    void api.get<never>(`/api/sessions/${sessionId}/recording-mode`).then((r) => {
      const res = r as ModeResponse;
      if (current && res.success) recordingModeStore.set(Boolean(res.audioOnly));
    });
    return () => { current = false; recordingModeStore.reset(); };
  }, [sessionId]);

  useEffect(() => {
    if (!socket || !sessionId) return;
    const follow = (e: ModeEvent) => {
      if (e.sessionId !== sessionId || typeof e.audioOnly !== 'boolean') return;
      recordingModeStore.set(e.audioOnly);
    };
    const onMode = (e: ModeEvent) => {
      if (e.sessionId !== sessionId || typeof e.audioOnly !== 'boolean') return;
      const before = recordingModeStore.get();
      recordingModeStore.set(e.audioOnly);
      // This event is only sent when someone flips the switch, and the flipper's own store already holds the new
      // value. So a change, or "on" before the entry read has answered (it can lose the race with the event),
      // is news to this person; "off" while unknown is not (they never heard it was on).
      if (before.known ? before.audioOnly !== e.audioOnly : e.audioOnly) {
        onShowToast?.('info', e.audioOnly ? 'Audio only is on. Cameras are not recorded.' : 'Audio only is off. Cameras are recorded again.', 5000);
      }
    };
    socket.on('recording-mode', onMode);
    socket.on('recording-started', follow);
    socket.on('recording-state-sync', follow);
    return () => {
      socket.off('recording-mode', onMode);
      socket.off('recording-started', follow);
      socket.off('recording-state-sync', follow);
    };
  }, [socket, sessionId, onShowToast]);
}
