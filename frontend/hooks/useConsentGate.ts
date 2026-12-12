'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { Socket } from 'socket.io-client';
import type { StudioParticipant } from '@/contexts/ResilientStudioContext';
import { stageStore } from '@/lib/studio/stageStore';
import { takeWaitingFor, waitingMessage } from '@/lib/studio/consentRules';

/**
 * A take never starts while someone on stage has not agreed to be recorded
 * (backend utils/recordingConsent.ts). Checked here first, so the host does not
 * ask for a take the server will refuse; the server's
 * `recording-blocked` answer covers the moment someone joins in between. Both
 * say "Waiting for Sam to agree to be recorded" calmly: it is not a failure,
 * the guest sees the line and the take can start once they agree.
 */
export function useConsentGate(o: {
  socket: Socket | null;
  participants: Map<string, StudioParticipant>;
  notify: (message: string) => void;
}): () => boolean {
  const { socket, participants } = o;
  const notifyRef = useRef(o.notify);
  notifyRef.current = o.notify;

  useEffect(() => {
    if (!socket) return;
    // No recorder ever runs ahead of the server's yes (lib/recording/requestTake.ts), so a refusal only needs saying.
    const onBlocked = (d: { message?: string }) => {
      if (d.message) notifyRef.current(d.message);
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
