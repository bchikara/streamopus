import { useEffect } from 'react';
import type { Socket } from 'socket.io-client';
import { uploadProgressStore } from '@/lib/recording/uploadProgressStore';
import { toReport } from '@/lib/recording/uploadProgress';

const HEARTBEAT_MS = 5000;

/**
 * Sends this person's own upload state to the host and producers (relayed
 * only to them, socket `upload:status`): on every change people would see,
 * and every few seconds so someone who opens the People panel later, or a
 * producer who joins after the take, still gets it. Silent until a take.
 */
export function useUploadStatusReport(socket: Socket | null, sessionId: string, enabled: boolean): void {
  useEffect(() => {
    if (!socket || !enabled) return;
    const send = () => {
      const now = uploadProgressStore.get();
      if (now.phase === 'none') return;
      socket.emit('upload:status', { sessionId, report: toReport(now) });
    };
    send();
    const unsubscribe = uploadProgressStore.subscribe(send);
    const id = window.setInterval(send, HEARTBEAT_MS);
    socket.on('connect', send);
    return () => { unsubscribe(); window.clearInterval(id); socket.off('connect', send); };
  }, [socket, sessionId, enabled]);
}
