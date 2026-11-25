'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { isFailure, ownerComments, type Failure, type StreamRef } from './api';
import type { CommentSet, Moment } from './types';

/**
 * The owner's comments on one take or edit, shared by every part of the page
 * that shows them (the editor's Comments panel and the pins on its timeline
 * read the same store). Loaded once, refreshed every 20 s while the tab is
 * visible so reviewers' comments arrive without a reload.
 */

interface Entry { set: CommentSet | null; error: string | null; listeners: Set<() => void>; timer: number | null; users: number }

const store = new Map<string, Entry>();
const keyOf = (s: StreamRef) => ('take' in s ? `take:${s.take}` : `edit:${s.edit}`);
const POLL_MS = 20_000;

function entry(key: string): Entry {
  let e = store.get(key);
  if (!e) { e = { set: null, error: null, listeners: new Set(), timer: null, users: 0 }; store.set(key, e); }
  return e;
}

function publish(key: string, r: CommentSet | Failure): void {
  const e = entry(key);
  if (isFailure(r)) e.error = r.error; else { e.set = r; e.error = null; }
  // A new object each time so React sees the change.
  store.set(key, { ...e });
  for (const l of e.listeners) l();
}

async function load(s: StreamRef): Promise<void> {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden' && entry(keyOf(s)).set) return;
  publish(keyOf(s), await ownerComments.list(s));
}

export interface OwnerComments {
  set: CommentSet | null; error: string | null;
  post: (body: string, moment: Moment) => Promise<boolean>;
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
    if (e.users === 1) { void load(ref); e.timer = window.setInterval(() => void load(ref), POLL_MS); }
    return () => {
      const cur = entry(key);
      cur.listeners.delete(cb);
      cur.users--;
      if (cur.users <= 0 && cur.timer !== null) { window.clearInterval(cur.timer); cur.timer = null; }
    };
  }, [key, ref]);
  const snap = useSyncExternalStore(subscribe, () => store.get(key), () => undefined);
  const apply = useCallback(async (p: Promise<CommentSet | Failure>): Promise<boolean> => {
    const r = await p;
    publish(key, r);
    return !isFailure(r);
  }, [key]);
  return {
    set: snap?.set ?? null, error: snap?.error ?? null,
    post: (body, moment) => apply(ownerComments.post(ref, body, moment)),
    reply: (parentId, body) => apply(ownerComments.post(ref, body, { parentId })),
    resolve: async (id, resolved) => { await apply(ownerComments.resolve(id, resolved)); },
    remove: async (id) => { await apply(ownerComments.remove(id)); },
    refresh: () => void load(ref),
  };
}
