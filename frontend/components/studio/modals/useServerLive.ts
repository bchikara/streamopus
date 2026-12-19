'use client';

import { useEffect, useRef } from 'react';
import { useSocket } from '@/contexts/SocketContext';
import { apiOrigin } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { parseLiveBody, type ServerStream } from '@/lib/studio/liveState';

/**
 * Feeds the Go live panel the streams the server says are going out: once
 * when it opens (so a refresh, a second tab or a producer sees Stop, not the
 * setup form) and on every `live-state` push (start, stop, failure).
 */
export function useServerLive(o: { isOpen: boolean; room: string; onStreams: (streams: ServerStream[]) => void }): void {
  const { isOpen, room } = o;
  const { socket } = useSocket();
  const onStreams = useRef(o.onStreams);
  onStreams.current = o.onStreams;

  useEffect(() => {
    if (!isOpen || !room) return;
    let alive = true;
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    fetch(`${apiOrigin()}/api/livekit/egress/list?roomName=${encodeURIComponent(room)}`, {
      credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then(async (res) => {
        if (!res.ok || !alive) return;
        const body = parseLiveBody(await res.json());
        if (alive && !body.guestView) onStreams.current(body.streams);
      })
      .catch((err) => logger.debug('[GoLive] stream state not read', { error: String(err) }));
    return () => { alive = false; };
  }, [isOpen, room]);

  useEffect(() => {
    if (!socket || !room) return;
    const onPush = (d: unknown) => {
      if ((d as { sessionId?: unknown } | null)?.sessionId !== room) return;
      const body = parseLiveBody(d);
      if (!body.guestView) onStreams.current(body.streams);
    };
    socket.on('live-state', onPush);
    return () => { socket.off('live-state', onPush); };
  }, [socket, room]);
}
