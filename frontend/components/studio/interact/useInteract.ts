'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { logger } from '@/lib/logger';
import { readInteract, type InteractAction, type InteractView } from '@/lib/studio/interact';

/**
 * Polls and Q&A in the studio (server: backend socket/handlers/interactHandlers.ts).
 * The server holds the state and sends each person their own copy
 * (`interact-state`); `act` sends one request and resolves with the server's
 * answer, so a panel can say why something was refused in one calm line.
 */

export interface StudioInteract {
  view: InteractView | null;
  act: (action: InteractAction) => Promise<{ ok: boolean; message: string }>;
}

interface ResultEvent { sessionId: string; clientId: string; ok: boolean; message?: string }

const ANSWER_TIMEOUT_MS = 8_000;

export function useInteract(socket: Socket | null, sessionId: string): StudioInteract {
  const [view, setView] = useState<InteractView | null>(null);
  const waiting = useRef(new Map<string, (r: { ok: boolean; message: string }) => void>());
  const seq = useRef(0);

  useEffect(() => {
    if (!socket) return;
    // The server answers only once this socket is in the studio, so after a reconnect ask again when the stage state arrives (the rejoin sends it).
    let fresh = false;
    const ask = () => socket.emit('interact:get', { sessionId });
    const onConnect = () => { fresh = false; ask(); };
    const onStage = () => { if (!fresh) ask(); };
    const onState = (raw: unknown) => {
      const next = readInteract(raw);
      if (next && next.sessionId === sessionId) { fresh = true; setView(next); }
    };
    const onResult = (e: ResultEvent) => {
      if (e.sessionId !== sessionId) return;
      const done = waiting.current.get(e.clientId);
      if (!done) return;
      waiting.current.delete(e.clientId);
      done({ ok: e.ok, message: e.message ?? '' });
    };
    socket.on('interact-state', onState);
    socket.on('interact:result', onResult);
    socket.on('connect', onConnect);
    socket.on('stage-state', onStage);
    ask();
    return () => {
      socket.off('interact-state', onState);
      socket.off('interact:result', onResult);
      socket.off('connect', onConnect);
      socket.off('stage-state', onStage);
    };
  }, [socket, sessionId]);

  const act = useCallback((action: InteractAction) => new Promise<{ ok: boolean; message: string }>((resolve) => {
    if (!socket?.connected) { resolve({ ok: false, message: 'Not connected. Try again in a moment.' }); return; }
    const clientId = `i${Date.now().toString(36)}${(seq.current += 1)}`;
    const timer = setTimeout(() => {
      if (!waiting.current.delete(clientId)) return;
      logger.warn('[interact] no answer', { type: action.type });
      resolve({ ok: false, message: 'Cue did not answer. Try again.' });
    }, ANSWER_TIMEOUT_MS);
    waiting.current.set(clientId, (r) => { clearTimeout(timer); resolve(r); });
    socket.emit('interact:act', { sessionId, clientId, action });
  }), [socket, sessionId]);

  return { view, act };
}
