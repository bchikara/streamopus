'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { BATCH_MS, drop, emptySynced, fromSnapshot, outgoing, prune, queueLocal, receive, viewOf, type Synced } from '@/lib/stage/whiteboardSync';
import { mayClear, mayDraw, mayRun, type BoardDoc, type BoardOp, type BoardRole, type LogEntry } from '@/lib/stage/whiteboardDoc';

/**
 * The studio's live whiteboard over the studio socket (backend
 * socket/handlers/whiteboardHandlers.ts): starts from the server's board
 * (board:get), applies every entry in seq order (`board`), draws this tab's
 * own changes at once and sends them in batches every BATCH_MS. A missed
 * entry asks for just what was missed, or the whole board.
 */

let cidSeq = 0;
export const newCid = (): string => `${Date.now().toString(36)}${(cidSeq++).toString(36)}`.slice(-24);

type GetAnswer = { ok?: boolean; doc?: BoardDoc; seq?: number; entries?: LogEntry[]; undo?: number; redo?: number };

interface SocketArgs {
  socket: Socket | null; sessionId: string; synced: Synced;
  update: (change: (s: Synced) => Synced) => void; take: (a: GetAnswer) => void;
  setHistory: (h: { undo: number; redo: number }) => void; setNotice: (m: string) => void;
}

/** Listening for the server's entries, catching up after a gap, and sending queued changes in batches. */
function useBoardSocket({ socket, sessionId, synced, update, take, setHistory, setNotice }: SocketArgs): void {
  useEffect(() => {
    if (!socket || !sessionId) return;
    const load = () => socket.emit('board:get', { sessionId }, take);
    const onBoard = (e: { sessionId?: string; entries?: LogEntry[] }) => { if (e.sessionId === sessionId && Array.isArray(e.entries)) update((s) => receive(s, e.entries ?? [])); };
    const onRefused = (e: { sessionId?: string; cids?: string[]; message?: string }) => {
      if (e.sessionId !== sessionId) return;
      update((s) => drop(s, e.cids ?? []));
      setNotice(e.message ?? 'That change did not go through.');
    };
    const onHistory = (e: { sessionId?: string; undo?: number; redo?: number }) => { if (e.sessionId === sessionId) setHistory({ undo: e.undo ?? 0, redo: e.redo ?? 0 }); };
    socket.on('board', onBoard);
    socket.on('board:refused', onRefused);
    socket.on('board:history', onHistory);
    socket.on('connect', load);
    load();
    return () => { socket.off('board', onBoard); socket.off('board:refused', onRefused); socket.off('board:history', onHistory); socket.off('connect', load); };
  }, [socket, sessionId, take, update, setHistory, setNotice]);

  // A gap in seq: ask for what was missed (the server sends the whole board when its log no longer reaches back).
  useEffect(() => {
    if (synced.gap && socket) socket.emit('board:get', { sessionId, after: synced.seq }, take);
  }, [synced.gap, synced.seq, socket, sessionId, take]);

  // Send queued changes every BATCH_MS; drop stale ones the server never echoed. Only while anything is queued:
  // every studio tab mounts the board, and an idle 20 Hz timer woke each of them for nothing.
  const busy = synced.pending.length > 0;
  useEffect(() => {
    if (!socket || !busy) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      let send: ReturnType<typeof outgoing>['send'] = [];
      update((cur) => { const out = outgoing(prune(cur, now), newCid, now); send = out.send; return out.s; });
      if (send.length) socket.emit('board:ops', { sessionId, ops: send });
    }, BATCH_MS);
    return () => window.clearInterval(id);
  }, [socket, sessionId, update, busy]);
}

export function useWhiteboard({ socket, sessionId, me, role }: { socket: Socket | null; sessionId: string; me: string; role: BoardRole }) {
  const [synced, setSynced] = useState<Synced>(emptySynced);
  const [history, setHistory] = useState({ undo: 0, redo: 0 });
  const [notice, setNotice] = useState('');
  // The copy every change goes through, so a batch sent from the timer never overwrites a stroke queued a moment earlier.
  const ref = useRef(synced);
  const update = useCallback((change: (s: Synced) => Synced) => {
    const next = change(ref.current);
    if (next === ref.current) return;
    ref.current = next;
    setSynced(next);
  }, []);

  const take = useCallback((a: GetAnswer) => {
    if (!a?.ok) return;
    if (a.doc && typeof a.seq === 'number') update((s) => fromSnapshot(s, a.doc as BoardDoc, a.seq as number));
    else if (Array.isArray(a.entries)) update((s) => receive(s, a.entries as LogEntry[]));
    if (typeof a.undo === 'number' && typeof a.redo === 'number') setHistory({ undo: a.undo, redo: a.redo });
  }, [update]);

  useBoardSocket({ socket, sessionId, update, take, synced, setHistory, setNotice });

  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(''), 5_000);
    return () => window.clearTimeout(id);
  }, [notice]);

  const queue = useCallback((op: BoardOp) => update((s) => queueLocal(s, op, newCid(), Date.now())), [update]);
  const step = useCallback((kind: 'undo' | 'redo') => {
    socket?.emit(`board:${kind}`, { sessionId, cid: newCid() }, (a: { undo?: number; redo?: number }) => {
      if (typeof a?.undo === 'number' && typeof a.redo === 'number') setHistory({ undo: a.undo, redo: a.redo });
    });
  }, [socket, sessionId]);

  const doc = useMemo(() => viewOf(synced), [synced]);
  return {
    doc,
    history,
    notice,
    queue,
    undo: () => step('undo'),
    redo: () => step('redo'),
    canDraw: mayDraw(role, me, synced.confirmed.drawers),
    canRun: mayRun(role),
    canClear: mayClear(role),
  };
}

export type Whiteboard = ReturnType<typeof useWhiteboard>;
