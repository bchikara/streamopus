'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { useSocket } from '@/contexts/SocketContext';
import { parseLiveBody } from '@/lib/studio/liveState';
import { IDLE_LIVE, LiveStatusStore, type LiveState } from '@/lib/studio/liveStatusStore';
import { playChime } from '@/lib/audio/sharedAudioContext';

/**
 * Is the show really going out? Asks the server which streams LiveKit is
 * actually sending (GET /api/livekit/egress/list), not the Go-live panel's own
 * flag: "Streamlabs OBS was showing that I am live, but there was no
 * livestream!" is a recurring review. A stream that ends without anyone
 * pressing Stop raises `dropped` and a short sound (OBS ideas #6: "know when
 * something either goes wrong (i.e. stream disconnected)"). The server pushes
 * `live-state` to the session's room on start, stop and failure; the poll is
 * the fallback for a lost push. Every caller shares one poll and one socket
 * listener per session (lib/studio/liveStatusStore.ts).
 */

export const STREAM_STOPPED_EVENT = 'cue:stream-stopped-by-host';
/** Sent by the Go live dialog when it starts a stream: check every 1.5 s until it is really out. */
export const STREAM_STARTED_EVENT = 'cue:stream-started-by-host';
/** Sent after the studio's socket came back and rejoined: check the stream now. */
export const STUDIO_RESYNCED_EVENT = 'cue:studio-resynced';

export interface LiveStatus extends LiveState { dismiss: () => void }

async function fetchLive(sessionId: string): Promise<unknown | null> {
  try {
    const token = localStorage.getItem('token');
    const res = await fetch(`${API_BASE_URL}/api/livekit/egress/list?roomName=${encodeURIComponent(sessionId)}`, {
      credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    return res.ok ? ((await res.json()) as unknown) : null;
  } catch (err) {
    logger.debug('[LiveStatus] poll failed', { error: String(err) });
    return null;
  }
}

let store: LiveStatusStore | null = null;

/** The page's one store, made on first use in the browser; the window events reach it once. */
function liveStore(): LiveStatusStore {
  if (store) return store;
  const made = new LiveStatusStore({
    fetchLive,
    parse: parseLiveBody,
    // No sound available: the banner still shows.
    chime: () => playChime([880, 587]),
    now: () => Date.now(),
    // timer-ok: the store's own scheduler; it clears every interval it starts (lib/studio/liveStatusStore).
    setInterval: (fn, ms) => window.setInterval(fn, ms),
    clearInterval: (id) => window.clearInterval(id as number),
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (id) => window.clearTimeout(id as number),
  });
  window.addEventListener(STREAM_STOPPED_EVENT, () => made.noteChange('stop'));
  window.addEventListener(STREAM_STARTED_EVENT, () => made.noteChange('start'));
  window.addEventListener(STUDIO_RESYNCED_EVENT, () => made.noteChange('start'));
  store = made;
  return made;
}

const noop = () => undefined;

export function useLiveStatus(sessionId: string, enabled: boolean): LiveStatus {
  const { socket } = useSocket();
  const on = enabled && Boolean(sessionId);

  const subscribe = useMemo(
    () => (on ? (listener: () => void) => liveStore().subscribe(sessionId, listener) : () => noop),
    [on, sessionId],
  );
  const state = useSyncExternalStore(subscribe, () => (on ? liveStore().get(sessionId) : IDLE_LIVE), () => IDLE_LIVE);

  useEffect(() => {
    if (!on || !socket) return;
    return liveStore().bindSocket(sessionId, socket);
  }, [on, sessionId, socket]);

  return useMemo(() => ({ ...state, dismiss: () => { if (on) liveStore().dismiss(sessionId); } }), [state, on, sessionId]);
}
