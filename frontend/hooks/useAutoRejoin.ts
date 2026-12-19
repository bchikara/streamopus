'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';

import { logger } from '@/lib/logger';
import type { LiveKitManager } from '@/lib/streaming/LiveKitManager';
import type { ConnectionState } from '@/contexts/studioTypes';

/**
 * Gets you back into the video room when LiveKit gives up reconnecting (its
 * own retries ran out, or the server dropped you), without a page reload: a
 * fresh token and a new connection, while the local recording keeps running
 * and picks up the republished tracks in a new segment.
 *
 * Its attempt count feeds the studio's one connection ladder
 * (components/studio/ReconnectingOverlay.tsx): quiet at first, then a pill,
 * and the "We lost the connection" dialog only once every attempt failed.
 * Before this, a dropped video room left people in a dead call with the
 * ladder stuck at attempt 0, so nothing told them.
 */

const DELAYS_MS = [1000, 2000, 4000, 8000, 15000, 30000, 30000, 30000, 30000, 30000];

interface Options {
  livekitState: ConnectionState;
  /** Null once the person left on purpose (no rejoin then). */
  sessionIdRef: RefObject<string | null>;
  managerRef: RefObject<LiveKitManager | null>;
  rejoin: () => Promise<void>;
}

export function useAutoRejoin({ livekitState, sessionIdRef, managerRef, rejoin }: Options): { attempt: number; maxAttempts: number } {
  const [attempt, setAttempt] = useState(0);
  // Bumped after each try so a try that changed nothing (socket also down) still schedules the next.
  const [tick, setTick] = useState(0);
  const next = useRef(0);
  const rejoinRef = useRef(rejoin);
  rejoinRef.current = rejoin;

  useEffect(() => {
    if (livekitState === 'connected') { next.current = 0; setAttempt(0); return; }
    if (livekitState !== 'disconnected' || !sessionIdRef.current) return;
    const i = next.current;
    if (i >= DELAYS_MS.length) return;
    const timer = setTimeout(async () => {
      if (!sessionIdRef.current) return;
      next.current = i + 1;
      setAttempt(i + 1);
      const old = managerRef.current;
      managerRef.current = null;
      await old?.leave().catch(() => undefined);
      try {
        await rejoinRef.current();
      } catch (err) {
        logger.warn('[AutoRejoin] attempt failed', { attempt: i + 1, error: String(err) });
      }
      setTick((t) => t + 1);
    }, DELAYS_MS[i]);
    return () => clearTimeout(timer);
  }, [livekitState, tick, sessionIdRef, managerRef]);

  return { attempt, maxAttempts: DELAYS_MS.length };
}
