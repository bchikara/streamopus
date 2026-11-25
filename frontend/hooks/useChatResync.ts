'use client';

import { useEffect, useRef, type MutableRefObject } from 'react';
import type { Socket } from 'socket.io-client';
import { STUDIO_RESYNCED_EVENT } from '@/hooks/useLiveStatus';

/**
 * After the studio's socket came back (hooks/useStudioSocketRejoin.ts), asks
 * for the latest chat page again. The returned flag tells the loaded-messages
 * handler to merge that page into what is shown instead of treating it as
 * pagination.
 */
export function useChatResync(socket: Socket | null, sessionId: string, limit: number): MutableRefObject<boolean> {
  const resyncing = useRef(false);
  useEffect(() => {
    if (!socket) return;
    const onResynced = () => {
      resyncing.current = true;
      socket.emit('chat-load-messages', { sessionId, limit });
    };
    window.addEventListener(STUDIO_RESYNCED_EVENT, onResynced);
    return () => window.removeEventListener(STUDIO_RESYNCED_EVENT, onResynced);
  }, [socket, sessionId, limit]);
  return resyncing;
}
