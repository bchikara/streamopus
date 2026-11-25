'use client';

import { useEffect, useRef, useState } from 'react';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { useSocket } from '@/contexts/SocketContext';
import { parseLiveBody } from '@/lib/studio/liveState';

/**
 * Is the show really going out? Asks the server which streams LiveKit is
 * actually sending (GET /api/livekit/egress/list), not the Go-live panel's own
 * flag: "Streamlabs OBS was showing that I am live, but there was no
 * livestream!" is a recurring review. A stream that ends without anyone
 * pressing Stop raises `dropped` and a short sound (OBS ideas #6: "know when
 * something either goes wrong (i.e. stream disconnected)"). The server pushes
 * `live-state` to the session's room on start, stop and failure; the poll is
 * the fallback for a lost push.
 */

export const STREAM_STOPPED_EVENT = 'cue:stream-stopped-by-host';
/** Sent by the Go live dialog when it starts a stream: check every 1.5 s until it is really out. */
export const STREAM_STARTED_EVENT = 'cue:stream-started-by-host';
/** Sent after the studio's socket came back and rejoined: check the stream now. */
export const STUDIO_RESYNCED_EVENT = 'cue:studio-resynced';
const POLL_MS = 8000;
const FAST_MS = 1500;
const FAST_FOR_MS = 45_000;
const DELIBERATE_STOP_MS = 30_000;

export interface LiveStatus { live: boolean; destinations: number; failing: number; dropped: boolean; dismiss: () => void; /** Platform names (YouTube, Twitch); crew only. */ platforms: string[]; /** When the earliest live stream started (ms), when the server says. */ startedAt: number | null }

function chime(): void {
  try {
    const ctx = new AudioContext();
    const now = ctx.currentTime;
    [880, 587].forEach((hz, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.0001, now + i * 0.22);
      gain.gain.exponentialRampToValueAtTime(0.3, now + i * 0.22 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.22 + 0.35);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + i * 0.22);
      osc.stop(now + i * 0.22 + 0.4);
    });
    setTimeout(() => void ctx.close(), 1000);
  } catch { /* no sound available: the banner still shows */ }
}

type LiveState = Omit<LiveStatus, 'dismiss'>;

export function useLiveStatus(sessionId: string, enabled: boolean): LiveStatus {
  const { socket } = useSocket();
  const [state, setState] = useState<LiveState>({ live: false, destinations: 0, failing: 0, dropped: false, platforms: [], startedAt: null });
  const wasLive = useRef(false);
  const stoppedAt = useRef(0);
  const [changedAt, setChangedAt] = useState(0);

  useEffect(() => {
    const onStop = () => { stoppedAt.current = Date.now(); setChangedAt(Date.now()); };
    const onStart = () => setChangedAt(Date.now());
    window.addEventListener(STREAM_STOPPED_EVENT, onStop);
    window.addEventListener(STREAM_STARTED_EVENT, onStart);
    window.addEventListener(STUDIO_RESYNCED_EVENT, onStart);
    return () => {
      window.removeEventListener(STREAM_STOPPED_EVENT, onStop);
      window.removeEventListener(STREAM_STARTED_EVENT, onStart);
      window.removeEventListener(STUDIO_RESYNCED_EVENT, onStart);
    };
  }, []);

  // One reading of the stream, from the poll or the push.
  const apply = useRef((raw: unknown, alive: () => boolean) => {
    // Guests get only { live } (backend services/liveView.ts): no destinations, and no "stream stopped" alarm, which is the crew's to act on.
    const body = parseLiveBody(raw);
    const active = body.streams.filter((x) => x.active);
    const live = body.live;
    const deliberate = Date.now() - stoppedAt.current < DELIBERATE_STOP_MS;
    const dropped = !body.guestView && wasLive.current && !live && !deliberate;
    if (dropped) chime();
    wasLive.current = live;
    if (!alive()) return;
    setState((prev) => ({
      live,
      destinations: active.reduce((n, x) => n + x.destinations, 0),
      failing: active.reduce((n, x) => n + x.failing, 0),
      dropped: dropped || (prev.dropped && !live),
      platforms: [...new Set(active.flatMap((x) => x.platforms ?? []))],
      startedAt: active.reduce<number | null>((min, x) => (x.startedAt && (min === null || x.startedAt < min) ? x.startedAt : min), null),
    }));
  });

  useEffect(() => {
    if (!enabled || !sessionId || !socket) return;
    const onPush = (d: unknown) => {
      if ((d as { sessionId?: unknown } | null)?.sessionId === sessionId) apply.current(d, () => true);
    };
    socket.on('live-state', onPush);
    return () => { socket.off('live-state', onPush); };
  }, [enabled, sessionId, socket]);

  useEffect(() => {
    if (!enabled || !sessionId) return;
    let alive = true;
    const poll = async () => {
      try {
        const token = localStorage.getItem('token');
        const res = await fetch(`${API_BASE_URL}/api/livekit/egress/list?roomName=${encodeURIComponent(sessionId)}`, {
          credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok) return;
        apply.current(await res.json(), () => alive);
      } catch (err) {
        logger.debug('[LiveStatus] poll failed', { error: String(err) });
      }
    };
    void poll();
    // Right after a start or stop, look often so the chip changes when the stream does.
    const fast = Date.now() - changedAt < FAST_FOR_MS;
    const timer = setInterval(() => void poll(), fast ? FAST_MS : POLL_MS);
    const slow = fast ? window.setTimeout(() => setChangedAt(0), FAST_FOR_MS - (Date.now() - changedAt)) : undefined;
    return () => { alive = false; clearInterval(timer); window.clearTimeout(slow); };
  }, [enabled, sessionId, changedAt]);

  return { ...state, dismiss: () => setState((s) => ({ ...s, dropped: false })) };
}
