'use client';

import { logger } from '@/lib/logger';
import { useEffect, useRef } from 'react';
import { useResilientStudio } from '@/contexts/ResilientStudioContext';
import { isPlayInterrupted } from '@/lib/media/isPlayInterrupted';

interface ParticipantAudioControlProps {
  sourceId: string;
  userId?: string;
  stream: MediaStream | null;
  isMicOn?: boolean;
}

export default function ParticipantAudioControl({ sourceId, userId, stream, isMicOn = true }: ParticipantAudioControlProps) {
  const { globalAudioSettings } = useResilientStudio();
  const audioRef = useRef<HTMLAudioElement>(null);

  const identifier = sourceId || (userId ? `${userId}-camera` : '');
  const settings = globalAudioSettings.get(identifier) || { volume: 100, muted: false };

  useEffect(() => {
    const audioElement = audioRef.current;
    if (!audioElement || !stream) return;

    try {
      audioElement.srcObject = stream;
      audioElement.muted = false;

      const playPromise = audioElement.play();
      if (playPromise !== undefined) {
        playPromise.catch((err) => {
          if (!isPlayInterrupted(err)) logger.error(`[ParticipantAudioControl] Play failed for ${identifier}:`, err);
        });
      }
    } catch (error) {
      logger.error(`[ParticipantAudioControl] Error setting up audio for ${identifier}:`, error);
    }

    return () => {
      try {
        if (audioElement) {
          audioElement.pause();
          audioElement.srcObject = null;
        }
      } catch (error) {
        logger.error(`[ParticipantAudioControl] Cleanup error for ${identifier}:`, error);
      }
    };
  }, [stream, identifier]);

  useEffect(() => {
    const audioElement = audioRef.current;
    if (!audioElement) return;

    const audioTrack = stream?.getAudioTracks()[0];
    const trackDisabled = audioTrack && !audioTrack.enabled;
    const freshSettings = globalAudioSettings.get(identifier) || { volume: 100, muted: false };
    const shouldMute = freshSettings.muted || trackDisabled || !isMicOn;

    audioElement.volume = shouldMute ? 0 : freshSettings.volume / 100;
  }, [settings.volume, settings.muted, identifier, globalAudioSettings, stream, isMicOn]);

  useEffect(() => {
    const audioElement = audioRef.current;
    if (!audioElement || !stream) return;

    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) return;

    const audioTrack = audioTracks[0];
    const checkInterval = setInterval(() => {
      const freshSettings = globalAudioSettings.get(identifier) || { volume: 100, muted: false };
      const shouldMute = freshSettings.muted || !audioTrack.enabled || !isMicOn;
      const targetVolume = shouldMute ? 0 : freshSettings.volume / 100;

      if (Math.abs(audioElement.volume - targetVolume) > 0.01) {
        audioElement.volume = targetVolume;
      }
    }, 500);

    return () => clearInterval(checkInterval);
  }, [stream, identifier, globalAudioSettings, isMicOn]);

  useEffect(() => {
    const handleClick = () => {
      const audioElement = audioRef.current;
      if (audioElement && audioElement.paused) {
        audioElement.play().catch((err) => {
          logger.error('[ParticipantAudioControl] Failed to play after click:', err);
        });
      }
    };

    document.addEventListener('click', handleClick, { once: true });
    return () => document.removeEventListener('click', handleClick);
  }, []);

  return (
    <audio
      ref={audioRef}
      autoPlay
      playsInline
      muted={false}
      style={{ display: 'none' }}
    />
  );
}
