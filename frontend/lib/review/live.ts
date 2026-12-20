'use client';

import { useEffect, useRef } from 'react';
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

export type ReviewClosed = 'revoked' | 'password';

/**
 * The review page's socket: the link's token is the handshake (backend
 * socket/reviewSocket.ts), so it needs no account and can only listen.
 * `onChange` runs once per burst of nudges; `onClosed` when the owner turned
 * the link off or changed its password. Off while `enabled` is false (the
 * page is not open yet, or waits for a password).
 */
export function useReviewSocket(token: string, enabled: boolean, onChange: () => void, onClosed: (why: ReviewClosed) => void): void {
  const latest = useRef({ onChange, onClosed });
  latest.current = { onChange, onClosed };
  useEffect(() => {
    if (!enabled) return;
    let timer: number | null = null;
    const socket: Socket = io(API_BASE_URL, { auth: { review: token }, withCredentials: true, transports: ['websocket', 'polling'], reconnectionDelayMax: 15_000 });
    const soon = () => {
      if (timer !== null) return;
      timer = window.setTimeout(() => { timer = null; latest.current.onChange(); }, LIVE_DEBOUNCE_MS + Math.random() * SPREAD_MS);
    };
    socket.on('comments:changed', soon);
    // After a reconnect: whatever changed meanwhile.
    socket.io.on('reconnect', soon);
    socket.on('review:closed', (p: { reason?: unknown } | null) => { latest.current.onClosed(p?.reason === 'password' ? 'password' : 'revoked'); });
    socket.on('connect_error', (e: Error) => { logger.debug('[review] live comments unavailable', { message: e.message }); });
    return () => { if (timer !== null) window.clearTimeout(timer); socket.close(); };
  }, [token, enabled]);
}
