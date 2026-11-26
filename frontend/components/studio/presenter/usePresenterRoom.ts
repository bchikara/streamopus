'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { logger } from '@/lib/logger';
import type { StageState } from '@/lib/studio/routing';
import { applyOps, EMPTY_ANNOT, fromServer, type AnnotOp, type AnnotState } from '@/lib/stage/annotation';

/**
 * The presenter window's link to the session (backend socket
 * presenter:watch). The tab takes no seat in the studio: it follows the
 * stage state (the slides on air), the marks on the program, and the speaker
 * notes of the deck it shows. Re-watches after every reconnect.
 */

export type WatchStatus = 'connecting' | 'ok' | 'denied';

interface WatchAnswer { ok?: boolean; reason?: string; state?: StageState | null; annot?: unknown }

function useWatch(socket: Socket | null, sessionId: string, setAnnot: (a: AnnotState) => void) {
  const [state, setState] = useState<StageState | null>(null);
  const [status, setStatus] = useState<WatchStatus>('connecting');
  useEffect(() => {
    if (!socket || !sessionId) return;
    const watch = () => socket.emit('presenter:watch', { sessionId }, (a: WatchAnswer) => {
      if (!a?.ok) { setStatus(a?.reason === 'not-in-session' ? 'denied' : 'connecting'); return; }
      setStatus('ok');
      if (a.state) setState(a.state);
      setAnnot(fromServer(a.annot));
    });
    const onState = (s: StageState) => { if (s?.sessionId === sessionId) setState(s); };
    socket.on('stage-state', onState);
    socket.on('connect', watch);
    if (socket.connected) watch();
    return () => { socket.off('stage-state', onState); socket.off('connect', watch); };
  }, [socket, sessionId, setAnnot]);
  return { state, status };
}

function useLiveAnnotations(socket: Socket | null, sessionId: string) {
  const [annot, setAnnot] = useState<AnnotState>(EMPTY_ANNOT);
  useEffect(() => {
    if (!socket) return;
    const onOps = (e: { sessionId?: string; ops?: AnnotOp[] }) => {
      if (e.sessionId === sessionId && Array.isArray(e.ops)) setAnnot((s) => applyOps(s, e.ops ?? [], Date.now()));
    };
    socket.on('annotate', onOps);
    return () => { socket.off('annotate', onOps); };
  }, [socket, sessionId]);
  const send = useCallback((ops: AnnotOp[]) => {
    if (!ops.length) return;
    setAnnot((s) => applyOps(s, ops, Date.now()));
    socket?.emit('annotate:ops', { sessionId, ops });
  }, [socket, sessionId]);
  const reset = useCallback((a: AnnotState) => setAnnot((s) => ({ ...a, laser: s.laser })), []);
  return { annot, send, reset };
}

/** Speaker notes of one deck, by slide index; saving is debounced by the caller. */
export function useDeckNotes(socket: Socket | null, sessionId: string, layerId: string | null, deckKey: string) {
  const [notes, setNotes] = useState<string[]>([]);
  const live = useRef({ layerId });
  live.current = { layerId };
  useEffect(() => {
    setNotes([]);
    if (!socket || !layerId) return;
    socket.emit('slides:notes:get', { sessionId, layerId }, (a: { ok?: boolean; notes?: string[] }) => { if (a?.ok && Array.isArray(a.notes)) setNotes(a.notes); });
    const onNote = (e: { sessionId?: string; layerId?: string; index?: number; text?: string }) => {
      if (e.sessionId !== sessionId || e.layerId !== live.current.layerId || typeof e.index !== 'number') return;
      const { index, text = '' } = e;
      setNotes((n) => { const c = n.slice(); c[index] = text; return c; });
    };
    socket.on('slides:notes', onNote);
    return () => { socket.off('slides:notes', onNote); };
  }, [socket, sessionId, layerId, deckKey]);

  const save = useCallback((index: number, text: string) => {
    setNotes((n) => { const c = n.slice(); c[index] = text; return c; });
    if (!socket || !layerId) return;
    socket.emit('slides:notes:set', { sessionId, layerId, index, text }, (a: { ok?: boolean; message?: string }) => {
      if (!a?.ok) logger.warn('Slide note not saved', { message: a?.message });
    });
  }, [socket, sessionId, layerId]);
  return { notes, save };
}

export function usePresenterRoom(socket: Socket | null, sessionId: string) {
  const ann = useLiveAnnotations(socket, sessionId);
  const { state, status } = useWatch(socket, sessionId, ann.reset);
  const setSlide = useCallback((layerId: string, index: number) => { socket?.emit('slide:set', { sessionId, layerId, index }); }, [socket, sessionId]);
  return { state, status, annot: ann.annot, sendAnnot: ann.send, setSlide };
}
