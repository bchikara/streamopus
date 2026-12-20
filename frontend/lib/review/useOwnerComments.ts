'use client';

import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { useSocket } from '@/contexts/SocketContext';
import { isFailure, ownerComments, type Failure, type StreamRef } from './api';
import { LIVE_DEBOUNCE_MS, SLOW_POLL_MS } from './live';
import type { CommentSet, Moment } from './types';

/**
 * The owner's comments on one take or edit, shared by every part of the page
 * that shows them (the editor's Comments panel and the pins on its timeline
 * read the same store). Live like Figma's and Frame.io's comments: the page
 * watches the stream over the signed-in socket (`comments:watch`, backend
 * socket/handlers/commentWatchHandlers.ts) and reads the comments again when
 * the server nudges `comments:changed`. The nudge carries no text; REST does
 * the reading. A slow poll (60 s, visible tab only) covers a dropped socket.
 */

interface Entry { set: CommentSet | null; error: string | null; listeners: Set<() => void>; timer: number | null; users: number; soon: number | null; watchers: number }

const store = new Map<string, Entry>();
const keyOf = (s: StreamRef) => ('take' in s ? `take:${s.take}` : `edit:${s.edit}`);

function entry(key: string): Entry {
  let e = store.get(key);
  if (!e) { e = { set: null, error: null, listeners: new Set(), timer: null, users: 0, soon: null, watchers: 0 }; store.set(key, e); }
  return e;
}

function publish(key: string, r: CommentSet | Failure): void {
  const e = entry(key);
  if (isFailure(r)) e.error = r.error; else { e.set = r; e.error = null; }
  // A new object each time so React sees the change.
  store.set(key, { ...e });
  for (const l of e.listeners) l();
}

async function load(s: StreamRef, force = false): Promise<void> {
  if (!force && typeof document !== 'undefined' && document.visibilityState === 'hidden' && entry(keyOf(s)).set) return;
  publish(keyOf(s), await ownerComments.list(s));
}

/** One read for a burst of nudges (several comments, or several parts of the page listening). */
function loadSoon(s: StreamRef): void {
  const e = entry(keyOf(s));
  if (e.soon !== null) return;
  e.soon = window.setTimeout(() => { entry(keyOf(s)).soon = null; void load(s, true); }, LIVE_DEBOUNCE_MS);
}

/** Watches the stream on the socket while any part of the page shows it; one watch per stream. */
function useLiveComments(key: string, ref: StreamRef): void {
  const { socket, isConnected } = useSocket();
  useEffect(() => {
    if (!socket || !isConnected) return;
    const e = entry(key);
    e.watchers++;
    if (e.watchers === 1) socket.emit('comments:watch', ref);
    const on = (p: { stream?: unknown } | null) => { if (p?.stream === key) loadSoon(ref); };
    socket.on('comments:changed', on);
    // Anything missed while the socket was down.
    loadSoon(ref);
    return () => {
      socket.off('comments:changed', on);
      const cur = entry(key);
      cur.watchers--;
      if (cur.watchers <= 0) { cur.watchers = 0; socket.emit('comments:unwatch', ref); }
    };
  }, [socket, isConnected, key, ref]);
}

export interface OwnerComments {
  set: CommentSet | null; error: string | null;
  post: (body: string, moment: Moment, extra?: Record<string, unknown>) => Promise<boolean>;
  reply: (parentId: string, body: string) => Promise<boolean>;
  resolve: (id: string, resolved: boolean) => Promise<void>;
  remove: (id: string) => Promise<void>;
  refresh: () => void;
}

export function useOwnerComments(s: StreamRef): OwnerComments {
  const key = keyOf(s);
  const ref = useMemo<StreamRef>(() => (key.startsWith('take:') ? { take: key.slice(5) } : { edit: key.slice(5) }), [key]);
  const subscribe = useCallback((cb: () => void) => {
    const e = entry(key);
    e.listeners.add(cb);
    e.users++;
    if (e.users === 1) { void load(ref); e.timer = window.setInterval(() => void load(ref), SLOW_POLL_MS); }
    return () => {
      const cur = entry(key);
      cur.listeners.delete(cb);
      cur.users--;
      if (cur.users <= 0 && cur.timer !== null) { window.clearInterval(cur.timer); cur.timer = null; }
    };
  }, [key, ref]);
  useLiveComments(key, ref);
  const snap = useSyncExternalStore(subscribe, () => store.get(key), () => undefined);
  const apply = useCallback(async (p: Promise<CommentSet | Failure>): Promise<boolean> => {
    const r = await p;
    publish(key, r);
    return !isFailure(r);
  }, [key]);
  return {
    set: snap?.set ?? null, error: snap?.error ?? null,
    post: (body, moment, extra) => apply(ownerComments.post(ref, body, { ...moment, ...extra })),
    reply: (parentId, body) => apply(ownerComments.post(ref, body, { parentId })),
    resolve: async (id, resolved) => { await apply(ownerComments.resolve(id, resolved)); },
    remove: async (id) => { await apply(ownerComments.remove(id)); },
    refresh: () => void load(ref),
  };
}
