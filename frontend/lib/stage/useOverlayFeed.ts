'use client';

import { useEffect, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import type { MomentCue } from './show';
import { readOverlay, readOverlayMoment, type OverlayView } from './overlay';

/**
 * The overlay link page's feed: one REST read for the current graphics (404
 * when the link is off or was replaced), then live changes over socket.io
 * with the link's secret as the handshake (backend socket/overlaySocket.ts).
 * No LiveKit: graphics come from the server's stage state, never from media.
 * A revoke disconnects the page; it asks again and goes blank on 404.
 */

export type OverlayStatus = 'loading' | 'on' | 'gone' | 'unreachable';
export interface OverlayFeed { status: OverlayStatus; view: OverlayView | null; moment: MomentCue | null }

const RETRY_MS = 5000;

async function fetchOverlay(token: string): Promise<{ status: OverlayStatus; view: OverlayView | null }> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/overlay/${encodeURIComponent(token)}`, { cache: 'no-store', credentials: 'omit' });
    if (res.status === 404) return { status: 'gone', view: null };
    if (!res.ok) return { status: 'unreachable', view: null };
    const body = (await res.json()) as { overlay?: unknown };
    const view = readOverlay(body.overlay);
    return view ? { status: 'on', view } : { status: 'unreachable', view: null };
  } catch (error) {
    logger.warn('[overlay] read failed', { error: (error as Error).message });
    return { status: 'unreachable', view: null };
  }
}

export function useOverlayFeed(token: string): OverlayFeed {
  const [feed, setFeed] = useState<OverlayFeed>({ status: 'loading', view: null, moment: null });

  useEffect(() => {
    let alive = true;
    let socket: Socket | null = null;
    let timer: number | undefined;

    const load = async (): Promise<void> => {
      const r = await fetchOverlay(token);
      if (!alive) return;
      // Keep drawing the last graphics while the server cannot be reached; only a 404 clears them.
      setFeed((f) => (r.status === 'unreachable' ? { ...f, status: f.view ? 'on' : 'unreachable' } : { ...f, status: r.status, view: r.view }));
      if (r.status === 'gone') { socket?.close(); return; }
      if (r.status === 'unreachable') { timer = window.setTimeout(() => void load(), RETRY_MS); return; }
      if (socket && !socket.connected) socket.connect();
    };

    socket = io(API_BASE_URL, { auth: { overlay: token }, withCredentials: false, transports: ['websocket', 'polling'], reconnectionDelayMax: 10_000 });
    socket.on('overlay-state', (raw: unknown) => {
      const view = readOverlay(raw);
      if (view) setFeed((f) => ({ ...f, status: 'on', view }));
    });
    socket.on('overlay-moment', (raw: unknown) => {
      const moment = readOverlayMoment(raw, Date.now());
      if (moment) setFeed((f) => ({ ...f, moment }));
    });
    // Refused handshake (link revoked) or a server-side drop: ask again; a 404 ends it, else reconnect.
    socket.on('connect_error', () => { window.clearTimeout(timer); timer = window.setTimeout(() => void load(), RETRY_MS); });
    socket.on('disconnect', (reason) => { if (reason === 'io server disconnect') void load(); });
    // Catch up after a reconnect: changes made while away are read once.
    let connects = 0;
    socket.on('connect', () => { if (connects++ > 0) void load(); });
    void load();

    return () => { alive = false; window.clearTimeout(timer); socket?.close(); };
  }, [token]);

  return feed;
}
