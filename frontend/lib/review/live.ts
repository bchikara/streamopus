'use client';

import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';

/**
 * Live comments (tracker collab-comment-live-push). The server only nudges
 * (`comments:changed`, no text); pages read the comments again over REST.
 * A short wait folds a burst of nudges into one read; the review page adds a
 * random spread so many open pages do not all ask at the same instant.
 */

export const LIVE_DEBOUNCE_MS = 250;
/** Fallback when the socket is down: comments still arrive, just later. */
export const SLOW_POLL_MS = 60_000;
const SPREAD_MS = 600;

export type ReviewClosed = 'revoked' | 'password' | 'changed' | 'closed';

/** Handshake refusals that another try will not fix (backend socket/reviewSocket.ts): stop, the slow poll and REST say why. */
const FINAL = new Set(['Review link not available', 'Password needed', 'Too many attempts']);

/**
 * The review page's socket: the link's token is the handshake (backend
 * socket/reviewSocket.ts), so it needs no account and can only listen.
 * `onChange` runs once per burst of nudges; `onClosed` when the owner turned
 * the link off or changed its password. Off while `enabled` is false (the
 * page is not open yet, or waits for a password).
 *
 * Returns true while the socket is connected. The server joins the link's
 * rooms in the same step that answers the handshake (socket/reviewSocket.ts
 * joinReviewSocket runs on 'connection'), so connected means joined: every
 * nudge from then on arrives. A comment written between the page's first
 * read and the join would have no nudge for this page, so every connect
 * (the first one too, not only reconnects) reads the comments once.
 */
export function useReviewSocket(token: string, enabled: boolean, onChange: () => void, onClosed: (why: ReviewClosed) => void): boolean {
  const latest = useRef({ onChange, onClosed });
  latest.current = { onChange, onClosed };
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!enabled) { setLive(false); return; }
    let timer: number | null = null;
    const socket: Socket = io(API_BASE_URL, { auth: { review: token }, withCredentials: true, transports: ['websocket', 'polling'], reconnectionDelayMax: 15_000 });
    const soon = () => {
      if (timer !== null) return;
      timer = window.setTimeout(() => { timer = null; latest.current.onChange(); }, LIVE_DEBOUNCE_MS + Math.random() * SPREAD_MS);
    };
    socket.on('comments:changed', soon);
    // Joined (first connect or after a reconnect): read once for whatever was written before the join.
    socket.on('connect', () => { setLive(true); soon(); });
    let again: number | null = null;
    socket.on('review:closed', (p: { reason?: unknown } | null) => {
      const why = p?.reason;
      latest.current.onClosed(why === 'password' || why === 'changed' || why === 'closed' ? why : 'revoked');
    });
    // The server closed it (link changed, or ended): try once more after a moment; a refused handshake stops it.
    socket.on('disconnect', (reason: string) => {
      setLive(false);
      if (reason === 'io server disconnect') again = window.setTimeout(() => { again = null; socket.connect(); }, 1500 + Math.random() * 1500);
    });
    socket.on('connect_error', (e: Error) => {
      logger.debug('[review] live comments unavailable', { message: e.message });
      if (FINAL.has(e.message)) socket.close();
    });
    return () => { if (timer !== null) window.clearTimeout(timer); if (again !== null) window.clearTimeout(again); socket.close(); setLive(false); };
  }, [token, enabled]);
  return live;
}
