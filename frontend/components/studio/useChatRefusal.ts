'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';

/**
 * The server refuses a guest's message while the host has chat off for
 * guests (backend chatHandlers 'chat-refused'), or when someone sends too
 * many too fast (backend services/socketRateLimit.ts 'slow-down', kind
 * 'chat'). The composer already hides when the rule arrives, but a message
 * sent just before it would vanish silently: this keeps its text so it goes
 * back in the box, and says calmly that it was not sent. The slow-down note
 * clears by itself once sending is allowed again.
 */
interface SlowDown { sessionId?: string; kind?: string; message?: string; retryMs?: number }

export function useChatRefusal(socket: Socket | null, sessionId: string, restore: (text: string) => void) {
  const lastSent = useRef('');
  const [refused, setRefused] = useState(false);
  const [slow, setSlow] = useState<string | null>(null);

  useEffect(() => {
    if (!socket) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onRefused = (data: { sessionId?: string } | undefined) => {
      if (data?.sessionId && data.sessionId !== sessionId) return;
      setRefused(true);
      if (lastSent.current) restore(lastSent.current);
    };
    const onSlow = (data: SlowDown | undefined) => {
      if (data?.kind !== 'chat' || (data.sessionId && data.sessionId !== sessionId)) return;
      setSlow(data.message || 'Slow down a little. Wait a few seconds, then send again.');
      if (lastSent.current) restore(lastSent.current);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setSlow(null), Math.min(Math.max(Number(data.retryMs) || 5000, 1000), 60_000));
    };
    socket.on('chat-refused', onRefused);
    socket.on('slow-down', onSlow);
    return () => {
      socket.off('chat-refused', onRefused);
      socket.off('slow-down', onSlow);
      if (timer) clearTimeout(timer);
    };
  }, [socket, sessionId, restore]);

  const noteSent = useCallback((text: string) => { lastSent.current = text; setRefused(false); }, []);
  return { refused, slow, noteSent };
}
