'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Room } from 'livekit-client';
import { logger } from '@/lib/logger';
import { MAX_SCREENS_PER_PERSON, publishExtraScreen, unpublishExtraScreen } from '@/lib/streaming/extraScreens';

/**
 * This person's second and third screens shared at once (live-multi-screenshare,
 * lib/streaming/extraScreens.ts). The ordinary share stays in the studio
 * context as before; this adds "Share another screen" next to it. Each extra
 * share is recorded as its own stream (`screen2`, `screen3`) by the take
 * recorder, like `screen`. A share the browser's own "Stop sharing" ends is
 * dropped by itself; stopping the ordinary share stops the extras too.
 */
export interface ExtraScreens {
  /** Extra shares in order: index 0 is share 2. */
  streams: MediaStream[];
  canAdd: boolean;
  add: () => Promise<void>;
  stopAll: () => void;
}

export function useExtraScreens(getRoom: () => Room | null, sharing: boolean): ExtraScreens {
  const [byNumber, setByNumber] = useState<Map<number, MediaStream>>(new Map());
  const live = useRef(byNumber);
  live.current = byNumber;

  const drop = useCallback((n: number) => {
    setByNumber((cur) => { if (!cur.has(n)) return cur; const next = new Map(cur); next.delete(n); return next; });
  }, []);

  const add = useCallback(async () => {
    const room = getRoom();
    if (!room) return;
    const n = [2, 3].slice(0, MAX_SCREENS_PER_PERSON - 1).find((k) => !live.current.has(k));
    if (!n) return;
    const stream = await publishExtraScreen(room, n, () => {
      drop(n);
      void unpublishExtraScreen(room, n).catch((err: Error) => logger.warn('extra screen unpublish failed', { error: err.message }));
    });
    setByNumber((cur) => new Map(cur).set(n, stream));
  }, [getRoom, drop]);

  const stopAll = useCallback(() => {
    const room = getRoom();
    for (const [n, stream] of live.current) {
      stream.getTracks().forEach((t) => t.stop());
      if (room) void unpublishExtraScreen(room, n).catch((err: Error) => logger.warn('extra screen unpublish failed', { error: err.message }));
    }
    setByNumber(new Map());
  }, [getRoom]);

  // The ordinary share ended (Stop share, or the browser's own button): the extras go with it.
  useEffect(() => { if (!sharing && live.current.size) stopAll(); }, [sharing, stopAll]);

  // One array per change, so the studio state memo only moves when a share starts or stops.
  const streams = useMemo(() => [2, 3].map((k) => byNumber.get(k)).filter((s): s is MediaStream => Boolean(s)), [byNumber]);
  return { streams, canAdd: sharing && byNumber.size < MAX_SCREENS_PER_PERSON - 1, add, stopAll };
}
