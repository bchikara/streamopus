'use client';

import { useEffect } from 'react';
import type { Socket } from 'socket.io-client';
import type { ToastType } from '@/contexts/ToastContext';

/**
 * Too many reactions in a few seconds (backend services/socketRateLimit.ts,
 * 'slow-down' kind 'reaction'): one calm note, at most once per window, and
 * only to the person sending them.
 */
export function useReactionSlowDown(socket: Socket | null, showToast: (type: ToastType, message: string) => void): void {
  useEffect(() => {
    if (!socket) return;
    let quietUntil = 0;
    const onSlow = (data: { kind?: string; message?: string; retryMs?: number } | undefined) => {
      if (data?.kind !== 'reaction' || Date.now() < quietUntil) return;
      quietUntil = Date.now() + Math.min(Math.max(Number(data.retryMs) || 5000, 1000), 60_000);
      showToast('info', data.message || 'Slow down a little with the reactions.');
    };
    socket.on('slow-down', onSlow);
    return () => { socket.off('slow-down', onSlow); };
  }, [socket, showToast]);
}
