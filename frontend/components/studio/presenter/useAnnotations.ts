'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { applyOps, EMPTY_ANNOT, fromServer, type AnnotOp, type AnnotState } from '@/lib/stage/annotation';

/**
 * The marks on the program for one session, over the studio socket
 * (backend socket/handlers/presenterHandlers.ts). Starts from the server's
 * copy (annotate:get), then applies every batch (`annotate`). What this tab
 * draws is applied here at once and sent; the server passes it on to the
 * other tabs and, as LiveKit data, to the stream renderer. A slide change
 * comes back from the server as ops too, so every screen clears together.
 */
export function useAnnotations(socket: Socket | null, sessionId: string, enabled = true) {
  const [state, setState] = useState<AnnotState>(EMPTY_ANNOT);
  const live = useRef({ socket, sessionId });
  live.current = { socket, sessionId };

  useEffect(() => {
    if (!socket || !sessionId || !enabled) return;
    const onOps = (e: { sessionId?: string; ops?: AnnotOp[] }) => {
      if (e.sessionId === sessionId && Array.isArray(e.ops)) setState((s) => applyOps(s, e.ops ?? [], Date.now()));
    };
    const load = () => socket.emit('annotate:get', { sessionId }, (raw: unknown) => setState((s) => ({ ...fromServer(raw), laser: s.laser })));
    socket.on('annotate', onOps);
    socket.on('connect', load);
    load();
    return () => { socket.off('annotate', onOps); socket.off('connect', load); };
  }, [socket, sessionId, enabled]);

  const send = useCallback((ops: AnnotOp[]) => {
    if (!ops.length) return;
    setState((s) => applyOps(s, ops, Date.now()));
    live.current.socket?.emit('annotate:ops', { sessionId: live.current.sessionId, ops });
  }, []);

  return { state, send };
}

export type Annotations = ReturnType<typeof useAnnotations>;
