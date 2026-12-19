'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { Socket } from 'socket.io-client';
import type { StudioParticipant } from '@/contexts/ResilientStudioContext';
import { stageStore } from '@/lib/studio/stageStore';
import { takeWaitingFor, waitingMessage } from '@/lib/studio/consentRules';
import { CHOOSE_PLAN_HREF } from '@/lib/billing/accessView';
import type { ToastAction } from '@/contexts/ToastContext';

/**
 * A take never starts while someone on stage has not agreed to be recorded
 * (backend utils/recordingConsent.ts). Checked here first, so the host does not
 * ask for a take the server will refuse; the server's
 * `recording-blocked` answer covers the moment someone joins in between. Both
 * say "Waiting for Sam to agree to be recorded" calmly: it is not a failure,
 * the guest sees the line and the take can start once they agree.
 *
 * The same answer says when the show's account is read-only (its trial
 * ended, code 'read-only'): one calm line with "Choose a plan", opened in a
 * new tab so nobody leaves the room (Loom's upgrade nudge, never a blocking
 * modal mid-show). Only the payer's actions are refused, so guests never see it.
 */
export function useConsentGate(o: {
  socket: Socket | null;
  participants: Map<string, StudioParticipant>;
  notify: (message: string, action?: ToastAction) => void;
}): () => boolean {
  const { socket, participants } = o;
  const notifyRef = useRef(o.notify);
  notifyRef.current = o.notify;

  useEffect(() => {
    if (!socket) return;
    // No recorder ever runs ahead of the server's yes (lib/recording/requestTake.ts), so a refusal only needs saying.
    const onBlocked = (d: { message?: string; code?: string }) => {
      if (!d.message) return;
      notifyRef.current(d.message, d.code === 'read-only' ? { label: 'Choose a plan', href: CHOOSE_PLAN_HREF } : undefined);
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
