import { useEffect, useRef, useState } from 'react';
import { logger } from '@/lib/logger';

export function useScreenShare(
  sessionId: string,
  contextStartScreenShare: ((stream: MediaStream) => Promise<MediaStream>) | (() => Promise<void>),
  contextStopScreenShare: () => void,
  socket: any,
  recordingState: string,
  addSourceToRecording: ((...args: any[]) => any) | null | undefined,
  user: any,
  showToast: (message: string, type: string, duration?: number) => void,
) {
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [showShareMenu, setShowShareMenu] = useState(false);

  const startScreenShare = async () => {
    try {

      // Request screen share with audio
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });


      setLocalScreenStream(stream);

      // Listen for when user clicks browser's stop sharing button
      stream.getVideoTracks()[0].addEventListener('ended', () => {
        stopScreenShare();
      });

      // Start streaming via context (may or may not accept a stream argument)
      const result = await (contextStartScreenShare as any)(stream);
      const screenStreamFromContext: MediaStream = (result instanceof MediaStream) ? result : stream;

      // If currently recording, add screen share to active recording
      if (recordingState === 'recording') {
        try {
          await addSourceToRecording?.('screen', screenStreamFromContext);
          showToast('info', 'Screen share added to recording', 3000);
        } catch (error) {
          logger.error('❌ [ScreenShare] Failed to add to recording:', error);
          showToast('warning', 'Screen visible but not recording', 3000);
        }
      }

      // Notify backend and other participants
      if (socket) {
        socket.emit('screen-share-started', {
          sessionId,
          userId: user?.id || user?._id,
          userName: user?.name || 'Host',
        });
      }

      showToast('success', 'Screen sharing started', 3000);
    } catch (error: any) {
      logger.error('❌ [ScreenShare] Failed to start screen share:', error);

      if (error.name === 'NotAllowedError') {
        showToast('error', 'Screen share permission denied', 3000);
      } else if (error.name === 'NotFoundError') {
        showToast('error', 'No screen to share', 3000);
      } else {
        showToast('error', 'Failed to start screen sharing', 3000);
      }
    }
  };

  const stopScreenShare = () => {

    // Stop all tracks
    if (localScreenStream) {
      localScreenStream.getTracks().forEach(track => {
        track.stop();
      });
      setLocalScreenStream(null);
    }

    // Stop streaming via context
    contextStopScreenShare();

    // Notify backend and other participants
    if (socket) {
      socket.emit('screen-share-stopped', {
        sessionId,
        userId: user?.id || user?._id,
      });
    }

    showToast('info', 'Screen sharing stopped', 3000);
  };

  // Close share menu when clicking outside
  useEffect(() => {
    if (!showShareMenu) return;

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      // Check if click is outside the share menu
      if (!target.closest('.share-menu-container')) {
        setShowShareMenu(false);
      }
    };

    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, [showShareMenu]);

  // Listen for screen share events from other participants
  useEffect(() => {
    if (!socket) return;

    const handleScreenShareStarted = (data: {
      socketId: string;
      userId: string;
      userName: string;
    }) => {

      // Don't show notification for own screen share
      if (data.socketId !== socket.id) {
        showToast('info', `${data.userName} started screen sharing`, 3000);
      }

      
    };

    const handleScreenShareStopped = (data: {
      socketId: string;
      userId: string;
    }) => {

      // Don't show notification for own screen share
      if (data.socketId !== socket.id) {
        showToast('info', 'Screen sharing stopped', 3000);
      }

      
    };

    socket.on('participant-screen-share-started', handleScreenShareStarted);
    socket.on('participant-screen-share-stopped', handleScreenShareStopped);

    return () => {
      socket.off('participant-screen-share-started', handleScreenShareStarted);
      socket.off('participant-screen-share-stopped', handleScreenShareStopped);
    };
  }, [socket, showToast]);

  return {
    localScreenStream,
    showShareMenu,
    setShowShareMenu,
    startScreenShare,
    stopScreenShare,
  };
}
