'use client';

import React, { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { io, Socket } from 'socket.io-client';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

interface AudioExtractionCompleteEvent {
  recordingId: string;
  trackId: string;
  track: {
    id: string;
    name: string;
    type: string;
    url: string;
    duration: number;
    status: string;
  };
}

interface AudioExtractionErrorEvent {
  recordingId: string;
  trackId: string;
  error: string;
}

interface TranscriptCompleteEvent {
  recordingId: string;
  transcript: {
    language: string;
    words: Array<{
      start: number;
      end: number;
      text: string;
      confidence?: number;
    }>;
    fullText: string;
    duration: number;
    generatedAt: string;
  };
}

interface TranscriptErrorEvent {
  recordingId: string;
  error: string;
}

interface AudioExtractionProgressEvent {
  recordingId: string;
  trackId: string;
  progress: number;
  status: string;
}

interface TranscriptProgressEvent {
  recordingId: string;
  progress: number;
  status: string;
}

interface TranslationCompleteEvent {
  recordingId: string;
  trackId: string;
  track: {
    id: string;
    name: string;
    type: string;
    url: string;
    duration: number;
    status: string;
    hidden: boolean;
  };
}

interface TranslationErrorEvent {
  recordingId: string;
  trackId: string;
  error: string;
}

interface TranslationProgressEvent {
  recordingId: string;
  trackId: string;
  progress: number;
  status: string;
}

interface QueuePositionUpdateEvent {
  recordingId: string;
  trackId?: string;
  position: number;
  queueType: 'transcription' | 'translation';
  status: string;
}

interface TranscriptionCancelledEvent {
  recordingId: string;
  message: string;
  wasProcessing: boolean;
}

interface TranslationCancelledEvent {
  recordingId: string;
  trackId?: string;
  message: string;
  wasProcessing: boolean;
}

interface SocketContextValue {
  socket: Socket | null;
  isConnected: boolean;
  onAudioExtractionComplete: (callback: (data: AudioExtractionCompleteEvent) => void) => () => void;
  onAudioExtractionError: (callback: (data: AudioExtractionErrorEvent) => void) => () => void;
  onAudioExtractionProgress: (callback: (data: AudioExtractionProgressEvent) => void) => () => void;
  onTranscriptComplete: (callback: (data: TranscriptCompleteEvent) => void) => () => void;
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
    // Initialize socket connection
    const socketInstance = io(API_BASE_URL, {
      withCredentials: true,
      transports: ['websocket', 'polling'],
    });

    socketInstance.on('connect', () => {
      console.log('🔌 Socket connected:', socketInstance.id);
      setIsConnected(true);
    });

    socketInstance.on('disconnect', () => {
      console.log('🔌 Socket disconnected');
      setIsConnected(false);
    });

    socketInstance.on('connect_error', (error) => {
      console.error('❌ Socket connection error:', error);
      setIsConnected(false);
    });

    setSocket(socketInstance);

    // Cleanup on unmount
    return () => {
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
      console.log('📡 Setting up transcript-progress listener');

      // Wrapper to log the data before passing to callback
      const wrappedCallback = (data: TranscriptProgressEvent) => {
        console.log('📊 [SOCKET CONTEXT] Received transcript-progress event:', {
          recordingId: data.recordingId,
          progress: data.progress,
          status: data.status
        });
        callback(data);
      };

      socket.on('transcript-progress', wrappedCallback);
      // Return cleanup function
      return () => {
        socket.off('transcript-progress', wrappedCallback);
      };
    } else {
      console.warn('⚠️ Socket not available for transcript-progress listener');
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
      console.log('📡 Setting up queue-position-update listener');
      socket.on('queue-position-update', callback);
      // Return cleanup function
      return () => {
        socket.off('queue-position-update', callback);
      };
    } else {
      console.warn('⚠️ Socket not available for queue-position-update listener');
    }
    return () => {};
  };

  const onTranscriptionCancelled = (callback: (data: TranscriptionCancelledEvent) => void) => {
    if (socket) {
      console.log('📡 Setting up transcription-cancelled listener');
      socket.on('transcription-cancelled', callback);
      // Return cleanup function
      return () => {
        socket.off('transcription-cancelled', callback);
      };
    } else {
      console.warn('⚠️ Socket not available for transcription-cancelled listener');
    }
    return () => {};
  };

  const onTranslationCancelled = (callback: (data: TranslationCancelledEvent) => void) => {
    if (socket) {
      console.log('📡 Setting up translation-cancelled listener');
      socket.on('translation-cancelled', callback);
      // Return cleanup function
      return () => {
        socket.off('translation-cancelled', callback);
      };
    } else {
      console.warn('⚠️ Socket not available for translation-cancelled listener');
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
