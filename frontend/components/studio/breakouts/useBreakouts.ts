'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSocket } from '@/contexts/SocketContext';
import { useStudioActions, useStudioState } from '@/contexts/studioStores';
import { useToast } from '@/contexts/ToastContext';
import { logger } from '@/lib/logger';
import { setRoomTarget } from '@/lib/streaming/roomSwitch';
import { awayFromMain, movingLine, parseView, targetRoom, type BreakoutView } from '@/lib/studio/breakouts';
import { setBreakoutAway } from '@/lib/studio/breakoutAway';

/**
 * Breakout rooms in the studio (server: backend/src/socket/handlers/breakoutHandlers.ts).
 * Holds this person's view, moves their video to the room the server says
 * (a short "Moving you to <Room>" while the room switches, same devices),
 * and sends the crew's actions. The server is the only source of truth: a
 * late joiner or a reconnect asks for the view and lands in their room.
 */

/** The moving line stays at least this long so the switch reads as a move, not a flicker. */
const MIN_MOVE_MS = 900;

export interface Breakouts {
  view: BreakoutView | null;
  moving: string | null;
  now: number;
  send: (action: string, payload?: Record<string, unknown>) => void;
}

function useView(sessionId: string): { view: BreakoutView | null; send: Breakouts['send'] } {
  const { socket } = useSocket();
  const { showToast } = useToast();
  const [view, setView] = useState<BreakoutView | null>(null);

  useEffect(() => {
    if (!socket || !sessionId) return;
    const onState = (d: { sessionId?: string; view?: unknown }) => { if (d?.sessionId === sessionId) setView(parseView(d.view)); };
    const onError = (d: { sessionId?: string; message?: string }) => { if (d?.sessionId === sessionId && d.message) showToast('info', d.message); };
    const sync = () => socket.emit('breakout:sync', { sessionId });
    socket.on('breakout:state', onState);
    socket.on('breakout:error', onError);
    socket.on('connect', sync);
    sync();
    return () => {
      socket.off('breakout:state', onState);
      socket.off('breakout:error', onError);
      socket.off('connect', sync);
    };
  }, [socket, sessionId, showToast]);

  const send = useCallback((action: string, payload: Record<string, unknown> = {}) => {
    socket?.emit(`breakout:${action}`, { ...payload, sessionId });
  }, [socket, sessionId]);
  return { view, send };
}

/** A clock for countdowns; asks the server again once a deadline passes (its timer closes the rooms too). */
function useClock(view: BreakoutView | null, send: Breakouts['send']): number {
  const [now, setNow] = useState(() => Date.now());
  const deadline = view?.phase === 'closing' ? view.closingEndsAt : view?.phase === 'open' ? view.endsAt : null;
  const asked = useRef<number | null>(null);
  useEffect(() => {
    if (deadline === null) return;
    const id = window.setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= deadline + 1500 && asked.current !== deadline) { asked.current = deadline; send('sync'); }
    }, 1000);
    return () => window.clearInterval(id);
  }, [deadline, send]);
  return now;
}

/** Keeps this tab's video in the room the view names. */
function useRoomFollow(sessionId: string, view: BreakoutView | null): string | null {
  const { switchRoom, getRoom } = useStudioActions();
  const { connectionState } = useStudioState();
  const [moving, setMoving] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const busy = useRef(false);
  const want = targetRoom(view, sessionId);

  // Set first, so a join or rejoin that starts now already uses the right room.
  useEffect(() => { if (sessionId) setRoomTarget(sessionId, want === sessionId ? null : want); }, [sessionId, want]);
  useEffect(() => () => { if (sessionId) setRoomTarget(sessionId, null); }, [sessionId]);

  useEffect(() => {
    if (!sessionId || busy.current || connectionState !== 'connected') return;
    const current = getRoom()?.name;
    if (!current || current === want) return;
    busy.current = true;
    setMoving(movingLine(view));
    const started = Date.now();
    switchRoom()
      .catch((err) => logger.warn('[Breakouts] room switch failed', { error: String(err) }))
      .finally(() => {
        window.setTimeout(() => { busy.current = false; setMoving(null); setRound((r) => r + 1); }, Math.max(0, MIN_MOVE_MS - (Date.now() - started)));
      });
  }, [sessionId, want, view, connectionState, getRoom, switchRoom, round]);
  return moving;
}

export function useBreakouts(sessionId: string): Breakouts {
  const { view, send } = useView(sessionId);
  const now = useClock(view, send);
  const moving = useRoomFollow(sessionId, view);
  // The host's People list and stage read who is away (lib/studio/breakoutAway.ts).
  useEffect(() => { if (sessionId) setBreakoutAway(sessionId, awayFromMain(view)); }, [sessionId, view]);
  useEffect(() => () => { if (sessionId) setBreakoutAway(sessionId, new Map()); }, [sessionId]);
  return { view, moving, now, send };
}
