'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { Socket } from 'socket.io-client';
import { useStageState } from '@/lib/studio/stageStore';
import { actionEvent, handSyncStep, type PersonAction } from '@/lib/studio/attendeeControls';

/**
 * Rehearsal and the attendee controls for the studio views: what the server's
 * stage state says (rehearsal, hand queue, spotlight, presenters; late joiners
 * get it with their first stage-state) and the socket events that change it.
 * The server checks every one (backend socket/handlers/attendeeHandlers.ts).
 */
export function useAttendee({ socket, sessionId }: { socket: Socket | null; sessionId: string }) {
  const state = useStageState();
  const emit = useCallback((event: string, payload: Record<string, unknown> = {}) => { socket?.emit(event, { sessionId, ...payload }); }, [socket, sessionId]);
  const run = useCallback((action: PersonAction, userId: string) => {
    const e = actionEvent(action, userId);
    emit(e.event, e.payload);
  }, [emit]);
  return {
    rehearsal: state?.rehearsal ?? null,
    hands: state?.hands ?? [],
    spotlight: state?.spotlight ?? null,
    presenters: state?.presenters ?? [],
    run,
    startRehearsal: (record: boolean) => emit('rehearsal:start', { record }),
    endRehearsal: () => emit('rehearsal:end'),
    muteAll: () => emit('participants:mute-all'),
  };
}

/**
 * My own hand button follows the server's queue: the host lowered it, or a
 * reload found it still up (lib/studio/attendeeControls.ts handSyncStep).
 * For a guest it also says when they were made a presenter or stopped being one.
 */
export function useHandSync(o: { socket: Socket | null; sessionId: string; me: string; up: boolean; toggle: () => void; notify?: (message: string) => void }) {
  const state = useStageState();
  const server = Boolean(o.me && state?.hands?.some((h) => h.userId === o.me));
  const known = Boolean(state);
  const prev = useRef<boolean | undefined>(undefined);
  const live = useRef(o);
  live.current = o;

  useEffect(() => {
    if (!known) return;
    const step = handSyncStep(prev.current, server, live.current.up);
    prev.current = server;
    if (step === 'toggle') live.current.toggle();
  }, [server, known]);

  useEffect(() => {
    const { socket, sessionId } = live.current;
    if (!socket) return;
    const onPresenter = (e: { sessionId?: string; on?: boolean }) => {
      if (e.sessionId !== sessionId) return;
      live.current.notify?.(e.on ? 'You’re a presenter now. You can share your screen.' : 'You’re no longer a presenter. Screen sharing follows the guest rules again.');
    };
    socket.on('presenter-changed', onPresenter);
    return () => { socket.off('presenter-changed', onPresenter); };
  }, [o.socket]);
}
