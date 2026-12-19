'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Socket } from 'socket.io-client';
import { applyOps, EMPTY_ANNOT, fromServer, type AnnotOp, type AnnotState } from '@/lib/stage/annotation';

/**
 * The marks on the program for one session, over the studio socket
 * (backend socket/handlers/presenterHandlers.ts). Starts from the server's
 * copy (annotate:get), then applies every batch (`annotate`). What this tab
 * draws is applied here at once and sent; the server passes it on to the
 * other tabs and, as LiveKit data, to the stream renderer. A slide change
 * comes back from the server as ops too, so every screen clears together.
 *
 * The marks live in a small store outside React: while someone draws they
 * change many times a second, and only the layer that draws them (and the
 * tool bar's Keep switch) read it, not the studio that owns the socket.
 */

export interface AnnotStore {
  get(): AnnotState;
  set(change: (s: AnnotState) => AnnotState): void;
  subscribe(fn: () => void): () => void;
}

export function createAnnotStore(): AnnotStore {
  let state: AnnotState = EMPTY_ANNOT;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(change) {
      const next = change(state);
      if (next === state) return;
      state = next;
      listeners.forEach((l) => l());
    },
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}

/** The store and the sender, one object for the component's life: holding it re-renders nothing. */
export interface AnnotSource { store: AnnotStore; send: (ops: AnnotOp[]) => void }

export function useAnnotationSource(socket: Socket | null, sessionId: string, enabled = true): AnnotSource {
  const [store] = useState(createAnnotStore);
  const live = useRef({ socket, sessionId });
  live.current = { socket, sessionId };

  useEffect(() => {
    if (!socket || !sessionId || !enabled) return;
    const onOps = (e: { sessionId?: string; ops?: AnnotOp[] }) => {
      if (e.sessionId === sessionId && Array.isArray(e.ops)) store.set((s) => applyOps(s, e.ops ?? [], Date.now()));
    };
    const load = () => socket.emit('annotate:get', { sessionId }, (raw: unknown) => store.set((s) => ({ ...fromServer(raw), laser: s.laser })));
    socket.on('annotate', onOps);
    socket.on('connect', load);
    load();
    return () => { socket.off('annotate', onOps); socket.off('connect', load); };
  }, [socket, sessionId, enabled, store]);

  const send = useCallback((ops: AnnotOp[]) => {
    if (!ops.length) return;
    store.set((s) => applyOps(s, ops, Date.now()));
    live.current.socket?.emit('annotate:ops', { sessionId: live.current.sessionId, ops });
  }, [store]);

  return useMemo(() => ({ store, send }), [store, send]);
}

/** The marks, for the component that draws them. */
export function useAnnotState(store: AnnotStore): AnnotState {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** State and sender together (what useAnnotateTools takes). Re-renders on every mark. */
export function useAnnotations(source: AnnotSource): { state: AnnotState; send: (ops: AnnotOp[]) => void } {
  return { state: useAnnotState(source.store), send: source.send };
}

export type Annotations = ReturnType<typeof useAnnotations>;
