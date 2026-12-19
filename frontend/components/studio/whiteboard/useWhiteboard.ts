'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';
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
type History = { undo: number; redo: number };
interface BoardSnap { synced: Synced; doc: BoardDoc; history: History; notice: string }

/**
 * The board's state outside React (the stageStore pattern). Strokes land here
 * at up to 20 Hz while anyone draws; only the components that draw the board
 * (WhiteboardStage, WhiteboardPanel, the BoardContext provider) and the
 * socket sync read it, so drawing no longer re-renders the whole studio.
 */
export interface BoardStore {
  get(): BoardSnap;
  subscribe(fn: () => void): () => void;
  /** Every change goes through the latest copy, so a batch sent from the timer never overwrites a stroke queued a moment earlier. */
  update(change: (s: Synced) => Synced): void;
  setHistory(h: History): void;
  setNotice(m: string): void;
}

export function createBoardStore(): BoardStore {
  const first = emptySynced();
  let snap: BoardSnap = { synced: first, doc: viewOf(first), history: { undo: 0, redo: 0 }, notice: '' };
  const listeners = new Set<() => void>();
  const put = (next: BoardSnap) => { snap = next; listeners.forEach((l) => l()); };
  return {
    get: () => snap,
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    update(change) {
      const next = change(snap.synced);
      if (next === snap.synced) return;
      put({ ...snap, synced: next, doc: viewOf(next) });
    },
    setHistory(h) { if (h.undo !== snap.history.undo || h.redo !== snap.history.redo) put({ ...snap, history: h }); },
    setNotice(m) { if (m !== snap.notice) put({ ...snap, notice: m }); },
  };
}

/** What a board reader needs: the store and who is drawing. One object per studio (HostView memoizes it). */
export interface BoardHandle { store: BoardStore; socket: Socket | null; sessionId: string; me: string; role: BoardRole }

export function useBoardSnap(store: BoardStore): BoardSnap {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** The server's answer to a board request: a whole board, or the entries after a seq. */
function useTake(store: BoardStore) {
  return useCallback((a: GetAnswer) => {
    if (!a?.ok) return;
    if (a.doc && typeof a.seq === 'number') store.update((s) => fromSnapshot(s, a.doc as BoardDoc, a.seq as number));
    else if (Array.isArray(a.entries)) store.update((s) => receive(s, a.entries as LogEntry[]));
    if (typeof a.undo === 'number' && typeof a.redo === 'number') store.setHistory({ undo: a.undo, redo: a.redo });
  }, [store]);
}

/** Listening for the server's entries. */
function useBoardListeners(store: BoardStore, socket: Socket | null, sessionId: string, take: (a: GetAnswer) => void): void {
  useEffect(() => {
    if (!socket || !sessionId) return;
    const load = () => socket.emit('board:get', { sessionId }, take);
    const onBoard = (e: { sessionId?: string; entries?: LogEntry[] }) => { if (e.sessionId === sessionId && Array.isArray(e.entries)) store.update((s) => receive(s, e.entries ?? [])); };
    const onRefused = (e: { sessionId?: string; cids?: string[]; message?: string }) => {
      if (e.sessionId !== sessionId) return;
      store.update((s) => drop(s, e.cids ?? []));
      store.setNotice(e.message ?? 'That change did not go through.');
    };
    const onHistory = (e: { sessionId?: string; undo?: number; redo?: number }) => { if (e.sessionId === sessionId) store.setHistory({ undo: e.undo ?? 0, redo: e.redo ?? 0 }); };
    socket.on('board', onBoard);
    socket.on('board:refused', onRefused);
    socket.on('board:history', onHistory);
    socket.on('connect', load);
    load();
    return () => { socket.off('board', onBoard); socket.off('board:refused', onRefused); socket.off('board:history', onHistory); socket.off('connect', load); };
  }, [socket, sessionId, take, store]);
}

/** Catching up after a gap, sending queued changes in batches, and clearing a notice. */
function useBoardSocket(store: BoardStore, socket: Socket | null, sessionId: string): void {
  const take = useTake(store);
  useBoardListeners(store, socket, sessionId, take);
  const { synced, notice } = useBoardSnap(store);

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
      store.update((cur) => { const out = outgoing(prune(cur, now), newCid, now); send = out.send; return out.s; });
      if (send.length) socket.emit('board:ops', { sessionId, ops: send });
    }, BATCH_MS);
    return () => window.clearInterval(id);
  }, [socket, sessionId, store, busy]);

  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => store.setNotice(''), 5_000);
    return () => window.clearTimeout(id);
  }, [notice, store]);
}

/** Runs the board's socket sync. Renders nothing; the one always-mounted reader of every change. */
export function WhiteboardSync({ store, socket, sessionId }: { store: BoardStore; socket: Socket | null; sessionId: string }): null {
  useBoardSocket(store, socket, sessionId);
  return null;
}

/** The board for a component that draws or edits it. Re-renders on every board change: keep it in leaf components. */
export function useWhiteboard({ store, socket, sessionId, me, role }: BoardHandle) {
  const { synced, doc, history, notice } = useBoardSnap(store);
  const queue = useCallback((op: BoardOp) => store.update((s) => queueLocal(s, op, newCid(), Date.now())), [store]);
  const step = useCallback((kind: 'undo' | 'redo') => {
    socket?.emit(`board:${kind}`, { sessionId, cid: newCid() }, (a: { undo?: number; redo?: number }) => {
      if (typeof a?.undo === 'number' && typeof a.redo === 'number') store.setHistory({ undo: a.undo, redo: a.redo });
    });
  }, [socket, sessionId, store]);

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
