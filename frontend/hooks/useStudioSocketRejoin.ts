'use client';

import { useEffect, type MutableRefObject } from 'react';
import type { Socket } from 'socket.io-client';
import { logger } from '@/lib/logger';
import { socketRejoinDecision } from '@/lib/studio/socketRejoin';
import { userIdOfToken } from '@/lib/studio/identityGuard';
import { cookieSessionUser } from '@/lib/auth/session';
import { STUDIO_RESYNCED_EVENT } from '@/hooks/useLiveStatus';
import type { ConnectionQuality, ConnectionState } from '@/contexts/studioTypes';

interface Options {
  socket: Socket | null;
  sessionIdRef: MutableRefObject<string | null>;
  userInfoRef: MutableRefObject<{ userId: string; userName: string } | null>;
  /** The camera and mic as they are now, sent with the rejoin. */
  mediaRef: MutableRefObject<{ isCameraOn: boolean; isMicOn: boolean }>;
  stoppedRef: MutableRefObject<boolean>;
  stop: () => void;
  setSocketState: (s: ConnectionState) => void;
  setReconnectAttempt: (n: number) => void;
  setConnectionQuality: (q: ConnectionQuality) => void;
}

function currentAccount(): string | null {
  try { return userIdOfToken(localStorage.getItem('token')) ?? cookieSessionUser(); } catch { return cookieSessionUser(); }
}

/**
 * After any socket drop, join the studio room again and fetch what was missed:
 * join-studio answers with the stage state, the people in the room and a
 * running take (recording-state-sync); query-recording-state resumes the local
 * recorder; the chat backlog and live state reload on STUDIO_RESYNCED_EVENT.
 * Socket.io v4 reports reconnect attempts on the Manager (`socket.io`), and a
 * reconnected socket emits `connect`, never `reconnect`.
 */
export function useStudioSocketRejoin(o: Options): void {
  const { socket } = o;
  useEffect(() => {
    if (!socket) return;
    let wasDisconnected = false;

    const onAttempt = (attempt: number) => {
      o.setReconnectAttempt(attempt);
      o.setSocketState('reconnecting');
      o.setConnectionQuality('disconnected');
    };
    const onDisconnect = () => {
      wasDisconnected = true;
      o.setSocketState('disconnected');
      o.setConnectionQuality('disconnected');
    };
    const onConnect = () => {
      o.setReconnectAttempt(0);
      o.setSocketState('connected');
      o.setConnectionQuality('good');
      const sessionId = o.sessionIdRef.current;
      const decision = socketRejoinDecision({
        wasDisconnected, sessionId, stopped: o.stoppedRef.current,
        joinedUserId: o.userInfoRef.current?.userId ?? null, currentUserId: currentAccount(),
      });
      wasDisconnected = false;
      if (decision === 'stop-identity-changed') { o.stop(); return; }
      if (decision !== 'rejoin' || !sessionId) return;
      logger.info('[ResilientStudio] Socket back: rejoining the studio', { sessionId });
      const media = o.mediaRef.current;
      socket.emit('join-studio', { studioId: sessionId, userName: o.userInfoRef.current?.userName ?? '', isCameraOn: media.isCameraOn, isMicOn: media.isMicOn });
      socket.emit('query-recording-state', { sessionId });
      window.dispatchEvent(new Event(STUDIO_RESYNCED_EVENT));
    };

    socket.io.on('reconnect_attempt', onAttempt);
    socket.on('disconnect', onDisconnect);
    socket.on('connect', onConnect);
    return () => {
      socket.io.off('reconnect_attempt', onAttempt);
      socket.off('disconnect', onDisconnect);
      socket.off('connect', onConnect);
    };
    // The refs and setters are stable; only a new socket re-wires the listeners.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket]);
}
