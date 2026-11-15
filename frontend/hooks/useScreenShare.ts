'use client';

import { useEffect, useState } from 'react';
import type { Socket } from 'socket.io-client';

import type { ScreenShareStatePayload } from '@/types/studio-events';

interface UseScreenShareOptions {
  socket: Socket | null;
  contextStartScreenShare: () => Promise<void>;
  contextStopScreenShare: () => void;
  showToast: (type: 'success' | 'error' | 'info' | 'warning', message: string, duration?: number) => void;
}

/**
 * Thin wrapper around ResilientStudioContext's screen-share controls. The
 * context already publishes the screen track to LiveKit, broadcasts to other
 * participants, and detects the browser-level stop button. This hook only
 * adds: (1) a share-menu UI state, (2) toasts on local errors and remote events.
 */
export function useScreenShare({
  socket,
  contextStartScreenShare,
  contextStopScreenShare,
  showToast,
}: UseScreenShareOptions) {
  const [showShareMenu, setShowShareMenu] = useState(false);

  const startScreenShare = async (): Promise<void> => {
    try {
      await contextStartScreenShare();
      showToast('success', 'Screen sharing started', 3000);
    } catch (err) {
      const error = err as DOMException;
      // Closing the picker is a choice, not an error (Chrome reports both as NotAllowedError
      // unless the browser itself blocks screen capture, which says "system").
      if (error?.name === 'NotAllowedError' || error?.name === 'AbortError') {
        if (/system/i.test(error.message)) showToast('error', 'Your computer is blocking screen sharing for this browser. Allow it in system settings.', 5000);
      } else if (error?.name === 'NotFoundError') {
        showToast('error', 'No screen available to share', 3000);
      } else {
        showToast('error', 'Failed to start screen sharing', 3000);
      }
    }
  };

  const stopScreenShare = (): void => {
    contextStopScreenShare();
    showToast('info', 'Screen sharing stopped', 3000);
  };

  useEffect(() => {
    if (!showShareMenu) return;
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('.share-menu-container')) setShowShareMenu(false);
    };
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, [showShareMenu]);

  useEffect(() => {
    if (!socket) return;

    const onStarted = (data: ScreenShareStatePayload) => {
      if (data.socketId === socket.id) return;
      showToast('info', `${data.userName || 'Someone'} started screen sharing`, 3000);
    };
    const onStopped = (data: ScreenShareStatePayload) => {
      if (data.socketId === socket.id) return;
      showToast('info', 'Screen sharing stopped', 3000);
    };

    socket.on('participant-screen-share-started', onStarted);
    socket.on('participant-screen-share-stopped', onStopped);
    return () => {
      socket.off('participant-screen-share-started', onStarted);
      socket.off('participant-screen-share-stopped', onStopped);
    };
  }, [socket, showToast]);

  return {
    showShareMenu,
    setShowShareMenu,
    startScreenShare,
    stopScreenShare,
  };
}
