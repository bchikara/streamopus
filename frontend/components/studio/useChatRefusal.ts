'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';

/**
 * The server refuses a guest's message while the host has chat off for
 * guests (backend chatHandlers 'chat-refused'). The composer already hides
 * when the rule arrives, but a message sent just before it would vanish
 * silently: this keeps its text so it goes back in the box, and says calmly
 * that it was not sent.
 */
export function useChatRefusal(socket: Socket | null, sessionId: string, restore: (text: string) => void) {
  const lastSent = useRef('');
  const [refused, setRefused] = useState(false);

  useEffect(() => {
    if (!socket) return;
    const onRefused = (data: { sessionId?: string } | undefined) => {
      if (data?.sessionId && data.sessionId !== sessionId) return;
      setRefused(true);
      if (lastSent.current) restore(lastSent.current);
    };
    socket.on('chat-refused', onRefused);
    return () => { socket.off('chat-refused', onRefused); };
  }, [socket, sessionId, restore]);

  const noteSent = useCallback((text: string) => { lastSent.current = text; setRefused(false); }, []);
  return { refused, noteSent };
}
