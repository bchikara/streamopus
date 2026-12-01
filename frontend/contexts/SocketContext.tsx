'use client';

import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import { COOKIE_SESSION_EVENT, cookieSessionUser, refreshSession } from '@/lib/auth/session';

import React, { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { io, Socket } from 'socket.io-client';
import type {
  AudioExtractionCompleteEvent,
  AudioExtractionErrorEvent,
  AudioExtractionProgressEvent,
  TranscriptCompleteEvent,
  ProjectRenamedEvent,
  TranscriptErrorEvent,
  TranscriptProgressEvent,
  TranslationCompleteEvent,
  TranslationErrorEvent,
  TranslationProgressEvent,
  QueuePositionUpdateEvent,
  TranscriptionCancelledEvent,
  TranslationCancelledEvent,
} from '@/types/socket';

// Re-export so consumers can import event types from either location
export type {
  AudioExtractionCompleteEvent,
  AudioExtractionErrorEvent,
  AudioExtractionProgressEvent,
  TranscriptCompleteEvent,
  ProjectRenamedEvent,
  TranscriptErrorEvent,
  TranscriptProgressEvent,
  TranslationCompleteEvent,
  TranslationErrorEvent,
  TranslationProgressEvent,
  QueuePositionUpdateEvent,
  TranscriptionCancelledEvent,
  TranslationCancelledEvent,
} from '@/types/socket';

// The JWT the socket handshake authenticates with. Prefer localStorage (the
// authoritative bearer); fall back to the readable cookie. Passing this in the
// handshake auth avoids depending on cookie-header ordering server-side, which
// is ambiguous when a client-set and a server-set cookie share a name.
function currentToken(): string | null {
  if (typeof window === 'undefined') return null;
  const token = localStorage.getItem('token');
  if (token) return token;
  const c = document.cookie.split(';').find((x) => x.trim().startsWith('accessToken='));
  return c ? c.split('=')[1]?.trim() || null : null;
}

// Decode the userId from the JWT, matching where the socket auth/token comes
// from. Best-effort, no verification (the server re-validates the token on the
// handshake + room join).
function currentUserId(): string | null {
  const token = currentToken();
  // Signed in with the HTTP-only cookie alone: the handshake sends that cookie, the profile said who.
  if (!token) return cookieSessionUser();
  try {
    const payload = JSON.parse(atob(token.split('.')[1]));
    return payload.userId || payload.id || payload.sub || null;
  } catch {
    return null;
  }
}

/**
 * End-to-end tests drop only the socket (e2e/studio-p0-bugs.spec.ts) through
 * window.__cueSocket: in development, or when the test set localStorage
 * `cue:e2e-hooks` = '1' before the page loaded.
 */
function exposeForTests(s: Socket): void {
  let wanted = process.env.NODE_ENV !== 'production';
  try { wanted = wanted || localStorage.getItem('cue:e2e-hooks') === '1'; } catch { /* storage blocked: no hook */ }
  if (wanted) (window as unknown as { __cueSocket?: Socket }).__cueSocket = s;
}

interface SocketContextValue {
  socket: Socket | null;
  isConnected: boolean;
  onAudioExtractionComplete: (callback: (data: AudioExtractionCompleteEvent) => void) => () => void;
  onAudioExtractionError: (callback: (data: AudioExtractionErrorEvent) => void) => () => void;
  onAudioExtractionProgress: (callback: (data: AudioExtractionProgressEvent) => void) => () => void;
  onTranscriptComplete: (callback: (data: TranscriptCompleteEvent) => void) => () => void;
  onProjectRenamed: (callback: (data: ProjectRenamedEvent) => void) => () => void;
  onTranscriptError: (callback: (data: TranscriptErrorEvent) => void) => () => void;
  onTranscriptProgress: (callback: (data: TranscriptProgressEvent) => void) => () => void;
  onTranslationComplete: (callback: (data: TranslationCompleteEvent) => void) => () => void;
  onTranslationError: (callback: (data: TranslationErrorEvent) => void) => () => void;
  onTranslationProgress: (callback: (data: TranslationProgressEvent) => void) => () => void;
  onQueuePositionUpdate: (callback: (data: QueuePositionUpdateEvent) => void) => () => void;
  onTranscriptionCancelled: (callback: (data: TranscriptionCancelledEvent) => void) => () => void;
  onTranslationCancelled: (callback: (data: TranslationCancelledEvent) => void) => () => void;
}

const SocketContext = createContext<SocketContextValue>({
  socket: null,
  isConnected: false,
  onAudioExtractionComplete: () => () => {},
  onAudioExtractionError: () => () => {},
  onAudioExtractionProgress: () => () => {},
  onTranscriptComplete: () => () => {},
  onProjectRenamed: () => () => {},
  onTranscriptError: () => () => {},
  onTranscriptProgress: () => () => {},
  onTranslationComplete: () => () => {},
  onTranslationError: () => () => {},
  onTranslationProgress: () => () => {},
  onQueuePositionUpdate: () => () => {},
  onTranscriptionCancelled: () => () => {},
  onTranslationCancelled: () => () => {},
});

export const useSocket = () => {
  const context = useContext(SocketContext);
  if (!context) {
    throw new Error('useSocket must be used within a SocketProvider');
  }
  return context;
};

interface SocketProviderProps {
  children: ReactNode;
}

export const SocketProvider: React.FC<SocketProviderProps> = ({ children }) => {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [isConnected, setIsConnected] = useState(false);

  useEffect(() => {
    // Initialize socket connection. Start on polling (the handshake that works
    // reliably behind dev's self-signed HTTPS) and let Socket.io upgrade to
    // websocket when it can — listing websocket first caused the wss upgrade to
    // time out and the whole connection to fail instead of falling back.
    // autoConnect: false so we never fire a doomed handshake before a token
    // exists. Connecting without a token fails auth server-side, logs an error,
    // and drops the socket into backoff — and if auth lands during that window
    // (or before this provider mounts) the retry can miss it. Instead we connect
    // explicitly once a token is present (now, or on auth-token-changed).
    const socketInstance = io(API_BASE_URL, {
      withCredentials: true,
      autoConnect: false,
      auth: currentToken() ? { token: currentToken() ?? undefined } : {},
      transports: ['polling', 'websocket'],
      upgrade: true,
    });

    // A kept token goes in the handshake; a cookie-only sign-in connects with no token and the
    // server reads its HTTP-only cookie (no readable copy exists, so there is no duplicate name).
    const connectWithToken = () => {
      const token = currentToken();
      if ((!token && !cookieSessionUser()) || socketInstance.connected) return;
      socketInstance.auth = token ? { token } : {};
      socketInstance.connect();
    };

    socketInstance.on('connect', () => {
      setIsConnected(true);
      // Join the per-user room so user-targeted events (audio-extraction-complete,
      // transcript-complete, progress) actually reach this client. Without this,
      // the socket connects but never receives io.to(`user:<id>`) emits — the UI
      // only updated on manual refresh. userId comes from the JWT payload.
      const uid = currentUserId();
      if (uid) socketInstance.emit('join-user-room', uid);
    });

    socketInstance.on('disconnect', () => {
      setIsConnected(false);
    });

    // The handshake is refused once the access token ran out (a cookie-only sign-in has no timer
    // reading a kept token): renew once, then connect again; at most once a minute.
    let renewedAt = 0;
    socketInstance.on('connect_error', (error) => {
      logger.error('Socket connection error:', error);
      setIsConnected(false);
      if (!/expired/i.test(error.message) || Date.now() - renewedAt < 60_000) return;
      renewedAt = Date.now();
      void refreshSession().then((ok) => { if (ok) connectWithToken(); });
    });

    setSocket(socketInstance);
    exposeForTests(socketInstance);

    // Connect now if a token already exists (page refresh while signed in);
    // otherwise wait for sign-in to dispatch auth-token-changed.
    connectWithToken();
    // A renewed token for the same person only matters for the next
    // reconnect; dropping a live socket every 15 minutes would cut the studio.
    let connectedAs = currentUserId();
    const onAuthChange = () => {
      const uid = currentUserId();
      const token = currentToken();
      socketInstance.auth = token ? { token } : {};
      if (socketInstance.connected && uid && uid === connectedAs) return;
      connectedAs = uid;
      if (socketInstance.connected) {
        socketInstance.disconnect();
      }
      connectWithToken();
    };
    window.addEventListener('auth-token-changed', onAuthChange);
    window.addEventListener(COOKIE_SESSION_EVENT, onAuthChange);

    // Cleanup on unmount
    return () => {
      window.removeEventListener('auth-token-changed', onAuthChange);
      window.removeEventListener(COOKIE_SESSION_EVENT, onAuthChange);
      socketInstance.disconnect();
    };
  }, []);

  const onAudioExtractionComplete = (callback: (data: AudioExtractionCompleteEvent) => void) => {
    if (socket) {
      socket.on('audio-extraction-complete', callback);
      // Return cleanup function
      return () => {
        socket.off('audio-extraction-complete', callback);
      };
    }
    return () => {};
  };

  const onAudioExtractionError = (callback: (data: AudioExtractionErrorEvent) => void) => {
    if (socket) {
      socket.on('audio-extraction-error', callback);
      // Return cleanup function
      return () => {
        socket.off('audio-extraction-error', callback);
      };
    }
    return () => {};
  };

  const onTranscriptComplete = (callback: (data: TranscriptCompleteEvent) => void) => {
    if (socket) {
      socket.on('transcript-complete', callback);
      // Return cleanup function
      return () => {
        socket.off('transcript-complete', callback);
      };
    }
    return () => {};
  };

  const onProjectRenamed = (callback: (data: ProjectRenamedEvent) => void) => {
    if (socket) {
      socket.on('project-renamed', callback);
      return () => {
        socket.off('project-renamed', callback);
      };
    }
    return () => {};
  };

  const onTranscriptError = (callback: (data: TranscriptErrorEvent) => void) => {
    if (socket) {
      socket.on('transcript-error', callback);
      // Return cleanup function
      return () => {
        socket.off('transcript-error', callback);
      };
    }
    return () => {};
  };

  const onAudioExtractionProgress = (callback: (data: AudioExtractionProgressEvent) => void) => {
    if (socket) {
      socket.on('audio-extraction-progress', callback);
      // Return cleanup function
      return () => {
        socket.off('audio-extraction-progress', callback);
      };
    }
    return () => {};
  };

  const onTranscriptProgress = (callback: (data: TranscriptProgressEvent) => void) => {
    if (socket) {

      // Wrapper to log the data before passing to callback
      const wrappedCallback = (data: TranscriptProgressEvent) => {
        callback(data);
      };

      socket.on('transcript-progress', wrappedCallback);
      // Return cleanup function
      return () => {
        socket.off('transcript-progress', wrappedCallback);
      };
    } else {
    }
    return () => {};
  };

  const onTranslationComplete = (callback: (data: TranslationCompleteEvent) => void) => {
    if (socket) {
      socket.on('translation-complete', callback);
      // Return cleanup function
      return () => {
        socket.off('translation-complete', callback);
      };
    }
    return () => {};
  };

  const onTranslationError = (callback: (data: TranslationErrorEvent) => void) => {
    if (socket) {
      socket.on('translation-error', callback);
      // Return cleanup function
      return () => {
        socket.off('translation-error', callback);
      };
    }
    return () => {};
  };

  const onTranslationProgress = (callback: (data: TranslationProgressEvent) => void) => {
    if (socket) {
      socket.on('translation-progress', callback);
      // Return cleanup function
      return () => {
        socket.off('translation-progress', callback);
      };
    }
    return () => {};
  };

  const onQueuePositionUpdate = (callback: (data: QueuePositionUpdateEvent) => void) => {
    if (socket) {
      socket.on('queue-position-update', callback);
      // Return cleanup function
      return () => {
        socket.off('queue-position-update', callback);
      };
    } else {
    }
    return () => {};
  };

  const onTranscriptionCancelled = (callback: (data: TranscriptionCancelledEvent) => void) => {
    if (socket) {
      socket.on('transcription-cancelled', callback);
      // Return cleanup function
      return () => {
        socket.off('transcription-cancelled', callback);
      };
    } else {
    }
    return () => {};
  };

  const onTranslationCancelled = (callback: (data: TranslationCancelledEvent) => void) => {
    if (socket) {
      socket.on('translation-cancelled', callback);
      // Return cleanup function
      return () => {
        socket.off('translation-cancelled', callback);
      };
    } else {
    }
    return () => {};
  };

  const value: SocketContextValue = {
    socket,
    isConnected,
    onAudioExtractionComplete,
    onAudioExtractionError,
    onAudioExtractionProgress,
    onTranscriptComplete,
    onProjectRenamed,
    onTranscriptError,
    onTranscriptProgress,
    onTranslationComplete,
    onTranslationError,
    onTranslationProgress,
    onQueuePositionUpdate,
    onTranscriptionCancelled,
    onTranslationCancelled,
  };

  return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
};
