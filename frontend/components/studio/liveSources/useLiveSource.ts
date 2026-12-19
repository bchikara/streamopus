'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';

/**
 * Sends live changes to a code or 3D source (socket source:set, backend
 * socket/handlers/liveSourceHandlers.ts) and says where they stand, in the
 * calm Linear-toast way: "Live" once the server has it, "Sending" while one is
 * on its way, one plain line when it was refused. Bursts (typing, dragging) go
 * out at most every `gapMs`, the newest change last, so nothing typed is lost.
 */

export type LivePatch = Record<string, string | number | boolean> & { kind: 'code' | 'model' };
export type SendState = { phase: 'live' | 'sending' } | { phase: 'error'; message: string };

const ACK_MS = 8000;

export function useLiveSource(socket: Socket | null, sessionId: string, layerId: string, gapMs: number) {
  const [state, setState] = useState<SendState>({ phase: 'live' });
  const queued = useRef<LivePatch | null>(null);
  const timer = useRef<number | null>(null);
  const lastSent = useRef(0);

  const flush = useCallback(() => {
    timer.current = null;
    const patch = queued.current;
    if (!patch || !socket) return;
    queued.current = null;
    lastSent.current = Date.now();
    const wait = window.setTimeout(() => setState({ phase: 'error', message: 'Not sent. Check your connection.' }), ACK_MS);
    socket.emit('source:set', { sessionId, layerId, patch }, (r: { ok?: boolean; message?: string } | undefined) => {
      window.clearTimeout(wait);
      if (queued.current) return; // a newer change is on its way; its answer decides.
      setState(r?.ok ? { phase: 'live' } : { phase: 'error', message: r?.message ?? 'Not sent. Try again.' });
    });
  }, [socket, sessionId, layerId]);

  /** Queues a change; fields of one kind merge, so a quick run of edits sends one patch. */
  const send = useCallback((patch: LivePatch) => {
    queued.current = { ...(queued.current ?? {}), ...patch };
    setState({ phase: 'sending' });
    if (timer.current !== null) return;
    const wait = Math.max(0, gapMs - (Date.now() - lastSent.current));
    timer.current = window.setTimeout(flush, wait);
  }, [flush, gapMs]);

  useEffect(() => () => {
    if (timer.current !== null) { window.clearTimeout(timer.current); flush(); }
  }, [flush]);

  return { send, state };
}

/** The status chip's words. */
export function stateText(s: SendState): string {
  if (s.phase === 'error') return s.message;
  return s.phase === 'live' ? 'Live for everyone' : 'Sending…';
}
