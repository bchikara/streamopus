/**
 * useSessionRejoin Hook
 *
 * Handles session rejoin logic like Zoom/Meet:
 * - Detects when user was previously in session
 * - Shows "Rejoin" UI if session is still active
 * - Handles automatic reconnection after network issues
 * - Manages session state persistence
 */

import { useState, useEffect, useCallback } from 'react';
import { useSocket } from '@/contexts/SocketContext';

export interface SessionState {
  status: 'scheduled' | 'waiting' | 'active' | 'ended' | 'cancelled';
  startedAt?: Date;
  endedAt?: Date;
}

export interface RejoinState {
  canRejoin: boolean;
  reason?: string;
  participant?: {
    _id: string;
    name: string;
    role: 'host' | 'producer' | 'guest';
    status: 'waiting_room' | 'connected' | 'disconnected' | 'left';
    isCameraOn: boolean;
    isMicOn: boolean;
  };
}

export interface SessionRejoinStatus {
  isLoading: boolean;
  canRejoin: boolean;
  reason?: string;
  sessionState: SessionState | null;
  participant: RejoinState['participant'] | null;
  checkRejoinStatus: () => Promise<void>;
  rejoin: () => void;
}

export function useSessionRejoin(
  sessionId: string | null,
  userId: string | null
): SessionRejoinStatus {
  const { socket, isConnected } = useSocket();
  const [isLoading, setIsLoading] = useState(true);
  const [canRejoin, setCanRejoin] = useState(false);
  const [reason, setReason] = useState<string | undefined>();
  const [sessionState, setSessionState] = useState<SessionState | null>(null);
  const [participant, setParticipant] = useState<RejoinState['participant'] | null>(null);

  /**
   * Check if user can rejoin the session
   */
  const checkRejoinStatus = useCallback(async () => {
    if (!socket || !sessionId || !userId || !isConnected) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);

    try {
      // Request session state from server
      socket.emit('check-session-state', { sessionId, userId });

      // Wait for response
      const response = await new Promise<{
        sessionId: string;
        state: SessionState;
        canRejoin: boolean;
        reason?: string;
        participant?: RejoinState['participant'];
      }>((resolve) => {
        const handler = (data: any) => {
          if (data.sessionId === sessionId) {
            socket.off('session-state', handler);
            resolve(data);
          }
        };
        socket.on('session-state', handler);

        // Timeout after 5 seconds
        setTimeout(() => {
          socket.off('session-state', handler);
          resolve({
            sessionId,
            state: { status: 'scheduled' },
            canRejoin: false,
            reason: 'Request timeout',
          });
        }, 5000);
      });

      console.log('📊 [Rejoin] Session state:', response);

      setSessionState(response.state);
      setCanRejoin(response.canRejoin);
      setReason(response.reason);
      setParticipant(response.participant || null);
    } catch (error) {
      console.error('❌ [Rejoin] Error checking rejoin status:', error);
      setCanRejoin(false);
      setReason('Error checking session status');
    } finally {
      setIsLoading(false);
    }
  }, [socket, sessionId, userId, isConnected]);

  /**
   * Rejoin the session
   */
  const rejoin = useCallback(() => {
    if (!canRejoin || !sessionId) {
      console.warn('⚠️ [Rejoin] Cannot rejoin session');
      return;
    }

    console.log('🔄 [Rejoin] Rejoining session:', sessionId);

    // Redirect to session page (the page will handle the actual rejoin)
    window.location.href = `/studio/${sessionId}`;
  }, [canRejoin, sessionId]);

  /**
   * Check rejoin status when component mounts or socket connects
   */
  useEffect(() => {
    if (isConnected && sessionId && userId) {
      checkRejoinStatus();
    }
  }, [isConnected, sessionId, userId, checkRejoinStatus]);

  return {
    isLoading,
    canRejoin,
    reason,
    sessionState,
    participant,
    checkRejoinStatus,
    rejoin,
  };
}

/**
 * useConnectionMonitor Hook
 *
 * Monitors connection status and shows reconnection UI
 */
export interface ConnectionMonitorStatus {
  isConnected: boolean;
  isReconnecting: boolean;
  reconnectAttempt: number;
  maxReconnectAttempts: number;
  connectionQuality: 'excellent' | 'good' | 'poor' | 'disconnected';
}

export function useConnectionMonitor(): ConnectionMonitorStatus {
  const { socket, isConnected } = useSocket();
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [maxReconnectAttempts] = useState(10);
  const [connectionQuality, setConnectionQuality] = useState<ConnectionMonitorStatus['connectionQuality']>('good');

  useEffect(() => {
    if (!socket) return;

    // Handle socket reconnection events
    const handleReconnecting = (attempt: number) => {
      console.log(`🔄 [Connection] Reconnecting (attempt ${attempt})...`);
      setIsReconnecting(true);
      setReconnectAttempt(attempt);
      setConnectionQuality('disconnected');
    };

    const handleReconnect = () => {
      console.log('✅ [Connection] Reconnected successfully');
      setIsReconnecting(false);
      setReconnectAttempt(0);
      setConnectionQuality('good');
    };

    const handleDisconnect = () => {
      console.log('🔌 [Connection] Disconnected');
      setConnectionQuality('disconnected');
    };

    const handleConnect = () => {
      console.log('✅ [Connection] Connected');
      setConnectionQuality('good');
    };

    socket.on('reconnect_attempt', handleReconnecting);
    socket.on('reconnect', handleReconnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect', handleConnect);

    return () => {
      socket.off('reconnect_attempt', handleReconnecting);
      socket.off('reconnect', handleReconnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect', handleConnect);
    };
  }, [socket]);

  return {
    isConnected,
    isReconnecting,
    reconnectAttempt,
    maxReconnectAttempts,
    connectionQuality,
  };
}

/**
 * usePageReloadDetection Hook
 *
 * Detects if page was reloaded during an active session
 */
export function usePageReloadDetection(sessionId: string | null) {
  const [wasInSession, setWasInSession] = useState(false);

  useEffect(() => {
    if (!sessionId) return;

    // Check if we have session data in sessionStorage (survives page reload)
    const sessionKey = `opus_session_${sessionId}`;
    const storedData = sessionStorage.getItem(sessionKey);

    if (storedData) {
      try {
        const data = JSON.parse(storedData);
        console.log('🔄 [Reload] Detected page reload with session data:', data);
        setWasInSession(true);
      } catch (error) {
        console.error('❌ [Reload] Error parsing session data:', error);
      }
    }

    // Store current session data
    const sessionData = {
      sessionId,
      timestamp: Date.now(),
    };
    sessionStorage.setItem(sessionKey, JSON.stringify(sessionData));

    // Cleanup on unmount (only if user explicitly left)
    return () => {
      // Don't remove if page is just unloading (reload/close)
      // The data will be used for rejoin detection
    };
  }, [sessionId]);

  return { wasInSession };
}
