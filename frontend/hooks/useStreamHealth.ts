'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { logger } from '@/lib/logger';
import { useSocket } from '@/contexts/SocketContext';
import { parseHealth, type StreamHealth } from '@/lib/studio/streamHealth';

/**
 * The live health of this session's stream (backend services/streamHealth):
 * pushed as `stream-health` to the host and producers every few seconds while
 * a stream runs, with a slow poll as the fallback. `retry` is the "Retry this
 * destination" button.
 */

const POLL_MS = 10_000;

export interface StreamHealthState {
  health: StreamHealth | null;
  retry: (destinationId: string) => Promise<string | null>;
  retrying: string | null;
}

export function useStreamHealth(sessionId: string, enabled: boolean): StreamHealthState {
  const { socket } = useSocket();
  const [health, setHealth] = useState<StreamHealth | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || !sessionId || !socket) return;
    const onPush = (raw: unknown) => {
      const h = parseHealth(raw);
      if (h && h.sessionId === sessionId) setHealth(h);
    };
    socket.on('stream-health', onPush);
    return () => { socket.off('stream-health', onPush); };
  }, [enabled, sessionId, socket]);

  useEffect(() => {
    if (!enabled || !sessionId) return;
    let alive = true;
    const poll = async () => {
      const r = await api.get<unknown>(`/api/livekit/egress/health?roomName=${encodeURIComponent(sessionId)}`);
      const h = parseHealth((r as unknown as { health?: unknown }).health);
      if (alive && h) setHealth(h);
      else if (r.success === false) logger.debug('[StreamHealth] poll failed', { status: r.status });
    };
    void poll();
    const timer = window.setInterval(() => void poll(), POLL_MS);
    return () => { alive = false; window.clearInterval(timer); };
  }, [enabled, sessionId]);

  /** Retry one destination; the error words when it could not. */
  const retry = useCallback(async (destinationId: string): Promise<string | null> => {
    setRetrying(destinationId);
    try {
      const r = await api.post<unknown>('/api/livekit/egress/retry', { roomName: sessionId, destinationId });
      if (r.success === false) return r.message || 'Could not retry that destination.';
      const h = parseHealth((r as unknown as { health?: unknown }).health);
      if (h) setHealth(h);
      return null;
    } finally {
      setRetrying(null);
    }
  }, [sessionId]);

  return { health, retry, retrying };
}
