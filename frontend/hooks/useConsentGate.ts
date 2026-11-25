'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { Socket } from 'socket.io-client';
import type { StudioParticipant } from '@/contexts/ResilientStudioContext';
import { stageStore } from '@/lib/studio/stageStore';
import { takeWaitingFor, waitingMessage } from '@/lib/studio/consentRules';

/**
 * A take never starts while someone on stage has not agreed to be recorded
 * (backend utils/recordingConsent.ts). Checked here first, so the host's own
 * recorder is not started for a take the server will refuse; the server's
 * `recording-blocked` answer covers the moment someone joins in between. Both
 * say "Waiting for Sam to agree to be recorded" calmly: it is not a failure,
 * the guest sees the line and the take can start once they agree.
 */
export function useConsentGate(o: {
  socket: Socket | null;
  participants: Map<string, StudioParticipant>;
  notify: (message: string) => void;
  /** The server refused a take this tab already started recording locally: wind it down. */
  onRefused: (recordingId: string) => void;
}): () => boolean {
  const { socket, participants } = o;
  const notifyRef = useRef(o.notify);
  notifyRef.current = o.notify;
  const refusedRef = useRef(o.onRefused);
  refusedRef.current = o.onRefused;

  useEffect(() => {
    if (!socket) return;
    const onBlocked = (d: { recordingId?: string; message?: string }) => {
      if (d.message) notifyRef.current(d.message);
      if (d.recordingId) refusedRef.current(d.recordingId);
    };
    socket.on('recording-blocked', onBlocked);
    return () => { socket.off('recording-blocked', onBlocked); };
  }, [socket]);

  /** True (and says who) when the take has to wait. */
  return useCallback(() => {
    const waiting = takeWaitingFor(stageStore.get().state);
    if (!waiting.length) return false;
    notifyRef.current(waitingMessage(waiting.map((id) => participants.get(id)?.userName ?? 'a guest')));
    return true;
  }, [participants]);
}
